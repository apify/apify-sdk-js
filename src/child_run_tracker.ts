import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import { isDeepStrictEqual } from 'node:util';

import { KeyValueStore, withDirectStorageAccess } from '@crawlee/core';
import type { ActorStartOptions, Run as ActorRun } from 'apify-client';
import { ApifyApiError, NotFoundError } from 'apify-client';
import { z } from 'zod';

import { ACTOR_JOB_STATUSES } from '@apify/consts';
import log from '@apify/log';
import { addTimeoutToPromise } from '@apify/timeout';

import { ReentrantAsyncLock } from './utils.js';
import type { ChildRunClient, InitOptions } from './actor.js';
import type { ApifyClient } from './index.js';

const CHILD_RUNS_KVS_KEY = 'APIFY_ACTOR_CHILD_RUNS';
const RUN_KEY_PREFIX = 'run:';
const NAME_KEY_PREFIX = 'name:';
const IMPLICIT_KEY_PREFIX = 'implicit:';
const RUN_NAME_PATTERN = /^[a-zA-Z0-9_-]{1,63}$/;

// Members this SDK does not know, e.g. written by a newer SDK before a metamorph, are kept.
const registrySchema = z.looseObject({
    runs: z.record(
        z.string(),
        z.looseObject({
            runId: z.string(),
            /** Last status observed by this run. It can be out of date. */
            status: z.string(),
            abortWithParent: z.boolean(),
            /** Identifies the Actor or task, input and run options of a run recorded under a run name. */
            checksum: z.string().optional(),
            /** Timestamp of the last message of the run's log that this run redirected to its own log. */
            lastRedirectedLogAt: z.iso.datetime({ offset: true }).nullish(),
        }),
    ),
});

type ChildRunRegistry = z.infer<typeof registrySchema>;
type ChildRunRecord = ChildRunRegistry['runs'][string];

const { READY, RUNNING, ABORTING, ABORTED, TIMING_OUT } = ACTOR_JOB_STATUSES;
const ACTIVE_STATUSES: string[] = [READY, RUNNING, ABORTING, TIMING_OUT];
const ABORTED_STATUSES: string[] = [ABORTING, ABORTED];

/**
 * How long `abortRunsWithParent()` waits for the child runs to be aborted. The platform force-stops a gracefully aborted
 * run 30 seconds after the `aborting` event, which has to leave `Actor.exit()` time for the rest of its work.
 */
export const ABORT_WITH_PARENT_TIMEOUT_MILLIS = 10_000;

/** How long `waitForStartsInFlight()` waits for the started runs to be recorded. */
export const STARTS_IN_FLIGHT_TIMEOUT_MILLIS = 10_000;

/** Number of recorded runs above which a warning about the size of the registry is logged, once per process. */
export const EXCESSIVE_CHILD_RUNS_THRESHOLD = 50;

/** How old a recorded active status can be before the concurrency limit fetches the run again. */
const STATUS_MAX_AGE_MILLIS = 10_000;

/** How often a start waiting for a concurrency slot counts the active runs again. */
const CONCURRENCY_POLL_INTERVAL_MILLIS = 1_000;

/**
 * How many times a run recorded under a run name that the API does not find is fetched again before a new run replaces
 * it. A run started moments ago may not be on every API replica yet.
 */
const NOT_FOUND_RETRIES = 12;
const NOT_FOUND_RETRY_INTERVAL_MILLIS = 250;

interface ChildRunRequest {
    type: 'actor' | 'task';
    id: string;
    input?: unknown;
    options: Pick<ActorStartOptions, 'build' | 'contentType' | 'forcePermissionLevel' | 'webhooks' | 'signal'>;
}

/** Serializes a JSON value as canonical JSON (RFC 8785), whose keys are sorted by their UTF-16 code units. */
const canonicalJson = (value: unknown): string => {
    if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
    if (value === null || typeof value !== 'object') return JSON.stringify(value);

    const members = Object.keys(value)
        .sort()
        .map((key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`);
    return `{${members.join(',')}}`;
};

const withoutNullFields = (object: object) =>
    Object.fromEntries(Object.entries(object).filter(([, value]) => value != null));

/**
 * Returns the JSON document that `apify-client` sends for `input`, or `undefined` if it does not send it as JSON. A
 * string or binary input counts as JSON only under a JSON content type.
 */
const toJsonInput = (input: {}, contentType: string | undefined): { json: unknown } | undefined => {
    if (contentType && !contentType.toLowerCase().includes('application/json')) return undefined;
    if (typeof (input as Partial<Readable>).pipe === 'function') return undefined;
    if (typeof input === 'string' || input instanceof ArrayBuffer || ArrayBuffer.isView(input)) {
        if (!contentType) return undefined;
        try {
            return { json: JSON.parse(typeof input === 'string' ? input : new TextDecoder().decode(input)) };
        } catch {
            return undefined;
        }
    }
    return { json: input };
};

/**
 * Hashes the Actor or task, the input, and the `build`, `forcePermissionLevel` and `webhooks` options, as
 * `apify-client` sends them. An input that is not sent as JSON is left out, or throws without `runName`, since an
 * implicit run name would then map calls with different inputs to one run.
 */
const checksumRequest = ({ type, id, input, options }: ChildRunRequest, runName?: string) => {
    const { build, contentType, forcePermissionLevel, webhooks } = options;
    const request: Record<string, unknown> = { id, type };

    const jsonInput = input == null ? { json: undefined } : toJsonInput(input, contentType);
    if (!jsonInput) {
        if (runName == null) {
            throw new TypeError(
                'An implicit run name needs a JSON input. Pass a `runName`, or turn `autoMemoizeChildRuns` off.',
            );
        }
        log.warning(
            `The input of child run "${runName}" is not JSON, so it could not be checked against the recorded run.`,
        );
    } else if (jsonInput.json != null) {
        request.input = jsonInput.json;
    }

    const checkedOptions = withoutNullFields({
        build,
        forcePermissionLevel,
        webhooks: webhooks?.length ? webhooks.map(withoutNullFields) : undefined,
    });
    if (Object.keys(checkedOptions).length > 0) request.options = checkedOptions;

    // `apify-client` sends the functions in an Actor input as their source.
    const sentJson = JSON.parse(
        JSON.stringify(request, (_key, value) => (typeof value === 'function' ? value.toString() : value)),
    );
    return createHash('sha256').update(canonicalJson(sentJson)).digest('hex');
};

/**
 * Records every child run of this run in the default key-value store, so that it can be listed, aborted together with
 * this run and counted against the concurrency limit, also after a migration, reboot or resurrection of this run.
 */
export class ChildRunTracker {
    /** Set by `configure()` in `Actor.init()`. Child runs started before it are not tracked. */
    private enabled?: boolean;
    private warnOnExcessiveRuns = true;
    private warnedExcessiveRuns = false;
    private maxConcurrentRuns?: number;
    private autoMemoize = false;

    private registry: ChildRunRegistry = { runs: {} };
    private loading?: Promise<void>;
    private lastWrite: Promise<void> = Promise.resolve();
    /** A write that is queued and not started yet, which the changes made in the meantime join. */
    private queuedWrite?: Promise<void>;
    /** Client each run was last started or returned with in this process. */
    private clients = new Map<string, ApifyClient>();
    /** When the status of each record was last returned by the API, in this process. */
    private observedAt = new Map<string, number>();
    /** Starts whose runs are not recorded yet. */
    private startsInFlight = new Set<Promise<ActorRun>>();
    /** Start requests that have not returned yet, which the concurrency limit counts. */
    private pendingStartRequests = 0;
    private admissionLock = new ReentrantAsyncLock();
    /** Makes the calls with the same run name wait for each other. `calls` counts those holding or waiting for it. */
    private nameLocks = new Map<string, { lock: ReentrantAsyncLock; calls: number }>();
    /** Set once this run starts aborting its child runs, after which no run with `abortWithParent` is started. */
    private aborting?: Promise<void>;

    constructor(private readonly defaultClient: ApifyClient) {}

    /**
     * Applies the options of `Actor.init()`, before the registry is loaded.
     */
    configure({
        trackChildRuns = true,
        disableExcessiveChildRunWarning = false,
        maxConcurrentChildRuns,
        autoMemoizeChildRuns = false,
    }: Pick<InitOptions, 'trackChildRuns' | 'disableExcessiveChildRunWarning' | 'maxConcurrentChildRuns'> & {
        autoMemoizeChildRuns?: boolean;
    }) {
        if (maxConcurrentChildRuns != null) {
            if (!Number.isInteger(maxConcurrentChildRuns) || maxConcurrentChildRuns < 1) {
                throw new Error('`maxConcurrentChildRuns` must be a positive integer.');
            }
            if (!trackChildRuns) {
                throw new Error(
                    '`maxConcurrentChildRuns` requires child run tracking, which is turned off with `trackChildRuns: false`.',
                );
            }
        }
        if (autoMemoizeChildRuns && !trackChildRuns) {
            throw new Error(
                '`autoMemoizeChildRuns` requires child run tracking, which is turned off with `trackChildRuns: false`.',
            );
        }

        this.enabled = trackChildRuns;
        this.warnOnExcessiveRuns = !disableExcessiveChildRunWarning;
        this.maxConcurrentRuns = maxConcurrentChildRuns ?? undefined;
        this.autoMemoize = autoMemoizeChildRuns;
    }

    /**
     * Starts a child run using `start`, and records it before returning it. Waits for a slot first, if the concurrency
     * limit is set. With `runName`, returns the run recorded under the name instead, if there is one. With
     * `autoMemoizeChildRuns`, a call without `runName` uses the checksum of its request as an implicit run name.
     */
    async startChildRun(
        client: ApifyClient,
        {
            abortWithParent,
            runName,
            request,
        }: { abortWithParent?: boolean; runName?: string; request: ChildRunRequest },
        start: () => Promise<ActorRun>,
    ) {
        if (runName != null) {
            if (!RUN_NAME_PATTERN.test(runName)) {
                throw new Error(`\`runName\` must have 1 to 63 letters, digits, \`_\` or \`-\`, got "${runName}".`);
            }
            this.assertEnabled('`runName`');
        }
        if (abortWithParent) this.assertEnabled('`abortWithParent`');
        // A later process would abort the run with the default client.
        if (abortWithParent && client !== this.defaultClient) {
            throw new Error('`abortWithParent` cannot be combined with `token`, since the token is not stored.');
        }
        if (!this.enabled) return start();

        await this.load();
        if (runName == null && !this.autoMemoize) return this.startAndRecord(client, abortWithParent, start);

        const checksum = checksumRequest(request, runName);
        // An implicit run name has the format of an explicit one, which allows 63 characters.
        const name = runName ?? checksum.slice(0, 63);
        const key = (runName == null ? IMPLICIT_KEY_PREFIX : NAME_KEY_PREFIX) + name;
        return this.withNameLock(key, async () => {
            const recorded = this.registry.runs[key];
            if (!recorded) return this.startAndRecord(client, abortWithParent, start, { key, checksum });

            if (recorded.checksum !== checksum) {
                throw new Error(
                    `The run name "${name}" was already used for a different Actor, task, input or run options. ` +
                        'Use a unique `runName` for each child run.',
                );
            }

            const run = await this.getRecordedRun(client, recorded.runId, request.options.signal);
            if (!run) {
                log.warning(`Child run "${name}" was not found, starting a new one`, { runId: recorded.runId });
                return this.startAndRecord(client, abortWithParent, start, { key, checksum });
            }

            // A run marked only now could be missed by an abort that has read the registry already. A finished run
            // needs no abort.
            const marksRun = abortWithParent && !recorded.abortWithParent && ACTIVE_STATUSES.includes(run.status);
            if (marksRun && this.aborting) {
                throw new Error(
                    'A child run with `abortWithParent` was not returned, because this run is being aborted or is exiting.',
                );
            }
            this.clients.set(key, client);
            await this.record(key, {
                ...recorded,
                status: run.status,
                abortWithParent: abortWithParent ?? recorded.abortWithParent,
            });
            return run;
        });
    }

    /**
     * Starts a child run using `start` once the concurrency limit admits it, and records it under `named.key`, or
     * under its run ID.
     */
    private async startAndRecord(
        client: ApifyClient,
        abortWithParent = false,
        start: () => Promise<ActorRun>,
        named?: { key: string; checksum: string },
    ) {
        // One start at a time is admitted, so that it is counted before the next one checks the limit.
        const { starting } = await this.admissionLock.runExclusive(async () => {
            await this.waitForSlot();
            if (abortWithParent && this.aborting) {
                throw new Error(
                    'A child run with `abortWithParent` was not started, because this run is being aborted or is exiting.',
                );
            }

            this.pendingStartRequests++;
            const started = (async () => {
                let run: ActorRun;
                try {
                    run = await start();
                } finally {
                    // The run is recorded right after this, so it never counts twice or not at all.
                    this.pendingStartRequests--;
                }
                const key = named?.key ?? RUN_KEY_PREFIX + run.id;
                this.clients.set(key, client);
                await this.record(key, {
                    runId: run.id,
                    status: run.status,
                    abortWithParent,
                    ...(named && { checksum: named.checksum }),
                });
                return run;
            })();
            this.startsInFlight.add(started);
            return { starting: started };
        });

        try {
            return await starting;
        } finally {
            this.startsInFlight.delete(starting);
        }
    }

    /**
     * Records the latest observed status of a child run.
     */
    async update(run: ActorRun) {
        if (!this.enabled) return;

        const { runs } = await this.load();
        const key = this.keyOf(run.id);
        if (key) await this.record(key, { ...runs[key], status: run.status });
    }

    /**
     * Returns the timestamp of the last log message redirected from a child run, or `undefined` if none is recorded.
     */
    lastRedirectedLogAt(runId: string) {
        const key = this.keyOf(runId);
        const recordedAt = key && this.registry.runs[key].lastRedirectedLogAt;
        return recordedAt ? new Date(recordedAt) : undefined;
    }

    /**
     * Whether the run is recorded under an explicit or implicit run name, the only kinds a later call can return.
     */
    hasRunName(runId: string) {
        const key = this.keyOf(runId);
        return key !== undefined && !key.startsWith(RUN_KEY_PREFIX);
    }

    /**
     * Records the timestamp of the last log message redirected from a child run with a run name. Nothing is recorded
     * without a timestamp, or for one that is not later than the recorded one.
     */
    async recordRedirectedLog(runId: string, redirectedAt: Date | undefined) {
        const key = this.keyOf(runId);
        if (!key || !this.hasRunName(runId) || !redirectedAt) return;

        const recordedAt = this.lastRedirectedLogAt(runId);
        if (recordedAt && redirectedAt <= recordedAt) return;

        // The status in the record is not one just returned by the API, so `record()` does not fit.
        this.registry.runs[key] = { ...this.registry.runs[key], lastRedirectedLogAt: redirectedAt.toISOString() };
        await this.persist();
    }

    /**
     * Returns a client for every recorded run, in recording order. The client is the one the run was last started or
     * returned with in this process, or the default one (e.g. for a run recorded before a migration).
     */
    async getRunClients(): Promise<ChildRunClient[]> {
        // Nothing is recorded before `Actor.init()`, whose missing call `Actor.childRuns()` warns about.
        if (this.enabled === undefined) return [];
        this.assertEnabled('`Actor.childRuns()`');
        const { runs } = await this.load();

        return Object.entries(runs).map(
            ([key, { runId, abortWithParent }]) =>
                Object.defineProperties(this.clientFor(key).run(runId), {
                    runName: {
                        value: key.startsWith(NAME_KEY_PREFIX) ? key.slice(NAME_KEY_PREFIX.length) : undefined,
                        enumerable: true,
                    },
                    abortWithParent: { value: abortWithParent, enumerable: true },
                }) as ChildRunClient,
        );
    }

    /**
     * Gracefully aborts each recorded run with `abortWithParent` and an active recorded status, once, and makes any
     * later start with `abortWithParent` throw. The starts in flight are waited for, so the runs they start are
     * aborted too. Resolves after {@link ABORT_WITH_PARENT_TIMEOUT_MILLIS} at the latest, leaving the aborts still in
     * progress to go on.
     */
    async abortRunsWithParent() {
        if (!this.enabled) return;

        this.aborting ??= this.abortMarkedRuns();
        await this.aborting;
    }

    /**
     * Lets runs with `abortWithParent` start again, and makes the next exit abort them, after `Actor.exit()` that did
     * not end the process.
     */
    resetAbort() {
        this.aborting = undefined;
    }

    /**
     * Waits for the starts in flight to be recorded, for {@link STARTS_IN_FLIGHT_TIMEOUT_MILLIS} at most.
     */
    async waitForStartsInFlight() {
        if (this.startsInFlight.size === 0) return;

        await addTimeoutToPromise(
            async () => Promise.allSettled([...this.startsInFlight]),
            STARTS_IN_FLIGHT_TIMEOUT_MILLIS,
            `Waiting for the child runs being started timed out after ${STARTS_IN_FLIGHT_TIMEOUT_MILLIS / 1000}s`,
        ).catch((error) => log.warning(error.message));
    }

    /**
     * Loads the registry from the default key-value store, once.
     */
    async load() {
        if (!this.enabled) return this.registry;

        this.loading ??= KeyValueStore.open()
            .then(async (store) => store.getValue(CHILD_RUNS_KVS_KEY))
            .then((stored) => {
                const parsed = registrySchema.safeParse(stored ?? { runs: {} });
                if (!parsed.success) {
                    throw new Error(
                        `The child runs stored under the "${CHILD_RUNS_KVS_KEY}" key in the default key-value store are malformed.`,
                        { cause: parsed.error },
                    );
                }
                this.registry = parsed.data;
                this.warnIfExcessive();
            })
            .catch((error) => {
                this.loading = undefined;
                throw error;
            });

        await this.loading;
        return this.registry;
    }

    private async abortMarkedRuns() {
        const startsInFlight = [...this.startsInFlight];
        const aborts = (async () => {
            await Promise.allSettled(startsInFlight);
            const { runs } = await this.load();

            await Promise.all(
                Object.entries(runs)
                    .filter(([, { abortWithParent, status }]) => abortWithParent && ACTIVE_STATUSES.includes(status))
                    .map(async ([key, { runId }]) => {
                        try {
                            const run = await this.clientFor(key).run(runId).abort({ gracefully: true });
                            if (ABORTED_STATUSES.includes(run.status)) {
                                log.info('Aborted child run with the parent', { runId });
                            }
                        } catch (error) {
                            if (error instanceof NotFoundError) {
                                log.warning('Child run to abort with the parent was not found', { runId });
                                return;
                            }
                            log.exception(error as Error, 'Failed to abort child run', { runId });
                        }
                    }),
            );
        })();

        // `Actor.exit()` waits for this without a timeout of its own.
        await addTimeoutToPromise(
            async () => aborts,
            ABORT_WITH_PARENT_TIMEOUT_MILLIS,
            `Aborting the child runs with the parent timed out after ${ABORT_WITH_PARENT_TIMEOUT_MILLIS / 1000}s`,
        ).catch((error) => log.warning(error.message));
    }

    /**
     * Waits while the active runs and the pending start requests are at the concurrency limit. Throws instead of
     * waiting once this run is being aborted or is exiting.
     */
    private async waitForSlot() {
        const maxRuns = this.maxConcurrentRuns;
        if (maxRuns === undefined) return;

        const isAtLimit = (activeRuns: number) => activeRuns + this.pendingStartRequests >= maxRuns;
        const recordedActiveRuns = () =>
            Object.values(this.registry.runs).filter(({ status }) => ACTIVE_STATUSES.includes(status)).length;

        // The recorded active statuses are refreshed only when they would block, since a refresh can only lower them.
        while (isAtLimit(recordedActiveRuns()) && isAtLimit(await this.countActiveRuns())) {
            if (this.aborting) {
                throw new Error('The child run was not started, because this run is being aborted or is exiting.');
            }
            // Unlike `sleep()` from `@crawlee/utils`, which uses `node:timers/promises`, a global timer can be faked.
            await new Promise((resolve) => {
                setTimeout(resolve, CONCURRENCY_POLL_INTERVAL_MILLIS);
            });
        }
    }

    /**
     * Counts the recorded runs with an active status. A status older than {@link STATUS_MAX_AGE_MILLIS}, or recorded
     * by an earlier process, is fetched from the API first.
     */
    private async countActiveRuns() {
        const active = await Promise.all(
            Object.entries(this.registry.runs).map(async ([key, recorded]) => {
                if (!ACTIVE_STATUSES.includes(recorded.status)) return false;
                if (Date.now() - (this.observedAt.get(key) ?? -Infinity) <= STATUS_MAX_AGE_MILLIS) return true;

                let run: ActorRun | undefined;
                try {
                    run = await this.clientFor(key).run(recorded.runId).get();
                } catch (error) {
                    // E.g. a run started with another token in an earlier process, which would block the limit forever.
                    if (error instanceof ApifyApiError && [401, 403].includes(error.statusCode)) return false;

                    log.warning('Failed to refresh the status of a child run, counting it as active', {
                        runId: recorded.runId,
                        error: (error as Error).message,
                    });
                    this.observedAt.set(key, Date.now());
                    return true;
                }
                if (!run) return false;

                await this.record(key, { ...recorded, status: run.status });
                return ACTIVE_STATUSES.includes(run.status);
            }),
        );
        return active.filter(Boolean).length;
    }

    /**
     * Runs `fn` while holding the lock of the run name under `key`. The lock is dropped once no call holds it or waits
     * for it.
     */
    private async withNameLock<T>(key: string, fn: () => Promise<T>) {
        const nameLock = this.nameLocks.get(key) ?? { lock: new ReentrantAsyncLock(), calls: 0 };
        this.nameLocks.set(key, nameLock);
        nameLock.calls++;
        try {
            return await nameLock.lock.runExclusive(fn);
        } finally {
            nameLock.calls--;
            if (nameLock.calls === 0) this.nameLocks.delete(key);
        }
    }

    /** Returns the key under which the run is recorded, if it is. */
    private keyOf(runId: string) {
        const { runs } = this.registry;
        return Object.keys(runs).find((key) => runs[key].runId === runId);
    }

    private clientFor(key: string) {
        return this.clients.get(key) ?? this.defaultClient;
    }

    /**
     * Fetches a run recorded under a run name, retrying {@link NOT_FOUND_RETRIES} times at most while it is not found.
     * Rejects with the reason of `signal` once it is aborted.
     */
    private async getRecordedRun(client: ApifyClient, runId: string, signal?: AbortSignal) {
        let run = await client.run(runId).get({ signal });
        for (let retry = 0; !run && retry < NOT_FOUND_RETRIES; retry++) {
            await new Promise<void>((resolve, reject) => {
                const onAbort = () => reject(signal!.reason);
                signal?.addEventListener('abort', onAbort, { once: true });
                setTimeout(() => {
                    signal?.removeEventListener('abort', onAbort);
                    resolve();
                }, NOT_FOUND_RETRY_INTERVAL_MILLIS);
            });
            run = await client.run(runId).get({ signal });
        }
        return run;
    }

    /**
     * Records `record` under `key`. Its status must be one just returned by the API.
     */
    private async record(key: string, record: ChildRunRecord) {
        this.observedAt.set(key, Date.now());
        const current = this.registry.runs[key];
        // The caller may have read the record before a log redirect recorded its last timestamp.
        const updated =
            current?.runId === record.runId && current.lastRedirectedLogAt
                ? { ...record, lastRedirectedLogAt: current.lastRedirectedLogAt }
                : record;
        if (isDeepStrictEqual(current, updated)) return;

        this.registry.runs[key] = updated;
        this.warnIfExcessive();
        await this.persist();
    }

    /**
     * Writes the registry once the write in progress finishes. The changes made until then are written together. A
     * failed write is logged, not thrown, since the run is already started, and the next write saves the change too.
     */
    private async persist() {
        if (!this.queuedWrite) {
            this.queuedWrite = this.lastWrite.then(async () => {
                this.queuedWrite = undefined;
                await withDirectStorageAccess(async () => {
                    const store = await KeyValueStore.open();
                    await store.setValue(CHILD_RUNS_KVS_KEY, this.registry);
                }).catch((error) => log.exception(error as Error, 'Failed to write the child run registry'));
            });
            this.lastWrite = this.queuedWrite;
        }
        await this.queuedWrite;
    }

    private warnIfExcessive() {
        if (!this.warnOnExcessiveRuns || this.warnedExcessiveRuns) return;

        const count = Object.keys(this.registry.runs).length;
        if (count <= EXCESSIVE_CHILD_RUNS_THRESHOLD) return;

        this.warnedExcessiveRuns = true;
        log.warning(
            `Too many child runs (${count}). Tracking them can cause performance issues and excessive key-value store ` +
                'usage. Turn child run tracking off with `trackChildRuns: false`, or mute this warning with ' +
                '`disableExcessiveChildRunWarning: true`.',
        );
    }

    private assertEnabled(feature: string) {
        if (this.enabled === undefined) {
            throw new Error(`${feature} requires child run tracking, which starts in \`Actor.init()\`.`);
        }
        if (!this.enabled) {
            throw new Error(
                `${feature} requires child run tracking, which is turned off with \`trackChildRuns: false\`.`,
            );
        }
    }
}

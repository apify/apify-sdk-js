import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

import { KeyValueStore, withDirectStorageAccess } from '@crawlee/core';
import { sleep } from '@crawlee/utils';
import type { ActorStartOptions, Run as ActorRun, RunClient } from 'apify-client';
import { NotFoundError } from 'apify-client';
import { z } from 'zod';

import log from '@apify/log';
import { addTimeoutToPromise } from '@apify/timeout';

import { ReentrantAsyncLock } from './utils.js';
import type { ChildRunClient } from './actor.js';
import type { ApifyClient } from './index.js';

export interface ChildRunRequest {
    type: 'actor' | 'task';
    id: string;
    input?: unknown;
    contentType?: string;
    options: Pick<ActorStartOptions, 'build' | 'forcePermissionLevel' | 'webhooks'>;
}

const sortKeys = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(sortKeys);
    if (value === null || typeof value !== 'object') return value;

    return Object.fromEntries(
        Object.entries(value)
            .sort(([a], [b]) => Number(a > b) - Number(a < b))
            .map(([key, nested]) => [key, sortKeys(nested)]),
    );
};

// Hashes the JSON form that `apify-client` sends (`Date` -> ISO string, `URL` -> href, functions -> source),
// not the objects' own keys.
const toSentJson = (value: unknown) =>
    JSON.parse(JSON.stringify(value, (_key, nested) => (typeof nested === 'function' ? nested.toString() : nested)));

const isJsonInput = (input: unknown, contentType?: string) =>
    !(input instanceof ArrayBuffer || ArrayBuffer.isView(input)) &&
    (!contentType || contentType.toLowerCase().includes('application/json'));

/**
 * Hashes the Actor / task, the input, and the run options that change which code runs or what it is allowed to do.
 * An input that is not sent as JSON is left out.
 */
const checksumRequest = ({ type, id, input, contentType, options }: ChildRunRequest, runName: string) => {
    const request: Record<string, unknown> = { type, id };

    if (input != null && isJsonInput(input, contentType)) {
        request.input = input;
    } else if (input != null) {
        log.warning(
            `The input of child run "${runName}" is not JSON, so it could not be checked against the recorded run.`,
        );
    }

    const { build, forcePermissionLevel, webhooks } = options;
    const checkedOptions = Object.fromEntries(
        Object.entries({ build, forcePermissionLevel, webhooks: webhooks?.length ? webhooks : undefined }).filter(
            ([, value]) => value != null,
        ),
    );
    if (Object.keys(checkedOptions).length > 0) request.options = checkedOptions;

    return createHash('sha256')
        .update(JSON.stringify(sortKeys(toSentJson(request))))
        .digest('hex');
};

const CHILD_RUNS_KVS_KEY = 'SDK_CHILD_RUNS';
const RUN_KEY_PREFIX = 'run:';
const NAME_KEY_PREFIX = 'name:';
const RUN_NAME_REGEX = /^[a-zA-Z0-9_-]+$/;

// Members this SDK does not know, e.g. written by a newer SDK before a metamorph, are kept.
const registrySchema = z.looseObject({
    runs: z.record(
        z.string(),
        z.looseObject({
            runId: z.string(),
            /** Last status observed by this run. It can be out of date. */
            status: z.string(),
            abortWithParent: z.boolean(),
            /** Identifies the Actor / task, input and run options a named run was started with. */
            checksum: z.string().optional(),
        }),
    ),
});

type ChildRunRegistry = z.infer<typeof registrySchema>;
type ChildRunRecord = ChildRunRegistry['runs'][string];

/** How many times a recorded run that the API reports as missing is looked up again before it counts as gone. */
const NOT_FOUND_RETRIES = 12;
const NOT_FOUND_RETRY_INTERVAL_MILLIS = 250;

/**
 * Fetches a recorded run, retrying a 404 for a few seconds. A run started moments ago (e.g. by a concurrent call or
 * right before a migration) may not be on every API replica yet, and treating it as gone would start a duplicate.
 */
const getRecordedRun = async (runClient: RunClient) => {
    let run = await runClient.get();
    for (let retry = 0; !run && retry < NOT_FOUND_RETRIES; retry++) {
        await sleep(NOT_FOUND_RETRY_INTERVAL_MILLIS);
        run = await runClient.get();
    }
    return run;
};

const ACTIVE_STATUSES = ['READY', 'RUNNING', 'ABORTING', 'TIMING-OUT'];
const ABORTED_STATUSES = ['ABORTING', 'ABORTED'];

/**
 * How long `abortRunsWithParent()` waits for the child runs to be aborted. The platform force-stops a gracefully aborted
 * run 30 seconds after the `aborting` event, which has to leave `Actor.exit()` time for the rest of its work.
 */
export const ABORT_WITH_PARENT_TIMEOUT_MILLIS = 10_000;

/** Number of recorded runs above which a warning about the size of the registry is logged, once per process. */
export const EXCESSIVE_CHILD_RUNS_THRESHOLD = 50;

/** How old a recorded active status can be before the concurrency limit fetches the run again. */
const STATUS_MAX_AGE_MILLIS = 10_000;

/** How often a call waiting for a concurrency slot counts the active runs again. */
const CONCURRENCY_POLL_INTERVAL_MILLIS = 1_000;

/** How long `waitForStartsInFlight()` waits for the starts in flight to be recorded. */
export const STARTS_IN_FLIGHT_TIMEOUT_MILLIS = 10_000;

export class ChildRunTracker {
    /** Turned off by `trackChildRuns: false`, after which the registry is neither read nor written. */
    private enabled = true;
    private warnOnExcessiveRuns = true;
    private warnedExcessiveRuns = false;
    private registry: ChildRunRegistry = { runs: {} };
    private loading?: Promise<void>;
    /** Client each run was last started or returned with in this process, so a custom `token` is kept. */
    private clients = new Map<string, ApifyClient>();
    private lastWrite: Promise<void> = Promise.resolve();
    private locks = new Map<string, ReentrantAsyncLock>();
    /** Set once this run starts aborting its child runs, after which no run with `abortWithParent` is started. */
    private aborting?: Promise<void>;
    /** Starts of runs that are not recorded yet, which the abort, `reboot()` and `metamorph()` wait for. */
    private startsInFlight = new Set<Promise<ActorRun>>();
    private concurrencyLimit?: { maxRuns: number; client: ApifyClient };
    /** When the status of each record was last returned by the API, in this process. */
    private observedAt = new Map<string, number>();
    /** Admits the calls waiting for a concurrency slot one at a time, in the order in which they arrived. */
    private admission: Promise<void> = Promise.resolve();
    /** Starts admitted by the concurrency limit whose runs are not recorded yet. */
    private admittedStarts = 0;

    /**
     * Returns the child run recorded under `runName` in whatever status it is in. Starts a new one using `start` and
     * records it under `runName` if there is none, or if the recorded one no longer exists. Throws if the run recorded
     * under `runName` was started for a different Actor / task, input or run options. `abortWithParent` replaces the
     * recorded value, unless it is `undefined`.
     */
    async startOrResumeChildRun(
        client: ApifyClient,
        runName: string,
        request: ChildRunRequest,
        abortWithParent: boolean | undefined,
        start: () => Promise<ActorRun>,
    ): Promise<{ run: ActorRun; resumed: boolean }> {
        this.assertEnabled('`runName`');

        if (!RUN_NAME_REGEX.test(runName)) {
            throw new Error(
                `Invalid run name "${runName}". A run name can contain only letters, digits, \`_\` and \`-\`.`,
            );
        }

        const key = NAME_KEY_PREFIX + runName;
        const checksum = checksumRequest(request, runName);

        return this.getLock(key).runExclusive(async () => {
            if (abortWithParent && this.aborting) {
                throw new Error(
                    `Child run "${runName}" with \`abortWithParent\` was not started, because this run is being aborted.`,
                );
            }

            const recorded = (await this.load()).runs[key];

            if (recorded && recorded.checksum !== checksum) {
                throw new Error(
                    `The run name "${runName}" was already used for a different Actor, task, input or run options. Use a unique \`runName\` for each child run.`,
                );
            }

            const recordedRun = recorded ? await getRecordedRun(client.run(recorded.runId)) : undefined;

            if (recordedRun) {
                await this.record(key, {
                    ...recorded,
                    status: recordedRun.status,
                    abortWithParent: abortWithParent ?? recorded!.abortWithParent,
                });
                this.clients.set(key, client);
                return { run: recordedRun, resumed: true };
            }

            if (recorded) {
                log.warning(`Child run "${runName}" no longer exists, starting a new run in its place`, {
                    runId: recorded.runId,
                });
            }

            const releaseSlot = await this.acquireSlot();
            try {
                const run = await this.trackStart(
                    (async () => {
                        const started = await start();
                        await this.record(key, {
                            runId: started.id,
                            status: started.status,
                            abortWithParent: abortWithParent ?? false,
                            checksum,
                        });
                        this.clients.set(key, client);
                        return started;
                    })(),
                );
                return { run, resumed: false };
            } finally {
                releaseSlot();
            }
        });
    }

    /**
     * Starts a child run without a run name using `start`, and records it under its ID.
     */
    async startChildRun(client: ApifyClient, abortWithParent: boolean, start: () => Promise<ActorRun>) {
        if (abortWithParent) this.assertEnabled('`abortWithParent`');
        if (!this.enabled) return start();

        await this.load();
        const releaseSlot = await this.acquireSlot();

        try {
            if (abortWithParent && this.aborting) {
                throw new Error(
                    'A child run with `abortWithParent` was not started, because this run is being aborted.',
                );
            }

            return await this.trackStart(
                (async () => {
                    const run = await start();
                    const key = RUN_KEY_PREFIX + run.id;
                    await this.record(key, { runId: run.id, status: run.status, abortWithParent });
                    this.clients.set(key, client);
                    return run;
                })(),
            );
        } finally {
            releaseSlot();
        }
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
     * Records the latest observed status of the run started with `runName`, or without a run name.
     */
    async update(runName: string | undefined, run: ActorRun) {
        if (!this.enabled) return;

        const key = runName === undefined ? RUN_KEY_PREFIX + run.id : NAME_KEY_PREFIX + runName;
        const recorded = (await this.load()).runs[key];

        if (recorded?.runId !== run.id) return;

        await this.record(key, { ...recorded, status: run.status });
    }

    /**
     * Returns a client for every recorded run, in recording order. The client is the one the run was last started or
     * returned with in this process, or `defaultClient` (e.g. for a run recorded before a migration).
     */
    async getRunClients(defaultClient: ApifyClient): Promise<ChildRunClient[]> {
        this.assertEnabled('`Actor.childRuns()`');
        const { runs } = await this.load();

        return Object.entries(runs).map(
            ([key, { runId, abortWithParent }]) =>
                Object.defineProperties((this.clients.get(key) ?? defaultClient).run(runId), {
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
     * later start with `abortWithParent` throw. A start in flight is waited for, so the run it starts is aborted too.
     * Resolves after {@link ABORT_WITH_PARENT_TIMEOUT_MILLIS} at the latest, leaving the aborts still in progress to go on.
     */
    async abortRunsWithParent(defaultClient: ApifyClient) {
        this.aborting ??= this.abortMarkedRuns(defaultClient);
        await this.aborting;
    }

    private async abortMarkedRuns(defaultClient: ApifyClient) {
        const startsInFlight = [...this.startsInFlight];
        const aborts = (async () => {
            await Promise.allSettled(startsInFlight);
            const { runs } = await this.load();
            const keys = new Set([...Object.keys(runs), ...this.locks.keys()]);

            await Promise.all(
                [...keys].map(async (key) =>
                    this.getLock(key).runExclusive(async () => {
                        const recorded = this.registry.runs[key];
                        if (!recorded?.abortWithParent || !ACTIVE_STATUSES.includes(recorded.status)) return;

                        const { runId } = recorded;
                        try {
                            const run = await (this.clients.get(key) ?? defaultClient)
                                .run(runId)
                                .abort({ gracefully: true });
                            if (ABORTED_STATUSES.includes(run.status)) {
                                log.info('Aborted child run with the parent', { runId });
                            }
                        } catch (error) {
                            if (error instanceof NotFoundError) return;
                            log.exception(error as Error, 'Failed to abort child run', { runId });
                        }
                    }),
                ),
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
     * Turns child run tracking off, before the registry is loaded.
     */
    disable() {
        this.enabled = false;
    }

    /**
     * Limits the number of active child runs to `maxRuns`. The statuses of the recorded runs are fetched with `client`,
     * unless the run was started or returned with another one in this process.
     */
    setConcurrencyLimit(maxRuns: number, client: ApifyClient) {
        this.concurrencyLimit = { maxRuns, client };
    }

    /**
     * Waits until one more run can start under the concurrency limit, and returns a function that frees the slot once
     * the run is recorded or its start failed. Throws instead of waiting once this run is being aborted.
     */
    private async acquireSlot(): Promise<() => void> {
        const limit = this.concurrencyLimit;
        if (!limit) return () => {};

        const admitted = this.admission.then(async () => {
            while ((await this.countActiveRuns(limit.client)) + this.admittedStarts >= limit.maxRuns) {
                if (this.aborting) {
                    throw new Error('The child run was not started, because this run is being aborted.');
                }
                await new Promise((resolve) => {
                    setTimeout(resolve, CONCURRENCY_POLL_INTERVAL_MILLIS);
                });
            }
            this.admittedStarts++;
        });
        this.admission = admitted.catch(() => {});
        await admitted;

        return () => {
            this.admittedStarts--;
        };
    }

    /**
     * Counts the recorded runs with an active status. A status older than {@link STATUS_MAX_AGE_MILLIS}, or recorded
     * by an earlier process, is fetched from the API first.
     */
    private async countActiveRuns(defaultClient: ApifyClient) {
        const active = await Promise.all(
            Object.entries(this.registry.runs).map(async ([key, recorded]) => {
                if (!ACTIVE_STATUSES.includes(recorded.status)) return false;
                if (Date.now() - (this.observedAt.get(key) ?? -Infinity) <= STATUS_MAX_AGE_MILLIS) return true;

                const run = await (this.clients.get(key) ?? defaultClient).run(recorded.runId).get();
                if (!run) return false;

                await this.record(key, { ...recorded, status: run.status });
                return ACTIVE_STATUSES.includes(run.status);
            }),
        );
        return active.filter(Boolean).length;
    }

    /**
     * Mutes the warning about too many recorded runs, before the registry is loaded.
     */
    muteExcessiveRunWarning() {
        this.warnOnExcessiveRuns = false;
    }

    private warnIfExcessive() {
        const count = Object.keys(this.registry.runs).length;
        if (!this.warnOnExcessiveRuns || this.warnedExcessiveRuns || count <= EXCESSIVE_CHILD_RUNS_THRESHOLD) return;

        this.warnedExcessiveRuns = true;
        log.warning(
            `Too many child runs (${count}). Tracking them can cause performance issues and excessive key-value store ` +
                'usage. Turn child run tracking off with `trackChildRuns: false`, or mute this warning with ' +
                '`disableExcessiveChildRunWarning: true`.',
        );
    }

    private assertEnabled(feature: string) {
        if (!this.enabled) {
            throw new Error(
                `${feature} requires child run tracking, which is turned off with \`trackChildRuns: false\`.`,
            );
        }
    }

    private async trackStart(starting: Promise<ActorRun>) {
        this.startsInFlight.add(starting);
        try {
            return await starting;
        } finally {
            this.startsInFlight.delete(starting);
        }
    }

    private getLock(key: string) {
        if (!this.locks.has(key)) {
            this.locks.set(key, new ReentrantAsyncLock());
        }
        return this.locks.get(key)!;
    }

    /**
     * Records `record` under `key`. Its status must be one just returned by the API.
     */
    private async record(key: string, record: ChildRunRecord) {
        this.observedAt.set(key, Date.now());
        if (isDeepStrictEqual(this.registry.runs[key], record)) return;

        this.registry.runs[key] = record;
        this.warnIfExcessive();
        await this.persist();
    }

    private async persist() {
        const write = this.lastWrite.then(async () =>
            withDirectStorageAccess(async () => {
                const defaultStore = await KeyValueStore.open();
                await defaultStore.setValue(CHILD_RUNS_KVS_KEY, this.registry);
            }),
        );
        this.lastWrite = write.catch(() => {});
        await write;
    }

    /**
     * Loads the child run registry from the default key-value store, once.
     */
    async load() {
        if (!this.enabled) return this.registry;

        this.loading ??= KeyValueStore.open()
            .then(async (defaultStore) => defaultStore.getValue(CHILD_RUNS_KVS_KEY))
            .then((stored) => {
                const parsed = registrySchema.safeParse(stored ?? { runs: {} });
                if (!parsed.success) {
                    throw new Error(
                        `The child run registry stored under the "${CHILD_RUNS_KVS_KEY}" key in the default key-value store is malformed.`,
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
}

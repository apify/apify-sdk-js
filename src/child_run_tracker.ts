import { createHash } from 'node:crypto';

import { KeyValueStore, withDirectStorageAccess } from '@crawlee/core';
import { sleep } from '@crawlee/utils';
import type { Run as ActorRun, RunClient, RunResurrectOptions, StreamedLog } from 'apify-client';
import { NotFoundError } from 'apify-client';
import { z } from 'zod';

import log from '@apify/log';
import { addTimeoutToPromise } from '@apify/timeout';

import { ReentrantAsyncLock } from './utils.js';
import type { ApifyClient } from './index.js';

/**
 * Status of a tracked child run. This copies the `ActorRun['status']` type,
 * but adds `LOST` to mark a locally tracked run that the platform no longer returns.
 *
 * `LOST` runs can happen as a result of a manual removal or expiration.
 */
export type ChildRunStatus = ActorRun['status'] | 'LOST';

export interface ChildRunInfo {
    runId: string;
    status: ChildRunStatus;
    /** ISO 8601 timestamp. */
    startedAt: string;
}

export interface TrackedChildRun extends ChildRunInfo {
    /** Identifies the Actor / task and input the run was started with. */
    checksum: string;
    /** Earlier runs that were replaced under the same name, oldest first. */
    history: ChildRunInfo[];
    /** Whether the run is aborted when this run is gracefully aborted. */
    abortWithParent: boolean;
    /** ISO 8601 timestamp of the last line of the run's log that this run redirected, if it redirected any. */
    logRedirectedAt?: string;
}

/** A log redirect in progress. */
interface LogRedirect {
    runName: string;
    runId: string;
    streamedLog: Pick<StreamedLog, 'lastRedirectedAt'>;
}

export interface ChildRunRequest {
    type: 'actor' | 'task';
    id: string;
    input?: unknown;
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

const checksumRequest = ({ type, id, input }: ChildRunRequest) =>
    createHash('sha256')
        .update(JSON.stringify(sortKeys(toSentJson({ type, id, input }))))
        .digest('hex');

const toInfo = (run: ActorRun): ChildRunInfo => ({
    runId: run.id,
    status: run.status,
    startedAt: run.startedAt.toISOString(),
});

const CHILD_RUNS_KVS_KEY = 'APIFY_ACTOR_CHILD_RUNS';

const childRunInfoSchema = z.object({ runId: z.string(), status: z.string(), startedAt: z.string() });
const trackedRunsSchema = z.record(
    z.string(),
    childRunInfoSchema.extend({
        checksum: z.string(),
        history: z.array(childRunInfoSchema).default([]),
        abortWithParent: z.boolean().default(false),
        logRedirectedAt: z.string().optional(),
    }),
);

/** How many times a tracked run that the API reports as missing is looked up again before it counts as gone. */
const NOT_FOUND_RETRIES = 12;
const NOT_FOUND_RETRY_INTERVAL_MILLIS = 250;

/**
 * Fetches a tracked run, retrying a 404 for a few seconds. A run started moments ago (e.g. by a concurrent call or
 * right before a migration) may not be on every API replica yet, and treating it as gone would start a duplicate.
 */
const getTrackedRun = async (runClient: RunClient) => {
    let run = await runClient.get();
    for (let retry = 0; !run && retry < NOT_FOUND_RETRIES; retry++) {
        await sleep(NOT_FOUND_RETRY_INTERVAL_MILLIS);
        run = await runClient.get();
    }
    return run;
};

/** Statuses that shortly end as `ABORTED` / `TIMED-OUT`. */
const SETTLING_STATUSES = ['ABORTING', 'TIMING-OUT'];
const RESURRECTABLE_STATUSES = ['ABORTED', 'TIMED-OUT'];
const REUSABLE_STATUSES = ['READY', 'RUNNING', 'SUCCEEDED', ...RESURRECTABLE_STATUSES];
const ABORTED_STATUSES = ['ABORTING', 'ABORTED'];

/**
 * How long `abortRunsWithParent()` waits for the child runs to be aborted. The platform force-stops a gracefully aborted
 * run 30 seconds after the `aborting` event, which has to leave `Actor.exit()` time for the rest of its work.
 */
export const ABORT_WITH_PARENT_TIMEOUT_MILLIS = 10_000;

export class ChildRunTracker {
    private trackedRuns: Record<string, TrackedChildRun> = {};
    /** The default key-value store, as opened by `load()`. */
    private store?: KeyValueStore;
    private loading?: Promise<void>;
    /** Client each name was last started or resumed with in this process, so a custom `token` is kept. */
    private clients = new Map<string, ApifyClient>();
    private lastWrite: Promise<void> = Promise.resolve();
    private locks = new Map<string, ReentrantAsyncLock>();
    /** Set once this run is being gracefully aborted, after which no run with `abortWithParent` is started. */
    private isParentAborting = false;
    private logRedirects = new Set<LogRedirect>();

    /**
     * Throws if the run tracked under `runName` was started for a different Actor / task or input,
     * as it would otherwise be silently returned or resurrected in place of the requested one.
     */
    async verifyRequest(runName: string, request: ChildRunRequest) {
        const tracked = await this.get(runName);

        if (tracked && tracked.checksum !== checksumRequest(request)) {
            throw new Error(
                `The run name "${runName}" was already used for a different Actor, task or input. Use a unique \`runName\` for each child run.`,
            );
        }
    }

    /**
     * Returns the child run tracked under `runName` if it is still in progress or has succeeded, and resurrects it
     * with `startOptions` if it was aborted or timed out (waiting for it to finish aborting or timing out first).
     * Otherwise (the run failed or is gone), starts a new one using `start` and tracks it under `runName`,
     * keeping the previous one in the history. `abortWithParent` replaces the value tracked under `runName`.
     */
    async startOrResumeChildRun(
        client: ApifyClient,
        runName: string,
        request: ChildRunRequest,
        startOptions: RunResurrectOptions,
        abortWithParent: boolean,
        start: () => Promise<ActorRun>,
    ): Promise<{ run: ActorRun }> {
        return this.getLock(runName).runExclusive(async () => {
            if (abortWithParent && this.isParentAborting) {
                throw new Error(
                    `Child run "${runName}" with \`abortWithParent\` was not started, because this run is being aborted.`,
                );
            }

            const { build, memory, runTimeoutSecs, maxItems, maxTotalChargeUsd, restartOnError, timeoutSecs, signal } =
                startOptions;
            const tracked = await this.get(runName);
            let trackedRun = tracked ? await getTrackedRun(client.run(tracked.runId)) : undefined;

            if (trackedRun && SETTLING_STATUSES.includes(trackedRun.status)) {
                trackedRun = await client.run(trackedRun.id).waitForFinish({ timeoutSecs, signal });
            }

            if (trackedRun && REUSABLE_STATUSES.includes(trackedRun.status)) {
                await this.verifyRequest(runName, request);
                const run = RESURRECTABLE_STATUSES.includes(trackedRun.status)
                    ? await client.run(trackedRun.id).resurrect({
                          build,
                          memory,
                          runTimeoutSecs,
                          maxItems,
                          maxTotalChargeUsd,
                          restartOnError,
                          timeoutSecs,
                          signal,
                      })
                    : trackedRun;
                if (tracked!.abortWithParent !== abortWithParent) {
                    tracked!.abortWithParent = abortWithParent;
                    await this.persist();
                }
                await this.update(runName, run);
                this.clients.set(runName, client);
                return { run };
            }

            const run = await start();
            await this.track(runName, run, request, trackedRun?.status ?? 'LOST', abortWithParent);
            this.clients.set(runName, client);
            return { run };
        });
    }

    /**
     * Tracks `run` as the current run under `runName`. A run tracked earlier under the same name is moved to the
     * history, with `replacedStatus` as its last known status.
     */
    async track(
        runName: string,
        run: ActorRun,
        request: ChildRunRequest,
        replacedStatus: ChildRunStatus,
        abortWithParent: boolean,
    ) {
        const trackedRuns = await this.load();
        const previous = trackedRuns[runName];

        trackedRuns[runName] = {
            ...toInfo(run),
            checksum: checksumRequest(request),
            history: previous
                ? [
                      ...previous.history,
                      { runId: previous.runId, startedAt: previous.startedAt, status: replacedStatus },
                  ]
                : [],
            abortWithParent,
        };

        await this.persist();
    }

    /**
     * Records the latest observed state of the run tracked under `runName`.
     */
    async update(runName: string, run: ActorRun) {
        const trackedRuns = await this.load();
        const tracked = trackedRuns[runName];

        if (tracked?.runId !== run.id || tracked.status === run.status) return;

        tracked.status = run.status;
        await this.persist();
    }

    /**
     * Returns the time to redirect the log of the run from, so that the redirect continues right after the last
     * recorded line. It is `undefined`, which stands for the whole log, when no line was recorded yet or the run is
     * not the current one under `runName`.
     */
    async getLogRedirectStart(runName: string, runId: string): Promise<Date | undefined> {
        const tracked = await this.get(runName);
        if (tracked?.runId !== runId || !tracked.logRedirectedAt) return undefined;

        // Log timestamps have millisecond precision.
        return new Date(new Date(tracked.logRedirectedAt).getTime() + 1);
    }

    /**
     * Records how far `streamedLog` gets with the log of the run on each `persistLogRedirects()` call. Call the
     * returned function once the redirect is stopped, to record it one last time. Lines redirected after the last
     * record are redirected again by a redirect that continues from it.
     */
    trackLogRedirect(runName: string, runId: string, streamedLog: LogRedirect['streamedLog']) {
        const logRedirect = { runName, runId, streamedLog };
        this.logRedirects.add(logRedirect);

        return async () => {
            this.logRedirects.delete(logRedirect);
            await this.saveLogRedirects([logRedirect]);
        };
    }

    /**
     * Records how far each log redirect in progress got, in a single write.
     */
    async persistLogRedirects() {
        await this.saveLogRedirects([...this.logRedirects]);
    }

    private async saveLogRedirects(logRedirects: LogRedirect[]) {
        const trackedRuns = await this.load();
        let changed = false;

        for (const { runName, runId, streamedLog } of logRedirects) {
            const tracked = trackedRuns[runName];
            const logRedirectedAt = streamedLog.lastRedirectedAt?.toISOString();
            if (tracked?.runId !== runId || !logRedirectedAt || tracked.logRedirectedAt === logRedirectedAt) continue;

            tracked.logRedirectedAt = logRedirectedAt;
            changed = true;
        }

        if (changed) await this.persist();
    }

    /**
     * Returns the tracked run and its history for `runName`, if there is one.
     */
    async get(runName: string) {
        const trackedRuns = await this.load();
        return trackedRuns[runName];
    }

    /**
     * Returns a `RunClient` for the current run under each name loaded so far. The client is the one the name was
     * last started or resumed with in this process, or `defaultClient` (e.g. for a run tracked before a migration).
     */
    getRunClients(defaultClient: ApifyClient): Record<string, RunClient> {
        return Object.fromEntries(
            Object.entries(this.trackedRuns).map(([runName, { runId }]) => [
                runName,
                (this.clients.get(runName) ?? defaultClient).run(runId),
            ]),
        );
    }

    /**
     * Gracefully aborts the current run under each name tracked with `abortWithParent`, and makes any later start with
     * `abortWithParent` throw. A start in flight is waited for, so the run it starts is aborted too. Resolves after
     * {@link ABORT_WITH_PARENT_TIMEOUT_MILLIS} at the latest, leaving the aborts still in progress to go on.
     */
    async abortRunsWithParent(defaultClient: ApifyClient) {
        this.isParentAborting = true;
        const trackedRuns = await this.load();
        const runNames = new Set([...Object.keys(trackedRuns), ...this.locks.keys()]);

        const aborts = Promise.all(
            [...runNames].map(async (runName) =>
                this.getLock(runName).runExclusive(async () => {
                    const tracked = await this.get(runName);
                    if (!tracked?.abortWithParent) return;

                    try {
                        const run = await (this.clients.get(runName) ?? defaultClient)
                            .run(tracked.runId)
                            .abort({ gracefully: true });
                        if (ABORTED_STATUSES.includes(run.status)) {
                            log.info(`Aborted child run "${runName}" with the parent`, { runId: run.id });
                        }
                    } catch (error) {
                        if (error instanceof NotFoundError) return;
                        log.exception(error as Error, `Failed to abort child run "${runName}"`, {
                            runId: tracked.runId,
                        });
                    }
                }),
            ),
        );

        // `Actor.exit()` waits for this listener without a timeout of its own.
        await addTimeoutToPromise(
            async () => aborts,
            ABORT_WITH_PARENT_TIMEOUT_MILLIS,
            `Aborting the child runs with the parent timed out after ${ABORT_WITH_PARENT_TIMEOUT_MILLIS / 1000}s`,
        ).catch((error) => log.warning(error.message));
    }

    private getLock(runName: string) {
        if (!this.locks.has(runName)) {
            this.locks.set(runName, new ReentrantAsyncLock());
        }
        return this.locks.get(runName)!;
    }

    private async persist() {
        const write = this.lastWrite.then(async () =>
            // An event listener runs outside the scope of the Actor's methods, where `KeyValueStore.open()` may
            // resolve to another store.
            withDirectStorageAccess(async () => this.store!.setValue(CHILD_RUNS_KVS_KEY, this.trackedRuns)),
        );
        this.lastWrite = write.catch(() => {});
        await write;
    }

    /**
     * Loads the tracked runs from the default key-value store, once.
     */
    async load() {
        this.loading ??= KeyValueStore.open()
            .then(async (defaultStore) => {
                this.store = defaultStore;
                return defaultStore.getValue(CHILD_RUNS_KVS_KEY);
            })
            .then((storedRuns) => {
                const parsed = trackedRunsSchema.safeParse(storedRuns ?? {});
                if (!parsed.success) {
                    throw new Error(
                        `The child runs stored under the "${CHILD_RUNS_KVS_KEY}" key in the default key-value store are malformed.`,
                        { cause: parsed.error },
                    );
                }
                this.trackedRuns = parsed.data as Record<string, TrackedChildRun>;
            })
            .catch((error) => {
                this.loading = undefined;
                throw error;
            });

        await this.loading;
        return this.trackedRuns;
    }
}

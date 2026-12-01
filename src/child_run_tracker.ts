import { createHash } from 'node:crypto';

import { KeyValueStore, withDirectStorageAccess } from '@crawlee/core';
import { sleep } from '@crawlee/utils';
import type { Run as ActorRun, RunClient } from 'apify-client';
import { NotFoundError } from 'apify-client';
import { z } from 'zod';

import log from '@apify/log';
import { addTimeoutToPromise } from '@apify/timeout';

import { ReentrantAsyncLock } from './utils.js';
import type { ApifyClient } from './index.js';

export interface TrackedChildRun {
    runId: string;
    status: ActorRun['status'];
    /** Identifies the Actor / task and input the run was started with. */
    checksum: string;
    /** Whether the run is aborted when this run is gracefully aborted. */
    abortWithParent: boolean;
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

const CHILD_RUNS_KVS_KEY = 'APIFY_ACTOR_CHILD_RUNS';

const trackedRunsSchema = z.record(
    z.string(),
    z.object({
        runId: z.string(),
        status: z.string(),
        checksum: z.string(),
        abortWithParent: z.boolean().default(false),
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

const ABORTED_STATUSES = ['ABORTING', 'ABORTED'];

/**
 * How long `abortRunsWithParent()` waits for the child runs to be aborted. The platform force-stops a gracefully aborted
 * run 30 seconds after the `aborting` event, which has to leave `Actor.exit()` time for the rest of its work.
 */
export const ABORT_WITH_PARENT_TIMEOUT_MILLIS = 10_000;

export class ChildRunTracker {
    private trackedRuns: Record<string, TrackedChildRun> = {};
    private loading?: Promise<void>;
    /** Client each name was last started or resumed with in this process, so a custom `token` is kept. */
    private clients = new Map<string, ApifyClient>();
    private lastWrite: Promise<void> = Promise.resolve();
    private locks = new Map<string, ReentrantAsyncLock>();
    /** Set once this run is being gracefully aborted, after which no run with `abortWithParent` is started. */
    private isParentAborting = false;

    /**
     * Returns the child run tracked under `runName` in whatever status it is in. Starts a new one using `start` and
     * tracks it under `runName` if there is none, or if the tracked one no longer exists. Throws if the run tracked under
     * `runName` was started for a different Actor / task or input. `abortWithParent` replaces the tracked value.
     */
    async startOrResumeChildRun(
        client: ApifyClient,
        runName: string,
        request: ChildRunRequest,
        abortWithParent: boolean,
        start: () => Promise<ActorRun>,
    ): Promise<{ run: ActorRun; resumed: boolean }> {
        return this.getLock(runName).runExclusive(async () => {
            if (abortWithParent && this.isParentAborting) {
                throw new Error(
                    `Child run "${runName}" with \`abortWithParent\` was not started, because this run is being aborted.`,
                );
            }

            const tracked = await this.get(runName);

            if (tracked && tracked.checksum !== checksumRequest(request)) {
                throw new Error(
                    `The run name "${runName}" was already used for a different Actor, task or input. Use a unique \`runName\` for each child run.`,
                );
            }

            const trackedRun = tracked ? await getTrackedRun(client.run(tracked.runId)) : undefined;

            if (trackedRun) {
                if (tracked!.abortWithParent !== abortWithParent) {
                    tracked!.abortWithParent = abortWithParent;
                    await this.persist();
                }
                await this.update(runName, trackedRun);
                this.clients.set(runName, client);
                return { run: trackedRun, resumed: true };
            }

            if (tracked) {
                log.warning(`Child run "${runName}" no longer exists, starting a new run in its place`, {
                    runId: tracked.runId,
                });
            }

            const run = await start();
            await this.track(runName, run, request, abortWithParent);
            this.clients.set(runName, client);
            return { run, resumed: false };
        });
    }

    /**
     * Tracks `run` as the run under `runName`, in place of any run tracked under it before.
     */
    async track(runName: string, run: ActorRun, request: ChildRunRequest, abortWithParent: boolean) {
        const trackedRuns = await this.load();

        trackedRuns[runName] = {
            runId: run.id,
            status: run.status,
            checksum: checksumRequest(request),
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
     * Returns the run tracked under `runName`, if there is one.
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
            withDirectStorageAccess(async () => {
                const defaultStore = await KeyValueStore.open();
                await defaultStore.setValue(CHILD_RUNS_KVS_KEY, this.trackedRuns);
            }),
        );
        this.lastWrite = write.catch(() => {});
        await write;
    }

    /**
     * Loads the tracked runs from the default key-value store, once.
     */
    async load() {
        this.loading ??= KeyValueStore.open()
            .then(async (defaultStore) => defaultStore.getValue(CHILD_RUNS_KVS_KEY))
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

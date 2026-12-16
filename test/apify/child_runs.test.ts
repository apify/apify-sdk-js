import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { setTimeout } from 'node:timers/promises';

import {
    bindMethodsToServiceLocator,
    EventType,
    KeyValueStore,
    MemoryStorageBackend,
    ServiceLocator,
} from '@crawlee/core';
import type { Actor, InitOptions, PlatformEventManager, StartOptions } from 'apify';
import { Configuration } from 'apify';
import type { ActorInput, Run as ActorRun } from 'apify-client';
import { ActorClient, ApifyApiError, ApifyClient, NotFoundError, RunClient, TaskClient } from 'apify-client';
import type { MockInstance } from 'vitest';
import { onTestFinished } from 'vitest';

import { ACTOR_ENV_VARS, ACTOR_EVENT_NAMES, ACTOR_PERMISSION_LEVEL, APIFY_ENV_VARS } from '@apify/consts';
import log from '@apify/log';

import {
    ABORT_WITH_PARENT_TIMEOUT_MILLIS,
    ChildRunTracker,
    EXCESSIVE_CHILD_RUNS_THRESHOLD,
    STARTS_IN_FLIGHT_TIMEOUT_MILLIS,
} from '../../src/child_run_tracker.js';
import { createIsolatedActor } from '../createIsolatedActor.js';

describe('child run tracking', () => {
    const actId = 'some-act-id';
    const taskId = 'some-task-id';
    const input = { foo: 'bar' };
    const startedRun = { id: 'child-run', status: 'RUNNING' } as ActorRun;
    const finishedRun = { ...startedRun, status: 'SUCCEEDED' } as ActorRun;
    const key = `run:${startedRun.id}`;
    const recorded = { runId: startedRun.id, status: 'RUNNING', abortWithParent: false };

    let storage: MemoryStorageBackend;
    let startSpy: MockInstance;
    let taskStartSpy: MockInstance;
    let getSpy: MockInstance;
    let waitForFinishSpy: MockInstance;
    let getStreamedLogSpy: MockInstance;

    const newActor = () => createIsolatedActor({ storageClient: storage }).actor;
    const newInitializedActor = async (options: InitOptions = {}) => {
        const { actor, events } = createIsolatedActor({ storageClient: storage });
        await actor.init({ gracefulShutdown: false, ...options });
        return { actor, events };
    };
    const getRegistry = async (actor: Actor) =>
        (await actor.openKeyValueStore()).getValue<{ runs: Record<string, any> }>('APIFY_ACTOR_CHILD_RUNS');
    const storeRegistry = async (registry: unknown) =>
        (await newActor().openKeyValueStore()).setValue('APIFY_ACTOR_CHILD_RUNS', registry);
    /** Starts a child run in an earlier process of the parent, e.g. before a migration. */
    const startInEarlierProcess = async (options: StartOptions = {}) =>
        (await newInitializedActor()).actor.start(actId, input, options);
    const startRuns = (...ids: string[]) => {
        for (const id of ids) startSpy.mockResolvedValueOnce({ ...startedRun, id });
    };
    /** Makes the next `ActorClient.start()` hang until `finishStart()` is called. */
    const holdStart = (run = startedRun) => {
        let finishStart!: () => void;
        const startCalled = new Promise<void>((resolve) => {
            startSpy.mockImplementationOnce(async () => {
                resolve();
                return new Promise((resolveStart) => {
                    finishStart = () => resolveStart(run);
                });
            });
        });
        return { startCalled, finishStart: () => finishStart() };
    };

    beforeEach(() => {
        storage = new MemoryStorageBackend();
        startSpy = vitest.spyOn(ActorClient.prototype, 'start').mockResolvedValue(startedRun);
        taskStartSpy = vitest.spyOn(TaskClient.prototype, 'start').mockResolvedValue(startedRun);
        getSpy = vitest.spyOn(RunClient.prototype, 'get').mockResolvedValue(startedRun);
        waitForFinishSpy = vitest.spyOn(RunClient.prototype, 'waitForFinish').mockResolvedValue(finishedRun);
        getStreamedLogSpy = vitest.spyOn(RunClient.prototype, 'getStreamedLog').mockResolvedValue(undefined);
    });

    describe('recording', () => {
        test.each(['start', 'startTask'] as const)('%s() records the run', async (method) => {
            const { actor } = await newInitializedActor();

            expect(await actor[method](actId, input)).toEqual(startedRun);

            expect(await getRegistry(actor)).toEqual({ runs: { [key]: recorded } });
        });

        test.each(['call', 'callTask'] as const)(
            '%s() records the run before waiting for it, and then its final status',
            async (method) => {
                const { actor } = await newInitializedActor();
                let recordedWhileWaiting: unknown;
                waitForFinishSpy.mockImplementation(async () => {
                    recordedWhileWaiting = (await getRegistry(actor))?.runs[key];
                    return finishedRun;
                });

                expect(await actor[method](actId, input, { waitSecs: 10 })).toEqual(finishedRun);

                expect(recordedWhileWaiting).toEqual(recorded);
                expect(waitForFinishSpy).toBeCalledWith({ waitSecs: 10, timeoutSecs: 'noTimeout' });
                expect(await getRegistry(actor)).toEqual({ runs: { [key]: { ...recorded, status: 'SUCCEEDED' } } });
            },
        );

        test('a child run started before init() is not recorded and does not open the storage', async () => {
            const openSpy = vitest.spyOn(KeyValueStore, 'open');
            const actor = newActor();

            expect(await actor.start(actId, input)).toEqual(startedRun);

            expect(openSpy).not.toBeCalled();
            await actor.init({ gracefulShutdown: false });
            expect(await getRegistry(actor)).toBeNull();
        });

        test('a failed write of the registry is logged, and the next write saves the run too', async () => {
            const exceptionSpy = vitest.spyOn(log, 'exception');
            const { actor } = await newInitializedActor();
            startRuns('first', 'second');
            vitest.spyOn(KeyValueStore.prototype, 'setValue').mockRejectedValueOnce(new Error('boom'));

            expect((await actor.start(actId, input)).id).toBe('first');
            expect(exceptionSpy).toBeCalledWith(expect.any(Error), 'Failed to write the child run registry');

            await actor.start(actId, input);
            expect(Object.keys((await getRegistry(actor))!.runs)).toEqual(['run:first', 'run:second']);
        });

        test('call() streams the log of the run and forwards the signal and request timeout like `ActorClient.call`', async () => {
            const { signal } = new AbortController();
            const streamedLog = { start: vitest.fn(), stop: vitest.fn().mockResolvedValue(undefined) };
            getStreamedLogSpy.mockResolvedValue(streamedLog as any);

            await newActor().call(actId, input, { signal, timeoutSecs: 30 });

            expect(startSpy).toBeCalledWith(input, expect.objectContaining({ signal, timeoutSecs: 30 }));
            expect(getStreamedLogSpy).toBeCalledWith({ toLog: undefined, signal });
            expect(waitForFinishSpy).toBeCalledWith({ timeoutSecs: 30, signal });
            expect(streamedLog.start).toBeCalledTimes(1);
            expect(streamedLog.stop).toBeCalledTimes(1);
        });

        test('call() stops the log stream when waiting for the run fails', async () => {
            const streamedLog = { start: vitest.fn(), stop: vitest.fn().mockResolvedValue(undefined) };
            getStreamedLogSpy.mockResolvedValue(streamedLog as any);
            waitForFinishSpy.mockRejectedValue(new Error('boom'));

            await expect(newActor().call(actId, input)).rejects.toThrow('boom');

            expect(streamedLog.stop).toBeCalledTimes(1);
        });

        test('callTask() streams the log of the run and forwards the signal and request timeout like `TaskClient.call`', async () => {
            const { signal } = new AbortController();

            await newActor().callTask(taskId, input, { signal, timeoutSecs: 30, log: null });

            expect(taskStartSpy).toBeCalledWith(input, expect.not.objectContaining({ log: null }));
            expect(taskStartSpy).toBeCalledWith(input, expect.objectContaining({ signal, timeoutSecs: 30 }));
            expect(getStreamedLogSpy).not.toBeCalled();
            expect(waitForFinishSpy).toBeCalledWith({ timeoutSecs: 30, signal });
        });

        test('call() waits for the run without its log when the log redirect cannot be set up', async () => {
            const warningSpy = vitest.spyOn(log, 'warning');
            getStreamedLogSpy.mockRejectedValue(new Error('boom'));

            expect(await newActor().call(actId, input)).toEqual(finishedRun);

            expect(warningSpy).toBeCalledWith(expect.stringContaining('without log redirection'));
        });

        test('init() throws when the recorded child runs are malformed', async () => {
            await storeRegistry({ runs: { [key]: { runId: 42 } } });

            await expect(newActor().init()).rejects.toThrow(/APIFY_ACTOR_CHILD_RUNS.*malformed/);
        });

        test('the records and members this SDK does not know are kept', async () => {
            const unknown = {
                runs: { 'other:x': { runId: 'other-run', status: 'RUNNING', abortWithParent: false, extra: 1 } },
                version: 2,
            };
            await storeRegistry(unknown);

            const { actor } = await newInitializedActor();
            await actor.start(actId, input);

            expect(await getRegistry(actor)).toEqual({ ...unknown, runs: { ...unknown.runs, [key]: recorded } });
            expect((await actor.childRuns()).map(({ id }) => id)).toEqual(['other-run', startedRun.id]);
        });
    });

    describe('log redirect', () => {
        const runName = 'scrape-eu';
        const nameKey = `name:${runName}`;
        const redirectedAt = '2024-08-08T12:13:00.123Z';
        const named = { ...recorded, checksum: expect.any(String) };
        const newStreamedLog = (lastRedirectedAt?: string) => ({
            start: vitest.fn(),
            stop: vitest.fn().mockResolvedValue(undefined),
            lastRedirectedAt: lastRedirectedAt ? new Date(lastRedirectedAt) : undefined,
        });
        /** Records a child run the way an earlier process of the parent, e.g. before a migration, would have. */
        const storeNamedRun = async (lastRedirectedLogAt?: string, method: 'start' | 'startTask' = 'start') => {
            await (await newInitializedActor()).actor[method](actId, input, { runName });
            if (!lastRedirectedLogAt) return;
            const registry = (await getRegistry(newActor()))!;
            registry.runs[nameKey].lastRedirectedLogAt = lastRedirectedLogAt;
            await storeRegistry(registry);
        };

        test.each(['call', 'callTask'] as const)(
            '%s() records the timestamp of the last redirected log message once the redirect ends',
            async (method) => {
                getStreamedLogSpy.mockResolvedValue(newStreamedLog(redirectedAt) as any);
                const { actor } = await newInitializedActor();

                await actor[method](actId, input, { runName });

                expect(getStreamedLogSpy).toBeCalledWith({ toLog: undefined, since: undefined, signal: undefined });
                expect(await getRegistry(actor)).toEqual({
                    runs: { [nameKey]: { ...named, status: 'SUCCEEDED', lastRedirectedLogAt: redirectedAt } },
                });
            },
        );

        test('call() without a run name records no timestamp, since no later call returns its run', async () => {
            getStreamedLogSpy.mockResolvedValue(newStreamedLog(redirectedAt) as any);
            const { actor, events } = await newInitializedActor();
            let listenersWhileWaiting: number | undefined;
            waitForFinishSpy.mockImplementation(async () => {
                listenersWhileWaiting = events.listenerCount(EventType.PERSIST_STATE);
                return finishedRun;
            });

            await actor.call(actId, input);

            expect(listenersWhileWaiting).toBe(0);
            expect(await getRegistry(actor)).toEqual({ runs: { [key]: { ...recorded, status: 'SUCCEEDED' } } });
        });

        test('call() records the timestamp of the last redirected log message at a `persistState` event', async () => {
            getStreamedLogSpy.mockResolvedValue(newStreamedLog(redirectedAt) as any);
            const { actor, events } = await newInitializedActor();
            let recordedWhileWaiting: unknown;
            waitForFinishSpy.mockImplementation(async () => {
                events.emit(EventType.PERSIST_STATE, { isMigrating: true });
                await events.waitForAllListenersToComplete();
                recordedWhileWaiting = (await getRegistry(actor))?.runs[nameKey];
                return finishedRun;
            });

            await actor.call(actId, input, { runName });

            expect(recordedWhileWaiting).toEqual({ ...named, lastRedirectedLogAt: redirectedAt });
            expect(events.listenerCount(EventType.PERSIST_STATE)).toBe(0);
        });

        test('call() records no timestamp when the log is not redirected', async () => {
            const { actor } = await newInitializedActor();

            await actor.call(actId, input, { runName, log: null });

            expect(await getRegistry(actor)).toEqual({ runs: { [nameKey]: { ...named, status: 'SUCCEEDED' } } });
        });

        test.each([
            ['call', 'start'],
            ['callTask', 'startTask'],
        ] as const)(
            '%s() continues the redirect of a recorded run 1 ms after the last redirected log message',
            async (method, startMethod) => {
                await storeNamedRun(redirectedAt, startMethod);
                const { actor } = await newInitializedActor();

                await actor[method](actId, input, { runName });

                expect(getStreamedLogSpy).toBeCalledWith({
                    toLog: undefined,
                    since: new Date('2024-08-08T12:13:00.124Z'),
                    signal: undefined,
                });
            },
        );

        test('call() redirects the whole log of a recorded run whose log was not redirected yet', async () => {
            await storeNamedRun();
            const { actor } = await newInitializedActor();

            await actor.call(actId, input, { runName });

            expect(getStreamedLogSpy).toBeCalledWith({ toLog: undefined, since: undefined, signal: undefined });
        });

        test('call() redirects the rest of the log of a recorded run that already finished, without waiting', async () => {
            await storeNamedRun(redirectedAt);
            const streamedLog = newStreamedLog('2024-08-08T12:13:05.000Z');
            getStreamedLogSpy.mockResolvedValue(streamedLog as any);
            getSpy.mockResolvedValue(finishedRun);
            const { actor } = await newInitializedActor();

            expect(await actor.call(actId, input, { runName })).toEqual(finishedRun);

            expect(getStreamedLogSpy.mock.calls[0][0].since).toEqual(new Date('2024-08-08T12:13:00.124Z'));
            expect(streamedLog.start).toBeCalledTimes(1);
            expect(streamedLog.stop).toBeCalledTimes(1);
            expect(waitForFinishSpy).not.toBeCalled();
            expect((await getRegistry(actor))!.runs[nameKey]).toMatchObject({
                status: 'SUCCEEDED',
                lastRedirectedLogAt: '2024-08-08T12:13:05.000Z',
            });
        });

        test.each([
            ['equal', redirectedAt],
            ['older', '2024-08-08T12:12:59.000Z'],
        ])('a timestamp %s to the recorded one is not recorded', async (_, lastRedirectedAt) => {
            await storeNamedRun(redirectedAt);
            getStreamedLogSpy.mockResolvedValue(newStreamedLog(lastRedirectedAt) as any);
            const { actor } = await newInitializedActor();

            await actor.call(actId, input, { runName });

            expect((await getRegistry(actor))!.runs[nameKey].lastRedirectedLogAt).toBe(redirectedAt);
        });

        test('a recorded run replaced by a new one starts without the timestamp of the old one', async () => {
            await storeNamedRun(redirectedAt);
            const { actor } = await newInitializedActor();
            getSpy.mockResolvedValue(undefined);
            startRuns('new-run');
            vitest.useFakeTimers();
            onTestFinished(() => {
                vitest.useRealTimers();
            });

            const call = actor.call(actId, input, { runName });
            await vitest.runAllTimersAsync();
            await call;

            expect(getStreamedLogSpy).toBeCalledWith({ toLog: undefined, since: undefined, signal: undefined });
            expect((await getRegistry(actor))!.runs[nameKey]).not.toHaveProperty('lastRedirectedLogAt');
        });

        test('call() records the timestamp when stopping the log stream fails', async () => {
            const streamedLog = newStreamedLog(redirectedAt);
            streamedLog.stop.mockRejectedValue(new Error('boom'));
            getStreamedLogSpy.mockResolvedValue(streamedLog as any);
            const { actor } = await newInitializedActor();

            await expect(actor.call(actId, input, { runName })).rejects.toThrow('boom');

            expect((await getRegistry(actor))!.runs[nameKey].lastRedirectedLogAt).toBe(redirectedAt);
        });

        test('concurrent calls with the same run name redirect the log of the run once', async () => {
            const streamedLog = newStreamedLog();
            getStreamedLogSpy.mockResolvedValue(streamedLog as any);
            const { actor } = await newInitializedActor();
            // The run finishes only once all the calls wait for it, so the first redirect is still active then.
            const allWaiting = Promise.withResolvers<void>();
            waitForFinishSpy.mockImplementation(async () => {
                if (waitForFinishSpy.mock.calls.length === 3) allWaiting.resolve();
                await allWaiting.promise;
                return finishedRun;
            });

            await Promise.all([1, 2, 3].map(async () => actor.call(actId, input, { runName })));
            expect(getStreamedLogSpy).toBeCalledTimes(1);

            // Once the redirect ended, a later call redirects the log again.
            await actor.call(actId, input, { runName });
            expect(getStreamedLogSpy).toBeCalledTimes(2);
        });

        test('concurrent calls for a recorded run that already finished redirect the rest of its log once', async () => {
            await storeNamedRun();
            getStreamedLogSpy.mockResolvedValue(newStreamedLog() as any);
            getSpy.mockResolvedValue(finishedRun);
            const { actor } = await newInitializedActor();

            const runs = await Promise.all([1, 2].map(async () => actor.call(actId, input, { runName })));

            expect(runs).toEqual([finishedRun, finishedRun]);
            expect(getStreamedLogSpy).toBeCalledTimes(1);
        });

        test('a call without a log does not keep a concurrent call from redirecting the log', async () => {
            getStreamedLogSpy.mockResolvedValue(newStreamedLog() as any);
            const { actor } = await newInitializedActor();

            const bothWaiting = Promise.withResolvers<void>();
            waitForFinishSpy.mockImplementation(async () => {
                if (waitForFinishSpy.mock.calls.length === 2) bothWaiting.resolve();
                await bothWaiting.promise;
                return finishedRun;
            });

            await Promise.all([
                actor.call(actId, input, { runName, log: null }),
                actor.call(actId, input, { runName }),
            ]);

            expect(getStreamedLogSpy).toBeCalledTimes(1);
        });

        test('call() with an implicit run name records the timestamp of the last redirected log message', async () => {
            getStreamedLogSpy.mockResolvedValue(newStreamedLog(redirectedAt) as any);
            const { actor } = createIsolatedActor({
                config: new Configuration({ autoMemoizeChildRuns: true }),
                storageClient: storage,
            });
            await actor.init({ gracefulShutdown: false });

            await actor.call(actId, input);

            const [[implicitKey, record]] = Object.entries((await getRegistry(actor))!.runs);
            expect(implicitKey).toMatch(/^implicit:/);
            expect(record.lastRedirectedLogAt).toBe(redirectedAt);
        });

        test('a `null` timestamp, as another SDK may store it, is the same as none', async () => {
            await storeNamedRun();
            const registry = (await getRegistry(newActor()))!;
            registry.runs[nameKey].lastRedirectedLogAt = null;
            await storeRegistry(registry);
            const { actor } = await newInitializedActor();

            await actor.call(actId, input, { runName });

            expect(getStreamedLogSpy).toBeCalledWith({ toLog: undefined, since: undefined, signal: undefined });
        });

        test('init() throws when the recorded timestamp is malformed', async () => {
            await storeRegistry({ runs: { [key]: { ...recorded, lastRedirectedLogAt: 'yesterday' } } });

            await expect(newActor().init()).rejects.toThrow(/APIFY_ACTOR_CHILD_RUNS.*malformed/);
        });
    });

    describe('childRuns()', () => {
        test('returns a client for each child run, in the order they were recorded', async () => {
            const { actor } = await newInitializedActor();
            startRuns('first');
            taskStartSpy.mockResolvedValueOnce({ ...startedRun, id: 'second' });
            await actor.start(actId, input);
            await actor.startTask(taskId, input, { abortWithParent: true });

            const childRuns = await actor.childRuns();

            expect(childRuns.map(({ id, abortWithParent }) => [id, abortWithParent])).toEqual([
                ['first', false],
                ['second', true],
            ]);
            expect(childRuns[0]).toBeInstanceOf(RunClient);
            expect(await childRuns[0].waitForFinish()).toEqual(finishedRun);
        });

        test('returns the child runs recorded before a migration', async () => {
            await startInEarlierProcess();

            const { actor } = await newInitializedActor();

            expect((await actor.childRuns()).map(({ id }) => id)).toEqual([startedRun.id]);
        });

        test('uses the token a run was started with in this process', async () => {
            startRuns('before-migration', 'custom-token');
            await startInEarlierProcess();

            const { actor } = await newInitializedActor();
            await actor.start(actId, input, { token: 'custom-token' });

            const [beforeMigration, customToken] = await actor.childRuns();
            expect(beforeMigration.apifyClient).toBe(actor.apifyClient);
            expect(customToken.apifyClient.token).toBe('custom-token');
        });

        test('warns when called before init()', async () => {
            const warningSpy = vitest.spyOn(log, 'warning');

            expect(await newActor().childRuns()).toEqual([]);
            expect(warningSpy).toHaveBeenCalledWith(expect.stringContaining('Actor.init()'));
        });
    });

    describe('abortWithParent', () => {
        let abortSpy: MockInstance;

        const abortParent = async (events: PlatformEventManager) => {
            events.emit(ACTOR_EVENT_NAMES.ABORTING);
            await events.waitForAllListenersToComplete();
        };
        const abortedRunIds = () => (abortSpy.mock.contexts as RunClient[]).map((runClient) => runClient.id);

        beforeEach(() => {
            abortSpy = vitest
                .spyOn(RunClient.prototype, 'abort')
                .mockResolvedValue({ ...startedRun, status: 'ABORTING' } as ActorRun);
        });

        test('aborting the parent gracefully aborts only the child runs started with `abortWithParent`', async () => {
            const { actor, events } = await newInitializedActor();
            startRuns('with');
            taskStartSpy.mockResolvedValueOnce({ ...startedRun, id: 'without' });
            await actor.start(actId, input, { abortWithParent: true });
            await actor.startTask(taskId, input);

            await abortParent(events);

            expect(abortSpy).toBeCalledTimes(1);
            expect(abortSpy).toBeCalledWith({ gracefully: true });
            expect(abortedRunIds()).toEqual(['with']);
            const { runs } = (await getRegistry(actor))!;
            expect([runs['run:with'].abortWithParent, runs['run:without'].abortWithParent]).toEqual([true, false]);
        });

        test('aborting the parent aborts a child run recorded before a migration', async () => {
            await startInEarlierProcess({ abortWithParent: true });

            const { events } = await newInitializedActor();
            await abortParent(events);

            expect(abortedRunIds()).toEqual([startedRun.id]);
        });

        test('aborting the parent aborts a recorded run of a kind this SDK does not know', async () => {
            await storeRegistry({
                runs: { 'other:x': { runId: 'other-run', status: 'RUNNING', abortWithParent: true } },
            });

            const { events } = await newInitializedActor();
            await abortParent(events);

            expect(abortedRunIds()).toEqual(['other-run']);
        });

        test('aborting the parent skips a child run whose recorded status is finished', async () => {
            const { actor, events } = await newInitializedActor();
            await actor.call(actId, input, { abortWithParent: true });

            await abortParent(events);

            expect(abortSpy).not.toBeCalled();
        });

        test.each([
            ['Actor.off()', (actor: Actor) => actor.off(ACTOR_EVENT_NAMES.ABORTING)],
            ['the event manager', (_: Actor, events: PlatformEventManager) => events.off(ACTOR_EVENT_NAMES.ABORTING)],
        ])(
            'removing all `aborting` listeners through %s keeps aborting the child runs started with `abortWithParent`',
            async (_, removeAll) => {
                const { actor, events } = await newInitializedActor();
                await actor.start(actId, input, { abortWithParent: true });
                const listener = vitest.fn();
                actor.on(ACTOR_EVENT_NAMES.ABORTING, listener);

                removeAll(actor, events);
                expect(events.listeners(ACTOR_EVENT_NAMES.ABORTING)).toEqual([]);
                await abortParent(events);

                expect(listener).not.toBeCalled();
                expect(abortedRunIds()).toEqual([startedRun.id]);
            },
        );

        test('a child run that fails to abort is logged and does not stop the others', async () => {
            const exceptionSpy = vitest.spyOn(log, 'exception');
            const warningSpy = vitest.spyOn(log, 'warning');
            const { actor, events } = await newInitializedActor();
            startRuns('broken', 'gone', 'healthy');
            for (let i = 0; i < 3; i++) await actor.start(actId, input, { abortWithParent: true });
            abortSpy.mockImplementation(async function (this: RunClient) {
                if (this.id === 'broken') throw new Error('boom');
                if (this.id === 'gone') throw new NotFoundError({ status: 404, data: {} } as any, 1);
                return { ...startedRun, id: this.id, status: 'ABORTING' };
            });

            await abortParent(events);

            expect(abortedRunIds().sort()).toEqual(['broken', 'gone', 'healthy']);
            expect(exceptionSpy).toBeCalledTimes(1);
            expect(exceptionSpy).toBeCalledWith(expect.any(Error), 'Failed to abort child run', { runId: 'broken' });
            expect(warningSpy).toBeCalledWith('Child run to abort with the parent was not found', { runId: 'gone' });
        });

        test('once the parent is aborting, a start with `abortWithParent` throws', async () => {
            const { actor, events } = await newInitializedActor();
            await abortParent(events);

            await expect(actor.start(actId, input, { abortWithParent: true })).rejects.toThrow(/being aborted/);
            expect(startSpy).not.toBeCalled();

            await actor.start(actId, input);
            expect(startSpy).toBeCalledTimes(1);
        });

        test('a child run whose start is in flight when the parent is aborted is aborted once started', async () => {
            const { actor, events } = await newInitializedActor();
            const { startCalled, finishStart } = holdStart();

            const started = actor.start(actId, input, { abortWithParent: true });
            await startCalled;
            events.emit(ACTOR_EVENT_NAMES.ABORTING);
            expect(abortSpy).not.toBeCalled();
            finishStart();
            await started;
            await events.waitForAllListenersToComplete();

            expect(abortedRunIds()).toEqual([startedRun.id]);
        });

        test('exit() waits for the child runs to be aborted', async () => {
            const { actor, events } = await newInitializedActor();
            await actor.start(actId, input, { abortWithParent: true });
            const order: string[] = [];
            abortSpy.mockImplementation(async () => {
                await setTimeout(50);
                order.push('aborted');
                return { ...startedRun, status: 'ABORTING' };
            });

            events.emit(ACTOR_EVENT_NAMES.ABORTING);
            await actor.exit({ exit: false });
            order.push('exited');

            expect(order).toEqual(['aborted', 'exited']);
        });

        test('an `aborting` event that arrives while exit() closes the events still aborts the child runs', async () => {
            const { actor, events } = await newInitializedActor();
            await actor.start(actId, input, { abortWithParent: true });
            // The final `persistState` is emitted while the events are closing.
            actor.on(ACTOR_EVENT_NAMES.PERSIST_STATE, () => events.emit(ACTOR_EVENT_NAMES.ABORTING));

            await actor.exit({ exit: false });

            expect(abortedRunIds()).toEqual([startedRun.id]);
        });

        test.each([
            ['exit()', async (actor: Actor) => actor.exit({ exit: false })],
            ['exit() with a non-zero exit code', async (actor: Actor) => actor.exit({ exit: false, exitCode: 2 })],
            ['fail()', async (actor: Actor) => actor.fail({ exit: false })],
        ])('%s aborts the child runs started with `abortWithParent`', async (_, exit) => {
            const { actor } = await newInitializedActor();
            await actor.start(actId, input, { abortWithParent: true });

            await exit(actor);

            expect(abortedRunIds()).toEqual([startedRun.id]);
        });

        test('after exit() that does not end the process, a child run with `abortWithParent` can start again and is aborted by the next exit', async () => {
            const { actor } = await newInitializedActor();
            startRuns('first', 'second');
            await actor.start(actId, input, { abortWithParent: true });
            await actor.exit({ exit: false });

            await actor.start(actId, input, { abortWithParent: true });
            await actor.exit({ exit: false });

            expect(abortedRunIds()).toContain('second');
        });

        test('a child run is aborted only once, when the parent is aborted and fails', async () => {
            const { actor, events } = await newInitializedActor();
            await actor.start(actId, input, { abortWithParent: true });

            await abortParent(events);
            await actor.fail({ exit: false });

            expect(abortSpy).toBeCalledTimes(1);
        });

        test('the child runs are waited for to be aborted for a limited time only', async () => {
            const warningSpy = vitest.spyOn(log, 'warning');
            const { actor, events } = await newInitializedActor();
            await actor.start(actId, input, { abortWithParent: true });
            abortSpy.mockReturnValue(new Promise(() => {}));

            vitest.useFakeTimers();
            onTestFinished(() => {
                vitest.useRealTimers();
            });
            events.emit(ACTOR_EVENT_NAMES.ABORTING);
            const completed = events.waitForAllListenersToComplete();
            await vitest.advanceTimersByTimeAsync(ABORT_WITH_PARENT_TIMEOUT_MILLIS);
            await completed;

            expect(warningSpy).toBeCalledWith('Aborting the child runs with the parent timed out after 10s');
        });

        test.each(['start', 'call', 'startTask', 'callTask'] as const)(
            '%s() with `abortWithParent` throws with a custom `token`',
            async (method) => {
                const { actor } = await newInitializedActor();

                await expect(
                    actor[method](actId, input, { token: 'custom-token', abortWithParent: true }),
                ).rejects.toThrow(/cannot be combined with `token`/);
                expect(startSpy).not.toBeCalled();
                expect(taskStartSpy).not.toBeCalled();
            },
        );

        test('a start with `abortWithParent` throws before init()', async () => {
            await expect(newActor().start(actId, input, { abortWithParent: true })).rejects.toThrow(
                /starts in `Actor.init\(\)`/,
            );
            expect(startSpy).not.toBeCalled();
        });
    });

    describe.each([
        ['reboot()', 'reboot' as const, async (actor: Actor) => actor.reboot({ customAfterSleepMillis: 0 })],
        [
            'metamorph()',
            'metamorph' as const,
            async (actor: Actor) => actor.metamorph('target-actor', undefined, { customAfterSleepMillis: 0 }),
        ],
    ])('%s', (_, clientMethod, restart) => {
        let restartSpy: MockInstance;

        beforeEach(() => {
            process.env[ACTOR_ENV_VARS.RUN_ID] = 'parent-run';
            restartSpy = vitest.spyOn(RunClient.prototype, clientMethod).mockResolvedValue(startedRun);
        });

        afterEach(() => {
            delete process.env[APIFY_ENV_VARS.IS_AT_HOME];
            delete process.env[ACTOR_ENV_VARS.RUN_ID];
        });

        /** Initializes the Actor locally, after which `reboot()` and `metamorph()` act as on the platform. */
        const newActorAtHome = async () => {
            const { actor } = await newInitializedActor();
            process.env[APIFY_ENV_VARS.IS_AT_HOME] = '1';
            return actor;
        };

        test('waits for a child run start in flight to be recorded', async () => {
            const actor = await newActorAtHome();
            const { startCalled, finishStart } = holdStart();
            let recordedOnRestart: unknown;
            restartSpy.mockImplementation(async () => {
                recordedOnRestart = (await getRegistry(actor))?.runs[key];
                return startedRun;
            });

            const started = actor.start(actId, input);
            await startCalled;
            const restarting = restart(actor);
            await setTimeout(10);
            expect(restartSpy).not.toBeCalled();
            finishStart();
            await Promise.all([started, restarting]);

            expect(recordedOnRestart).toEqual(recorded);
        });

        test('waits for a child run start in flight for a limited time only', async () => {
            const warningSpy = vitest.spyOn(log, 'warning');
            const actor = await newActorAtHome();
            const { startCalled } = holdStart();
            void actor.start(actId, input);
            await startCalled;

            vitest.useFakeTimers();
            onTestFinished(() => {
                vitest.useRealTimers();
            });
            const restarting = restart(actor);
            await vitest.advanceTimersByTimeAsync(STARTS_IN_FLIGHT_TIMEOUT_MILLIS);
            await restarting;

            expect(restartSpy).toBeCalledTimes(1);
            expect(warningSpy).toBeCalledWith('Waiting for the child runs being started timed out after 10s');
        });
    });

    describe('trackChildRuns: false', () => {
        test('the child runs are neither recorded nor read', async () => {
            await storeRegistry('malformed');
            const { actor } = await newInitializedActor({ trackChildRuns: false });

            expect(await actor.start(actId, input)).toEqual(startedRun);
            expect(await actor.call(actId, input)).toEqual(finishedRun);
            expect(await getRegistry(actor)).toBe('malformed');
        });

        test.each([
            ['`Actor.childRuns()`', async (actor: Actor) => actor.childRuns()],
            ['`abortWithParent`', async (actor: Actor) => actor.start(actId, input, { abortWithParent: true })],
            ['`runName`', async (actor: Actor) => actor.start(actId, input, { runName: 'scrape-eu' })],
        ])('%s throws', async (feature, use) => {
            const { actor } = await newInitializedActor({ trackChildRuns: false });

            await expect(use(actor)).rejects.toThrow(`${feature} requires child run tracking`);
            expect(startSpy).not.toBeCalled();
        });

        test('`maxConcurrentChildRuns` throws', async () => {
            const actor = newActor();
            await expect(actor.init({ trackChildRuns: false, maxConcurrentChildRuns: 1 })).rejects.toThrow(
                '`maxConcurrentChildRuns` requires child run tracking',
            );
            expect(actor.initialized).toBe(false);
        });
    });

    describe('excessive child run warning', () => {
        const storeRuns = async (count: number) =>
            storeRegistry({
                runs: Object.fromEntries(
                    Array.from({ length: count }, (__, i) => [
                        `run:${i}`,
                        { runId: `${i}`, status: 'SUCCEEDED', abortWithParent: false },
                    ]),
                ),
            });
        const excessiveWarnings = (warningSpy: MockInstance) =>
            warningSpy.mock.calls.filter(([message]) => String(message).startsWith('Too many child runs'));

        test('is logged once, when the child runs first exceed the threshold', async () => {
            const warningSpy = vitest.spyOn(log, 'warning');
            await storeRuns(EXCESSIVE_CHILD_RUNS_THRESHOLD);
            const { actor } = await newInitializedActor();
            expect(excessiveWarnings(warningSpy)).toEqual([]);

            startRuns('first', 'second');
            await actor.start(actId, input);
            await actor.start(actId, input);

            expect(excessiveWarnings(warningSpy)).toEqual([
                [
                    expect.stringMatching(
                        /^Too many child runs \(51\).*trackChildRuns: false.*disableExcessiveChildRunWarning/,
                    ),
                ],
            ]);
        });

        test('is logged when the recorded child runs already exceed the threshold', async () => {
            const warningSpy = vitest.spyOn(log, 'warning');
            await storeRuns(EXCESSIVE_CHILD_RUNS_THRESHOLD + 1);

            await newInitializedActor();

            expect(excessiveWarnings(warningSpy)).toHaveLength(1);
        });

        test('is muted by `disableExcessiveChildRunWarning`', async () => {
            const warningSpy = vitest.spyOn(log, 'warning');
            await storeRuns(EXCESSIVE_CHILD_RUNS_THRESHOLD + 1);

            const { actor } = await newInitializedActor({ disableExcessiveChildRunWarning: true });
            await actor.start(actId, input);

            expect(excessiveWarnings(warningSpy)).toEqual([]);
        });
    });

    describe('maxConcurrentChildRuns', () => {
        const newLimitedActor = async (maxConcurrentChildRuns: number) => {
            const { actor, events } = await newInitializedActor({ maxConcurrentChildRuns });
            vitest.useFakeTimers({ toFake: ['setTimeout', 'Date'] });
            onTestFinished(() => {
                vitest.useRealTimers();
            });
            return { actor, events };
        };
        const finish = (...ids: string[]) =>
            getSpy.mockImplementation(async function (this: RunClient) {
                return { ...startedRun, id: this.id, status: ids.includes(this.id!) ? 'SUCCEEDED' : 'RUNNING' };
            });

        test.each([0, -1, 1.5])('init() throws for %s', async (maxConcurrentChildRuns) => {
            const actor = newActor();
            await expect(actor.init({ maxConcurrentChildRuns })).rejects.toThrow(/positive integer/);
            expect(actor.initialized).toBe(false);
        });

        test('a start waits until an active child run finishes', async () => {
            const { actor } = await newLimitedActor(1);
            startRuns('a', 'b');
            finish();
            await actor.start(actId, input);

            const second = actor.start(actId, input);
            await vitest.advanceTimersByTimeAsync(5_000);
            expect(startSpy).toBeCalledTimes(1);
            // The recorded status of `a` is fetched again once it is older than 10 seconds.
            expect(getSpy).not.toBeCalled();

            finish('a');
            await vitest.advanceTimersByTimeAsync(6_000);
            expect((await second).id).toBe('b');
        });

        test('a start in flight counts against the limit', async () => {
            const { actor } = await newLimitedActor(1);
            const { finishStart } = holdStart({ ...startedRun, id: 'a' });
            startRuns('b');
            finish();

            const first = actor.start(actId, input);
            const second = actor.start(actId, input);
            await vitest.advanceTimersByTimeAsync(1_000);
            expect(startSpy).toBeCalledTimes(1);

            finishStart();
            await first;
            finish('a');
            await vitest.advanceTimersByTimeAsync(11_000);
            expect((await second).id).toBe('b');
        });

        test('a run whose record is being written counts once', async () => {
            const { actor } = await newInitializedActor({ maxConcurrentChildRuns: 2 });
            startRuns('a', 'b');
            let finishWrite!: () => void;
            const writeStarted = new Promise<void>((resolve) => {
                vitest.spyOn(KeyValueStore.prototype, 'setValue').mockImplementationOnce(async () => {
                    resolve();
                    return new Promise<void>((resolveWrite) => {
                        finishWrite = resolveWrite;
                    });
                });
            });

            const first = actor.start(actId, input);
            await writeStarted;
            const second = actor.start(actId, input);

            await vitest.waitFor(() => expect(startSpy).toBeCalledTimes(2));
            finishWrite();
            expect((await Promise.all([first, second])).map(({ id }) => id)).toEqual(['a', 'b']);
        });

        test('waiting starts are admitted in the order in which they arrived', async () => {
            const { actor } = await newLimitedActor(1);
            startRuns('a', 'b', 'c');
            finish();
            await actor.start(actId, input);

            const order: string[] = [];
            const second = actor.start(actId, input).then(({ id }) => order.push(id));
            const third = actor.start(actId, input).then(({ id }) => order.push(id));
            finish('a');
            await vitest.advanceTimersByTimeAsync(11_000);
            finish('a', 'b');
            await vitest.advanceTimersByTimeAsync(11_000);
            await Promise.all([second, third]);

            expect(order).toEqual(['b', 'c']);
        });

        test('the statuses recorded by an earlier process are fetched before they are counted', async () => {
            await storeRegistry({ runs: { 'run:a': { runId: 'a', status: 'RUNNING', abortWithParent: false } } });
            const { actor } = await newLimitedActor(1);
            startRuns('b');
            finish('a');

            expect((await actor.start(actId, input)).id).toBe('b');
            expect((await getRegistry(actor))!.runs['run:a'].status).toBe('SUCCEEDED');
        });

        test('a run whose status fails to refresh counts as active', async () => {
            await storeRegistry({ runs: { 'run:a': { runId: 'a', status: 'RUNNING', abortWithParent: false } } });
            const warningSpy = vitest.spyOn(log, 'warning');
            const { actor } = await newLimitedActor(1);
            getSpy.mockRejectedValue(new Error('boom'));

            const second = actor.start(actId, input);
            await vitest.advanceTimersByTimeAsync(1_000);

            expect(startSpy).not.toBeCalled();
            expect(warningSpy).toBeCalledWith(expect.stringContaining('counting it as active'), expect.anything());
            finish('a');
            await vitest.advanceTimersByTimeAsync(11_000);
            await second;
        });

        test('a run that the client is not allowed to read does not count', async () => {
            await storeRegistry({ runs: { 'run:a': { runId: 'a', status: 'RUNNING', abortWithParent: false } } });
            const { actor } = await newLimitedActor(1);
            getSpy.mockRejectedValue(new ApifyApiError({ status: 401, data: {} } as any, 1));

            await actor.start(actId, input);

            expect(startSpy).toBeCalledTimes(1);
        });

        test('a waiting start throws once the parent is being aborted', async () => {
            const { actor, events } = await newLimitedActor(1);
            finish();
            await actor.start(actId, input);

            const rejected = expect(actor.start(actId, input)).rejects.toThrow(/being aborted/);
            events.emit(ACTOR_EVENT_NAMES.ABORTING);
            await vitest.advanceTimersByTimeAsync(1_000);
            await rejected;
            expect(startSpy).toBeCalledTimes(1);
        });
    });

    describe('runName', () => {
        const runName = 'scrape-eu';
        const nameKey = `name:${runName}`;
        const getNamedRecord = async (actor: Actor) => (await getRegistry(actor))!.runs[nameKey];

        beforeEach(() => {
            getSpy.mockImplementation(async function (this: RunClient) {
                return { ...startedRun, id: this.id! };
            });
        });

        test('calls with the same run name resolve to one run, and calls without one start new runs', async () => {
            const { actor } = await newInitializedActor();
            startRuns('a', 'b', 'c');

            expect((await actor.start(actId, input)).id).toBe('a');
            expect((await actor.start(actId, input)).id).toBe('b');
            expect((await actor.start(actId, input, { runName })).id).toBe('c');
            expect((await actor.start(actId, input, { runName })).id).toBe('c');

            expect(startSpy).toBeCalledTimes(3);
        });

        test.each(['start', 'startTask'] as const)('%s() records the run under its run name', async (method) => {
            const { actor } = await newInitializedActor();

            await actor[method](actId, input, { runName });

            expect(await getRegistry(actor)).toEqual({
                runs: { [nameKey]: { ...recorded, checksum: expect.stringMatching(/^[0-9a-f]{64}$/) } },
            });
        });

        test('the checksum is the SHA-256 digest of the canonical JSON of the Actor, input and run options', async () => {
            const { actor } = await newInitializedActor();

            await actor.start(actId, { b: [1, 'x'], a: { d: new Date(0), c: null } }, { runName, build: 'beta' });

            const canonical =
                '{"id":"some-act-id","input":{"a":{"c":null,"d":"1970-01-01T00:00:00.000Z"},"b":[1,"x"]},' +
                '"options":{"build":"beta"},"type":"actor"}';
            expect((await getNamedRecord(actor)).checksum).toBe(createHash('sha256').update(canonical).digest('hex'));
        });

        test('a call resolves to the run recorded by an earlier process, in its current status', async () => {
            await startInEarlierProcess({ runName });
            const { actor } = await newInitializedActor();
            getSpy.mockResolvedValue(finishedRun);

            expect(await actor.start(actId, input, { runName })).toEqual(finishedRun);

            expect(startSpy).toBeCalledTimes(1);
            expect((await getNamedRecord(actor)).status).toBe('SUCCEEDED');
        });

        test.each([
            ['call', 'start', () => startSpy],
            ['callTask', 'startTask', () => taskStartSpy],
        ] as const)('%s() waits for the recorded run and streams its log', async (method, startMethod, spy) => {
            const { actor } = await newInitializedActor();
            await actor[startMethod](actId, input, { runName });

            expect(await actor[method](actId, input, { runName, waitSecs: 10 })).toEqual(finishedRun);

            expect(spy()).toBeCalledTimes(1);
            expect(getStreamedLogSpy).toBeCalledTimes(1);
            expect(waitForFinishSpy).toBeCalledWith({ waitSecs: 10, timeoutSecs: 'noTimeout' });
            expect((await getNamedRecord(actor)).status).toBe('SUCCEEDED');
        });

        test.each([
            ['Actor', async (actor: Actor) => actor.start('other-act-id', input, { runName })],
            ['task', async (actor: Actor) => actor.startTask(actId, input, { runName })],
            ['input', async (actor: Actor) => actor.start(actId, { foo: 'baz' }, { runName })],
            ['build', async (actor: Actor) => actor.start(actId, input, { runName, build: 'beta' })],
            [
                'forcePermissionLevel',
                async (actor: Actor) =>
                    actor.start(actId, input, {
                        runName,
                        forcePermissionLevel: ACTOR_PERMISSION_LEVEL.FULL_PERMISSIONS,
                    }),
            ],
            [
                'webhooks',
                async (actor: Actor) =>
                    actor.start(actId, input, {
                        runName,
                        webhooks: [{ eventTypes: ['ACTOR.RUN.SUCCEEDED'], requestUrl: 'https://example.com' }],
                    }),
            ],
        ])('a call with the run name of a run with a different %s throws, and nothing starts', async (_, use) => {
            const { actor } = await newInitializedActor();
            await actor.start(actId, input, { runName });

            await expect(use(actor)).rejects.toThrow(`The run name "${runName}" was already used`);
            expect(startSpy).toBeCalledTimes(1);
            expect(taskStartSpy).not.toBeCalled();
        });

        test('the run options that only change the resources of the run are not checked', async () => {
            const { actor } = await newInitializedActor();
            await actor.start(actId, input, { runName, memory: 1024, timeout: 60, maxTotalChargeUsd: 1 });

            await actor.call(actId, input, { runName, memory: 2048, restartOnError: true, waitSecs: 1 });

            expect(startSpy).toBeCalledTimes(1);
        });

        test('an empty list of webhooks and the `null` fields of a webhook are not checked', async () => {
            const { actor } = await newInitializedActor();
            await actor.start(actId, input, { runName, webhooks: [] });
            await actor.start(actId, input, { runName });

            const webhook = { eventTypes: ['ACTOR.RUN.SUCCEEDED' as const], requestUrl: 'https://example.com' };
            await actor.start(actId, input, { runName: 'with-webhook', webhooks: [webhook] });
            await actor.start(actId, input, {
                runName: 'with-webhook',
                webhooks: [{ ...webhook, payloadTemplate: null as unknown as string }],
            });

            expect(startSpy).toBeCalledTimes(2);
        });

        test.each<[string, ActorInput]>([
            ['binary', Buffer.from('{"q":1}')],
            ['string', '{"q":1}' as unknown as ActorInput],
        ])('a %s input with a JSON content type is checked as the JSON it holds', async (_, jsonInput) => {
            const { actor } = await newInitializedActor();
            await actor.start(actId, { q: 1 }, { runName });

            await actor.start(actId, jsonInput, { runName, contentType: 'application/json; charset=utf-8' });
            await expect(
                actor.start(actId, Buffer.from('{"q":2}'), { runName, contentType: 'application/json' }),
            ).rejects.toThrow(`The run name "${runName}" was already used`);

            expect(startSpy).toBeCalledTimes(1);
        });

        test('a `null` input is not checked, like no input', async () => {
            const warningSpy = vitest.spyOn(log, 'warning');
            const { actor } = await newInitializedActor();
            await actor.start(actId, undefined, { runName });

            await actor.start(actId, null as unknown as ActorInput, { runName });

            expect(startSpy).toBeCalledTimes(1);
            expect(warningSpy).not.toBeCalled();
        });

        test('functions in the input are checked by their source', async () => {
            const { actor } = await newInitializedActor();
            await actor.start(actId, { pageFunction: () => 'a' }, { runName });

            expect((await actor.start(actId, { pageFunction: () => 'a' }, { runName })).id).toBe(startedRun.id);
            await expect(actor.start(actId, { pageFunction: () => 'b' }, { runName })).rejects.toThrow(
                `The run name "${runName}" was already used`,
            );
            expect(startSpy).toBeCalledTimes(1);
        });

        test.each<[string, (content: string) => ActorInput, string?]>([
            ['binary data', (content) => Buffer.from(content), 'text/plain'],
            ['binary data without a content type', (content) => Buffer.from(JSON.stringify({ content }))],
            ['binary data that is not valid JSON', (content) => Buffer.from(content), 'application/json'],
            // Not an `ActorInput`, but `apify-client` sends a stream as it is.
            ['a stream', (content) => Readable.from([content]) as unknown as ActorInput],
        ])('an input that is %s is not checked, and a warning says so', async (_, toInput, contentType) => {
            const warningSpy = vitest.spyOn(log, 'warning');
            const { actor } = await newInitializedActor();
            await actor.start(actId, toInput('a'), { runName, contentType });

            await actor.start(actId, toInput('b'), { runName, contentType });

            expect(startSpy).toBeCalledTimes(1);
            expect(warningSpy).toBeCalledWith(
                `The input of child run "${runName}" is not JSON, so it could not be checked against the recorded run.`,
            );
        });

        test('a recorded run that is not found for about 3 seconds is replaced by a new one', async () => {
            const warningSpy = vitest.spyOn(log, 'warning');
            await startInEarlierProcess({ runName });
            const { actor } = await newInitializedActor();
            getSpy.mockResolvedValue(undefined);
            startRuns('new');
            vitest.useFakeTimers({ toFake: ['setTimeout'] });
            onTestFinished(() => {
                vitest.useRealTimers();
            });

            const started = actor.start(actId, input, { runName });
            await vitest.advanceTimersByTimeAsync(2_500);
            expect(startSpy).toBeCalledTimes(1);
            await vitest.advanceTimersByTimeAsync(1_000);

            expect((await started).id).toBe('new');
            expect(warningSpy).toBeCalledWith(expect.stringContaining('was not found'), { runId: startedRun.id });
            expect(await getRegistry(actor)).toEqual({
                runs: { [nameKey]: { ...recorded, runId: 'new', checksum: expect.any(String) } },
            });
        });

        test('a call stops looking for a recorded run that is not found once its signal is aborted', async () => {
            await startInEarlierProcess({ runName });
            const { actor } = await newInitializedActor();
            getSpy.mockResolvedValue(undefined);
            vitest.useFakeTimers({ toFake: ['setTimeout'] });
            onTestFinished(() => {
                vitest.useRealTimers();
            });
            const controller = new AbortController();

            const started = actor.start(actId, input, { runName, signal: controller.signal });
            const rejected = expect(started).rejects.toThrow('stopped');
            await vitest.advanceTimersByTimeAsync(500);
            controller.abort(new Error('stopped'));

            await rejected;
            expect(startSpy).toBeCalledTimes(1);
        });

        test('a recorded run that is found again within 3 seconds is resolved', async () => {
            await startInEarlierProcess({ runName });
            const { actor } = await newInitializedActor();
            getSpy.mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined);

            expect((await actor.start(actId, input, { runName })).id).toBe(startedRun.id);
            expect(startSpy).toBeCalledTimes(1);
        });

        test('concurrent calls with the same run name start one run', async () => {
            const { actor } = await newInitializedActor();
            const { startCalled, finishStart } = holdStart();

            const calls = [actor.start(actId, input, { runName }), actor.call(actId, input, { runName })];
            await startCalled;
            finishStart();

            expect((await Promise.all(calls)).map(({ id }) => id)).toEqual([startedRun.id, startedRun.id]);
            expect(startSpy).toBeCalledTimes(1);
        });

        test('once the parent is aborting, a call with `abortWithParent` that marks an active recorded run throws', async () => {
            const { actor, events } = await newInitializedActor();
            await actor.start(actId, input, { runName });
            events.emit(ACTOR_EVENT_NAMES.ABORTING);
            await events.waitForAllListenersToComplete();

            await expect(actor.start(actId, input, { runName, abortWithParent: true })).rejects.toThrow(
                /being aborted/,
            );
            expect((await getNamedRecord(actor)).abortWithParent).toBe(false);
            expect((await actor.start(actId, input, { runName })).id).toBe(startedRun.id);
            getSpy.mockResolvedValue(finishedRun);
            expect(await actor.start(actId, input, { runName, abortWithParent: true })).toEqual(finishedRun);
        });

        test('the lock of a run name is dropped once no call holds it or waits for it', async () => {
            const client = new ApifyClient();
            const tracker = new ChildRunTracker(client);
            bindMethodsToServiceLocator(new ServiceLocator(new Configuration(), storage), tracker);
            tracker.configure({});
            const request = { type: 'actor', id: actId, input, options: {} } as const;
            const startChildRun = async () =>
                tracker.startChildRun(client, { runName, request }, async () => startedRun);

            await Promise.all([startChildRun(), startChildRun()]);

            expect(tracker['nameLocks'].size).toBe(0);
        });

        test('`abortWithParent` overwrites the recorded value of a resolved run, and keeps it when left out', async () => {
            const { actor } = await newInitializedActor();
            const recordedAbortWithParent = async (abortWithParent?: boolean) => {
                await actor.start(actId, input, { runName, abortWithParent });
                return (await getNamedRecord(actor)).abortWithParent;
            };

            expect(await recordedAbortWithParent()).toBe(false);
            expect(await recordedAbortWithParent(true)).toBe(true);
            expect(await recordedAbortWithParent()).toBe(true);
            expect(await recordedAbortWithParent(false)).toBe(false);
        });

        test('a call that resolves to a recorded run does not wait for a concurrency slot', async () => {
            const { actor } = await newInitializedActor({ maxConcurrentChildRuns: 1 });
            await actor.start(actId, input, { runName });

            expect((await actor.start(actId, input, { runName })).id).toBe(startedRun.id);
            expect(startSpy).toBeCalledTimes(1);
        });

        test('childRuns() lists a run with the client of the last call that returned it', async () => {
            const { actor } = await newInitializedActor();
            await actor.start(actId, input, { runName });

            await actor.start(actId, input, { runName, token: 'custom-token' });
            expect((await actor.childRuns())[0].apifyClient.token).toBe('custom-token');

            await actor.start(actId, input, { runName });
            expect((await actor.childRuns())[0].apifyClient).toBe(actor.apifyClient);
        });

        test('childRuns() returns the run name of each run', async () => {
            const { actor } = await newInitializedActor();
            startRuns('named', 'unnamed');
            await actor.start(actId, input, { runName });
            await actor.start(actId, input);

            expect((await actor.childRuns()).map((c) => [c.id, c.runName])).toEqual([
                ['named', runName],
                ['unnamed', undefined],
            ]);
        });

        test.each(['', 'scrape.eu', 'scrape eu', 'scrape/eu', 'scrape:eu', 'scrape-éu', 'a'.repeat(64)])(
            'the run name %j throws',
            async (invalidName) => {
                const { actor } = await newInitializedActor();

                await expect(actor.start(actId, input, { runName: invalidName })).rejects.toThrow(
                    '`runName` must have 1 to 63 letters',
                );
                expect(startSpy).not.toBeCalled();
            },
        );

        test('a `null` run name is the same as none', async () => {
            const { actor } = await newInitializedActor();
            startRuns('a', 'b');

            await actor.start(actId, input, { runName: null as unknown as string });
            await actor.start(actId, input, { runName: null as unknown as string });

            expect(Object.keys((await getRegistry(actor))!.runs)).toEqual(['run:a', 'run:b']);
        });

        test('a call with a run name throws before init()', async () => {
            await expect(newActor().start(actId, input, { runName })).rejects.toThrow(/starts in `Actor.init\(\)`/);
            expect(startSpy).not.toBeCalled();
        });
    });

    describe('autoMemoizeChildRuns', () => {
        const newMemoizingActor = async (options: InitOptions = {}) => {
            const config = new Configuration({ autoMemoizeChildRuns: true });
            const { actor } = createIsolatedActor({ config, storageClient: storage });
            await actor.init({ gracefulShutdown: false, ...options });
            return actor;
        };

        beforeEach(() => {
            getSpy.mockImplementation(async function (this: RunClient) {
                return { ...startedRun, id: this.id! };
            });
        });

        test('identical calls resolve to one run, and calls with a run name or a different input start new runs', async () => {
            const actor = await newMemoizingActor();
            startRuns('a', 'b', 'c');

            expect((await actor.start(actId, input)).id).toBe('a');
            expect((await actor.start(actId, input)).id).toBe('a');
            expect((await actor.start(actId, input, { runName: 'second' })).id).toBe('b');
            expect((await actor.start(actId, { foo: 'baz' })).id).toBe('c');

            expect(startSpy).toBeCalledTimes(3);
        });

        test('the run is recorded under the first 63 characters of its checksum', async () => {
            const actor = await newMemoizingActor();

            await actor.start(actId, input);

            const checksum = createHash('sha256')
                .update('{"id":"some-act-id","input":{"foo":"bar"},"type":"actor"}')
                .digest('hex');
            expect(await getRegistry(actor)).toEqual({
                runs: { [`implicit:${checksum.slice(0, 63)}`]: { ...recorded, checksum } },
            });
        });

        test('a call resolves to the run recorded by an earlier process', async () => {
            await (await newMemoizingActor()).start(actId, input);
            const actor = await newMemoizingActor();

            expect((await actor.start(actId, input)).id).toBe(startedRun.id);
            expect(startSpy).toBeCalledTimes(1);
        });

        test('is turned on by the `APIFY_AUTO_MEMOIZE_CHILD_RUNS` environment variable', async () => {
            vitest.stubEnv('APIFY_AUTO_MEMOIZE_CHILD_RUNS', 'true');
            onTestFinished(() => {
                vitest.unstubAllEnvs();
            });
            const { actor } = await newInitializedActor();

            await actor.start(actId, input);
            await actor.start(actId, input);

            expect(startSpy).toBeCalledTimes(1);
        });

        test('childRuns() does not return the implicit run name', async () => {
            const actor = await newMemoizingActor();
            await actor.start(actId, input);

            expect((await actor.childRuns()).map((c) => c.runName)).toEqual([undefined]);
        });

        test.each([
            ['a stream', Readable.from(['{}']), undefined],
            ['a string without a JSON content type', '{}', undefined],
            ['a non-JSON content type', Buffer.from('foo'), 'text/plain'],
        ])('an input that is %s throws, and nothing starts', async (_, nonJsonInput, contentType) => {
            const actor = await newMemoizingActor();

            await expect(actor.start(actId, nonJsonInput as ActorInput, { contentType })).rejects.toThrow(
                new TypeError(
                    'An implicit run name needs a JSON input. Pass a `runName`, or turn `autoMemoizeChildRuns` off.',
                ),
            );
            expect(startSpy).not.toBeCalled();
        });

        test('init() throws with `trackChildRuns: false`', async () => {
            const config = new Configuration({ autoMemoizeChildRuns: true });
            const { actor } = createIsolatedActor({ config, storageClient: storage });

            await expect(actor.init({ trackChildRuns: false })).rejects.toThrow(
                '`autoMemoizeChildRuns` requires child run tracking',
            );
            expect(actor.initialized).toBe(false);
        });
    });
});

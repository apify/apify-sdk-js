import { setTimeout } from 'node:timers/promises';

import { MemoryStorageBackend } from '@crawlee/core';
import { sleep } from '@crawlee/utils';
import type { Actor, PlatformEventManager } from 'apify';
import type { Run as ActorRun } from 'apify-client';
import { ActorClient, NotFoundError, RunClient, TaskClient } from 'apify-client';
import type { MockInstance } from 'vitest';
import { onTestFinished } from 'vitest';

import { ACTOR_ENV_VARS, ACTOR_EVENT_NAMES, APIFY_ENV_VARS } from '@apify/consts';
import log from '@apify/log';

import {
    ABORT_WITH_PARENT_TIMEOUT_MILLIS,
    EXCESSIVE_CHILD_RUNS_THRESHOLD,
    STARTS_IN_FLIGHT_TIMEOUT_MILLIS,
} from '../../src/child_run_tracker.js';
import { createIsolatedActor } from '../createIsolatedActor.js';

// Skips the delays between the lookups of a tracked run that the API reports as missing.
vitest.mock('@crawlee/utils', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    sleep: vitest.fn(async () => {}),
}));

const globalOptions = {
    token: 'some-token',
    actId: 'some-act-id',
    defaultKeyValueStoreId: 'some-store-id',
    input: { foo: 'bar' },
    contentType: 'application/json',
    outputKey: 'OUTPUT',
    outputValue: 'some-output',
    build: 'xxx',
    taskId: 'some-task-id',
    runId: 'some-run-id',
    targetActorId: 'some-target-actor-id',
};

describe('child run tracking with `runName`', () => {
    const { input, actId, taskId } = globalOptions;
    const runName = 'child';
    const key = `name:${runName}`;
    const startedRun = { id: 'child-run', status: 'RUNNING' } as ActorRun;
    const finishedRun = { ...startedRun, status: 'SUCCEEDED' } as ActorRun;
    const stored = { runId: startedRun.id, status: 'RUNNING', checksum: expect.any(String), abortWithParent: false };

    let storage: MemoryStorageBackend;
    let startSpy: MockInstance;
    let taskStartSpy: MockInstance;
    let getSpy: MockInstance;
    let waitForFinishSpy: MockInstance;
    let getStreamedLogSpy: MockInstance;

    const getRegistry = async (actor: Actor) =>
        (await actor.openKeyValueStore()).getValue<{ runs: Record<string, any> }>('SDK_CHILD_RUNS');
    const newActor = () => createIsolatedActor({ storageClient: storage }).actor;

    beforeEach(() => {
        storage = new MemoryStorageBackend();
        startSpy = vitest.spyOn(ActorClient.prototype, 'start').mockResolvedValue(startedRun);
        taskStartSpy = vitest.spyOn(TaskClient.prototype, 'start').mockResolvedValue(startedRun);
        getSpy = vitest.spyOn(RunClient.prototype, 'get').mockResolvedValue(startedRun);
        waitForFinishSpy = vitest.spyOn(RunClient.prototype, 'waitForFinish').mockResolvedValue(finishedRun);
        getStreamedLogSpy = vitest.spyOn(RunClient.prototype, 'getStreamedLog').mockResolvedValue(undefined);
    });

    test.each(['start', 'startTask'] as const)(
        '%s() without a run name records the run under its ID',
        async (method) => {
            const actor = newActor();

            const run = await actor[method](actId, input);

            expect(run).toEqual(startedRun);
            expect(await getRegistry(actor)).toEqual({
                runs: { [`run:${startedRun.id}`]: { runId: startedRun.id, status: 'RUNNING', abortWithParent: false } },
            });
        },
    );

    test.each(['call', 'callTask'] as const)(
        '%s() without a run name records the run before waiting for it',
        async (method) => {
            const actor = newActor();
            let recordedWhileWaiting: unknown;
            waitForFinishSpy.mockImplementation(async () => {
                recordedWhileWaiting = (await getRegistry(actor))?.runs[`run:${startedRun.id}`];
                return finishedRun;
            });

            const run = await actor[method](actId, input, { waitSecs: 10 });

            expect(run).toEqual(finishedRun);
            expect(recordedWhileWaiting).toEqual({ runId: startedRun.id, status: 'RUNNING', abortWithParent: false });
            expect(waitForFinishSpy).toBeCalledWith({ waitSecs: 10, timeoutSecs: 'noTimeout' });
            expect((await getRegistry(actor))!.runs[`run:${startedRun.id}`].status).toBe('SUCCEEDED');
        },
    );

    test('start() starts a new run and tracks it', async () => {
        const actor = newActor();

        const run = await actor.start(actId, input, { runName });

        expect(run).toEqual(startedRun);
        expect(startSpy).toBeCalledTimes(1);
        expect(await getRegistry(actor)).toEqual({ runs: { [key]: stored } });
    });

    test.each(['', 'a.b', 'a b', 'ž'])('start() throws for the invalid run name "%s"', async (invalidName) => {
        await expect(newActor().start(actId, input, { runName: invalidName })).rejects.toThrow(/Invalid run name/);
        expect(startSpy).not.toBeCalled();
    });

    test.each(['READY', 'RUNNING', 'SUCCEEDED', 'FAILED', 'ABORTING', 'ABORTED', 'TIMING-OUT', 'TIMED-OUT'] as const)(
        'start() returns the tracked run in the %s status',
        async (status) => {
            await newActor().start(actId, input, { runName });
            startSpy.mockClear();
            getSpy.mockResolvedValue({ ...startedRun, status });

            const actor = newActor();
            const run = await actor.start(actId, input, { runName });

            expect(startSpy).not.toBeCalled();
            expect(run).toEqual({ ...startedRun, status });
            expect(getSpy).toBeCalledTimes(1);
            expect(await getRegistry(actor)).toEqual({ runs: { [key]: { ...stored, status } } });
        },
    );

    test('start() starts a new run when the tracked run no longer exists', async () => {
        const warningSpy = vitest.spyOn(log, 'warning');
        await newActor().start(actId, input, { runName });
        startSpy.mockClear();
        getSpy.mockResolvedValue(undefined);
        startSpy.mockResolvedValue({ ...startedRun, id: 'replacement-run' });

        const actor = newActor();
        await actor.start(actId, input, { runName });

        expect(startSpy).toBeCalledTimes(1);
        expect(getSpy).toBeCalledTimes(13);
        expect(sleep).toBeCalledWith(250);
        expect(warningSpy).toBeCalledWith(expect.stringContaining('no longer exists'), { runId: startedRun.id });
        expect(await getRegistry(actor)).toEqual({ runs: { [key]: { ...stored, runId: 'replacement-run' } } });
    });

    test('start() looks a missing tracked run up again, as it may not have reached every API replica yet', async () => {
        await newActor().start(actId, input, { runName });
        startSpy.mockClear();
        getSpy.mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined);

        const run = await newActor().start(actId, input, { runName });

        expect(run).toEqual(startedRun);
        expect(getSpy).toBeCalledTimes(3);
        expect(startSpy).not.toBeCalled();
    });

    test('start() tracks different run names independently', async () => {
        const actor = newActor();
        startSpy.mockResolvedValueOnce({ ...startedRun, id: 'first' }).mockResolvedValueOnce({
            ...startedRun,
            id: 'second',
        });

        await Promise.all([actor.start(actId, input, { runName: 'a' }), actor.start(actId, input, { runName: 'b' })]);

        expect((await actor.childRuns()).map((c) => [c.runName, c.id])).toEqual([
            ['a', 'first'],
            ['b', 'second'],
        ]);
    });

    test('childRuns() returns a client for the run that replaced one that no longer exists', async () => {
        const actor = newActor();
        await actor.start(actId, input, { runName });
        getSpy.mockResolvedValue(undefined);
        startSpy.mockResolvedValueOnce({ ...startedRun, id: 'replacement-run' });
        await actor.start(actId, input, { runName });

        const [runClient] = await actor.childRuns();

        expect(runClient.id).toBe('replacement-run');
        expect(await runClient.waitForFinish()).toEqual(finishedRun);
    });

    test('childRuns() returns a client for each recorded run, with its run name and `abortWithParent`', async () => {
        const actor = newActor();
        startSpy.mockResolvedValueOnce({ ...startedRun, id: 'first' }).mockResolvedValueOnce({
            ...startedRun,
            id: 'second',
        });
        await actor.start(actId, input, { runName: 'a' });
        await actor.start(actId, input, { runName: 'b', abortWithParent: true });
        startSpy.mockResolvedValueOnce({ ...startedRun, id: 'third' });
        await actor.start(actId, input);

        const childRuns = await actor.childRuns();

        expect(childRuns.map((c) => [c.id, c.runName, c.abortWithParent])).toEqual([
            ['first', 'a', false],
            ['second', 'b', true],
            ['third', undefined, false],
        ]);
        expect(childRuns[0]).toBeInstanceOf(RunClient);
    });

    test('init() loads the child runs tracked before a migration', async () => {
        await newActor().start(actId, input, { runName });

        const actor = newActor();
        await actor.init();

        expect((await actor.childRuns()).map((c) => [c.runName, c.id])).toEqual([[runName, startedRun.id]]);
    });

    test('init() throws when the stored child run registry is malformed', async () => {
        await (await newActor().openKeyValueStore()).setValue('SDK_CHILD_RUNS', { runs: { [key]: { runId: 42 } } });

        await expect(newActor().init()).rejects.toThrow(/SDK_CHILD_RUNS.*malformed/);
    });

    test('the registry keeps the records and members it does not know', async () => {
        const unknown = {
            runs: { 'other:x': { runId: 'other-run', status: 'RUNNING', abortWithParent: false, extra: 1 } },
            version: 2,
        };
        await (await newActor().openKeyValueStore()).setValue('SDK_CHILD_RUNS', unknown);

        const actor = newActor();
        await actor.start(actId, input, { runName });

        expect(await getRegistry(actor)).toEqual({ ...unknown, runs: { ...unknown.runs, [key]: stored } });
        expect((await actor.childRuns()).map((c) => [c.runName, c.id])).toEqual([
            [undefined, 'other-run'],
            [runName, startedRun.id],
        ]);
    });

    test('childRuns() uses the token a run was started with in this process', async () => {
        await newActor().start(actId, input, { runName: 'before-migration' });

        const actor = newActor();
        await actor.init();
        await actor.start(actId, input, { runName: 'custom-token', token: 'custom-token' });

        const [beforeMigration, customToken] = await actor.childRuns();
        expect(beforeMigration.apifyClient).toBe(actor.apifyClient);
        expect(customToken.apifyClient.token).toBe('custom-token');
    });

    test('childRuns() warns when called before init()', async () => {
        const warningSpy = vitest.spyOn(log, 'warning');

        expect(await newActor().childRuns()).toEqual([]);
        expect(warningSpy).toHaveBeenCalledWith(expect.stringContaining('Actor.init()'));
    });

    test('reusing a run name for a different Actor in the same process throws', async () => {
        const actor = newActor();
        await actor.start(actId, input, { runName });

        await expect(actor.start('other-actor', input, { runName })).rejects.toThrow(/already used/);
        await expect(actor.callTask(taskId, input, { runName })).rejects.toThrow(/already used/);
        expect(startSpy).toBeCalledTimes(1);
    });

    test('reusing a run name with a different input in the same process throws', async () => {
        const actor = newActor();
        await actor.start(actId, input, { runName });

        await expect(actor.start(actId, { foo: 'baz' }, { runName })).rejects.toThrow(/already used/);
    });

    test('reusing a run name with an equivalent input in the same process deduplicates the run', async () => {
        const actor = newActor();
        await actor.start(actId, { a: 1, b: { c: 2, d: 3 } }, { runName });

        await actor.start(actId, { b: { d: 3, c: 2 }, a: 1 }, { runName });

        expect(startSpy).toBeCalledTimes(1);
    });

    test('reusing a run name with a different input after a migration throws', async () => {
        await newActor().start(actId, input, { runName });

        await expect(newActor().start(actId, { foo: 'baz' }, { runName })).rejects.toThrow(/already used/);
        expect(startSpy).toBeCalledTimes(1);
    });

    test('reusing a run name with the same input after a migration deduplicates the run', async () => {
        await newActor().start(actId, { a: 1, b: 2 }, { runName });

        await newActor().start(actId, { b: 2, a: 1 }, { runName });

        expect(startSpy).toBeCalledTimes(1);
    });

    test.each([
        ['build', { build: 'beta' }],
        ['forcePermissionLevel', { forcePermissionLevel: 'FULL_PERMISSIONS' }],
        ['webhooks', { webhooks: [{ eventTypes: ['ACTOR.RUN.SUCCEEDED'], requestUrl: 'https://example.com' }] }],
    ] as const)('reusing a run name with a different `%s` throws', async (_, options) => {
        const actor = newActor();
        await actor.start(actId, input, { runName });

        await expect(actor.start(actId, input, { runName, ...(options as any) })).rejects.toThrow(/already used/);
    });

    test('reusing a run name with different resource options deduplicates the run', async () => {
        const actor = newActor();
        await actor.start(actId, input, { runName, memory: 1024, timeout: 60, webhooks: [] });

        await actor.start(actId, input, { runName, memory: 2048, maxTotalChargeUsd: 1 });

        expect(startSpy).toBeCalledTimes(1);
    });

    test('an input that is not JSON is not checked against the recorded run', async () => {
        const warningSpy = vitest.spyOn(log, 'warning');
        const actor = newActor();
        await actor.start(actId, Buffer.from('a'), { runName, contentType: 'text/plain' });

        await actor.start(actId, Buffer.from('b'), { runName, contentType: 'text/plain' });

        expect(startSpy).toBeCalledTimes(1);
        expect(warningSpy).toBeCalledWith(expect.stringContaining('is not JSON'));
    });

    test('reusing a run name with a different input throws, even when the tracked run no longer exists', async () => {
        const actor = newActor();
        await actor.start(actId, input, { runName });
        getSpy.mockResolvedValue(undefined);

        await expect(actor.start(actId, { foo: 'baz' }, { runName })).rejects.toThrow(/already used/);
        expect(startSpy).toBeCalledTimes(1);
    });

    test('call() waits for a new run started with a run name', async () => {
        const actor = newActor();

        const run = await actor.call(actId, input, { runName, waitSecs: 10 });

        expect(run).toEqual(finishedRun);
        expect(startSpy).toBeCalledWith(input, expect.objectContaining({ timeoutSecs: 'noTimeout' }));
        expect(waitForFinishSpy).toBeCalledWith({ waitSecs: 10, timeoutSecs: 'noTimeout' });
        expect(getStreamedLogSpy).toBeCalledWith({ toLog: undefined, fromStart: true });
    });

    test('call() with a run name forwards the signal and request timeout like `ActorClient.call`', async () => {
        const { signal } = new AbortController();

        await newActor().call(actId, input, { runName, signal, timeoutSecs: 30 });

        expect(startSpy).toBeCalledWith(input, expect.objectContaining({ signal, timeoutSecs: 30 }));
        expect(getStreamedLogSpy).toBeCalledWith(expect.objectContaining({ signal }));
        expect(waitForFinishSpy).toBeCalledWith({ timeoutSecs: 30, signal });
    });

    test('call() waits for the tracked run instead of starting a new one', async () => {
        await newActor().start(actId, input, { runName });
        startSpy.mockClear();

        const actor = newActor();
        const run = await actor.call(actId, input, { runName });

        expect(run).toEqual(finishedRun);
        expect(startSpy).not.toBeCalled();
        expect(getStreamedLogSpy).toBeCalledWith({ toLog: undefined, fromStart: false });
        expect((await getRegistry(actor))!.runs[key].status).toBe('SUCCEEDED');
    });

    test('call() stops the log stream when waiting for the run fails', async () => {
        const streamedLog = { start: vitest.fn(), stop: vitest.fn().mockResolvedValue(undefined) };
        getStreamedLogSpy.mockResolvedValue(streamedLog as any);
        waitForFinishSpy.mockRejectedValue(new Error('boom'));

        await expect(newActor().call(actId, input, { runName })).rejects.toThrow('boom');

        expect(streamedLog.start).toBeCalledTimes(1);
        expect(streamedLog.stop).toBeCalledTimes(1);
    });

    test('call() without a run name streams the log of the run from the start', async () => {
        await newActor().call(actId, input);

        expect(getStreamedLogSpy).toBeCalledWith({ toLog: undefined, fromStart: true });
    });

    test('startTask() returns the tracked run instead of starting a new one', async () => {
        await newActor().startTask(taskId, input, { runName });
        taskStartSpy.mockClear();

        const actor = newActor();
        const run = await actor.startTask(taskId, input, { runName });

        expect(run).toEqual(startedRun);
        expect(taskStartSpy).not.toBeCalled();
        expect(await getRegistry(actor)).toEqual({ runs: { [key]: stored } });
    });

    test('callTask() deduplicates the tracked run instead of starting a new one', async () => {
        await newActor().callTask(taskId, input, { runName });
        expect(taskStartSpy).toBeCalledTimes(1);
        taskStartSpy.mockClear();

        const actor = newActor();
        const run = await actor.callTask(taskId, input, { runName, waitSecs: 5 });

        expect(run).toEqual(finishedRun);
        expect(taskStartSpy).not.toBeCalled();
        expect(waitForFinishSpy).toHaveBeenLastCalledWith({ waitSecs: 5, timeoutSecs: 'noTimeout' });
        expect((await getRegistry(actor))!.runs[key].status).toBe('SUCCEEDED');
    });

    test('callTask() with a run name forwards the signal and request timeout like `TaskClient.call`', async () => {
        const { signal } = new AbortController();

        await newActor().callTask(taskId, input, { runName, signal, timeoutSecs: 30 });

        expect(taskStartSpy).toBeCalledWith(input, expect.objectContaining({ signal, timeoutSecs: 30 }));
        expect(waitForFinishSpy).toBeCalledWith({ timeoutSecs: 30, signal });
    });

    describe('maxConcurrentChildRuns', () => {
        const newLimitedActor = async (maxConcurrentChildRuns: number) => {
            const { actor, events } = createIsolatedActor({ storageClient: storage });
            await actor.init({ gracefulShutdown: false, maxConcurrentChildRuns });
            vitest.useFakeTimers({ toFake: ['setTimeout', 'Date'] });
            onTestFinished(() => {
                vitest.useRealTimers();
            });
            return { actor, events };
        };
        const startRuns = (...ids: string[]) => {
            for (const id of ids) startSpy.mockResolvedValueOnce({ ...startedRun, id });
        };
        const finish = (...ids: string[]) =>
            getSpy.mockImplementation(async function (this: RunClient) {
                return { ...startedRun, id: this.id, status: ids.includes(this.id!) ? 'SUCCEEDED' : 'RUNNING' };
            });

        test.each([0, -1, 1.5])('init() throws for %s', async (maxConcurrentChildRuns) => {
            await expect(newActor().init({ maxConcurrentChildRuns })).rejects.toThrow(/positive integer/);
        });

        test('init() throws with `trackChildRuns: false`', async () => {
            await expect(newActor().init({ maxConcurrentChildRuns: 1, trackChildRuns: false })).rejects.toThrow(
                /requires child run tracking/,
            );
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
            expect(getSpy).toBeCalled();
        });

        test('a start in flight counts against the limit', async () => {
            const { actor } = await newLimitedActor(1);
            let finishStart!: () => void;
            startSpy.mockImplementationOnce(
                async () =>
                    new Promise((resolve) => {
                        finishStart = () => resolve({ ...startedRun, id: 'a' });
                    }),
            );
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
            await (
                await newActor().openKeyValueStore()
            ).setValue('SDK_CHILD_RUNS', {
                runs: { 'run:a': { runId: 'a', status: 'RUNNING', abortWithParent: false } },
            });
            const { actor } = await newLimitedActor(1);
            startRuns('b');
            finish('a');

            expect((await actor.start(actId, input)).id).toBe('b');
            expect((await getRegistry(actor))!.runs['run:a'].status).toBe('SUCCEEDED');
        });

        test('a call that returns the run recorded under its run name does not wait', async () => {
            const { actor } = await newLimitedActor(1);
            finish();
            await actor.start(actId, input, { runName });

            await actor.start(actId, input, { runName });

            expect(startSpy).toBeCalledTimes(1);
        });

        test('a waiting start throws once the parent is being aborted', async () => {
            const { actor, events } = await newLimitedActor(1);
            startRuns('a');
            finish();
            await actor.start(actId, input);

            const second = actor.start(actId, input);
            const rejected = expect(second).rejects.toThrow(/being aborted/);
            events.emit(ACTOR_EVENT_NAMES.ABORTING);
            await vitest.advanceTimersByTimeAsync(1_000);
            await rejected;
            expect(startSpy).toBeCalledTimes(1);
        });
    });

    describe('excessive child run warning', () => {
        const storeRuns = async (count: number) =>
            (await newActor().openKeyValueStore()).setValue('SDK_CHILD_RUNS', {
                runs: Object.fromEntries(
                    Array.from({ length: count }, (_, i) => [
                        `run:${i}`,
                        { runId: `${i}`, status: 'SUCCEEDED', abortWithParent: false },
                    ]),
                ),
            });
        const excessiveWarnings = (warningSpy: MockInstance) =>
            warningSpy.mock.calls.filter(([message]) => String(message).startsWith('Too many child runs'));

        test('is logged once, when the registry first holds more runs than the threshold', async () => {
            const warningSpy = vitest.spyOn(log, 'warning');
            await storeRuns(EXCESSIVE_CHILD_RUNS_THRESHOLD);
            const { actor } = createIsolatedActor({ storageClient: storage });
            await actor.init({ gracefulShutdown: false });
            expect(excessiveWarnings(warningSpy)).toEqual([]);

            startSpy.mockResolvedValueOnce({ ...startedRun, id: 'first' });
            await actor.start(actId, input);
            startSpy.mockResolvedValueOnce({ ...startedRun, id: 'second' });
            await actor.start(actId, input);

            expect(excessiveWarnings(warningSpy)).toEqual([
                [
                    expect.stringMatching(
                        /^Too many child runs \(51\).*trackChildRuns: false.*disableExcessiveChildRunWarning/,
                    ),
                ],
            ]);
        });

        test('is logged when the registry already holds more runs than the threshold', async () => {
            const warningSpy = vitest.spyOn(log, 'warning');
            await storeRuns(EXCESSIVE_CHILD_RUNS_THRESHOLD + 1);

            await createIsolatedActor({ storageClient: storage }).actor.init({ gracefulShutdown: false });

            expect(excessiveWarnings(warningSpy)).toHaveLength(1);
        });

        test('is muted by `disableExcessiveChildRunWarning`', async () => {
            const warningSpy = vitest.spyOn(log, 'warning');
            await storeRuns(EXCESSIVE_CHILD_RUNS_THRESHOLD + 1);
            const { actor } = createIsolatedActor({ storageClient: storage });

            await actor.init({ gracefulShutdown: false, disableExcessiveChildRunWarning: true });
            await actor.start(actId, input);

            expect(excessiveWarnings(warningSpy)).toEqual([]);
        });
    });

    describe('trackChildRuns: false', () => {
        const newUntrackedActor = async () => {
            const { actor } = createIsolatedActor({ storageClient: storage });
            await actor.init({ gracefulShutdown: false, trackChildRuns: false });
            return actor;
        };

        test('child runs are neither recorded nor read', async () => {
            await (await newActor().openKeyValueStore()).setValue('SDK_CHILD_RUNS', 'malformed');
            const actor = await newUntrackedActor();

            expect(await actor.start(actId, input)).toEqual(startedRun);
            expect(await actor.call(actId, input)).toEqual(finishedRun);
            expect(await getRegistry(actor)).toBe('malformed');
        });

        test.each([
            ['`Actor.childRuns()`', async (actor: Actor) => actor.childRuns()],
            ['`runName`', async (actor: Actor) => actor.start(actId, input, { runName })],
            ['`abortWithParent`', async (actor: Actor) => actor.start(actId, input, { abortWithParent: true })],
        ])('%s throws', async (feature, use) => {
            const actor = await newUntrackedActor();

            await expect(use(actor)).rejects.toThrow(`${feature} requires child run tracking`);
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
            process.env[APIFY_ENV_VARS.IS_AT_HOME] = '1';
            process.env[ACTOR_ENV_VARS.RUN_ID] = 'parent-run';
            restartSpy = vitest.spyOn(RunClient.prototype, clientMethod).mockResolvedValue(startedRun);
        });

        afterEach(() => {
            delete process.env[APIFY_ENV_VARS.IS_AT_HOME];
            delete process.env[ACTOR_ENV_VARS.RUN_ID];
        });

        const holdStart = () => {
            let finishStart!: () => void;
            const startCalled = new Promise<void>((resolve) => {
                startSpy.mockImplementation(async () => {
                    resolve();
                    return new Promise((resolveStart) => {
                        finishStart = () => resolveStart(startedRun);
                    });
                });
            });
            return { startCalled, finishStart: () => finishStart() };
        };

        test('waits for a child run start in flight to be recorded', async () => {
            const actor = newActor();
            const { startCalled, finishStart } = holdStart();
            let recordedOnRestart: unknown;
            restartSpy.mockImplementation(async () => {
                recordedOnRestart = (await getRegistry(actor))?.runs[`run:${startedRun.id}`];
                return startedRun;
            });

            const started = actor.start(actId, input);
            await startCalled;
            const restarting = restart(actor);
            await setTimeout(10);
            expect(restartSpy).not.toBeCalled();
            finishStart();
            await Promise.all([started, restarting]);

            expect(recordedOnRestart).toEqual({ runId: startedRun.id, status: 'RUNNING', abortWithParent: false });
        });

        test('waits for a child run start in flight for a limited time only', async () => {
            const warningSpy = vitest.spyOn(log, 'warning');
            const actor = newActor();
            const { startCalled } = holdStart();
            void actor.start(actId, input);
            await startCalled;

            vitest.useFakeTimers();
            try {
                const restarting = restart(actor);
                await vitest.advanceTimersByTimeAsync(STARTS_IN_FLIGHT_TIMEOUT_MILLIS);
                await restarting;
            } finally {
                vitest.useRealTimers();
            }

            expect(restartSpy).toBeCalledTimes(1);
            expect(warningSpy).toBeCalledWith('Waiting for the child runs being started timed out after 10s');
        });
    });

    describe('abortWithParent', () => {
        let abortSpy: MockInstance;

        const newInitializedActor = async () => {
            const { actor, events } = createIsolatedActor({ storageClient: storage });
            await actor.init({ gracefulShutdown: false });
            return { actor, events };
        };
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

        test.each(['start', 'startTask'] as const)(
            'aborting the parent aborts a child run started by %s() with `abortWithParent` and without a run name',
            async (method) => {
                const { actor, events } = await newInitializedActor();
                await actor[method](actId, input, { abortWithParent: true });

                await abortParent(events);

                expect(abortedRunIds()).toEqual([startedRun.id]);
                expect((await getRegistry(actor))!.runs[`run:${startedRun.id}`].abortWithParent).toBe(true);
            },
        );

        test('once the parent is aborting, a call without a run name with `abortWithParent` throws', async () => {
            const { actor, events } = await newInitializedActor();
            await abortParent(events);

            await expect(actor.start(actId, input, { abortWithParent: true })).rejects.toThrow(/being aborted/);
            expect(startSpy).not.toBeCalled();

            await actor.start(actId, input);
            expect(startSpy).toBeCalledTimes(1);
        });

        test('a child run without a run name whose start is in flight when the parent is aborted is aborted once started', async () => {
            const { actor, events } = await newInitializedActor();
            let finishStart!: () => void;
            const startCalled = new Promise<void>((resolve) => {
                startSpy.mockImplementation(async () => {
                    resolve();
                    return new Promise((resolveStart) => {
                        finishStart = () => resolveStart(startedRun);
                    });
                });
            });

            const started = actor.start(actId, input, { abortWithParent: true });
            await startCalled;
            events.emit(ACTOR_EVENT_NAMES.ABORTING);
            expect(abortSpy).not.toBeCalled();
            finishStart();
            await started;
            await events.waitForAllListenersToComplete();

            expect(abortedRunIds()).toEqual([startedRun.id]);
        });

        test('aborting the parent gracefully aborts only the child runs started with `abortWithParent`', async () => {
            const { actor, events } = await newInitializedActor();
            startSpy.mockResolvedValueOnce({ ...startedRun, id: 'with' }).mockResolvedValueOnce({
                ...startedRun,
                id: 'without',
            });
            await actor.start(actId, input, { runName: 'with', abortWithParent: true });
            await actor.start(actId, input, { runName: 'without' });

            await abortParent(events);

            expect(abortSpy).toBeCalledTimes(1);
            expect(abortSpy).toBeCalledWith({ gracefully: true });
            expect(abortedRunIds()).toEqual(['with']);
            const { runs } = (await getRegistry(actor))!;
            expect([runs['name:with'].abortWithParent, runs['name:without'].abortWithParent]).toEqual([true, false]);
        });

        test('a later call under a run name replaces `abortWithParent`', async () => {
            const { actor, events } = await newInitializedActor();
            await actor.start(actId, input, { runName });
            await actor.start(actId, input, { runName, abortWithParent: true });

            await abortParent(events);

            expect(startSpy).toBeCalledTimes(1);
            expect(abortedRunIds()).toEqual([startedRun.id]);
        });

        test('a later call under a run name without `abortWithParent` keeps the recorded value', async () => {
            const { actor, events } = await newInitializedActor();
            await actor.start(actId, input, { runName, abortWithParent: true });
            await actor.start(actId, input, { runName });

            await abortParent(events);

            expect(abortedRunIds()).toEqual([startedRun.id]);
        });

        test('aborting the parent aborts a child run tracked before a migration', async () => {
            await newActor().start(actId, input, { runName, abortWithParent: true });

            const { events } = await newInitializedActor();
            await abortParent(events);

            expect(abortedRunIds()).toEqual([startedRun.id]);
        });

        test('aborting the parent skips a child run whose recorded status is terminal', async () => {
            const { actor, events } = await newInitializedActor();
            await actor.call(actId, input, { runName, abortWithParent: true });

            await abortParent(events);

            expect(abortSpy).not.toBeCalled();
        });

        test('aborting the parent aborts a recorded run of a kind this SDK does not know', async () => {
            await (
                await newActor().openKeyValueStore()
            ).setValue('SDK_CHILD_RUNS', {
                runs: { 'other:x': { runId: 'other-run', status: 'RUNNING', abortWithParent: true } },
            });

            const { events } = await newInitializedActor();
            await abortParent(events);

            expect(abortedRunIds()).toEqual(['other-run']);
        });

        test.each(['start', 'call', 'startTask', 'callTask'] as const)(
            '%s() with `abortWithParent` throws with a custom `token`',
            async (method) => {
                await expect(
                    newActor()[method](actId, input, { runName, token: 'custom-token', abortWithParent: true }),
                ).rejects.toThrow(/cannot be combined with `token`/);
                expect(startSpy).not.toBeCalled();
                expect(taskStartSpy).not.toBeCalled();
            },
        );

        test.each([
            ['Actor.off()', (actor: Actor) => actor.off(ACTOR_EVENT_NAMES.ABORTING)],
            ['the event manager', (_: Actor, events: PlatformEventManager) => events.off(ACTOR_EVENT_NAMES.ABORTING)],
        ])(
            'removing all `aborting` listeners through %s keeps aborting the child runs started with `abortWithParent`',
            async (_, removeAll) => {
                const { actor, events } = await newInitializedActor();
                await actor.start(actId, input, { runName, abortWithParent: true });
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
            const { actor, events } = await newInitializedActor();
            for (const id of ['broken', 'gone', 'healthy']) {
                startSpy.mockResolvedValueOnce({ ...startedRun, id });
                await actor.start(actId, input, { runName: id, abortWithParent: true });
            }
            abortSpy.mockImplementation(async function (this: RunClient) {
                if (this.id === 'broken') throw new Error('boom');
                if (this.id === 'gone') throw new NotFoundError({ status: 404, data: {} } as any, 1);
                return { ...startedRun, id: this.id, status: 'ABORTING' };
            });

            await abortParent(events);

            expect(abortedRunIds().sort()).toEqual(['broken', 'gone', 'healthy']);
            expect(exceptionSpy).toBeCalledTimes(1);
            expect(exceptionSpy).toBeCalledWith(expect.any(Error), 'Failed to abort child run', { runId: 'broken' });
        });

        test('once the parent is aborting, a call with `abortWithParent` throws instead of starting or returning a run', async () => {
            const { actor, events } = await newInitializedActor();
            await actor.start(actId, input, { runName, abortWithParent: true });
            await abortParent(events);

            await expect(actor.call(actId, input, { runName, abortWithParent: true })).rejects.toThrow(/being aborted/);
            await expect(actor.start(actId, input, { runName: 'other', abortWithParent: true })).rejects.toThrow(
                /being aborted/,
            );
            expect(startSpy).toBeCalledTimes(1);

            await actor.start(actId, input, { runName: 'other' });
            expect(startSpy).toBeCalledTimes(2);
        });

        test('a child run whose start is in flight when the parent is aborted is aborted once started', async () => {
            const { actor, events } = await newInitializedActor();
            let finishStart!: () => void;
            const startCalled = new Promise<void>((resolve) => {
                startSpy.mockImplementation(async () => {
                    resolve();
                    return new Promise((resolveStart) => {
                        finishStart = () => resolveStart(startedRun);
                    });
                });
            });

            const started = actor.start(actId, input, { runName, abortWithParent: true });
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
            await actor.start(actId, input, { runName, abortWithParent: true });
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
            await actor.start(actId, input, { runName, abortWithParent: true });
            // The final `persistState` is emitted while the events are closing.
            actor.on(ACTOR_EVENT_NAMES.PERSIST_STATE, () => events.emit(ACTOR_EVENT_NAMES.ABORTING));

            await actor.exit({ exit: false });

            expect(abortedRunIds()).toEqual([startedRun.id]);
        });

        test.each([
            ['exit() with a non-zero exit code', async (actor: Actor) => actor.exit({ exit: false, exitCode: 2 })],
            ['fail()', async (actor: Actor) => actor.fail({ exit: false })],
        ])('%s aborts the child runs started with `abortWithParent`', async (_, exit) => {
            const { actor } = await newInitializedActor();
            await actor.start(actId, input, { runName, abortWithParent: true });

            await exit(actor);

            expect(abortedRunIds()).toEqual([startedRun.id]);
        });

        test('exit() with a zero exit code does not abort the child runs', async () => {
            const { actor } = await newInitializedActor();
            await actor.start(actId, input, { runName, abortWithParent: true });

            await actor.exit({ exit: false });

            expect(abortSpy).not.toBeCalled();
        });

        test('a child run is aborted only once, when the parent is aborted and fails', async () => {
            const { actor, events } = await newInitializedActor();
            await actor.start(actId, input, { runName, abortWithParent: true });

            await abortParent(events);
            await actor.fail({ exit: false });

            expect(abortSpy).toBeCalledTimes(1);
        });

        test('the child runs are waited for to be aborted for a limited time only', async () => {
            const warningSpy = vitest.spyOn(log, 'warning');
            const { actor, events } = await newInitializedActor();
            await actor.start(actId, input, { runName, abortWithParent: true });
            abortSpy.mockReturnValue(new Promise(() => {}));

            vitest.useFakeTimers();
            try {
                events.emit(ACTOR_EVENT_NAMES.ABORTING);
                const completed = events.waitForAllListenersToComplete();
                await vitest.advanceTimersByTimeAsync(ABORT_WITH_PARENT_TIMEOUT_MILLIS);
                await completed;
            } finally {
                vitest.useRealTimers();
            }

            expect(warningSpy).toBeCalledWith('Aborting the child runs with the parent timed out after 10s');
        });
    });
});

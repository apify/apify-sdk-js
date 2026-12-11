import type { strict } from 'node:assert';

import { testActor } from '@apify/test-tools';

import { sdkActor } from './harness.js';

export const main = async () => {
    // TS needs an explicit annotation to use an imported `assert` as an assertion function.
    const assert: typeof strict = (await import('node:assert/strict')).default;
    const { setTimeout } = await import('node:timers/promises');
    const { Actor } = await import('apify');

    await Actor.init();

    const { childSleepSecs } = (await Actor.getInput<{ childSleepSecs?: number }>()) ?? {};
    const { actorId } = Actor.configuration;
    const childRunId = await Actor.getValue<string>('CHILD_RUN_ID');

    if (childSleepSecs !== undefined) {
        // The child only waits, so that the parent can reboot while it is running.
        await setTimeout(childSleepSecs * 1000);
    } else if (!childRunId) {
        const run = await Actor.start(actorId!, { childSleepSecs: 20 });
        await Actor.setValue('CHILD_RUN_ID', run.id);

        // The container gets killed while this waits, the run continues from the top.
        await Actor.reboot();
    } else {
        const childRuns = await Actor.childRuns();
        assert.deepEqual(
            childRuns.map(({ id }) => id),
            [childRunId],
        );

        const run = await childRuns[0].waitForFinish();
        assert.equal(run.status, 'SUCCEEDED');
        await Actor.setValue('VERIFIED', true);
    }

    await Actor.exit();
};

const actor = sdkActor('actor-child-runs', import.meta.filename, main);

testActor(actor, 'a child run is listed after a reboot of the parent', async ({ expect, run }) => {
    const result = await run({ input: {} });
    const verified = await result.getRecord('VERIFIED');

    expect(result.status).toBe('SUCCEEDED');
    expect(verified?.value, 'the parent did not get past the reboot').toBe(true);
});

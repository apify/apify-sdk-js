import assert from 'node:assert/strict';
import { setTimeout } from 'node:timers/promises';

import { Actor } from 'apify';

await Actor.init();

const { childSleepSecs } = (await Actor.getInput()) ?? {};
const { actorId } = Actor.configuration;
const childRunId = await Actor.getValue('CHILD_RUN_ID');

if (childSleepSecs !== undefined) {
    // The child only waits, so that the parent can reboot while it is running.
    await setTimeout(childSleepSecs * 1000);
} else if (!childRunId) {
    const run = await Actor.start(actorId, { childSleepSecs: 20 });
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

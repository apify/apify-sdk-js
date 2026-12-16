import assert from 'node:assert/strict';
import test from 'node:test';

import { ApifyClient } from 'apify';

const client = new ApifyClient({
    token: process.env.APIFY_TOKEN,
});

const actor = client.actor(process.argv[2]);

test('a parent that reattaches to its child run after a reboot redirects each of its log lines once', async () => {
    const run = await actor.call({});
    const store = client.keyValueStore(run.defaultKeyValueStoreId);
    const firstProcessLines = await store.getRecord('FIRST_PROCESS_LINES');
    const secondProcessLines = await store.getRecord('SECOND_PROCESS_LINES');
    const childRunStatus = await store.getRecord('CHILD_RUN_STATUS');

    assert.equal(run.status, 'SUCCEEDED');
    assert.equal(childRunStatus?.value, 'SUCCEEDED');
    assert.deepEqual(firstProcessLines?.value, ['Logged in the first parent process']);
    // The line logged while no process of the parent redirected the log is not missed.
    assert.deepEqual(secondProcessLines?.value, [
        'Logged between the parent processes',
        'Logged in the second parent process',
    ]);
});

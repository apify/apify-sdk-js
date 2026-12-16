import assert from 'node:assert/strict';
import test from 'node:test';

import { ApifyClient } from 'apify';

const client = new ApifyClient({
    token: process.env.APIFY_TOKEN,
    baseUrl: process.env.APIFY_API_BASE_URL,
});

const actor = client.actor(process.argv[2]);

test('a child run is listed after a reboot of the parent', async () => {
    const { total: runsBefore } = await actor.runs().list();
    const run = await actor.call({});
    const { total: runsAfter } = await actor.runs().list();
    const verified = await client.keyValueStore(run.defaultKeyValueStoreId).getRecord('VERIFIED');

    assert.equal(run.status, 'SUCCEEDED');
    assert.ok(verified?.value === true, 'the parent did not get past the reboot');
    // The parent run and the one child run it started.
    assert.equal(runsAfter - runsBefore, 2);
});

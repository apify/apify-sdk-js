import assert from 'node:assert/strict';

import { ApifyClient } from 'apify';

const client = new ApifyClient({
    token: process.env.APIFY_TOKEN,
    baseUrl: process.env.APIFY_API_BASE_URL,
});

const actor = client.actor(process.argv[2]);

const run = await actor.call({}, { waitSecs: 120 });
assert.equal(run.exitCode, 0);

const data = await client.dataset(run.defaultDatasetId).listItems();
assert.deepEqual(data.items, [{ hello: 'world' }]);

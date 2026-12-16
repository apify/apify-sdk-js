import { buildActor, testActor } from '@apify/test-tools';

import { sdkActor, setPayPerEvent } from './harness.js';

export const main = async () => {
    const { Actor, log } = await import('apify');

    const actor = new Actor();

    await actor.init();

    const chargeResult = await actor.pushData(new Array(100).fill({ hello: 'world' }), 'result');

    log.info(`Charged: ${JSON.stringify(chargeResult)}`);

    await actor.exit();
};

const actor = sdkActor('actor-push-data-ppe', import.meta.filename, main);

beforeAll(async () => {
    const { actorRawId } = await buildActor(actor);
    await setPayPerEvent(actorRawId, { 'apify-actor-start': 1, result: 0.01 });
});

testActor(actor, 'unlimited push', async ({ expect, run }) => {
    const result = await run({ input: {}, options: { maxTotalChargeUsd: 10 } });
    await expect(result).toFinishWith({
        datasetItemCount: 100,
        failedRequests: null,
        chargedEventCounts: { 'apify-actor-start': 1, result: 100 },
        strictChargedEventCounts: true,
    });
});

testActor(actor, 'charge limit works as intended', async ({ expect, run }) => {
    const result = await run({ input: {}, options: { maxTotalChargeUsd: 1.5 } });
    await expect(result).toFinishWith({
        datasetItemCount: 50,
        failedRequests: null,
        chargedEventCounts: { 'apify-actor-start': 1, result: 50 },
        strictChargedEventCounts: true,
    });
});

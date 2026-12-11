import { buildActor, testActor } from '@apify/test-tools';

import { sdkActor, setPayPerEvent } from './harness.js';

export const main = async () => {
    const { Actor, log } = await import('apify');

    const actor = new Actor();

    await actor.init();

    const chargeResult = await actor.charge({
        eventName: 'foobar',
        count: 4,
    });

    log.info(`Charged: ${JSON.stringify(chargeResult)}`);

    await actor.exit();
};

const actor = sdkActor('actor-charge', import.meta.filename, main);

beforeAll(async () => {
    const { actorRawId } = await buildActor(actor);
    await setPayPerEvent(actorRawId, { foobar: 0.1 });
});

testActor(actor, 'basic functionality', async ({ expect, run }) => {
    const result = await run({ input: {}, options: { maxTotalChargeUsd: 10 } });
    await expect(result).toFinishWith({
        datasetItemCount: 0,
        failedRequests: null,
        chargedEventCounts: { foobar: 4 },
        strictChargedEventCounts: true,
    });
});

testActor(actor, 'charge limit', async ({ expect, run }) => {
    const result = await run({ input: {}, options: { maxTotalChargeUsd: 0.2 } });
    await expect(result).toFinishWith({
        datasetItemCount: 0,
        failedRequests: null,
        // The Actor tries to charge 4 events, the limit allows 2, but the SDK intentionally overcharges by 1 so that the Actor doesn't get stuck
        chargedEventCounts: { foobar: 3 },
        strictChargedEventCounts: true,
    });
});

testActor(actor, 'default options start cost-unlimited runs', async ({ expect, run }) => {
    const result = await run({ input: {} });
    await expect(result).toFinishWith({
        datasetItemCount: 0,
        failedRequests: null,
        chargedEventCounts: { foobar: 4 },
        strictChargedEventCounts: true,
    });
});

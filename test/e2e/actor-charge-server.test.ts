import type { ActorUpdateOptions } from 'apify-client';
import { buildActor, testActor } from 'apify-test-tools';

import { client, sdkActor, setPayPerEvent } from './harness.js';

export const main = async () => {
    const { createServer } = await import('node:http');
    const { Actor } = await import('apify');

    await Actor.init();

    const server = createServer(async (req, res) => {
        if (req.headers['x-apify-container-server-readiness-probe']) {
            res.end('ready');
            return;
        }

        const omitRequestId = new URL(req.url!, 'http://localhost').searchParams.has('omitRequestId');
        const requestId = omitRequestId ? undefined : (req.headers['x-actor-request-id'] as string | undefined);
        const { isMultiTenant } = Actor.getChargingManager();
        res.setHeader('Content-Type', 'application/json');

        try {
            const { chargedCount } = await Actor.charge({ eventName: 'api-call', requestId });
            res.end(JSON.stringify({ isMultiTenant, chargedCount, requestId }));
        } catch (err) {
            res.end(JSON.stringify({ isMultiTenant, error: (err as Error).message }));
        }
    });

    server.listen(Actor.configuration.standbyPort);
};

// Short on purpose: the server URL's hostname label is `<username>--<actor-name>`, at most 63 characters.
const actor = sdkActor('charge-server', import.meta.filename, main);

beforeAll(async () => {
    const { actorRawId } = await buildActor(actor);
    await setPayPerEvent(actorRawId, { 'api-call': 0.01 });
});

testActor(actor, 'charges with the request ID and rejects charges without it', async ({ expect }) => {
    const { actorRawId } = await buildActor(actor);
    const platformActor = client.actor(actorRawId);
    // The client types don't know `tenancy` yet.
    await platformActor.update({
        actorStandby: { isEnabled: true, tenancy: 'MULTI_TENANT' },
    } as unknown as ActorUpdateOptions);

    let withId: { isMultiTenant: boolean; chargedCount: number; requestId?: string };
    let withoutId: { error: string };
    let runId: string;
    try {
        withId = (await platformActor.server().request()).data;
        withoutId = (await platformActor.server().request('/', { params: { omitRequestId: true } })).data;
    } finally {
        const runs = await platformActor.runs().list({ desc: true });
        runId = runs.items[0]?.id;
        await Promise.all(
            runs.items
                .filter(({ status }) => status === 'RUNNING' || status === 'READY')
                .map(async ({ id }) => client.run(id).abort()),
        );
    }

    // The SDK must detect the run itself; the platform-side checks below can't tell a correct client from a lucky one.
    expect(withId.isMultiTenant).toBe(true);
    expect(withId.chargedCount).toBe(1);
    expect(withId.requestId).toBeTruthy();
    // Matches the SDK's own message, not a platform rejection that might also mention the request ID.
    expect(withoutId.error).toMatch(/X-Actor-Request-ID header to Actor\.charge\(\)/);

    const run = (await client.run(runId).get()) as { standby?: { deployment: string } } | undefined;
    expect(run?.standby?.deployment.startsWith('MULTI_TENANT')).toBe(true);
});

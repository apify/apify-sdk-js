import type { ActorUpdateOptions } from 'apify-client';
import { buildActor, testActor } from '@apify/test-tools';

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
        const { actorRunId: runId, actorBuildNumber: buildNumber } = Actor.configuration;
        res.setHeader('Content-Type', 'application/json');

        try {
            const { chargedCount } = await Actor.charge({ eventName: 'api-call', requestId });
            res.end(JSON.stringify({ runId, buildNumber, isMultiTenant, chargedCount, requestId }));
        } catch (err) {
            res.end(JSON.stringify({ runId, buildNumber, isMultiTenant, error: (err as Error).message }));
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

interface ServerReply {
    runId: string;
    buildNumber: string;
    isMultiTenant: boolean;
    chargedCount?: number;
    requestId?: string;
    error?: string;
}

testActor(actor, 'charges with the request ID and rejects charges without it', async ({ expect }) => {
    const { actorRawId, buildNumber } = await buildActor(actor);
    const platformActor = client.actor(actorRawId);
    // The client types don't know `tenancy` yet.
    await platformActor.update({
        actorStandby: { isEnabled: true, tenancy: 'MULTI_TENANT' },
    } as unknown as ActorUpdateOptions);

    // The Actor is shared by everyone running this suite. Unnamed, the build that answers is its latest one, which
    // may be somebody else's. Naming ours also gives this suite server runs of its own, so stopping them below
    // can't cut off another suite's request.
    const request = async (params?: Record<string, unknown>) => {
        const { data } = await platformActor
            .server()
            .request<ServerReply>('/', { params, headers: { 'X-Actor-Build': buildNumber } });
        return data;
    };

    const replies: ServerReply[] = [];
    try {
        replies.push(await request());
        replies.push(await request({ omitRequestId: true }));
    } finally {
        const runIds = new Set(replies.map(({ runId }) => runId));
        await Promise.all([...runIds].map(async (runId) => client.run(runId).abort()));
    }
    const [withId, withoutId] = replies;

    expect(withId.buildNumber, 'the request was answered by another build').toBe(buildNumber);
    // The SDK must detect the run itself; the platform-side checks below can't tell a correct client from a lucky one.
    expect(withId.isMultiTenant).toBe(true);
    expect(withId.chargedCount).toBe(1);
    expect(withId.requestId).toBeTruthy();
    // Matches the SDK's own message, not a platform rejection that might also mention the request ID.
    expect(withoutId.error).toMatch(/X-Actor-Request-ID header to Actor\.charge\(\)/);

    const run = (await client.run(withId.runId).get()) as { standby?: { deployment: string } } | undefined;
    expect(run?.standby?.deployment.startsWith('MULTI_TENANT')).toBe(true);
});

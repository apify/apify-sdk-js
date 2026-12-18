import { testActor } from '@apify/test-tools';

import { sdkActor } from './harness.js';

export const main = async () => {
    const { Actor } = await import('apify');

    await Actor.init({ gracefulShutdown: false });

    const aborting = Promise.withResolvers<void>();
    Actor.on('aborting', () => aborting.resolve());
    await Actor.apifyClient.run(Actor.configuration.actorRunId!).abort({ gracefully: true });
    await aborting.promise;

    // Synchronously, as a crawler relies on it to pause before it starts dispatching requests.
    let replayed = false;
    Actor.on('aborting', () => {
        replayed = true;
    });
    await Actor.setValue('REPLAYED', replayed);

    await Actor.exit();
};

const actor = sdkActor('actor-events-replay', import.meta.filename, main);

testActor(actor, 'an aborting event is replayed to a listener registered after it', async ({ expect, run }) => {
    const result = await run({ input: {} });
    const replayed = await result.getRecord('REPLAYED');

    expect(replayed?.value, 'the late listener was not called synchronously').toBe(true);
});

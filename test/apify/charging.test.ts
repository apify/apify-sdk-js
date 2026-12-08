import {
    createStorageTransaction,
    Dataset,
    EventType,
    MemoryStorageBackend,
    withDirectStorageAccess,
    withStorageTransaction,
} from '@crawlee/core';
import { Actor } from 'apify';
import type { ActorClient, KeyValueStoreResource, RunClient } from 'apify-client';
import { KeyValueStoreClient } from 'apify-client';
import type { MockInstance } from 'vitest';
import { afterEach, beforeEach, describe, expect, onTestFinished, test } from 'vitest';

import log from '@apify/log';

import { CHARGING_STATE_KEY, DEFAULT_DATASET_ITEM_EVENT } from '../../src/charging.js';
import { createIsolatedActor, initIsolatedDefaultActor, useInMemoryStorage } from '../createIsolatedActor.js';
import { resetGlobalState } from '../resetGlobalState.js';

/**
 * Sets up environment variables to simulate running on the Apify platform.
 * Use this when you need to test behavior that depends on actual pricing info.
 */
function setUpPlatformEnv(
    options: {
        maxTotalChargeUsd?: string;
        pricingInfo?: Record<
            string,
            {
                eventTitle: string;
                eventPriceUsd: number;
                eventDescription?: string;
            }
        >;
        chargedEventCounts?: Record<string, number>;
    } = {},
) {
    delete process.env.ACTOR_TEST_PAY_PER_EVENT;

    process.env.APIFY_IS_AT_HOME = '1';
    process.env.APIFY_TOKEN = 'test-token';
    process.env.ACTOR_RUN_ID = 'test-run-id';

    if (options.maxTotalChargeUsd !== undefined) {
        process.env.ACTOR_MAX_TOTAL_CHARGE_USD = options.maxTotalChargeUsd;
    }

    if (options.pricingInfo !== undefined) {
        process.env.APIFY_ACTOR_PRICING_INFO = JSON.stringify({
            pricingModel: 'PAY_PER_EVENT',
            pricingPerEvent: {
                actorChargeEvents: options.pricingInfo,
            },
        });
    }

    process.env.APIFY_CHARGED_ACTOR_EVENT_COUNTS = JSON.stringify(options.chargedEventCounts ?? {});

    // `Actor.init()` reads the tracked child runs from the default key-value store.
    vitest.spyOn(KeyValueStoreClient.prototype, 'get').mockResolvedValue({ id: 'default' } as KeyValueStoreResource);
    vitest.spyOn(KeyValueStoreClient.prototype, 'getRecord').mockResolvedValue(undefined);
}

/**
 * Sets up environment variables for local pay-per-event testing.
 * In local mode, events missing from the pricing info cost 1 USD.
 */
function setUpLocalTestEnv(options: { maxTotalChargeUsd?: string } = {}) {
    process.env.ACTOR_TEST_PAY_PER_EVENT = '1';

    if (options.maxTotalChargeUsd !== undefined) {
        process.env.ACTOR_MAX_TOTAL_CHARGE_USD = options.maxTotalChargeUsd;
    }
}

describe('ChargingManager', () => {
    beforeEach(() => {
        // Default to local test mode - individual tests can switch to platform mode.
        // The tests that assert on charging share one storage directory, and crawlee caches
        // storage instances per directory, so the cache has to go between tests.
        resetGlobalState();
        setUpLocalTestEnv({ maxTotalChargeUsd: '10' });
    });

    afterEach(() => {
        // The isolated default Actor exits itself and is dropped via
        // initIsolatedDefaultActor's onTestFinished hook; here we only own env.
        delete process.env.ACTOR_TEST_PAY_PER_EVENT;
        delete process.env.ACTOR_MAX_TOTAL_CHARGE_USD;
        delete process.env.APIFY_ACTOR_PRICING_INFO;
        delete process.env.APIFY_CHARGED_ACTOR_EVENT_COUNTS;
        delete process.env.APIFY_IS_AT_HOME;
        delete process.env.APIFY_TOKEN;
        delete process.env.ACTOR_RUN_ID;
        delete process.env.ACTOR_ID;
        delete process.env.APIFY_META_ORIGIN;
    });

    describe('charge()', () => {
        test('should return eventChargeLimitReached=false when count=0 even after hitting budget limit', async () => {
            await initIsolatedDefaultActor();

            // First, hit the budget limit with a large charge
            const limitResult = await Actor.charge({
                eventName: 'test-event-limit',
                count: 1000,
            });
            expect(limitResult.eventChargeLimitReached).toBe(true);
            expect(limitResult.chargedCount).toBeLessThan(1000);

            // Then verify that count=0 still returns false for eventChargeLimitReached
            const zeroResult = await Actor.charge({
                eventName: 'test-event-limit',
                count: 0,
            });
            expect(zeroResult.eventChargeLimitReached).toBe(false);
            expect(zeroResult.chargedCount).toBe(0);
        });

        test('should ignore a negative count and leave the local charge state unchanged', async () => {
            // Local PPE mode (beforeEach): every event costs $1, maxTotalChargeUsd is 10.
            await initIsolatedDefaultActor();

            const first = await Actor.charge({ eventName: 'test-event', count: 2 });
            expect(first.chargedCount).toBe(2);

            const chargingManager = Actor.getChargingManager();
            const before = chargingManager.getChargedEventCount('test-event');

            const negative = await Actor.charge({ eventName: 'test-event', count: -1 });
            expect(negative.chargedCount).toBe(0);
            expect(negative.eventChargeLimitReached).toBe(false);

            expect(chargingManager.getChargedEventCount('test-event')).toBe(before);
        });

        test('should charge events when ACTOR_MAX_TOTAL_CHARGE_USD is set to "" (cost-unlimited)', async () => {
            process.env.ACTOR_MAX_TOTAL_CHARGE_USD = '';

            // Set pricing info via env vars (as if coming from platform)
            process.env.APIFY_ACTOR_PRICING_INFO = JSON.stringify({
                pricingModel: 'PAY_PER_EVENT',
                pricingPerEvent: {
                    actorChargeEvents: {
                        foobar: {
                            eventTitle: 'Foo bar',
                            eventPriceUsd: 0.1,
                            eventDescription: 'Foo foo bar bar',
                        },
                    },
                },
            });
            process.env.APIFY_CHARGED_ACTOR_EVENT_COUNTS = JSON.stringify({});

            const { serviceLocator } = await initIsolatedDefaultActor();
            useInMemoryStorage(serviceLocator);

            const chargeResult = await Actor.charge({
                eventName: 'foobar',
                count: 4,
            });

            expect(chargeResult.chargedCount).toBe(4);
            expect(chargeResult.eventChargeLimitReached).toBe(false);
        });

        test('should push one item via pushData when the budget cannot cover one', async () => {
            setUpPlatformEnv({
                maxTotalChargeUsd: '1.5',
                pricingInfo: {
                    'some-event': {
                        eventTitle: 'Some Event',
                        eventPriceUsd: 1.0,
                    },
                    'another-event': {
                        eventTitle: 'Another Event',
                        eventPriceUsd: 1.0,
                    },
                },
            });

            const { serviceLocator } = await initIsolatedDefaultActor();
            useInMemoryStorage(serviceLocator);

            // Mock the API client charge method
            const chargeSpy = vitest.fn().mockResolvedValue(undefined);
            vitest.spyOn(Actor.apifyClient, 'run').mockReturnValue({
                charge: chargeSpy,
            } as any);

            // Exhaust most of the budget (events cost $1 each)
            const result1 = await Actor.charge({
                eventName: 'some-event',
                count: 1,
            }); // Costs $1, leaving $0.5
            expect(result1.chargedCount).toBe(1);
            expect(chargeSpy).toHaveBeenCalledTimes(1);
            expect(chargeSpy).toHaveBeenCalledWith({
                eventName: 'some-event',
                count: 1,
            });

            chargeSpy.mockClear();

            // Now try to push 10 items - budget only allows 0 more events at $1 each
            // pushData pushes 1 item so that the platform detects the exhausted budget
            const result = await Actor.pushData(Array(10).fill({ hello: 'world' }), 'another-event');

            // The API receives the charge of the pushed item
            expect(chargeSpy).toHaveBeenCalledTimes(1);
            expect(chargeSpy).toHaveBeenCalledWith({
                eventName: 'another-event',
                count: 1,
            });

            // The item doesn't fit within the budget, so it's not reported as charged
            expect(result).toBeDefined();
            expect(result!.chargedCount).toBe(0);
            expect(result!.eventChargeLimitReached).toBe(true);

            // Verify exactly 1 item was pushed
            const dataset = await Actor.openDataset();
            const items = await dataset.getData();
            expect(items.items).toHaveLength(1);
        });

        test('should push one item via pushData when the budget starts fully depleted', async () => {
            setUpPlatformEnv({
                maxTotalChargeUsd: '0.10',
                pricingInfo: {
                    'my-event': {
                        eventTitle: 'My Event',
                        eventPriceUsd: 0.1,
                    },
                },
                // Budget is already fully used up
                chargedEventCounts: { 'my-event': 1 },
            });

            const { serviceLocator } = await initIsolatedDefaultActor();
            useInMemoryStorage(serviceLocator);

            const chargeSpy = vitest.fn().mockResolvedValue(undefined);
            vitest.spyOn(Actor.apifyClient, 'run').mockReturnValue({
                charge: chargeSpy,
            } as any);

            const result = await Actor.pushData([{ a: 1 }, { b: 2 }, { c: 3 }], 'my-event');

            // Budget is fully depleted → pushData pushes 1 item, which doesn't fit within the budget
            expect(result).toBeDefined();
            expect(result!.chargedCount).toBe(0);
            expect(result!.eventChargeLimitReached).toBe(true);

            expect(chargeSpy).toHaveBeenCalledTimes(1);
            expect(chargeSpy).toHaveBeenCalledWith({
                eventName: 'my-event',
                count: 1,
            });

            const dataset = await Actor.openDataset();
            const items = await dataset.getData();
            expect(items.items).toHaveLength(1);
        });

        test('should verify charge API call with count=0 vs count>0', async () => {
            setUpPlatformEnv({
                maxTotalChargeUsd: '10.0',
                pricingInfo: {
                    'test-event': {
                        eventTitle: 'Test Event',
                        eventPriceUsd: 1.0,
                    },
                },
            });

            const { serviceLocator } = await initIsolatedDefaultActor();
            useInMemoryStorage(serviceLocator);

            // Mock the API client charge method
            const chargeSpy = vitest.fn().mockResolvedValue(undefined);
            vitest.spyOn(Actor.apifyClient, 'run').mockReturnValue({
                charge: chargeSpy,
            } as any);

            // Call charge with count=0 - this should NOT call the API
            const result1 = await Actor.charge({
                eventName: 'test-event',
                count: 0,
            });
            expect(chargeSpy).not.toHaveBeenCalled();
            expect(result1.chargedCount).toBe(0);

            // Call charge with count=1 - this SHOULD call the API
            const result2 = await Actor.charge({
                eventName: 'test-event',
                count: 1,
            });
            expect(chargeSpy).toHaveBeenCalledTimes(1);
            expect(chargeSpy).toHaveBeenCalledWith({
                eventName: 'test-event',
                count: 1,
            });

            await Actor.charge({ eventName: 'test-event', requestId: 'some-request-id' });
            expect(chargeSpy).toHaveBeenLastCalledWith({
                eventName: 'test-event',
                count: 1,
                requestId: 'some-request-id',
            });
            expect(result2.chargedCount).toBe(1);
        });

        /** Starts a multi-tenant Server Actor run whose Actor has the given pricing history. */
        async function initMultiTenantActor(pricingInfos: unknown[], chargedEventCounts: Record<string, number> = {}) {
            setUpPlatformEnv();
            process.env.APIFY_META_ORIGIN = 'STANDBY';
            process.env.ACTOR_ID = 'test-actor-id';
            // What the platform sets in multi-tenant runs; detection must not stop at this empty snapshot.
            process.env.APIFY_ACTOR_PRICING_INFO = '{}';

            const runGetSpy = vitest.fn().mockResolvedValue({
                standby: { deployment: 'MULTI_TENANT_PAYING_USERS' },
                options: {},
                chargedEventCounts,
            });
            const actorGetSpy = vitest.fn().mockResolvedValue({ pricingInfos });
            const chargeSpy = vitest.fn().mockResolvedValue(undefined);

            // Spies must be in place before init(), which preheats both fetches.
            const isolated = createIsolatedActor();
            vitest
                .spyOn(isolated.actor.apifyClient, 'run')
                .mockReturnValue({ get: runGetSpy, charge: chargeSpy } as unknown as RunClient);
            vitest
                .spyOn(isolated.actor.apifyClient, 'actor')
                .mockReturnValue({ get: actorGetSpy } as unknown as ActorClient);
            Actor.setDefaultInstance(isolated.actor);
            onTestFinished(async () => {
                await isolated.actor.exit({ exit: false }).catch(() => {});
                Actor.setDefaultInstance();
            });
            await isolated.actor.init();
            useInMemoryStorage(isolated.serviceLocator);

            return { runGetSpy, actorGetSpy, chargeSpy };
        }

        const ppe = (eventPriceUsd: number, startedAt = new Date('2020-01-01')) => ({
            pricingModel: 'PAY_PER_EVENT',
            startedAt,
            pricingPerEvent: { actorChargeEvents: { 'test-event': { eventTitle: 'Test Event', eventPriceUsd } } },
        });

        test('should charge via Actor pricing and require requestId in a multi-tenant Server Actor run', async () => {
            // Shared-pool runs carry no pricing snapshot, so the SDK must fall back to the Actor's pricing history.
            const { runGetSpy, actorGetSpy, chargeSpy } = await initMultiTenantActor([
                ppe(1, new Date('2020-01-01')),
                ppe(2, new Date('2021-01-01')),
                ppe(3, new Date('2999-01-01')),
            ]);

            // Latest `startedAt <= now`, not the last entry (a scheduled future change).
            expect(Actor.getChargingManager().getPricingInfo()).toMatchObject({
                isPayPerEvent: true,
                maxTotalChargeUsd: Infinity,
                perEventPrices: { 'test-event': 2 },
            });

            for (const requestId of [undefined, '']) {
                await expect(Actor.charge({ eventName: 'test-event', requestId })).rejects.toThrow(/requestId/);
            }
            expect(chargeSpy).not.toHaveBeenCalled();

            await expect(
                Actor.charge({ eventName: 'apify-default-dataset-item', requestId: 'some-request-id' }),
            ).rejects.toThrow(/synthetic/);

            const result = await Actor.charge({ eventName: 'test-event', requestId: 'some-request-id' });
            expect(result.chargedCount).toBe(1);
            expect(chargeSpy).toHaveBeenCalledWith(expect.objectContaining({ requestId: 'some-request-id' }));
            // Preheated in init() and cached, so charge() didn't refetch.
            expect(runGetSpy).toHaveBeenCalledTimes(1);
            expect(actorGetSpy).toHaveBeenCalledTimes(1);
        });

        test('leaves counting and deduplication to the platform in a multi-tenant Server Actor run', async () => {
            // The run-wide counts mix all callers, so they must not show up as this run's counts.
            const { chargeSpy } = await initMultiTenantActor([ppe(1)], { 'test-event': 7 });

            for (const requestId of ['request-a', 'request-b']) {
                const result = await Actor.charge({ eventName: 'test-event', idempotencyKey: 'shared-key', requestId });
                expect(result.chargedCount).toBe(1);
            }

            expect(chargeSpy).toHaveBeenCalledTimes(2);
            expect(Actor.getChargingManager().getChargedEventCount('test-event')).toBe(0);
        });

        test('ignores a charge without requestId in a multi-tenant run without pay-per-event pricing', async () => {
            const { chargeSpy } = await initMultiTenantActor([]);

            expect((await Actor.charge({ eventName: 'test-event' })).chargedCount).toBe(0);
            expect(chargeSpy).not.toHaveBeenCalled();
        });

        test('rejects pushData() with a charged event in a multi-tenant run before pushing anything', async () => {
            const { chargeSpy } = await initMultiTenantActor([ppe(1)]);

            await expect(Actor.pushData([{ id: 1 }], 'test-event')).rejects.toThrow(/multi-tenant/);

            expect((await (await Actor.openDataset()).getData()).items).toEqual([]);
            expect(chargeSpy).not.toHaveBeenCalled();
        });

        test('forwards the idempotency key the platform deduplicates on', async () => {
            setUpPlatformEnv({
                maxTotalChargeUsd: '10.0',
                pricingInfo: {
                    'test-event': {
                        eventTitle: 'Test Event',
                        eventPriceUsd: 1.0,
                    },
                },
            });

            const { serviceLocator } = await initIsolatedDefaultActor();
            useInMemoryStorage(serviceLocator);

            const chargeSpy = vitest.fn().mockResolvedValue(undefined);
            // Only `charge()` is exercised, so a partial stand-in is enough for the whole run client.
            vitest.spyOn(Actor.apifyClient, 'run').mockReturnValue({ charge: chargeSpy } as unknown as RunClient);

            await Actor.charge({ eventName: 'test-event', count: 2, idempotencyKey: 'request-42-test-event' });

            expect(chargeSpy).toHaveBeenCalledWith({
                eventName: 'test-event',
                count: 2,
                idempotencyKey: 'request-42-test-event',
            });
        });

        describe('with an idempotency key', () => {
            /** Starts a platform PPE run with the run client's `charge()` replaced by a spy. */
            async function initPlatformActorWithChargeSpy(
                options: { maxTotalChargeUsd?: string; prices?: Record<string, number> } = {},
            ) {
                setUpPlatformEnv({
                    maxTotalChargeUsd: options.maxTotalChargeUsd ?? '10.0',
                    pricingInfo: Object.fromEntries(
                        Object.entries(options.prices ?? { search: 1.0, scrape: 2.0 }).map(([name, price]) => [
                            name,
                            { eventTitle: name, eventPriceUsd: price },
                        ]),
                    ),
                });

                const { serviceLocator } = await initIsolatedDefaultActor();
                useInMemoryStorage(serviceLocator);

                const chargeSpy = vitest.fn().mockResolvedValue(undefined);
                vitest.spyOn(Actor.apifyClient, 'run').mockReturnValue({ charge: chargeSpy } as unknown as RunClient);

                return { chargeSpy, chargingManager: Actor.getChargingManager() };
            }

            test('rejects a blank key', async () => {
                const { chargeSpy } = await initPlatformActorWithChargeSpy();

                for (const idempotencyKey of ['', '   ']) {
                    await expect(Actor.charge({ eventName: 'search', idempotencyKey })).rejects.toThrow(
                        'must not be blank',
                    );
                }

                expect(chargeSpy).not.toHaveBeenCalled();
            });

            test('skips a repeat of the key, both at the API and in the local charging state', async () => {
                const { chargeSpy, chargingManager } = await initPlatformActorWithChargeSpy();
                const warningSpy = vitest.spyOn(log, 'warning').mockImplementation(() => {});

                const first = await Actor.charge({ eventName: 'search', count: 2, idempotencyKey: 'key-1' });
                expect(first.chargedCount).toBe(2);

                // The repeat reports what was charged under this key originally, whatever count it asks for.
                const repeated = await Actor.charge({ eventName: 'search', count: 1, idempotencyKey: 'key-1' });
                expect(repeated.chargedCount).toBe(2);
                expect(chargingManager.getChargedEventCount('search')).toBe(2);
                expect(chargeSpy).toHaveBeenCalledTimes(1);

                // A distinct key is charged as usual.
                await Actor.charge({ eventName: 'search', count: 1, idempotencyKey: 'key-2' });
                expect(chargingManager.getChargedEventCount('search')).toBe(3);
                expect(chargeSpy).toHaveBeenCalledTimes(2);

                // Like on the platform, the key alone decides - a repeat naming another event is skipped with a warning.
                const otherEvent = await Actor.charge({ eventName: 'scrape', count: 1, idempotencyKey: 'key-1' });
                expect(otherEvent.chargedCount).toBe(0);
                expect(chargingManager.getChargedEventCount('scrape')).toBe(0);
                expect(chargeSpy).toHaveBeenCalledTimes(2);
                expect(warningSpy).toHaveBeenCalledWith(
                    expect.stringContaining("was already used to charge for event 'search'"),
                );
            });

            test('skips a repeat of events the API never receives', async () => {
                const { chargeSpy, chargingManager } = await initPlatformActorWithChargeSpy({
                    prices: { [DEFAULT_DATASET_ITEM_EVENT]: 0.5, search: 1.0 },
                });
                vitest.spyOn(log, 'warning').mockImplementation(() => {});

                // A synthetic and an unknown event both skip the API, yet each one is counted locally.
                for (const [eventName, idempotencyKey] of [
                    [DEFAULT_DATASET_ITEM_EVENT, 'key-1'],
                    ['typo-event', 'key-2'],
                ]) {
                    await Actor.charge({ eventName, idempotencyKey });
                    await Actor.charge({ eventName, idempotencyKey });
                    expect(chargingManager.getChargedEventCount(eventName)).toBe(1);
                }

                expect(chargeSpy).not.toHaveBeenCalled();
            });

            test('forgets the key after three minutes', async () => {
                vitest.useFakeTimers();
                onTestFinished(() => {
                    vitest.useRealTimers();
                });

                const { chargeSpy, chargingManager } = await initPlatformActorWithChargeSpy();

                await Actor.charge({ eventName: 'search', idempotencyKey: 'key-1' });

                // Just inside the window the key is still remembered.
                vitest.advanceTimersByTime(170_000);
                await Actor.charge({ eventName: 'search', idempotencyKey: 'key-1' });
                expect(chargeSpy).toHaveBeenCalledTimes(1);

                // Once the window has passed the key is forgotten and the charge goes out again.
                vitest.advanceTimersByTime(10_000);
                await Actor.charge({ eventName: 'search', idempotencyKey: 'key-1' });
                expect(chargingManager.getChargedEventCount('search')).toBe(2);
                expect(chargeSpy).toHaveBeenCalledTimes(2);
            });

            test('charges once for concurrent calls under one key', async () => {
                const { chargeSpy, chargingManager } = await initPlatformActorWithChargeSpy();

                const results = await Promise.all(
                    Array.from({ length: 5 }, async () =>
                        Actor.charge({ eventName: 'search', idempotencyKey: 'key-1' }),
                    ),
                );

                expect(results.map(({ chargedCount }) => chargedCount)).toStrictEqual([1, 1, 1, 1, 1]);
                expect(chargingManager.getChargedEventCount('search')).toBe(1);
                expect(chargeSpy).toHaveBeenCalledTimes(1);
            });

            test('counts a charge whose API call failed only once it is retried', async () => {
                const { chargeSpy, chargingManager } = await initPlatformActorWithChargeSpy();

                chargeSpy.mockRejectedValueOnce(new Error('request failed'));
                await expect(Actor.charge({ eventName: 'search', idempotencyKey: 'key-1' })).rejects.toThrow(
                    'request failed',
                );
                expect(chargingManager.getChargedEventCount('search')).toBe(0);

                // The platform may have received the failed request anyway, so the retry goes out under the same key.
                const retried = await Actor.charge({ eventName: 'search', idempotencyKey: 'key-1' });
                expect(retried.chargedCount).toBe(1);
                expect(chargingManager.getChargedEventCount('search')).toBe(1);
                expect(chargeSpy).toHaveBeenCalledTimes(2);
            });

            test('skips a repeat of the key off the platform, where no API call is made at all', async () => {
                await initIsolatedDefaultActor();
                const chargingManager = Actor.getChargingManager();

                expect(
                    (await Actor.charge({ eventName: 'search', count: 2, idempotencyKey: 'key-1' })).chargedCount,
                ).toBe(2);
                expect(
                    (await Actor.charge({ eventName: 'search', count: 2, idempotencyKey: 'key-1' })).chargedCount,
                ).toBe(2);
                expect(chargingManager.getChargedEventCount('search')).toBe(2);
            });

            test('remembers the count within the budget and registers the full count', async () => {
                const { chargeSpy, chargingManager } = await initPlatformActorWithChargeSpy({
                    maxTotalChargeUsd: '2.0',
                });

                // The budget covers two events, while the platform receives all five and bills up to the budget.
                expect(
                    (await Actor.charge({ eventName: 'search', count: 5, idempotencyKey: 'key-1' })).chargedCount,
                ).toBe(2);
                expect(chargeSpy).toHaveBeenCalledWith({ eventName: 'search', count: 5, idempotencyKey: 'key-1' });

                expect(
                    (await Actor.charge({ eventName: 'search', count: 5, idempotencyKey: 'key-1' })).chargedCount,
                ).toBe(2);
                expect(chargingManager.getChargedEventCount('search')).toBe(5);
                expect(chargeSpy).toHaveBeenCalledTimes(1);
            });
        });

        describe('with an unknown event', () => {
            let loggerWarnSpy: MockInstance;

            beforeEach(() => {
                loggerWarnSpy = vitest.spyOn(log, 'warning').mockImplementation(() => {});
            });

            test('when on the platform should ignore it and log a warning', async () => {
                setUpPlatformEnv({
                    maxTotalChargeUsd: '10.0',
                    pricingInfo: {},
                });

                await initIsolatedDefaultActor();
                const chargingManager = Actor.getChargingManager();

                const chargeResult = await chargingManager.charge({
                    eventName: 'unknown-event',
                    count: 5,
                });

                expect(chargeResult).toStrictEqual({
                    chargedCount: 5,
                    eventChargeLimitReached: false,
                    chargeableWithinLimit: {},
                });
                expect(loggerWarnSpy).toHaveBeenCalledWith("Attempting to charge for an unknown event 'unknown-event'");
            });

            test('when running locally should pretend to charge it', async () => {
                setUpLocalTestEnv({ maxTotalChargeUsd: '10' });

                await initIsolatedDefaultActor();
                const chargingManager = Actor.getChargingManager();

                const chargeResult = await chargingManager.charge({
                    eventName: 'unknown-event',
                    count: 3,
                });

                expect(chargeResult).toStrictEqual({
                    chargedCount: 3,
                    eventChargeLimitReached: false,
                    chargeableWithinLimit: {},
                });
                expect(loggerWarnSpy).not.toHaveBeenCalled();
            });

            test('when running locally should price it at $1, while known events keep their loaded price', async () => {
                setUpLocalTestEnv({ maxTotalChargeUsd: '10' });
                process.env.APIFY_ACTOR_PRICING_INFO = JSON.stringify({
                    pricingModel: 'PAY_PER_EVENT',
                    pricingPerEvent: {
                        actorChargeEvents: { 'known-event': { eventTitle: 'Known', eventPriceUsd: 5 } },
                    },
                });
                process.env.APIFY_CHARGED_ACTOR_EVENT_COUNTS = '{}';

                await initIsolatedDefaultActor();
                const chargingManager = Actor.getChargingManager();

                expect(chargingManager.calculateMaxEventChargeCountWithinLimit('known-event')).toBe(2);
                expect(chargingManager.calculatePushDataLimit(5, { eventName: 'known-event' })).toBe(2);

                const chargeResult = await chargingManager.charge({ eventName: 'unknown-event', count: 4 });
                expect(chargeResult.chargeableWithinLimit).toStrictEqual({ 'known-event': 1 });
            });
        });
    });

    describe('calculateMaxEventChargeCountWithinLimit()', () => {
        test('should not return negative values when budget is overdrawn', async () => {
            setUpPlatformEnv({
                maxTotalChargeUsd: '0.00025',
                pricingInfo: {
                    event: {
                        eventTitle: 'Event',
                        eventPriceUsd: 0.0003,
                    },
                    'apify-actor-start': {
                        eventTitle: 'Actor start',
                        eventPriceUsd: 0.00005,
                    },
                },
                // Already charged 2 events worth $0.00035, which exceeds the $0.00025 budget
                chargedEventCounts: {
                    event: 1,
                    'apify-actor-start': 1,
                },
            });

            await initIsolatedDefaultActor();

            const chargingManager = Actor.getChargingManager();
            const maxCount = chargingManager.calculateMaxEventChargeCountWithinLimit('event');

            expect(maxCount).toBe(0);
        });

        test('should fallback to infinity for unknown event on the platform', async () => {
            setUpPlatformEnv({
                maxTotalChargeUsd: '0.00025',
                pricingInfo: {},
            });

            await initIsolatedDefaultActor();
            const chargingManager = Actor.getChargingManager();

            const maxCount = chargingManager.calculateMaxEventChargeCountWithinLimit('unknown-event');

            expect(maxCount).toBe(Infinity);
        });
    });

    describe('calculatePushDataLimit()', () => {
        test('allows every item when the budget covers them', async () => {
            setUpLocalTestEnv({ maxTotalChargeUsd: '10' });

            await initIsolatedDefaultActor();

            expect(Actor.getChargingManager().calculatePushDataLimit(3, { eventName: 'test-event' })).toBe(3);
        });

        test('caps the item count at what the budget covers', async () => {
            setUpPlatformEnv({
                maxTotalChargeUsd: '0.15',
                pricingInfo: {
                    'expensive-event': {
                        eventTitle: 'Expensive',
                        eventPriceUsd: 0.1,
                    },
                },
            });

            await initIsolatedDefaultActor();

            // $0.15 / $0.1 = 1, and the budget is not depleted yet, so there is no overcharge.
            expect(Actor.getChargingManager().calculatePushDataLimit(5, { eventName: 'expensive-event' })).toBe(1);
        });

        test('counts the synthetic dataset-item event towards the price', async () => {
            setUpPlatformEnv({
                maxTotalChargeUsd: '0.05',
                pricingInfo: {
                    [DEFAULT_DATASET_ITEM_EVENT]: {
                        eventTitle: 'Dataset Item',
                        eventPriceUsd: 0.01,
                    },
                },
            });

            await initIsolatedDefaultActor();

            expect(Actor.getChargingManager().calculatePushDataLimit(10, { isDefaultDataset: true })).toBe(5);
        });

        test('adds up the explicit and synthetic prices on the default dataset', async () => {
            setUpPlatformEnv({
                maxTotalChargeUsd: '0.15',
                pricingInfo: {
                    [DEFAULT_DATASET_ITEM_EVENT]: {
                        eventTitle: 'Dataset Item',
                        eventPriceUsd: 0.01,
                    },
                    'custom-event': {
                        eventTitle: 'Custom',
                        eventPriceUsd: 0.04,
                    },
                },
            });

            await initIsolatedDefaultActor();

            // One item costs $0.05, not $0.04 - pushing it charges both events.
            expect(
                Actor.getChargingManager().calculatePushDataLimit(10, {
                    eventName: 'custom-event',
                    isDefaultDataset: true,
                }),
            ).toBe(3);
        });

        test('lets one item through to overcharge when the budget is depleted', async () => {
            setUpPlatformEnv({
                maxTotalChargeUsd: '0.05',
                pricingInfo: {
                    'expensive-event': {
                        eventTitle: 'Expensive',
                        eventPriceUsd: 0.1,
                    },
                },
            });

            await initIsolatedDefaultActor();

            expect(Actor.getChargingManager().calculatePushDataLimit(2, { eventName: 'expensive-event' })).toBe(1);
        });

        test('lets nothing through once strictly over budget', async () => {
            setUpPlatformEnv({
                maxTotalChargeUsd: '0.10',
                pricingInfo: {
                    'my-event': {
                        eventTitle: 'My Event',
                        eventPriceUsd: 0.1,
                    },
                },
                // $0.20 charged against a $0.10 budget - an overcharge already happened.
                chargedEventCounts: { 'my-event': 2 },
            });

            await initIsolatedDefaultActor();

            expect(Actor.getChargingManager().calculatePushDataLimit(3, { eventName: 'my-event' })).toBe(0);
        });

        test('allows every item when the Actor is not pay-per-event', async () => {
            delete process.env.ACTOR_TEST_PAY_PER_EVENT;

            await initIsolatedDefaultActor();

            expect(Actor.getChargingManager().calculatePushDataLimit(3, { isDefaultDataset: true })).toBe(3);
        });
    });

    describe('synthetic dataset item event', () => {
        // These runs push through the storage the Actor installs for itself, which is what a local
        // `ACTOR_TEST_PAY_PER_EVENT` run does. Local pay-per-event testing prices every event at
        // $1, so a budget in dollars is also an item count.
        test('is charged for pushes that do not go through Actor.pushData()', async () => {
            setUpLocalTestEnv({ maxTotalChargeUsd: '10' });
            await initIsolatedDefaultActor();

            const dataset = await Actor.openDataset();
            await dataset.pushData([{ a: 1 }, { b: 2 }]);

            expect(Actor.getChargingManager().getChargedEventCount(DEFAULT_DATASET_ITEM_EVENT)).toBe(2);
        });

        test('trims a push the remaining budget cannot cover', async () => {
            setUpLocalTestEnv({ maxTotalChargeUsd: '2' });
            await initIsolatedDefaultActor();

            const dataset = await Actor.openDataset();
            await dataset.pushData([{ a: 1 }, { b: 2 }, { c: 3 }, { d: 4 }]);

            const { items } = await dataset.getData();
            expect(items).toHaveLength(2);
            expect(Actor.getChargingManager().getChargedEventCount(DEFAULT_DATASET_ITEM_EVENT)).toBe(2);
        });

        test('is not charged for a named dataset', async () => {
            setUpLocalTestEnv({ maxTotalChargeUsd: '10' });
            await initIsolatedDefaultActor();

            const dataset = await Actor.openDataset('some-other-dataset');
            await dataset.pushData([{ a: 1 }, { b: 2 }]);

            expect(Actor.getChargingManager().getChargedEventCount(DEFAULT_DATASET_ITEM_EVENT)).toBe(0);
        });

        test('is reported by pushData() without an explicit event name', async () => {
            setUpLocalTestEnv({ maxTotalChargeUsd: '10' });
            // The static `Actor.pushData(item)` overload is typed as returning nothing, so the
            // charge result is asserted through the instance the static API delegates to.
            const { actor } = await initIsolatedDefaultActor();

            const result = await actor.pushData([{ a: 1 }, { b: 2 }]);

            expect(result.chargedCount).toBe(2);
            expect(result.eventChargeLimitReached).toBe(false);
        });

        test('is priced into a pushData() with an explicit event name', async () => {
            setUpLocalTestEnv({ maxTotalChargeUsd: '4' });
            const { actor } = await initIsolatedDefaultActor();

            // Each item costs $2 here, the explicit event plus the synthetic one.
            const result = await actor.pushData([{ a: 1 }, { b: 2 }, { c: 3 }, { d: 4 }], 'my-event');

            expect(result.chargedCount).toBe(2);
            expect((await (await actor.openDataset()).getData()).items).toHaveLength(2);
            expect(actor.getChargingManager().getChargedEventCount(DEFAULT_DATASET_ITEM_EVENT)).toBe(2);
        });

        test('is not priced into a pushData() with an explicit event name on a caller-supplied backend', async () => {
            setUpLocalTestEnv({ maxTotalChargeUsd: '4' });
            const { actor } = await initIsolatedDefaultActor({ storage: new MemoryStorageBackend() });

            const result = await actor.pushData([{ a: 1 }, { b: 2 }, { c: 3 }, { d: 4 }, { e: 5 }], 'my-event');

            expect(result.chargedCount).toBe(4);
            expect(actor.getChargingManager().getChargedEventCount(DEFAULT_DATASET_ITEM_EVENT)).toBe(0);
        });

        test('keeps concurrent pushes within the budget', async () => {
            setUpLocalTestEnv({ maxTotalChargeUsd: '4' });
            await initIsolatedDefaultActor();

            // Without the charge lock all four pushes reserve against the same untouched budget and
            // 8 items land. Serialized, they get 2 + 2 + 1 + 0: the third push finds the budget spent
            // and pushes a single item so that the platform detects it, the fourth is already over budget.
            await Promise.all(Array.from({ length: 4 }, async () => Actor.pushData([{ a: 1 }, { b: 2 }])));

            const dataset = await Actor.openDataset();
            const { items } = await dataset.getData();

            expect(items).toHaveLength(5);
            expect(Actor.getChargingManager().getChargedEventCount(DEFAULT_DATASET_ITEM_EVENT)).toBe(5);
        });

        test('reports the item pushed past the budget as not charged', async () => {
            setUpLocalTestEnv({ maxTotalChargeUsd: '1.5' });
            const { actor } = await initIsolatedDefaultActor();

            expect((await actor.pushData([{ a: 1 }])).chargedCount).toBe(1);

            // The budget can't cover another item, so one item is pushed and counted, but not reported as charged.
            const result = await actor.pushData([{ b: 2 }, { c: 3 }]);
            expect(result.chargedCount).toBe(0);
            expect(result.eventChargeLimitReached).toBe(true);

            const dataset = await actor.openDataset();
            expect((await dataset.getData()).items).toHaveLength(2);
            expect(actor.getChargingManager().getChargedEventCount(DEFAULT_DATASET_ITEM_EVENT)).toBe(2);
        });

        test('is not charged for a caller-supplied backend, which is left to store everything', async () => {
            setUpPlatformEnv({
                maxTotalChargeUsd: '0.01',
                pricingInfo: {
                    [DEFAULT_DATASET_ITEM_EVENT]: {
                        eventTitle: 'Dataset Item',
                        eventPriceUsd: 0.01,
                    },
                },
            });
            // The platform only counts items it stores itself, so a budget worth a single item must
            // neither be spent nor trim the push.
            const { actor } = await initIsolatedDefaultActor({ storage: new MemoryStorageBackend() });

            const dataset = await actor.openDataset();
            await dataset.pushData([{ a: 1 }, { b: 2 }, { c: 3 }]);

            expect((await dataset.getData()).items).toHaveLength(3);
            expect(actor.getChargingManager().getChargedEventCount(DEFAULT_DATASET_ITEM_EVENT)).toBe(0);
        });

        test('warns that it is not charged when the run does not use Apify storage', async () => {
            setUpLocalTestEnv({ maxTotalChargeUsd: '10' });
            const warnings: string[] = [];
            vitest.spyOn(log, 'warning').mockImplementation((message) => void warnings.push(message));

            const { actor } = await initIsolatedDefaultActor({ storage: new MemoryStorageBackend() });

            expect(warnings.join('\n')).toContain('will not be charged for');

            await actor.pushData([{ a: 1 }, { b: 2 }]);
            expect(actor.getChargingManager().getChargedEventCount(DEFAULT_DATASET_ITEM_EVENT)).toBe(0);
        });

        test('explains the conflict when the backend is registered twice', async () => {
            setUpLocalTestEnv({ maxTotalChargeUsd: '10' });
            const { actor, serviceLocator } = createIsolatedActor();
            serviceLocator.setStorageBackend(new MemoryStorageBackend());

            await expect(actor.init({ storage: new MemoryStorageBackend() })).rejects.toThrow(
                /already registered with crawlee.*Actor\.init\(\{ storage \}\)/s,
            );
        });
    });

    describe('storage transactions', () => {
        test('charges the synthetic event once, at commit, for every push the transaction buffered', async () => {
            setUpLocalTestEnv({ maxTotalChargeUsd: '10' });
            await initIsolatedDefaultActor();
            const chargingManager = Actor.getChargingManager();

            let chargedInsideTransaction: number | undefined;

            await withStorageTransaction(async () => {
                await Actor.pushData([{ a: 1 }, { b: 2 }]);
                await Actor.pushData([{ c: 3 }]);
                chargedInsideTransaction = chargingManager.getChargedEventCount(DEFAULT_DATASET_ITEM_EVENT);
            });

            expect(chargedInsideTransaction).toBe(0);
            expect(chargingManager.getChargedEventCount(DEFAULT_DATASET_ITEM_EVENT)).toBe(3);
        });

        test('charges nothing for a rolled back transaction', async () => {
            setUpLocalTestEnv({ maxTotalChargeUsd: '10' });
            await initIsolatedDefaultActor();

            // The shape of a request handler that threw: the crawler rolls its transaction back and
            // retries the request, which must not pay for the discarded items twice.
            const transaction = createStorageTransaction();
            await transaction.run(async () => {
                await Actor.pushData([{ a: 1 }, { b: 2 }]);
            });
            transaction.rollback();
            transaction.dispose();

            const dataset = await Actor.openDataset();
            expect((await dataset.getData()).items).toHaveLength(0);
            expect(Actor.getChargingManager().getChargedEventCount(DEFAULT_DATASET_ITEM_EVENT)).toBe(0);
        });

        test('rejects pushing with an event name inside a transaction', async () => {
            setUpLocalTestEnv({ maxTotalChargeUsd: '10' });
            const { actor } = await initIsolatedDefaultActor();

            await withStorageTransaction(async () => {
                await expect(actor.pushData([{ a: 1 }], 'my-event')).rejects.toThrow(
                    /cannot be used inside a storage transaction/,
                );
            });

            expect(actor.getChargingManager().getChargedEventCount('my-event')).toBe(0);
        });

        test('charges for an event name when direct storage access opts out of the transaction', async () => {
            setUpLocalTestEnv({ maxTotalChargeUsd: '10' });
            const { actor } = await initIsolatedDefaultActor();

            const result = await withStorageTransaction(async () =>
                withDirectStorageAccess(async () => actor.pushData([{ a: 1 }, { b: 2 }], 'my-event')),
            );

            expect(result.chargedCount).toBe(2);
            expect(actor.getChargingManager().getChargedEventCount(DEFAULT_DATASET_ITEM_EVENT)).toBe(2);
        });
    });

    describe('charge() with overdrawn budget', () => {
        test('should send the charge to the platform when the budget cannot cover it', async () => {
            setUpPlatformEnv({
                maxTotalChargeUsd: '0.00025',
                pricingInfo: {
                    event: {
                        eventTitle: 'Event',
                        eventPriceUsd: 0.0003,
                    },
                    'apify-actor-start': {
                        eventTitle: 'Actor start',
                        eventPriceUsd: 0.00005,
                    },
                },
                // Already charged actor-start, leaving only $0.0002 which is less than the event cost
                chargedEventCounts: {
                    event: 0,
                    'apify-actor-start': 1,
                },
            });

            const { serviceLocator } = await initIsolatedDefaultActor();
            useInMemoryStorage(serviceLocator);

            // Mock the API client charge method
            const chargeSpy = vitest.fn().mockResolvedValue(undefined);
            vitest.spyOn(Actor.apifyClient, 'run').mockReturnValue({
                charge: chargeSpy,
            } as any);

            // Try to charge - the budget doesn't allow another event, so none is reported as charged,
            // but the platform receives the charge, so it detects the exhausted budget and terminates the run
            const chargeResult = await Actor.charge({
                eventName: 'event',
                count: 1,
            });
            expect(chargeResult.chargedCount).toBe(0);
            expect(chargeResult.eventChargeLimitReached).toBe(true);
            expect(chargeSpy).toHaveBeenCalledWith({
                eventName: 'event',
                count: 1,
            });

            chargeSpy.mockClear();

            // The run is now strictly over budget, so pushData writes and charges nothing
            const pushResult = await Actor.pushData([{ hello: 'world' }], 'event');
            expect(pushResult!.chargedCount).toBe(0);
            expect(pushResult!.eventChargeLimitReached).toBe(true);
            expect(chargeSpy).not.toHaveBeenCalled();
        });
    });

    describe('charge() over budget', () => {
        test('should report only the events that fit when count exceeds remaining budget', async () => {
            setUpLocalTestEnv({ maxTotalChargeUsd: '3' });

            await initIsolatedDefaultActor();

            // Budget is $3, events cost $1 each locally → max 3 events
            // Charge 2 events first to leave room for only 1 more
            const result1 = await Actor.charge({
                eventName: 'test-event',
                count: 2,
            });
            expect(result1.chargedCount).toBe(2);

            // Now only 1 event fits in the budget, but we ask for 5
            const result2 = await Actor.charge({
                eventName: 'test-event',
                count: 5,
            });
            expect(result2.chargedCount).toBe(1);
            expect(result2.eventChargeLimitReached).toBe(true);
            expect(Actor.getChargingManager().getChargedEventCount('test-event')).toBe(7);
        });

        test('should report the full count when it fits within budget', async () => {
            setUpLocalTestEnv({ maxTotalChargeUsd: '5' });

            await initIsolatedDefaultActor();

            // Budget is $5, events cost $1 each locally → max 5 events
            const result = await Actor.charge({
                eventName: 'test-event',
                count: 3,
            });
            expect(result.chargedCount).toBe(3);
            expect(result.eventChargeLimitReached).toBe(false);
        });

        test('should report no events when budget allows zero events', async () => {
            // In local test mode, all events cost $1 each, so a $0.5 budget means 0 events fit
            setUpLocalTestEnv({ maxTotalChargeUsd: '0.5' });

            await initIsolatedDefaultActor();

            // Budget is $0.5, events cost $1 each → maxEventChargeCount = 0
            const result = await Actor.charge({
                eventName: 'test-event',
                count: 1,
            });
            expect(result.chargedCount).toBe(0);
            expect(result.eventChargeLimitReached).toBe(true);
        });

        test('should report the full count when it exactly equals remaining budget', async () => {
            setUpLocalTestEnv({ maxTotalChargeUsd: '3' });

            await initIsolatedDefaultActor();

            // Budget is $3, events cost $1 each → exactly 3 events fit
            const result = await Actor.charge({
                eventName: 'test-event',
                count: 3,
            });
            expect(result.chargedCount).toBe(3);
            expect(result.eventChargeLimitReached).toBe(true); // limit is now reached
        });

        test('should send the charge to the platform so the run gets terminated', async () => {
            setUpPlatformEnv({
                maxTotalChargeUsd: '0.20',
                pricingInfo: {
                    task: {
                        eventTitle: 'Task',
                        eventPriceUsd: 0.1,
                    },
                },
                // Already charged 2 tasks = $0.20, budget fully used
                chargedEventCounts: { task: 2 },
            });

            const { serviceLocator } = await initIsolatedDefaultActor();
            useInMemoryStorage(serviceLocator);

            const chargeSpy = vitest.fn().mockResolvedValue(undefined);
            vitest.spyOn(Actor.apifyClient, 'run').mockReturnValue({
                charge: chargeSpy,
            } as any);

            // Budget is fully exhausted, but we try to charge 1 more
            const result = await Actor.charge({
                eventName: 'task',
                count: 1,
            });
            expect(result.chargedCount).toBe(0);
            expect(result.eventChargeLimitReached).toBe(true);
            expect(chargeSpy).toHaveBeenCalledWith({
                eventName: 'task',
                count: 1,
            });
        });

        test('should send charges to the platform when the counts already exceed the budget', async () => {
            setUpPlatformEnv({
                maxTotalChargeUsd: '1.00',
                pricingInfo: {
                    search: {
                        eventTitle: 'Search',
                        eventPriceUsd: 1,
                    },
                },
                chargedEventCounts: { search: 1_000_000 },
            });

            const { serviceLocator } = await initIsolatedDefaultActor();
            useInMemoryStorage(serviceLocator);

            const chargeSpy = vitest.fn().mockResolvedValue(undefined);
            vitest.spyOn(Actor.apifyClient, 'run').mockReturnValue({
                charge: chargeSpy,
            } as any);

            const result = await Actor.charge({ eventName: 'search', count: 3, idempotencyKey: 'key-1' });
            expect(result.chargedCount).toBe(0);
            expect(result.eventChargeLimitReached).toBe(true);

            // A repeat under the same key is not sent again
            await Actor.charge({ eventName: 'search', count: 3, idempotencyKey: 'key-1' });

            expect(chargeSpy).toHaveBeenCalledTimes(1);
            expect(chargeSpy).toHaveBeenCalledWith({ eventName: 'search', count: 3, idempotencyKey: 'key-1' });
            expect(Actor.getChargingManager().getChargedEventCount('search')).toBe(1_000_003);
        });

        test('should count synthetic events over budget locally without sending them', async () => {
            setUpPlatformEnv({
                maxTotalChargeUsd: '1.00',
                pricingInfo: {
                    [DEFAULT_DATASET_ITEM_EVENT]: {
                        eventTitle: 'Dataset item',
                        eventPriceUsd: 1,
                    },
                },
                chargedEventCounts: { [DEFAULT_DATASET_ITEM_EVENT]: 1 },
            });

            const { serviceLocator } = await initIsolatedDefaultActor();
            useInMemoryStorage(serviceLocator);

            const chargeSpy = vitest.fn().mockResolvedValue(undefined);
            vitest.spyOn(Actor.apifyClient, 'run').mockReturnValue({
                charge: chargeSpy,
            } as any);

            const result = await Actor.charge({ eventName: DEFAULT_DATASET_ITEM_EVENT, count: 1 });
            expect(result.chargedCount).toBe(0);
            expect(chargeSpy).not.toHaveBeenCalled();
            expect(Actor.getChargingManager().getChargedEventCount(DEFAULT_DATASET_ITEM_EVENT)).toBe(2);
        });
    });

    describe('charging log dataset', () => {
        test('logs every charge in local pay-per-event testing, with the exact price', async () => {
            process.env.APIFY_ACTOR_PRICING_INFO = JSON.stringify({
                pricingModel: 'PAY_PER_EVENT',
                pricingPerEvent: {
                    actorChargeEvents: { 'priced-event': { eventTitle: 'Priced event', eventPriceUsd: 0.00005 } },
                },
            });
            process.env.APIFY_CHARGED_ACTOR_EVENT_COUNTS = '{}';

            await initIsolatedDefaultActor({ storage: new MemoryStorageBackend() });
            await Actor.charge({ eventName: 'priced-event', count: 2, idempotencyKey: 'key-1' });

            const { items } = await (await Actor.openDataset('charging-log')).getData();
            expect(items).toStrictEqual([
                {
                    eventName: 'priced-event',
                    eventTitle: 'Priced event',
                    eventPriceUsd: 0.00005,
                    chargedCount: 2,
                    idempotencyKey: 'key-1',
                    timestamp: expect.any(String),
                },
            ]);
        });

        test('logs a charge made in a storage transaction that is rolled back', async () => {
            await initIsolatedDefaultActor({ storage: new MemoryStorageBackend() });

            await expect(
                withStorageTransaction(async () => {
                    await Actor.charge({ eventName: 'test-event', count: 1 });
                    throw new Error('rollback');
                }),
            ).rejects.toThrow('rollback');

            const { items } = await (await Actor.openDataset('charging-log')).getData();
            expect(items).toMatchObject([{ eventName: 'test-event', chargedCount: 1 }]);
        });

        test('is not opened when the Actor is not pay-per-event', async () => {
            delete process.env.ACTOR_TEST_PAY_PER_EVENT;
            const openSpy = vitest.spyOn(Dataset, 'open');

            await initIsolatedDefaultActor({ storage: new MemoryStorageBackend() });

            expect(openSpy).not.toHaveBeenCalledWith('charging-log');
        });
    });
    describe('charged event counts across container restarts', () => {
        const pricingInfo = {
            search: { eventTitle: 'Search', eventPriceUsd: 0.01 },
            scrape: { eventTitle: 'Scrape', eventPriceUsd: 0.05 },
        };

        function mockRunApi() {
            vitest.spyOn(Actor.apifyClient, 'run').mockReturnValue({
                charge: vitest.fn().mockResolvedValue(undefined),
                reboot: vitest.fn().mockResolvedValue(undefined),
            } as any);
        }

        test('are persisted on the persist state event', async () => {
            setUpPlatformEnv({ maxTotalChargeUsd: '10', pricingInfo, chargedEventCounts: { search: 1, scrape: 2 } });
            const { events } = await initIsolatedDefaultActor({ storage: new MemoryStorageBackend() });
            mockRunApi();

            await Actor.charge({ eventName: 'search', count: 2 });
            events.emit(EventType.PERSIST_STATE, { isMigrating: true });
            await events.waitForAllListenersToComplete();

            expect(await Actor.getValue(CHARGING_STATE_KEY)).toEqual({ chargedEventCounts: { search: 3, scrape: 2 } });
        });

        test('are restored from the default key-value store where higher than the env var counts', async () => {
            const storage = new MemoryStorageBackend();
            setUpPlatformEnv({ maxTotalChargeUsd: '10', pricingInfo, chargedEventCounts: { search: 1, scrape: 2 } });

            // The first container charges and exits, which persists the counts.
            const first = await initIsolatedDefaultActor({ storage });
            mockRunApi();
            await Actor.charge({ eventName: 'search', count: 2 });
            await first.actor.exit({ exit: false });

            // The second container starts from the env var counts, which the platform recorded when the run started.
            await initIsolatedDefaultActor({ storage });
            const chargingManager = Actor.getChargingManager();

            expect(chargingManager.getChargedEventCount('search')).toBe(3);
            expect(chargingManager.getChargedEventCount('scrape')).toBe(2);
            expect(chargingManager.calculateMaxEventChargeCountWithinLimit('search')).toBe(987);
        });

        test('are written when a reboot from inside a storage transaction persists them', async () => {
            setUpPlatformEnv({ maxTotalChargeUsd: '10', pricingInfo, chargedEventCounts: { search: 1, scrape: 2 } });
            await initIsolatedDefaultActor({ storage: new MemoryStorageBackend() });
            mockRunApi();
            await Actor.charge({ eventName: 'search' });

            // A crawler runs its request handler inside a storage transaction, which buffers key-value store
            // writes until the handler commits. A reboot from the handler never commits.
            const transaction = createStorageTransaction();
            try {
                await transaction.run(async () => Actor.reboot({ customAfterSleepMillis: 0 }));
                transaction.rollback();
            } finally {
                transaction.dispose();
            }

            expect(await Actor.getValue(CHARGING_STATE_KEY)).toEqual({ chargedEventCounts: { search: 2, scrape: 2 } });
        });

        test('are kept in memory only in a local run', async () => {
            setUpLocalTestEnv({ maxTotalChargeUsd: '10' });
            const { events } = await initIsolatedDefaultActor({ storage: new MemoryStorageBackend() });

            await Actor.charge({ eventName: 'search' });
            events.emit(EventType.PERSIST_STATE, { isMigrating: true });
            await events.waitForAllListenersToComplete();

            expect(await Actor.getValue(CHARGING_STATE_KEY)).toBeNull();
        });
    });
});

describe('Actor.newClient()', () => {
    afterEach(() => {
        Actor.setDefaultInstance();
    });

    test('dataset() works without calling Actor.init()', () => {
        // `Actor.newClient()` is documented as usable standalone (init() is only required on
        // the platform). The charging-aware dataset() getter must not require an initialized
        // ChargingManager, otherwise it throws "ChargingManager is not initialized".
        const warningSpy = vitest.spyOn(log, 'warning');
        const client = Actor.newClient({ token: 'test-token' });

        expect(() => client.dataset('some-dataset-id')).not.toThrow();
        // ...and it must not nag about a missing init() on this supported path.
        expect(warningSpy).not.toHaveBeenCalledWith(expect.stringContaining('Actor.init()'));

        warningSpy.mockRestore();
    });
});

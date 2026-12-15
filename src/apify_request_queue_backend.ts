import { createHash } from 'node:crypto';

import type {
    AbortableOptions,
    BatchAddRequestsResult,
    ProcessedRequest,
    QueueOperationInfo,
    RequestQueueBackend,
    RequestQueueInfo,
    RequestQueueOperationOptions,
    RequestSchema,
    UpdateRequestSchema,
} from '@crawlee/types';
import type { RequestQueueClient as ApifyRequestQueueApiClient, RequestQueueResource } from 'apify-client';

/**
 * Determines how an Apify platform request queue is consumed.
 *
 * - `'single'` — optimized for a single consumer. The client keeps a local estimate of the queue
 *   head and never locks requests, which means fewer API calls, better performance and lower cost.
 *   Multiple producers may still add requests concurrently, but only one client may *consume*
 *   (fetch and process) them.
 * - `'shared'` — safe for multiple concurrent consumers (e.g. several Actor runs processing one
 *   queue). Requests are locked server-side while they are being processed, at the cost of more
 *   API calls.
 */
export type RequestQueueAccessMode = 'single' | 'shared';

/** Apify request IDs are the first 15 chars of a base64 SHA-256 of the unique key. */
const REQUEST_ID_LENGTH = 15;

/**
 * Derives a request id from its unique key, exactly as the Apify platform does
 * (`sha256(uniqueKey)` → base64 → strip `+`/`/`/`=` → first 15 chars). Lets us
 * address a request by unique key without an extra round-trip.
 */
export function uniqueKeyToRequestId(uniqueKey: string): string {
    const hash = createHash('sha256').update(uniqueKey).digest('base64').replace(/[+/=]/g, '');
    return hash.slice(0, REQUEST_ID_LENGTH);
}

/** {@link RequestQueueInfo} extended with the fields the Apify platform reports. */
export interface ApifyRequestQueueInfo extends RequestQueueInfo, Omit<RequestQueueResource, keyof RequestQueueInfo> {}

/** Internal deferred entry tracking an in-flight `addBatchOfRequests` write. */
interface InFlightAdd {
    promise: Promise<ProcessedRequest | null>;
    resolve: (processed: ProcessedRequest | null) => void;
}

/**
 * Resolves `promise` unless `signal` aborts first, without mutating the shared `promise` itself
 * so other concurrent callers awaiting the same in-flight add are unaffected.
 */
async function awaitWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
    if (!signal) return await promise;
    signal.throwIfAborted();

    return await new Promise<T>((resolve, reject) => {
        const onAbort = () => reject(signal.reason);
        signal.addEventListener('abort', onAbort, { once: true });
        promise.then(
            (value) => {
                signal.removeEventListener('abort', onAbort);
                resolve(value);
            },
            (err) => {
                signal.removeEventListener('abort', onAbort);
                reject(err);
            },
        );
    });
}

/**
 * Common base of the Apify platform implementations of Crawlee v4's stateful, pull-based
 * {@link RequestQueueBackend} interface, built on top of `apify-client`'s REST request-queue API.
 *
 * The mode-specific consumption logic lives in the subclasses:
 * {@link ApifyRequestQueueSingleBackend} (single consumer, no locking) and
 * {@link ApifyRequestQueueSharedBackend} (multiple consumers, server-side locking).
 * Modeled on the Apify Python SDK's request-queue clients.
 *
 * @internal
 */
export abstract class ApifyRequestQueueBackend implements RequestQueueBackend {
    /**
     * Local estimates of the queue counters, updated as this client adds/handles requests. The API
     * counters can lag behind by a few seconds, so {@link getMetadata} reports whichever is higher.
     */
    protected estimatedTotalRequestCount = 0;
    protected estimatedHandledRequestCount = 0;

    /** In-flight `addBatchOfRequests` writes on this instance, keyed by deterministic request id. */
    readonly #inFlightAdds = new Map<string, InFlightAdd>();

    constructor(protected readonly client: ApifyRequestQueueApiClient) {}

    protected get hasInFlightAdds(): boolean {
        return this.#inFlightAdds.size > 0;
    }

    abstract addBatchOfRequests(
        requests: RequestSchema[],
        options?: RequestQueueOperationOptions,
    ): Promise<BatchAddRequestsResult>;

    abstract getRequest(uniqueKey: string): Promise<UpdateRequestSchema | undefined>;

    abstract fetchNextRequest(options?: AbortableOptions): Promise<UpdateRequestSchema | undefined>;

    abstract markRequestAsHandled(
        request: UpdateRequestSchema,
        options?: AbortableOptions,
    ): Promise<QueueOperationInfo | undefined>;

    abstract reclaimRequest(
        request: UpdateRequestSchema,
        options?: RequestQueueOperationOptions,
    ): Promise<QueueOperationInfo | undefined>;

    abstract isEmpty(): Promise<boolean>;

    abstract isFinished(): Promise<boolean>;

    async setExpectedRequestProcessingTime(_processingTimeSecs: number): Promise<void> {
        // Only relevant for backends that reserve requests via locking; see the shared backend.
    }

    async getMetadata(): Promise<ApifyRequestQueueInfo> {
        const metadata = await this.client.get();
        if (!metadata) {
            throw new Error('Request queue not found or has been deleted.');
        }
        return {
            ...metadata,
            name: metadata.name ?? undefined,
            totalRequestCount: Math.max(metadata.totalRequestCount, this.estimatedTotalRequestCount),
            handledRequestCount: Math.max(metadata.handledRequestCount, this.estimatedHandledRequestCount),
        };
    }

    async drop(): Promise<void> {
        await this.client.delete();
    }

    async purge(): Promise<void> {
        throw new Error(
            'Purging a request queue is not supported on the Apify platform. ' +
                'Use `drop()` to delete the queue entirely, or open a new queue instead.',
        );
    }

    protected requestIdFromUniqueKey(uniqueKey: string): string {
        return uniqueKeyToRequestId(uniqueKey);
    }

    /**
     * Fetches the full request record by id.
     *
     * The apify-client return type understates the payload (the API returns the complete request
     * record including `userData`, `payload`, `handledAt`, ...), hence the cast.
     */
    protected async getRequestById(id: string, signal?: AbortSignal): Promise<UpdateRequestSchema | undefined> {
        const request = await this.client.getRequest(id, { signal });
        return (request as unknown as UpdateRequestSchema | undefined) ?? undefined;
    }

    /**
     * Adds new requests to the platform queue. The API assigns ids itself, so any incoming id is
     * stripped to pass its strict input validation. `apify-client` internally chunks the batch and
     * retries transient failures.
     */
    protected async sendBatch(
        requests: RequestSchema[],
        forefront?: boolean,
        signal?: AbortSignal,
    ): Promise<BatchAddRequestsResult> {
        const apiRequests = requests.map((request) => {
            const { id: _id, ...rest } = request;
            return rest;
        });
        const result = await this.client.batchAddRequests(
            apiRequests as Parameters<ApifyRequestQueueApiClient['batchAddRequests']>[0],
            { forefront, signal },
        );
        return result as unknown as BatchAddRequestsResult;
    }

    protected async executeAddBatch(
        requests: RequestSchema[],
        options: RequestQueueOperationOptions,
        tryResolveCached: (id: string, request: RequestSchema) => ProcessedRequest | undefined,
        onCommit: (request: RequestSchema, processed: ProcessedRequest, forefront: boolean) => void,
    ): Promise<BatchAddRequestsResult> {
        const { forefront = false, signal } = options;
        signal?.throwIfAborted();

        // Partition incoming requests into locally cached, currently in-flight on this backend
        // instance, and genuinely new requests to send once to the platform API.
        const alreadyPresent: ProcessedRequest[] = [];
        const newRequests: RequestSchema[] = [];
        const awaitedInFlight: { request: RequestSchema; inFlight: InFlightAdd }[] = [];

        for (const request of requests) {
            const id = this.requestIdFromUniqueKey(request.uniqueKey);
            const cached = tryResolveCached(id, request);
            if (cached) {
                alreadyPresent.push(cached);
                continue;
            }
            const existing = this.#inFlightAdds.get(id);
            if (existing) {
                awaitedInFlight.push({ request, inFlight: existing });
                continue;
            }
            let resolve!: (processed: ProcessedRequest | null) => void;
            const promise = new Promise<ProcessedRequest | null>((res) => {
                resolve = res;
            });
            this.#inFlightAdds.set(id, { promise, resolve });
            newRequests.push(request);
        }

        let result: BatchAddRequestsResult = { processedRequests: [], unprocessedRequests: [] };
        if (newRequests.length > 0) {
            const committedById = new Map<string, ProcessedRequest>();
            try {
                result = await this.sendBatch(newRequests, forefront, signal);
                const unprocessedKeys = new Set(result.unprocessedRequests.map((req) => req.uniqueKey));
                const processedByKey = new Map(
                    result.processedRequests.map((processed) => [processed.uniqueKey, processed]),
                );
                for (const request of newRequests) {
                    if (unprocessedKeys.has(request.uniqueKey)) continue;
                    const processed = processedByKey.get(request.uniqueKey);
                    if (!processed) continue;
                    onCommit(request, processed, forefront);
                    committedById.set(this.requestIdFromUniqueKey(request.uniqueKey), processed);
                }
            } finally {
                for (const request of newRequests) {
                    const id = this.requestIdFromUniqueKey(request.uniqueKey);
                    const inFlight = this.#inFlightAdds.get(id);
                    if (inFlight) {
                        this.#inFlightAdds.delete(id);
                        inFlight.resolve(committedById.get(id) ?? null);
                    }
                }
            }
        }

        result.processedRequests.push(...alreadyPresent);

        if (awaitedInFlight.length > 0) {
            const outcomes = await Promise.all(
                awaitedInFlight.map(async ({ request, inFlight }) => ({
                    request,
                    committed: await awaitWithAbort(inFlight.promise, signal),
                })),
            );
            for (const { request, committed } of outcomes) {
                if (committed) {
                    result.processedRequests.push({
                        requestId: committed.requestId,
                        uniqueKey: request.uniqueKey,
                        wasAlreadyPresent: true,
                        wasAlreadyHandled: committed.wasAlreadyHandled || request.handledAt != null,
                    });
                } else {
                    result.unprocessedRequests.push({
                        uniqueKey: request.uniqueKey,
                        url: request.url,
                        method: request.method,
                    });
                }
            }
        }

        this.finishBatchAdd(result);
        return result;
    }

    /** Updates a request record on the platform and maps the result to crawlee's shape. */
    protected async updateRequestOnPlatform(
        request: UpdateRequestSchema,
        forefront?: boolean,
        signal?: AbortSignal,
    ): Promise<QueueOperationInfo> {
        const result = await this.client.updateRequest(
            request as Parameters<ApifyRequestQueueApiClient['updateRequest']>[0],
            { forefront, signal },
        );
        return {
            requestId: result.requestId,
            wasAlreadyPresent: result.wasAlreadyPresent,
            wasAlreadyHandled: result.wasAlreadyHandled,
        };
    }

    /**
     * Counts freshly added requests from an add-batch result into the local metadata estimates, then
     * throws if the platform did not take them all.
     *
     * What `apify-client` reports as unprocessed is never safe to skip: requests still rate-limited
     * after its retries, or a batch whose API call failed (it logs that error instead of throwing).
     * Called last, so the requests that were added are on record and a retry only re-sends the rest.
     */
    protected finishBatchAdd(result: BatchAddRequestsResult): void {
        const newRequestCount = result.processedRequests.filter(
            (request) => !request.wasAlreadyPresent && !request.wasAlreadyHandled,
        ).length;
        this.estimatedTotalRequestCount += newRequestCount;

        const { unprocessedRequests } = result;
        if (unprocessedRequests.length > 0) {
            const sample = unprocessedRequests.slice(0, 3).map((request) => request.url);
            throw new Error(
                `Failed to add ${unprocessedRequests.length} request(s) to the request queue, e.g. ${sample.join(', ')}. ` +
                    'See the preceding ApifyClient log for the cause.',
            );
        }
    }
}

/**
 * A minimal FIFO mutex — serializes the async critical sections passed to {@link runExclusive}.
 * @internal
 */
export class AsyncLock {
    #tail: Promise<unknown> = Promise.resolve();

    async runExclusive<T>(fn: () => Promise<T>): Promise<T> {
        const run = this.#tail.then(fn);
        // Keep the chain alive even when the critical section throws.
        this.#tail = run.catch(() => {});
        return run;
    }
}

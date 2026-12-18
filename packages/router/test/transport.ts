/**
 * A transport whose responses are resolved by the test, so an in-flight request can be observed and
 * two calls can be proved to share one wire request. It honours the abort contract the runtime
 * documents for `TransportFn` (reject with the signal's reason when aborted).
 */
import type { TransportFn, TransportRequest, TransportResponse } from '@flamme-graphql/runtime';

export interface DeferredTransport {
  readonly fetch: TransportFn;
  readonly requests: TransportRequest[];
  /** Resolves every request currently in flight with the same response. */
  respond(response: TransportResponse): void;
}

export function createDeferredTransport(): DeferredTransport {
  const requests: TransportRequest[] = [];
  const pending: ((response: TransportResponse) => void)[] = [];
  const fetch: TransportFn = (request, signal) => {
    requests.push(request);
    return new Promise<TransportResponse>((resolve, reject) => {
      if (signal.aborted) {
        reject(signal.reason);
        return;
      }
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      pending.push(resolve);
    });
  };
  return {
    fetch,
    requests,
    respond(response: TransportResponse): void {
      for (const resolve of pending.splice(0)) {
        resolve(response);
      }
    },
  };
}

/** Flushes microtasks and macrotasks so the request pipeline reaches the transport. */
export async function flush(turns = 16): Promise<void> {
  if (turns <= 0) {
    return;
  }
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
  return flush(turns - 1);
}

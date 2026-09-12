/**
 * The mock transport of §13.5. Runtime tests never touch the network: this records every request,
 * serves per-operation queued responses (or parks a request until `respond` is called), supports
 * delays and failures, and is signal-aware so an abort test can assert that the transport saw the
 * abort and that the store wrote no state.
 */
import { HttpError } from '../../src/index.js';
import type {
  GraphQLResponseError,
  TransportFn,
  TransportRequest,
  TransportResponse,
} from '../../src/index.js';

export interface MockResponse {
  readonly data?: Readonly<Record<string, unknown>> | null;
  readonly errors?: readonly GraphQLResponseError[] | null;
  readonly delayMs?: number;
  readonly fail?: 'network' | { readonly status: number };
}

export interface MockTransport {
  readonly fetch: TransportFn;
  readonly requests: readonly TransportRequest[];
  readonly inFlight: number;
  /** How many requests observed an abort through their signal. */
  readonly aborted: number;
  respond(
    operationName: string,
    response: MockResponse | ((request: TransportRequest) => MockResponse),
  ): void;
  reset(): void;
}

interface Parked {
  readonly request: TransportRequest;
  readonly signal: AbortSignal;
  readonly resolve: (response: TransportResponse) => void;
  readonly reject: (error: unknown) => void;
}

/** Every request the mock has seen with this operation name. */
export function requestsFor(
  mock: MockTransport,
  operationName: string,
): readonly TransportRequest[] {
  return mock.requests.filter((request) => request.operationName === operationName);
}

/** Lets every pending microtask (and the store's async start) run before the next assertion. */
export function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Delivers one response to a parked request, honouring failures, delays and the abort signal. */
function deliver(entry: Parked, response: MockResponse): void {
    if (entry.signal.aborted) {
      return;
    }
    if (response.fail === 'network') {
      entry.reject(new Error(`mock transport: network failure for ${entry.request.operationName}`));
      return;
    }
    if (response.fail !== undefined) {
      entry.reject(
        new HttpError(
          `mock transport: HTTP ${response.fail.status} for ${entry.request.operationName}`,
          response.fail.status,
          `{"status":${response.fail.status}}`,
        ),
      );
      return;
    }
    const settle = (): void => {
      if (entry.signal.aborted) {
        return;
      }
      entry.resolve({
        ...(response.data === undefined ? {} : { data: response.data }),
        ...(response.errors === undefined ? {} : { errors: response.errors }),
      });
    };
    if (response.delayMs === undefined || response.delayMs <= 0) {
      settle();
      return;
    }
    const timer = setTimeout(settle, response.delayMs);
    entry.signal.addEventListener('abort', () => {
      clearTimeout(timer);
    });
  };

export function createMockTransport(): MockTransport {  const requests: TransportRequest[] = [];
  const queues = new Map<string, MockResponse[]>();
  const responders = new Map<string, (request: TransportRequest) => MockResponse>();
  const parked: Parked[] = [];
  let aborted = 0;

  const unpark = (entry: Parked): void => {
    const index = parked.indexOf(entry);
    if (index >= 0) {
      parked.splice(index, 1);
    }
  };

  const pump = (): void => {
    for (const entry of parked.slice()) {
      const queue = queues.get(entry.request.operationName);
      const responder = responders.get(entry.request.operationName);
      const queued = queue?.shift();
      if (queued === undefined && responder === undefined) {
        continue;
      }
      unpark(entry);
      deliver(entry, queued ?? responder?.(entry.request) ?? {});
    }
  };

  const abort = (entry: Parked): void => {
    aborted += 1;
    unpark(entry);
    const reason: unknown = entry.signal.reason;
    if (reason instanceof Error) {
      entry.reject(reason);
      return;
    }
    const error = new Error('The operation was aborted.');
    error.name = 'AbortError';
    entry.reject(error);
  };

  return {
    fetch: (request, signal) =>
      new Promise<TransportResponse>((resolve, reject) => {
        requests.push(request);
        const entry: Parked = { request, signal, resolve, reject };
        if (signal.aborted) {
          aborted += 1;
          reject(abortError(signal));
          return;
        }
        signal.addEventListener('abort', () => {
          if (parked.includes(entry)) {
            abort(entry);
          }
        });
        parked.push(entry);
        pump();
      }),
    get requests() {
      return requests;
    },
    get inFlight() {
      return parked.length;
    },
    get aborted() {
      return aborted;
    },
    respond(operationName, response) {
      if (typeof response === 'function') {
        responders.set(operationName, response);
      } else {
        const queue = queues.get(operationName) ?? [];
        queue.push(response);
        queues.set(operationName, queue);
      }
      pump();
    },
    reset() {
      requests.length = 0;
      queues.clear();
      responders.clear();
      for (const entry of parked.splice(0)) {
        entry.reject(new Error('mock transport: reset'));
      }
      aborted = 0;
    },
  };
}

/** The `AbortError` shape `fetch` rejects with, constructed without depending on the DOM. */
function abortError(signal: AbortSignal): Error {
  const reason: unknown = signal.reason;
  if (reason instanceof Error) {
    return reason;
  }
  const error = new Error('The operation was aborted.');
  error.name = 'AbortError';
  return error;
}

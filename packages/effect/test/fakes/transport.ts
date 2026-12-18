/**
 * The mock transports the suite drives: a recording `TransportFn`, one that hangs until its signal
 * aborts, and a controllable `SubscribeFn`.
 *
 * The recording transport keeps the request and the signal of every attempt, so a test can assert
 * both what the client sent and that an interruption reached the request as an abort.
 */
import type {
  SubscribeFn,
  TransportFn,
  TransportRequest,
  TransportResponse,
} from '@flamme-graphql/runtime';

/** One transport call: the request and the signal the client handed it. */
export interface RecordedCall {
  readonly request: TransportRequest;
  readonly signal: AbortSignal;
}

/** A transport plus the evidence of what it saw. */
export interface MockTransport {
  readonly transport: TransportFn;
  readonly calls: RecordedCall[];
  /** The reasons of every abort the transport observed, in order. */
  readonly aborts: unknown[];
  /**
   * Resolves when the transport is entered for the first time. Tests await this instead of polling:
   * a sleep long enough on an idle machine is not long enough on a loaded one.
   */
  readonly entered: Promise<void>;
}

/** A `Promise` and the one-shot resolver that settles it. */
function once(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  let resolve: (() => void) | null = null;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve: () => resolve?.() };
}

/**
 * A transport that answers every attempt with `answer(attempt)` (1-based) and records the call and
 * any abort.
 */
export function recordingTransport(
  answer: (attempt: number) => TransportResponse | Promise<TransportResponse>,
): MockTransport {
  const calls: RecordedCall[] = [];
  const aborts: unknown[] = [];
  const entered = once();
  const transport: TransportFn = (request, signal) => {
    calls.push({ request, signal });
    entered.resolve();
    signal.addEventListener(
      'abort',
      () => {
        aborts.push(signal.reason);
      },
      { once: true },
    );
    return Promise.resolve().then(() => answer(calls.length));
  };
  return { transport, calls, aborts, entered: entered.promise };
}

/** A transport that never answers and rejects with an `AbortError` when its signal aborts. */
export function hangingTransport(): MockTransport {
  const calls: RecordedCall[] = [];
  const aborts: unknown[] = [];
  const entered = once();
  const transport: TransportFn = (request, signal) =>
    new Promise<TransportResponse>((_resolve, reject) => {
      calls.push({ request, signal });
      entered.resolve();
      const abort = (): void => {
        aborts.push(signal.reason);
        const error = new Error('The operation was aborted.');
        error.name = 'AbortError';
        reject(error);
      };
      if (signal.aborted) {
        abort();
        return;
      }
      signal.addEventListener('abort', abort, { once: true });
    });
  return { transport, calls, aborts, entered: entered.promise };
}

/** A subscription transport a test drives by hand. */
export interface MockSubscription {
  readonly subscribe: SubscribeFn;
  /** How many times the runtime closed the connection. */
  readonly closes: number;
  /** How many subscriptions were opened. */
  readonly opens: number;
  /** Resolves when the runtime subscribes for the first time. */
  readonly opened: Promise<void>;
  /** Resolves when the runtime closes the connection. */
  readonly closed: Promise<void>;
  /** Delivers one payload. */
  push(value: TransportResponse): void;
  /** Fails the connection. */
  fail(error: unknown): void;
  /** Completes the connection. */
  complete(): void;
}

/** A subscription transport whose payloads, failure and completion the test decides. */
export function mockSubscription(): MockSubscription {
  let handlers: {
    readonly next: (value: TransportResponse) => void;
    readonly error: (error: unknown) => void;
    readonly complete: () => void;
  } | null = null;
  let closes = 0;
  let opens = 0;
  const opened = once();
  const closed = once();
  const subscribe: SubscribeFn = (_request, incoming) => {
    handlers = incoming;
    opens += 1;
    opened.resolve();
    return () => {
      closes += 1;
      handlers = null;
      closed.resolve();
    };
  };
  return {
    subscribe,
    get closes() {
      return closes;
    },
    get opens() {
      return opens;
    },
    opened: opened.promise,
    closed: closed.promise,
    push: (value) => {
      handlers?.next(value);
    },
    fail: (error) => {
      handlers?.error(error);
    },
    complete: () => {
      handlers?.complete();
    },
  };
}

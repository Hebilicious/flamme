/**
 * The two endpoint transports, for the app's tests: recording stand-ins for `src/client.ts`'s real
 * `fetch`, so no test touches a socket.
 *
 * One transport per endpoint, exactly as the app has one per client, and each records what it was
 * asked for. `gate` is the parallelism probe: a transport awaits it before producing its response, so
 * a test can hold both requests open and prove they overlap (see `createBarrier`).
 */
import type { TransportFn, TransportRequest, TransportResponse } from '@flamme/runtime';

/** One recorded request. */
export interface RecordedCall {
  readonly operationName: string;
  readonly variables: Readonly<Record<string, unknown>>;
}

/** A transport and its request log. */
export interface RecordingTransport {
  /** The endpoint this transport stands for (`shop`/`cms`). */
  readonly endpoint: string;
  readonly fetch: TransportFn;
  readonly calls: readonly RecordedCall[];
  /** How many requests reached this endpoint. */
  count(): number;
  /** The operation names this endpoint was asked for, in order. */
  operations(): readonly string[];
}

/** Options for {@link createRecordingTransport}. */
export interface RecordingTransportOptions {
  /** Awaited before the response is produced: where a test holds a request open. */
  readonly gate?: (endpoint: string) => Promise<void>;
}

/** Builds one recording transport. */
export function createRecordingTransport(
  endpoint: string,
  respond: (request: TransportRequest) => TransportResponse,
  options: RecordingTransportOptions = {},
): RecordingTransport {
  const calls: RecordedCall[] = [];
  const fetch: TransportFn = async (request) => {
    calls.push({ operationName: request.operationName, variables: request.variables });
    await options.gate?.(endpoint);
    return respond(request);
  };
  return {
    endpoint,
    fetch,
    calls,
    count: () => calls.length,
    operations: () => calls.map((call) => call.operationName),
  };
}

/**
 * A counting gate: every caller blocks until `size` of them have arrived.
 *
 * This is the "in parallel" proof. If the two clients' loaders ran one after the other, the first
 * request would wait for a second that only starts after the first resolves, and the navigation would
 * never settle: a sequential implementation fails this test by hanging, not by a count.
 */
export function createBarrier(size: number): () => Promise<void> {
  let arrived = 0;
  let release: (() => void) | undefined;
  const open = new Promise<void>((resolve) => {
    release = resolve;
  });
  return async () => {
    arrived += 1;
    if (arrived >= size) {
      release?.();
    }
    await open;
  };
}

/** One product, in the shape the shop endpoint answers. */
export interface ProductFixture {
  readonly id: string;
  readonly name: string;
  readonly price: number;
  readonly inStock: boolean;
}

/** The catalogue the tests answer with, mirroring `server/shop.ts`. */
export const FIXTURE_PRODUCTS: readonly ProductFixture[] = [
  { id: '1', name: 'Desk lamp', price: 4500, inStock: true },
  { id: '2', name: 'Desk chair', price: 21500, inStock: false },
  { id: '3', name: 'Wall clock', price: 8900, inStock: true },
];

/** The page the tests answer with, mirroring `server/cms.ts`. */
export const FIXTURE_PAGE = {
  slug: 'home',
  title: 'Flamme Storefront',
  intro: 'A shop endpoint and a CMS endpoint, read by one screen.',
} as const;

/**
 * The shop's answer. Both documents the shop client ever issues select `product(id: $id)` with the
 * route's `id`, so one responder covers the page's own document and the composed navigation document.
 */
export function shopResponse(request: TransportRequest): TransportResponse {
  // The only variable the shop documents carry is the route's `id`, and the runtime hands it over as
  // the string the URL segment was.
  const value = request.variables['id'];
  const product = FIXTURE_PRODUCTS.find((entry) => entry.id === value);
  if (product === undefined) {
    return { data: { product: null } };
  }
  return { data: { product: { __typename: 'Product', ...product } } };
}

/** The CMS's answer: every cms document this app issues selects `page(slug: "home")`. */
export function cmsResponse(): TransportResponse {
  return { data: { page: { __typename: 'Page', ...FIXTURE_PAGE } } };
}

/**
 * The graphql-sse subscription transport (§5.1, §8.6).
 *
 * `createWebSocketTransport` covers `graphql-transport-ws`; a server that speaks the GraphQL over
 * Server-Sent Events protocol instead needs a transport of its own, and an app should not have to
 * write one. This suite drives `createSseTransport` in both protocol modes:
 *
 * * **distinct connections** — one `POST` per operation with `accept: text/event-stream`, the
 *   response body parsed as an SSE stream.
 * * **single connection** — one reserved, long-lived `GET` stream plus one `GET` per operation
 *   carrying the operation in the search parameters and its id in `extensions.operationId`; results
 *   arrive multiplexed by that id, and the stream reconnects with backoff.
 *
 * Every request goes through a fake `fetch` and every response body is a synthetic
 * `ReadableStream`, so nothing here touches a network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createClient,
  createSseTransport,
  NetworkError,
  type Artifact,
  type FieldSpec,
  type QueryResult,
  type SubscriptionSelection,
  type SubscriptionTransport,
  type SseTransportOptions,
  type TransportRequest,
  type TransportResponse,
} from '../../src/index.js';

/* ------------------------------------------------------------------------------------- the fixture */

const TYPENAME: FieldSpec = { type: 'String', modifiers: 'String!', keyRaw: '__typename' };

const toggledSelection: SubscriptionSelection = {
  fields: {
    speciesFavoriteToggled: {
      type: 'SpeciesFavoriteToggledOutput',
      modifiers: 'SpeciesFavoriteToggledOutput!',
      keyRaw: 'speciesFavoriteToggled',
      visible: true,
      selection: {
        fields: {
          __typename: TYPENAME,
          species: {
            type: 'Species',
            modifiers: 'Species!',
            keyRaw: 'species',
            visible: true,
            selection: {
              fields: {
                __typename: TYPENAME,
                id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
                name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
              },
            },
          },
        },
      },
    },
  },
};

interface ToggledData {
  readonly speciesFavoriteToggled: {
    readonly species: { readonly id?: number; readonly name?: string };
  };
}

function toggledArtifact(): Artifact<'subscription', ToggledData> {
  return {
    name: 'SpeciesFavoriteToggled',
    kind: 'subscription',
    hash: 'toggled-hash',
    raw: 'subscription SpeciesFavoriteToggled { speciesFavoriteToggled { species { id name } } }',
    rootType: 'Subscription',
    selection: toggledSelection,
    stripVariables: [],
    pluginData: {},
  };
}

function request(name = 'SpeciesFavoriteToggled'): TransportRequest {
  return {
    query: `subscription ${name} { speciesFavoriteToggled { species { id name } } }`,
    operationName: name,
    hash: `${name}-hash`,
    variables: {},
    artifact: toggledArtifact(),
  };
}

const payload = (id: number): { readonly data: ToggledData } => ({
  data: { speciesFavoriteToggled: { species: { id, name: `Species ${id}` } } },
});

/** The species id inside a `next` payload, or `undefined` when the shape is not what this test sent. */
function nextSpeciesId(result: TransportResponse | undefined): unknown {
  const toggled = result?.data?.['speciesFavoriteToggled'];
  if (typeof toggled !== 'object' || toggled === null || !('species' in toggled)) {
    return undefined;
  }
  const species = toggled.species;
  return typeof species === 'object' && species !== null && 'id' in species
    ? species.id
    : undefined;
}

/** Collects what a raw `SubscribeFn` caller sees. */
function collect(): {
  readonly next: (value: TransportResponse) => void;
  readonly error: (error: unknown) => void;
  readonly complete: () => void;
  readonly results: TransportResponse[];
  readonly errors: unknown[];
  readonly completions: number[];
} {
  const results: TransportResponse[] = [];
  const errors: unknown[] = [];
  const completions: number[] = [];
  return {
    next: (value) => results.push(value),
    error: (error) => errors.push(error),
    complete: () => completions.push(completions.length + 1),
    results,
    errors,
    completions,
  };
}

/** The `code` of a runtime error, or `undefined` for anything else. */
function errorCode(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null || !('code' in value)) {
    return undefined;
  }
  return typeof value.code === 'string' ? value.code : undefined;
}

/** An error's message, whatever the caller was handed. */
function messageOf(value: unknown): string {
  return value instanceof Error ? value.message : String(value);
}

/* ------------------------------------------------------------------------------------ the fake wire */

interface Recorded {
  readonly url: string;
  readonly init: RequestInit;
  readonly method: string;
  readonly headers: Readonly<Record<string, string>>;
}

/** The string body of a recorded request, or `''` when it carried none. */
function bodyOf(call: Recorded): string {
  const body = call.init.body;
  return typeof body === 'string' ? body : '';
}

/** The nth recorded request; a test only indexes the calls it drove. */
function callAt(calls: readonly Recorded[], index: number): Recorded {
  const call = calls[index];
  if (call === undefined) {
    throw new Error(`no request was recorded at index ${index}`);
  }
  return call;
}

/** The object view of the headers the transport wrote; it always passes a plain record. */
function flatHeaders(headers: HeadersInit | undefined): Readonly<Record<string, string>> {
  if (headers === undefined) {
    return {};
  }
  if (Array.isArray(headers)) {
    return Object.fromEntries(headers);
  }
  if (headers instanceof Headers) {
    const record: Record<string, string> = {};
    headers.forEach((value, key) => {
      record[key] = value;
    });
    return record;
  }
  return headers;
}

/** A `fetch` the test answers by hand: every call is recorded, nothing leaves the process. */
class FakeFetch {
  readonly calls: Recorded[] = [];
  readonly #handler: (call: Recorded) => Response | Promise<Response>;

  constructor(handler: (call: Recorded) => Response | Promise<Response>) {
    this.#handler = handler;
  }

  readonly fetch = (url: string, init: RequestInit): Promise<Response> => {
    const call: Recorded = {
      url,
      init,
      method: init.method ?? 'GET',
      headers: flatHeaders(init.headers),
    };
    this.calls.push(call);
    return Promise.resolve(this.#handler(call));
  };

  ofMethod(method: string): readonly Recorded[] {
    return this.calls.filter((call) => call.method === method);
  }

  get last(): Recorded {
    const call = this.calls.at(-1);
    if (call === undefined) {
      throw new Error('no request was made');
    }
    return call;
  }
}

/** A response body the test pushes into: one `send` per chunk, `close`/`fail` for the ending. */
class ControlledStream {
  readonly stream: ReadableStream<Uint8Array>;
  #controller: ReadableStreamDefaultController<Uint8Array> | null = null;
  #ended = false;

  constructor() {
    this.stream = new ReadableStream<Uint8Array>({
      start: (controller) => {
        this.#controller = controller;
      },
    });
  }

  /** One chunk, exactly as the bytes arrive on the wire. */
  send(...chunks: readonly string[]): void {
    for (const chunk of chunks) {
      this.#controller?.enqueue(new TextEncoder().encode(chunk));
    }
  }

  close(): void {
    if (!this.#ended) {
      this.#ended = true;
      this.#controller?.close();
    }
  }

  fail(error: unknown): void {
    if (!this.#ended) {
      this.#ended = true;
      this.#controller?.error(error);
    }
  }
}

/** One SSE message, as the protocol writes it. `event: null` writes the legacy bare `data:` form. */
function sse(event: string | null, data: unknown): string {
  const body = typeof data === 'string' ? data : JSON.stringify(data);
  return `${event === null ? '' : `event: ${event}\n`}data: ${body}\n\n`;
}

/** A 200 `text/event-stream` response over a body the test controls. */
function eventStream(stream: ReadableStream<Uint8Array>): Response {
  return new Response(stream, {
    status: 200,
    statusText: 'OK',
    headers: { 'content-type': 'text/event-stream; charset=utf-8' },
  });
}

/** A response body that yields every chunk in order, then closes or fails. */
function fixedStream(chunks: readonly string[], failure?: unknown): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let index = 0;
  return new ReadableStream<Uint8Array>({
    pull: (controller) => {
      const chunk = chunks[index];
      if (chunk !== undefined) {
        index += 1;
        controller.enqueue(encoder.encode(chunk));
        return;
      }
      if (failure === undefined) {
        controller.close();
      } else {
        controller.error(failure);
      }
    },
  });
}

/** Every request that carried a GraphQL operation in its search parameters. */
function operationCalls(fetch: FakeFetch): readonly Recorded[] {
  return fetch.calls.filter((call) => call.headers['accept'] === 'application/json');
}

/** The search parameters of one recorded request. */
function paramsOf(call: Recorded): URLSearchParams {
  return new URL(call.url, 'http://flamme.test').searchParams;
}

/** The `extensions.operationId` of an operation request. */
function operationIdOf(call: Recorded): unknown {
  const extensions = paramsOf(call).get('extensions');
  if (extensions === null) {
    return undefined;
  }
  const parsed: unknown = JSON.parse(extensions);
  return typeof parsed === 'object' && parsed !== null && 'operationId' in parsed
    ? parsed.operationId
    : undefined;
}

/** A graphql-sse server: the reservation, the multiplexed stream and the operation requests. */
class FakeServer {
  readonly fetch: FakeFetch;
  readonly connections: ControlledStream[] = [];
  readonly #operationStatus: number;

  constructor(options: { readonly token?: string; readonly operationStatus?: number } = {}) {
    const token = options.token ?? 'stream-token';
    this.#operationStatus = options.operationStatus ?? 202;
    this.fetch = new FakeFetch((call) => {
      if (call.method === 'PUT') {
        return new Response(token, { status: 201, statusText: 'Created' });
      }
      if (call.method === 'DELETE') {
        return new Response(null, { status: 200, statusText: 'OK' });
      }
      if (call.headers['accept'] === 'text/event-stream') {
        const connection = new ControlledStream();
        this.connections.push(connection);
        return eventStream(connection.stream);
      }
      return new Response(null, {
        status: this.#operationStatus,
        statusText: this.#operationStatus === 202 ? 'Accepted' : 'Server Error',
      });
    });
  }

  /** The SSE stream the server opened, newest last. */
  open(index = -1): ControlledStream {
    const connection = this.connections.at(index);
    if (connection === undefined) {
      throw new Error('the server opened no event stream');
    }
    return connection;
  }

  /** The ids of every operation the server was asked to run, in request order. */
  operationIds(): readonly unknown[] {
    return operationCalls(this.fetch).map(operationIdOf);
  }
}

/* ------------------------------------------------------------------------------------ the transport */

function transport(
  fetch: FakeFetch,
  options: Partial<SseTransportOptions> = {},
): SubscriptionTransport {
  return createSseTransport({
    url: 'https://example.test/graphql',
    fetch: fetch.fetch,
    jitter: false,
    initialDelayMs: 100,
    ...options,
  });
}

/**
 * Lets every pending microtask and zero-delay timer run; the transport is promise-driven. The clock
 * is not advanced, so a test can still assert on an exact backoff boundary.
 */
async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
  await vi.advanceTimersByTimeAsync(0);
}

const subscribers = new Set<SubscriptionTransport>();

function tracked(transportToTrack: SubscriptionTransport): SubscriptionTransport {
  subscribers.add(transportToTrack);
  return transportToTrack;
}

beforeEach(() => {
  subscribers.clear();
  vi.useFakeTimers();
});

afterEach(() => {
  for (const subscriber of subscribers) {
    subscriber.dispose();
  }
  subscribers.clear();
  vi.useRealTimers();
});

describe('createSseTransport in distinct connections mode', () => {
  function server(chunks: readonly string[], failure?: unknown): FakeFetch {
    return new FakeFetch(() => eventStream(fixedStream(chunks, failure)));
  }

  it('posts one operation per subscribe and delivers every next event before complete', async () => {
    const upstream = server([
      sse('next', payload(1)),
      sse('next', payload(2)),
      sse('next', payload(3)),
      sse('complete', ''),
    ]);
    const subscribe = tracked(transport(upstream));
    const seen = collect();
    subscribe(request(), { next: seen.next, error: seen.error, complete: seen.complete });
    await settle();

    expect(upstream.calls).toHaveLength(1);
    expect(upstream.last.method).toBe('POST');
    expect(upstream.last.url).toBe('https://example.test/graphql');
    expect(upstream.last.headers['accept']).toBe('text/event-stream');
    expect(upstream.last.headers['content-type']).toBe('application/json');
    expect(JSON.parse(bodyOf(upstream.last))).toEqual({
      query:
        'subscription SpeciesFavoriteToggled { speciesFavoriteToggled { species { id name } } }',
      operationName: 'SpeciesFavoriteToggled',
      variables: {},
    });

    expect(seen.results.map(nextSpeciesId)).toEqual([1, 2, 3]);
    expect(seen.errors).toEqual([]);
    expect(seen.completions).toHaveLength(1);
    expect(subscribe.active).toBe(0);
  });

  it('reassembles one event split across chunks, including a CRLF that straddles two', async () => {
    const upstream = server([
      'event: ne',
      'xt\r',
      '\ndata: {"data":{"spe',
      'ciesFavoriteToggled":{"species":{"id":7,"name":"Species 7"}}}}',
      '\n\nevent: next\ndata: {"data":{"speciesFavoriteToggled":{"species":{"id":8',
      ',"name":"Species 8"}}}}\n\n',
      sse('complete', ''),
    ]);
    const subscribe = tracked(transport(upstream));
    const seen = collect();
    subscribe(request(), { next: seen.next, error: seen.error, complete: seen.complete });
    await settle();

    expect(seen.results.map(nextSpeciesId)).toEqual([7, 8]);
    expect(seen.errors).toEqual([]);
    expect(seen.completions).toHaveLength(1);
  });

  it('ignores a keep-alive comment and keeps streaming', async () => {
    const upstream = server([
      ':\n\n',
      sse('next', payload(1)),
      ': keep-alive\n\n',
      sse('next', payload(2)),
      sse('complete', ''),
    ]);
    const subscribe = tracked(transport(upstream));
    const seen = collect();
    subscribe(request(), { next: seen.next, error: seen.error, complete: seen.complete });
    await settle();

    expect(seen.results.map(nextSpeciesId)).toEqual([1, 2]);
    expect(seen.errors).toEqual([]);
  });

  it('treats a bare data line as a next event, the legacy form', async () => {
    const upstream = server([sse(null, payload(5)), sse('complete', '')]);
    const subscribe = tracked(transport(upstream));
    const seen = collect();
    subscribe(request(), { next: seen.next, error: seen.error, complete: seen.complete });
    await settle();

    expect(seen.results.map(nextSpeciesId)).toEqual([5]);
    expect(seen.completions).toHaveLength(1);
  });

  it('delivers an operation error on the result and keeps the stream open', async () => {
    const upstream = server([
      sse('next', payload(1)),
      sse('next', {
        data: null,
        errors: [{ message: 'not allowed', extensions: { code: 'NOPE' } }],
      }),
      sse('next', payload(2)),
      sse('complete', ''),
    ]);
    const subscribe = tracked(transport(upstream));
    const seen = collect();
    subscribe(request(), { next: seen.next, error: seen.error, complete: seen.complete });
    await settle();

    expect(seen.results).toHaveLength(3);
    expect(seen.results[1]?.errors).toEqual([
      { message: 'not allowed', extensions: { code: 'NOPE' } },
    ]);
    expect(seen.errors).toEqual([]);
    expect(seen.results.map(nextSpeciesId)).toEqual([1, undefined, 2]);
  });

  it('delivers a legacy error event as errors on the result and completes', async () => {
    const upstream = server([
      sse('next', payload(1)),
      sse('error', [{ message: 'the source failed' }]),
    ]);
    const subscribe = tracked(transport(upstream));
    const seen = collect();
    subscribe(request(), { next: seen.next, error: seen.error, complete: seen.complete });
    await settle();

    expect(seen.results[1]?.errors).toEqual([{ message: 'the source failed' }]);
    expect(seen.errors).toEqual([]);
    expect(seen.completions).toHaveLength(1);
  });

  it('reports a stream that breaks mid-flight as NetworkError, after the payloads it delivered', async () => {
    const upstream = server([sse('next', payload(1)), sse('next', payload(2))], new Error('boom'));
    const subscribe = tracked(transport(upstream));
    const seen = collect();
    subscribe(request(), { next: seen.next, error: seen.error, complete: seen.complete });
    await settle();

    expect(seen.results.map(nextSpeciesId)).toEqual([1, 2]);
    expect(seen.errors).toHaveLength(1);
    expect(seen.errors[0]).toBeInstanceOf(NetworkError);
    expect(seen.completions).toEqual([]);
    expect(subscribe.active).toBe(0);
  });

  it('reports a stream that closes without complete as NetworkError', async () => {
    const upstream = server([sse('next', payload(1))]);
    const subscribe = tracked(transport(upstream));
    const seen = collect();
    subscribe(request(), { next: seen.next, error: seen.error, complete: seen.complete });
    await settle();

    expect(seen.results.map(nextSpeciesId)).toEqual([1]);
    expect(seen.errors).toHaveLength(1);
    expect(seen.errors[0]).toBeInstanceOf(NetworkError);
  });

  it('reports a non-2xx answer as NetworkError and streams nothing', async () => {
    const upstream = new FakeFetch(
      () => new Response('nope', { status: 401, statusText: 'Unauthorized' }),
    );
    const subscribe = tracked(transport(upstream));
    const seen = collect();
    subscribe(request(), { next: seen.next, error: seen.error, complete: seen.complete });
    await settle();

    expect(seen.results).toEqual([]);
    expect(seen.errors).toHaveLength(1);
    expect(seen.errors[0]).toBeInstanceOf(NetworkError);
    expect(errorCode(seen.errors[0])).toBe('FLM3001');
    expect(messageOf(seen.errors[0])).toContain('401');
    expect(subscribe.active).toBe(0);
  });

  it('reports a response that is not an event stream, and one with no body at all', async () => {
    const asJson = tracked(
      transport(
        new FakeFetch(
          () =>
            new Response('{"data":null}', {
              status: 200,
              headers: { 'content-type': 'application/json' },
            }),
        ),
      ),
    );
    const first = collect();
    asJson(request(), { next: first.next, error: first.error, complete: first.complete });
    await settle();
    expect(first.errors).toHaveLength(1);
    expect(messageOf(first.errors[0])).toContain('text/event-stream');

    const empty = tracked(
      transport(
        new FakeFetch(
          () =>
            new Response(null, {
              status: 200,
              headers: { 'content-type': 'text/event-stream' },
            }),
        ),
      ),
    );
    const second = collect();
    empty(request(), { next: second.next, error: second.error, complete: second.complete });
    await settle();
    expect(second.errors).toHaveLength(1);
    expect(second.errors[0]).toBeInstanceOf(NetworkError);
  });

  it('aborts the request when the caller unsubscribes, and reports nothing', async () => {
    const pending = new FakeFetch(
      (call) =>
        new Promise<Response>((_resolve, reject) => {
          call.init.signal?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted.', 'AbortError'));
          });
        }),
    );
    const subscribe = tracked(transport(pending));
    const seen = collect();
    const close = subscribe(request(), {
      next: seen.next,
      error: seen.error,
      complete: seen.complete,
    });
    await settle();
    expect(pending.calls).toHaveLength(1);
    expect(subscribe.active).toBe(1);

    close();
    await settle();

    expect(pending.calls[0]?.init.signal?.aborted).toBe(true);
    expect(seen.errors).toEqual([]);
    expect(seen.completions).toEqual([]);
    expect(subscribe.active).toBe(0);
  });

  it('reports when the platform has no fetch at all', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'fetch');
    Object.defineProperty(globalThis, 'fetch', {
      value: undefined,
      configurable: true,
      writable: true,
    });
    try {
      const subscribe = tracked(createSseTransport({ url: 'https://example.test/graphql' }));
      const seen = collect();
      subscribe(request(), { next: seen.next, error: seen.error, complete: seen.complete });
      await settle();
      expect(seen.errors).toHaveLength(1);
      expect(messageOf(seen.errors[0])).toContain('No global fetch');
    } finally {
      if (descriptor === undefined) {
        Reflect.deleteProperty(globalThis, 'fetch');
      } else {
        Object.defineProperty(globalThis, 'fetch', descriptor);
      }
    }
  });

  it('drives the subscription store through createClient', async () => {
    const upstream = server([sse('next', payload(4)), sse('complete', '')]);
    const subscribe = tracked(transport(upstream));
    const client = createClient({ fetch: async () => ({ data: null }), subscribe });
    const results: QueryResult<ToggledData>[] = [];
    const off = client.subscribe(toggledArtifact(), {}, { next: (result) => results.push(result) });
    await settle();
    await settle();

    expect(results.length).toBeGreaterThan(0);
    expect(results.at(-1)?.data?.speciesFavoriteToggled.species.name).toBe('Species 4');
    expect(client.cache.storage.resolve('_ROOT_', 'speciesFavoriteToggled').value).toEqual({
      species: { id: 4, name: 'Species 4' },
    });
    expect(results.at(-1)?.errors).toBeNull();

    off();
    client.dispose();
  });

  it('reports a fatal transport failure through the subscription taxonomy', async () => {
    const upstream = new FakeFetch(() => new Response('nope', { status: 503, statusText: 'Down' }));
    const subscribe = tracked(transport(upstream));
    const client = createClient({ fetch: async () => ({ data: null }), subscribe });
    const results: QueryResult<ToggledData>[] = [];
    client.subscribe(toggledArtifact(), {}, { next: (result) => results.push(result) });
    await settle();
    await settle();

    const failure = results.at(-1)?.errors?.[0];
    expect(errorCode(failure)).toBe('FLM3004');
    expect(results.at(-1)?.fetching).toBe(false);
    client.dispose();
  });
});

describe('createSseTransport in single connection mode', () => {
  function single(
    fetch: FakeFetch,
    options: Partial<SseTransportOptions> = {},
  ): SubscriptionTransport {
    return transport(fetch, { mode: 'single', ...options });
  }

  it('reserves the connection, opens one stream, and sends each operation as a GET', async () => {
    const server = new FakeServer();
    const subscribe = tracked(single(server.fetch));
    const first = collect();
    const second = collect();
    subscribe(request('A'), { next: first.next, error: first.error, complete: first.complete });
    subscribe(request('B'), { next: second.next, error: second.error, complete: second.complete });
    await settle();

    expect(server.fetch.calls.map((call) => call.method)).toEqual(['PUT', 'GET', 'GET', 'GET']);
    expect(server.fetch.calls[0]?.url).toBe('https://example.test/graphql');
    expect(server.fetch.calls[0]?.headers['accept']).toBe('text/plain');

    const connection = server.fetch.calls[1];
    expect(connection?.headers['accept']).toBe('text/event-stream');
    expect(connection?.headers['x-graphql-event-stream-token']).toBe('stream-token');

    const operations = operationCalls(server.fetch);
    expect(operations.map(operationIdOf)).toEqual(['1', '2']);
    expect(paramsOf(callAt(operations, 0)).get('query')).toBe(
      'subscription A { speciesFavoriteToggled { species { id name } } }',
    );
    expect(paramsOf(callAt(operations, 0)).get('operationName')).toBe('A');
    expect(operations[0]?.headers['x-graphql-event-stream-token']).toBe('stream-token');
    expect(subscribe.connected).toBe(true);
    expect(subscribe.active).toBe(2);
  });

  it('routes each multiplexed payload to its own operation', async () => {
    const server = new FakeServer();
    const subscribe = tracked(single(server.fetch));
    const first = collect();
    const second = collect();
    subscribe(request('A'), { next: first.next, error: first.error, complete: first.complete });
    subscribe(request('B'), { next: second.next, error: second.error, complete: second.complete });
    await settle();

    const connection = server.open();
    connection.send(
      sse('next', { id: '2', payload: payload(20) }),
      sse('next', { id: '1', payload: payload(10) }),
      sse('next', { id: '2', payload: payload(21) }),
      sse('complete', { id: '1' }),
    );
    await settle();

    expect(first.results.map(nextSpeciesId)).toEqual([10]);
    expect(second.results.map(nextSpeciesId)).toEqual([20, 21]);
    expect(first.completions).toHaveLength(1);
    expect(second.completions).toEqual([]);
    expect(second.errors).toEqual([]);
    expect(subscribe.active).toBe(1);
  });

  it('reconnects with backoff and resubscribes the open operations under their original ids', async () => {
    const server = new FakeServer();
    const subscribe = tracked(single(server.fetch));
    const seen = collect();
    subscribe(request('A'), { next: seen.next, error: seen.error, complete: seen.complete });
    await settle();
    server.open().send(sse('next', { id: '1', payload: payload(1) }));

    // the server ends the stream: the transport reconnects rather than failing the subscription
    server.open().close();
    await settle();
    expect(seen.errors).toEqual([]);
    expect(server.connections).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(99);
    expect(server.connections).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await settle();

    expect(server.connections).toHaveLength(2);
    expect(server.operationIds()).toEqual(['1', '1']);
    expect(subscribe.connected).toBe(true);

    server.open().send(sse('next', { id: '1', payload: payload(2) }));
    await settle();
    expect(seen.results.map(nextSpeciesId)).toEqual([1, 2]);
  });

  it('queues a subscription started while the connection is down', async () => {
    const server = new FakeServer();
    const subscribe = tracked(single(server.fetch));
    const first = collect();
    subscribe(request('A'), { next: first.next, error: first.error, complete: first.complete });
    await settle();
    expect(server.operationIds()).toEqual(['1']);

    // the connection drops; its reconnect is pending
    server.open().fail(new Error('the stream died'));
    await settle();
    expect(server.connections).toHaveLength(1);

    // a second subscription arrives while the transport is down: queued, not failed, not sent
    const second = collect();
    subscribe(request('B'), { next: second.next, error: second.error, complete: second.complete });
    await settle();
    expect(server.operationIds()).toEqual(['1']);
    expect(second.errors).toEqual([]);
    expect(subscribe.active).toBe(2);

    await vi.advanceTimersByTimeAsync(100);
    await settle();

    expect(server.connections).toHaveLength(2);
    expect(server.operationIds()).toEqual(['1', '1', '2']);

    server
      .open()
      .send(
        sse('next', { id: '1', payload: payload(1) }),
        sse('next', { id: '2', payload: payload(2) }),
      );
    await settle();
    expect(first.results.map(nextSpeciesId)).toEqual([1]);
    expect(second.results.map(nextSpeciesId)).toEqual([2]);
  });

  it('honours the retry field the server sends', async () => {
    const server = new FakeServer();
    const subscribe = tracked(single(server.fetch, { initialDelayMs: 5000 }));
    const seen = collect();
    subscribe(request('A'), { next: seen.next, error: seen.error, complete: seen.complete });
    await settle();

    // the server names its own reconnection time; it replaces the transport's initial delay
    server.open().send('retry: 25\n\n', sse('next', { id: '1', payload: payload(1) }));
    await settle();
    server.open().close();
    await settle();

    await vi.advanceTimersByTimeAsync(24);
    expect(server.connections).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await settle();
    expect(server.connections).toHaveLength(2);
  });

  it('keeps backing off while the server never gets a stream up, then gives up', async () => {
    let attempts = 0;
    const upstream = new FakeFetch((call) => {
      if (call.method === 'PUT') {
        return new Response('stream-token', { status: 201, statusText: 'Created' });
      }
      attempts += 1;
      return new Response(null, { status: 503, statusText: 'Down' });
    });
    const subscribe = tracked(single(upstream, { maxRetries: 1 }));
    const seen = collect();
    subscribe(request('A'), { next: seen.next, error: seen.error, complete: seen.complete });
    await settle();
    expect(attempts).toBe(1);
    expect(seen.errors).toEqual([]);

    await vi.advanceTimersByTimeAsync(100);
    await settle();
    expect(attempts).toBe(2);
    expect(seen.errors).toHaveLength(1);
    expect(seen.errors[0]).toBeInstanceOf(NetworkError);

    // the budget is spent: no third attempt, whatever the clock does
    await vi.advanceTimersByTimeAsync(10_000);
    expect(attempts).toBe(2);
    expect(subscribe.active).toBe(0);
  });

  it('sends DELETE for an operation the caller unsubscribes and keeps the connection', async () => {
    const server = new FakeServer();
    const subscribe = tracked(single(server.fetch));
    const first = collect();
    const second = collect();
    const close = subscribe(request('A'), {
      next: first.next,
      error: first.error,
      complete: first.complete,
    });
    subscribe(request('B'), { next: second.next, error: second.error, complete: second.complete });
    await settle();

    close();
    await settle();

    const deletes = server.fetch.ofMethod('DELETE');
    expect(deletes).toHaveLength(1);
    expect(paramsOf(callAt(deletes, 0)).get('operationId')).toBe('1');
    expect(deletes[0]?.headers['x-graphql-event-stream-token']).toBe('stream-token');
    expect(subscribe.connected).toBe(true);
    expect(subscribe.active).toBe(1);

    // the connection is still multiplexing for the operation that is left
    server.open().send(sse('next', { id: '2', payload: payload(2) }));
    await settle();
    expect(second.results.map(nextSpeciesId)).toEqual([2]);
  });

  it('reports a failed operation request without closing the connection', async () => {
    const server = new FakeServer({ operationStatus: 500 });
    const subscribe = tracked(single(server.fetch));
    const seen = collect();
    subscribe(request('A'), { next: seen.next, error: seen.error, complete: seen.complete });
    await settle();

    expect(seen.errors).toHaveLength(1);
    expect(seen.errors[0]).toBeInstanceOf(NetworkError);
    expect(messageOf(seen.errors[0])).toContain('500');
    expect(subscribe.active).toBe(0);
    expect(subscribe.connected).toBe(true);
  });

  it('opens without a reservation and re-reads the headers on every connection', async () => {
    const server = new FakeServer();
    let token = 'first';
    const subscribe = tracked(
      single(server.fetch, {
        reserve: false,
        headers: () => ({ authorization: `Bearer ${token}` }),
      }),
    );
    const seen = collect();
    subscribe(request('A'), { next: seen.next, error: seen.error, complete: seen.complete });
    await settle();

    expect(server.fetch.ofMethod('PUT')).toEqual([]);
    const connection = server.fetch.calls[0];
    expect(connection?.headers['authorization']).toBe('Bearer first');
    expect(connection?.headers['x-graphql-event-stream-token']).toBeUndefined();

    // the header function is read again for the next connection, which is what a rotated token needs
    token = 'second';
    server.open().close();
    await vi.advanceTimersByTimeAsync(100);
    await settle();
    expect(server.fetch.calls.at(-1)?.headers['authorization']).toBe('Bearer second');
  });

  it('reports a reservation the server refuses', async () => {
    const upstream = new FakeFetch(() => new Response('no', { status: 405, statusText: 'No' }));
    const subscribe = tracked(single(upstream, { maxRetries: 0 }));
    const seen = collect();
    subscribe(request('A'), { next: seen.next, error: seen.error, complete: seen.complete });
    await settle();

    expect(seen.errors).toHaveLength(1);
    expect(seen.errors[0]).toBeInstanceOf(NetworkError);
    expect(messageOf(seen.errors[0])).toContain('405');
    expect(upstream.ofMethod('GET')).toEqual([]);
  });

  it('dispose() aborts the connection, completes the open subscriptions and refuses new ones', async () => {
    const server = new FakeServer();
    const subscribe = tracked(single(server.fetch));
    const first = collect();
    subscribe(request('A'), { next: first.next, error: first.error, complete: first.complete });
    await settle();

    subscribe.dispose();

    expect(server.fetch.calls[1]?.init.signal?.aborted).toBe(true);
    expect(first.completions).toHaveLength(1);
    expect(subscribe.disposed).toBe(true);
    expect(subscribe.connected).toBe(false);
    expect(subscribe.active).toBe(0);

    const after = collect();
    subscribe(request('B'), { next: after.next, error: after.error, complete: after.complete });
    await settle();
    expect(after.errors).toHaveLength(1);
    expect(after.errors[0]).toBeInstanceOf(NetworkError);
    expect(server.connections).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(server.connections).toHaveLength(1);
  });

  it('drives the subscription store through createClient', async () => {
    const server = new FakeServer();
    const subscribe = tracked(single(server.fetch));
    const client = createClient({ fetch: async () => ({ data: null }), subscribe });
    const results: QueryResult<ToggledData>[] = [];
    const off = client.subscribe(toggledArtifact(), {}, { next: (result) => results.push(result) });
    await settle();
    await settle();

    server.open().send(sse('next', { id: '1', payload: payload(6) }));
    await settle();

    expect(results.at(-1)?.data?.speciesFavoriteToggled.species.name).toBe('Species 6');
    expect(results.at(-1)?.errors).toBeNull();

    off();
    client.dispose();
  });
});

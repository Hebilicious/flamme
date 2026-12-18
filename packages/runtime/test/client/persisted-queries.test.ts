/**
 * Persisted queries at the client boundary (`research/answers-report.md` Q4).
 *
 * The mode is opt-in and additive: with `persistedQueries` off, every request and
 * every error path must be the pre-persisted one. With it on, the transport
 * request carries the APQ marker, a not-found answer is retried exactly once with
 * the full document, and dedupe, abort and the error taxonomy are unchanged.
 */
import { describe, expect, it } from 'vitest';

import {
  createClient,
  type Client,
  type PersistedQuerySpec,
  type TransportResponse,
} from '../../src/index.js';
import { GraphQLHttpError, HttpError } from '../../src/errors.js';
import { createFetchTransport, type FetchLike } from '../../src/network/transport.js';
import {
  createMockTransport,
  flush,
  requestsFor,
  type MockTransport,
} from '../helpers/mockTransport.js';
import {
  DEFAULT_KEYS,
  INFO_VARIABLES,
  KEYS,
  infoArtifact,
  infoPayload,
  type InfoData,
} from './fixture.js';
import { settled } from './support.js';

/** A client over the mock transport, with persisted queries configured or off. */
function mockClient(persistedQueries?: boolean | { readonly retryOnNotFound?: boolean }): {
  readonly client: Client;
  readonly mock: MockTransport;
} {
  const mock = createMockTransport();
  const client = createClient({
    fetch: mock.fetch,
    keys: KEYS,
    defaultKeys: DEFAULT_KEYS,
    ...(persistedQueries === undefined ? {} : { persistedQueries }),
  });
  return { client, mock };
}

/** The object view of a parsed JSON value; `{}` for anything else. */
function recordOf(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return {};
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a parsed JSON object is a plain record
  return value as Record<string, unknown>;
}

/** The persisted marker of the last request the mock saw, if any. */
function markerOf(mock: MockTransport): PersistedQuerySpec | undefined {
  return requestsFor(mock, 'Info').at(-1)?.persistedQuery;
}

const NOT_FOUND: TransportResponse = { errors: [{ message: 'PersistedQueryNotFound' }] };

describe('the persisted marker on a request', () => {
  it('is absent when the mode is off', async () => {
    const { client, mock } = mockClient();
    const store = client.observe<InfoData>({ artifact: infoArtifact(), variables: INFO_VARIABLES });
    const pending = store.send({ variables: INFO_VARIABLES });
    await flush();

    const request = requestsFor(mock, 'Info')[0];
    expect(request?.persistedQuery).toBeUndefined();
    expect(request?.query).toBe(infoArtifact().raw);

    mock.respond('Info', () => ({ data: infoPayload() }));
    await pending;
  });

  it('carries the artifact hash in APQ shape when the mode is on', async () => {
    const { client, mock } = mockClient(true);
    const artifact = infoArtifact();
    const store = client.observe<InfoData>({ artifact, variables: INFO_VARIABLES });
    const pending = store.send({ variables: INFO_VARIABLES });
    await flush();

    expect(markerOf(mock)).toEqual({
      mode: 'apq',
      hash: artifact.hash,
      sendDocument: false,
      retryOnNotFound: true,
    });

    mock.respond('Info', () => ({ data: infoPayload() }));
    await pending;
  });

  it('resolves `retryOnNotFound: false` from the options form', () => {
    const { client } = mockClient({ retryOnNotFound: false });
    expect(client.config.persistedQueries).toEqual({ mode: 'apq', retryOnNotFound: false });
  });
});

describe('the not-found retry through a custom transport', () => {
  it('retries exactly once with the full document and resolves', async () => {
    const { client, mock } = mockClient(true);
    const store = client.observe<InfoData>({ artifact: infoArtifact(), variables: INFO_VARIABLES });
    const pending = store.send({ variables: INFO_VARIABLES });
    await flush();

    mock.respond('Info', NOT_FOUND);
    await flush();

    expect(requestsFor(mock, 'Info')).toHaveLength(2);
    expect(markerOf(mock)?.sendDocument).toBe(true);
    expect(requestsFor(mock, 'Info')[1]?.query).toBe(infoArtifact().raw);

    mock.respond('Info', { data: infoPayload() });
    const result = await pending;
    expect(result.data?.species?.name).toBe('Bulbasaur');
    expect(result.errors).toBeNull();
    expect(requestsFor(mock, 'Info')).toHaveLength(2);
  });

  it('does not retry when retryOnNotFound is false: the miss surfaces as today', async () => {
    const { client, mock } = mockClient({ retryOnNotFound: false });
    const store = client.observe<InfoData>({ artifact: infoArtifact(), variables: INFO_VARIABLES });
    const pending = store.send({ variables: INFO_VARIABLES });
    await flush();

    mock.respond('Info', NOT_FOUND);
    const outcome = await settled(pending, store);

    expect(requestsFor(mock, 'Info')).toHaveLength(1);
    expect(outcome.result.errors?.[0]?.message).toBe('PersistedQueryNotFound');
    expect(outcome.error).toEqual(outcome.result.errors);
  });

  it('does not retry a normal GraphQL error', async () => {
    const { client, mock } = mockClient(true);
    const store = client.observe<InfoData>({ artifact: infoArtifact(), variables: INFO_VARIABLES });
    const pending = store.send({ variables: INFO_VARIABLES });
    await flush();

    mock.respond('Info', { data: null, errors: [{ message: 'Kaboom' }] });
    const outcome = await settled(pending, store);

    expect(requestsFor(mock, 'Info')).toHaveLength(1);
    expect(outcome.result.errors?.[0]?.message).toBe('Kaboom');
  });
});

describe('composition with the rest of the client', () => {
  it('collapses two identical reads into one persisted request', async () => {
    const { client, mock } = mockClient(true);
    const first = client.observe<InfoData>({ artifact: infoArtifact(), variables: INFO_VARIABLES });
    const second = client.observe<InfoData>({
      artifact: infoArtifact(),
      variables: INFO_VARIABLES,
    });
    const a = first.send({ variables: INFO_VARIABLES });
    const b = second.send({ variables: INFO_VARIABLES });
    await flush();

    expect(requestsFor(mock, 'Info')).toHaveLength(1);
    expect(markerOf(mock)?.sendDocument).toBe(false);

    mock.respond('Info', () => ({ data: infoPayload() }));
    await Promise.all([a, b]);
    expect(first.state.data?.species?.name).toBe('Bulbasaur');
    expect(second.state.data?.species?.name).toBe('Bulbasaur');
    expect(requestsFor(mock, 'Info')).toHaveLength(1);
  });

  it('aborts without a retry and writes no errors', async () => {
    const { client, mock } = mockClient(true);
    const controller = new AbortController();
    const pending = client.query(infoArtifact(), {
      variables: INFO_VARIABLES,
      signal: controller.signal,
    });
    await flush();
    expect(mock.inFlight).toBe(1);

    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(mock.aborted).toBe(1);
    expect(requestsFor(mock, 'Info')).toHaveLength(1);
  });

  it('surfaces a transport failure as the same HttpError', async () => {
    const { client, mock } = mockClient(true);
    const store = client.observe<InfoData>({ artifact: infoArtifact(), variables: INFO_VARIABLES });
    const pending = store.send({ variables: INFO_VARIABLES });
    await flush();

    mock.respond('Info', { fail: { status: 503 } });
    const outcome = await settled(pending, store);

    expect(outcome.error).toBeInstanceOf(HttpError);
    if (!(outcome.error instanceof HttpError)) {
      throw new Error('expected an HttpError');
    }
    expect(outcome.error.status).toBe(503);
    expect(requestsFor(mock, 'Info')).toHaveLength(1);
  });
});

describe('the default HTTP transport end to end', () => {
  /** A fake APQ endpoint: it answers `PersistedQueryNotFound` until the document arrives. */
  function apqServer(): {
    readonly fetch: FetchLike;
    readonly bodies: readonly Record<string, unknown>[];
  } {
    const bodies: Record<string, unknown>[] = [];
    const fetch: FetchLike = (_input, init) => {
      const raw = typeof init.body === 'string' ? init.body : '';
      const body = recordOf(JSON.parse(raw));
      bodies.push(body);
      return Promise.resolve(
        body['query'] === undefined
          ? new Response(JSON.stringify(NOT_FOUND), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            })
          : new Response(JSON.stringify({ data: infoPayload() }), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            }),
      );
    };
    return { fetch, bodies };
  }

  it('resolves through the miss, with the id alone on the first attempt', async () => {
    const server = apqServer();
    const client = createClient({
      fetch: createFetchTransport({ url: '/graphql', fetch: server.fetch }),
      keys: KEYS,
      defaultKeys: DEFAULT_KEYS,
      persistedQueries: true,
    });

    const result = await client.query(infoArtifact(), { variables: INFO_VARIABLES });

    expect(result.data?.species?.name).toBe('Bulbasaur');
    expect(server.bodies).toHaveLength(2);
    expect('query' in (server.bodies[0] ?? {})).toBe(false);
    expect(server.bodies[0]?.['extensions']).toEqual({
      persistedQuery: { version: 1, sha256Hash: infoArtifact().hash },
    });
    expect(server.bodies[1]?.['query']).toBe(infoArtifact().raw);
  });

  it('reports the miss when the config forbids the retry', async () => {
    const server = apqServer();
    const client = createClient({
      fetch: createFetchTransport({ url: '/graphql', fetch: server.fetch }),
      keys: KEYS,
      defaultKeys: DEFAULT_KEYS,
      persistedQueries: { retryOnNotFound: false },
    });

    const error = await client
      .query(infoArtifact(), { variables: INFO_VARIABLES })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(GraphQLHttpError);
    expect(server.bodies).toHaveLength(1);
  });
});

describe('the variables of a persisted request', () => {
  it.each([
    ['off', undefined],
    ['on', true],
  ])('are only the ones the printed operation declares with the mode %s', async (_, mode) => {
    const { client, mock } = mockClient(mode);
    const artifact = {
      ...infoArtifact(),
      raw: 'query Info($id: Int!, $fmt__or_Name_format: Fmt = Display) { species(id: $id) { id } }',
      stripVariables: ['fmt'],
      input: {
        fields: { id: 'Int!', fmt: 'Fmt' },
        types: {},
        defaults: { fmt__or_Name_format: 'Display' },
        runtimeScalars: {},
        derived: { fmt__or_Name_format: 'fmt' },
      },
    };
    const variables = { id: 1, fmt: 'Slug', undeclared: true };
    const store = client.observe<InfoData>({ artifact, variables });
    const pending = store.send({ variables });
    await flush();

    expect(requestsFor(mock, 'Info')[0]?.variables).toEqual({ id: 1, fmt__or_Name_format: 'Slug' });
    mock.respond('Info', () => ({ data: infoPayload() }));
    await pending;
  });
});

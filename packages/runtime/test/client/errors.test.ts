/**
 * Behaviour 10 — the error taxonomy surfaces in `QueryResult.errors` (or as a rejection when the
 * `throwOnError` plugin is enabled), and `observe` never throws (§5.1, §5.5, §12.1).
 */
import { describe, expect, it } from 'vitest';

import {
  createClient,
  createFetchTransport,
  GraphQLHttpError,
  HttpError,
  FlammeRuntimeError,
  NetworkError,
  type Client,
  type TransportRequest,
} from '../../src/index.js';
import { createMockTransport, flush, type MockTransport } from '../helpers/mockTransport.js';
import {
  KEYS,
  DEFAULT_KEYS,
  INFO_VARIABLES,
  infoArtifact,
  infoPayload,
  type InfoData,
} from './fixture.js';
import { settled } from './support.js';

const REQUEST: TransportRequest = {
  query: 'query Info { species { id } }',
  operationName: 'Info',
  hash: 'hash',
  variables: {},
  artifact: infoArtifact(),
};

function subject(): { client: Client; mock: MockTransport } {
  const mock = createMockTransport();
  const client = createClient({
    fetch: mock.fetch,
    keys: KEYS,
    defaultKeys: DEFAULT_KEYS,
  });
  return { client, mock };
}

function store(target: { client: Client }) {
  return target.client.observe<InfoData>({
    artifact: infoArtifact(),
    variables: INFO_VARIABLES,
  });
}

describe('behaviour 10 — errors', () => {
  it('never throws out of observe', () => {
    const { client } = subject();
    expect(() =>
      client.observe({ artifact: infoArtifact(), variables: INFO_VARIABLES }),
    ).not.toThrow();
    expect(() => client.observe({ artifact: infoArtifact() })).not.toThrow();
  });

  it('a transport rejection is a NetworkError with data: null and fetching: false', async () => {
    const { client, mock } = subject();
    const target = store({ client });
    const pending = target.send({ variables: INFO_VARIABLES });
    mock.respond('Info', { fail: 'network' });

    const { error, result } = await settled(pending, target);

    expect(error).toBeInstanceOf(NetworkError);
    if (!(error instanceof FlammeRuntimeError)) {
      throw new Error('the transport failure did not reject with a FlammeRuntimeError');
    }
    expect(error.code).toBe('FLM3001');
    expect(result.errors?.[0]).toBeInstanceOf(NetworkError);
    expect(result.data).toBeNull();
    expect(result.fetching).toBe(false);
    expect(result.partial).toBe(true);
  });

  it('a non-2xx response is an HttpError carrying the status', async () => {
    const { client, mock } = subject();
    const target = store({ client });
    const pending = target.send({ variables: INFO_VARIABLES });
    mock.respond('Info', { fail: { status: 503 } });

    const { result } = await settled(pending, target);

    const error = result.errors?.[0];
    expect(error).toBeInstanceOf(HttpError);
    if (!(error instanceof HttpError)) {
      throw new Error('the failed response did not surface an HttpError');
    }
    expect(error.status).toBe(503);
    expect(error.code).toBe('FLM3002');
    expect(result.data).toBeNull();
    expect(result.fetching).toBe(false);
  });

  it('GraphQL errors travel in errors[] with the server message', async () => {
    const { client, mock } = subject();
    const target = store({ client });
    const pending = target.send({ variables: INFO_VARIABLES });
    mock.respond('Info', {
      data: null,
      errors: [{ message: 'No Pokémon found with id 152', path: ['species'] }],
    });

    const { result } = await settled(pending, target);

    expect(result.errors).toHaveLength(1);
    expect(result.errors?.[0]?.message).toBe('No Pokémon found with id 152');
    expect(result.errors?.[0]?.path).toEqual(['species']);
    expect(result.errors?.[0]).not.toBeInstanceOf(FlammeRuntimeError);
    expect(result.data).toBeNull();
    expect(result.fetching).toBe(false);
  });

  it('a response with data and errors keeps the data and exposes both', async () => {
    const { client, mock } = subject();
    const target = store({ client });
    const pending = target.send({ variables: INFO_VARIABLES });
    mock.respond('Info', {
      data: infoPayload(),
      errors: [{ message: 'the flavour text is stale' }],
    });

    const result = await pending;

    expect(result.data?.species?.name).toBe('Bulbasaur');
    expect(result.errors?.[0]?.message).toBe('the flavour text is stale');
    expect(result.fetching).toBe(false);
  });

  it('throwOnError: false resolves with the errors in the state instead of rejecting', async () => {
    const mock = createMockTransport();
    const client = createClient({
      fetch: mock.fetch,
      keys: KEYS,
      defaultKeys: DEFAULT_KEYS,
      throwOnError: false,
    });
    const target = client.observe<InfoData>({
      artifact: infoArtifact(),
      variables: INFO_VARIABLES,
    });
    const pending = target.send({ variables: INFO_VARIABLES });
    mock.respond('Info', { data: null, errors: [{ message: 'nope' }] });

    const result = await pending;

    expect(result.errors?.[0]?.message).toBe('nope');
    expect(result.data).toBeNull();
    expect(target.state.errors).toHaveLength(1);
  });

  it('a CacheOnly miss is not thrown as an error', async () => {
    const { client, mock } = subject();
    const target = store({ client });
    const result = await target.send({ variables: INFO_VARIABLES, policy: 'CacheOnly' });
    expect(mock.requests).toHaveLength(0);
    expect(result.errors?.[0]?.message).toBe('CacheMiss');
    expect(result.partial).toBe(true);
  });

  it('keeps the previous data when a refetch fails', async () => {
    const { client, mock } = subject();
    const target = store({ client });
    mock.respond('Info', { data: infoPayload() });
    await target.send({ variables: INFO_VARIABLES });

    const pending = target.send({ variables: INFO_VARIABLES, policy: 'NetworkOnly' });
    await flush();
    mock.respond('Info', { fail: 'network' });
    const { result } = await settled(pending, target);

    expect(result.data?.species?.name).toBe('Bulbasaur');
    expect(result.errors?.[0]).toBeInstanceOf(NetworkError);
    expect(result.fetching).toBe(false);
  });
});

/** A transport whose injected `fetch` answers with one fixed response (or rejects). */
function transportRespondingWith(
  response: Response | Error,
): ReturnType<typeof createFetchTransport> {
  return createFetchTransport({
    url: 'http://fixture.test/graphql',
    fetch: () => (response instanceof Error ? Promise.reject(response) : Promise.resolve(response)),
  });
}

describe('createFetchTransport — the HTTP transport maps its failures to the taxonomy', () => {
  const transportWith = (response: Response | Error): ReturnType<typeof createFetchTransport> =>
    transportRespondingWith(response);

  it('posts the document string and the variables', async () => {
    const seen: { url: string; body: unknown }[] = [];
    const transport = createFetchTransport({
      url: 'http://fixture.test/graphql',
      fetch: (input, init) => {
        seen.push({ url: input, body: init.body });
        return Promise.resolve(
          new Response(JSON.stringify({ data: { ok: true } }), { status: 200 }),
        );
      },
    });

    const response = await transport(REQUEST, new AbortController().signal);

    expect(response.data).toEqual({ ok: true });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.url).toBe('http://fixture.test/graphql');
    const raw = seen[0]?.body;
    const body: unknown = JSON.parse(typeof raw === 'string' ? raw : '');
    expect(body).toEqual({
      query: REQUEST.query,
      variables: {},
      operationName: REQUEST.operationName,
    });
  });

  it('a non-2xx response rejects with HttpError', async () => {
    const transport = transportWith(new Response('boom', { status: 500 }));
    await expect(transport(REQUEST, new AbortController().signal)).rejects.toBeInstanceOf(
      HttpError,
    );
  });

  it('a 2xx body that is not JSON rejects with GraphQLHttpError', async () => {
    const transport = transportWith(new Response('not json', { status: 200 }));
    await expect(transport(REQUEST, new AbortController().signal)).rejects.toBeInstanceOf(
      GraphQLHttpError,
    );
  });

  it('a 2xx errors-only body with a valid errors array returns structured { errors } per GraphQL §7.1.2', async () => {
    const errors = [
      { message: 'Unauthorized', extensions: { code: 'UNAUTHENTICATED' } },
    ] as const;
    const transport = transportWith(
      new Response(JSON.stringify({ errors, extensions: { traceId: 't1' } }), { status: 200 }),
    );
    const response = await transport(REQUEST, new AbortController().signal);
    expect(response).toEqual({ errors, extensions: { traceId: 't1' } });
  });

  it('a 2xx body with an invalid errors field and no data key rejects with GraphQLHttpError', async () => {
    const transport = transportWith(
      new Response(JSON.stringify({ errors: 'not an array' }), { status: 200 }),
    );
    await expect(transport(REQUEST, new AbortController().signal)).rejects.toBeInstanceOf(
      GraphQLHttpError,
    );
  });

  it('a network rejection is wrapped as NetworkError by the client', async () => {
    const transport = transportWith(new Error('offline'));
    const error: unknown = await transport(REQUEST, new AbortController().signal).catch(
      (thrown: unknown) => thrown,
    );
    expect(error).toBeInstanceOf(Error);
    if (!(error instanceof Error)) {
      throw new Error('the transport did not reject with an Error');
    }
    expect(error.message).toBe('offline');
  });
});

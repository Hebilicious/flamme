import { describe, expect, it } from 'vitest';

import {
  createFetchTransport,
  type Artifact,
  type FetchLike,
  type TransportRequest,
} from '../../src/index.js';

interface RecordedCall {
  readonly url: string;
  readonly init: RequestInit;
}

function queryArtifact(name = 'SpeciesList'): Artifact<'query'> {
  return {
    name,
    kind: 'query',
    hash: 'abc123def456',
    raw: `query ${name}($limit: Int) { species(limit: $limit) { id name } }`,
    rootType: 'Query',
    selection: { fields: {} },
    stripVariables: [],
    pluginData: {},
  };
}

function mutationArtifact(name = 'UploadAvatar'): Artifact<'mutation'> {
  return {
    name,
    kind: 'mutation',
    hash: 'mut987654321',
    raw: `mutation ${name}($file: Upload!) { uploadAvatar(file: $file) { id url } }`,
    rootType: 'Mutation',
    selection: { fields: {} },
    stripVariables: [],
    pluginData: {},
  };
}

function requestFor(
  artifact: Artifact,
  overrides: Partial<TransportRequest> = {},
): TransportRequest {
  return {
    query: artifact.raw,
    operationName: artifact.name,
    hash: artifact.hash,
    variables: {},
    artifact,
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function createFakeFetch(respond: (call: RecordedCall, index: number) => Response): {
  readonly fetch: FetchLike;
  readonly calls: RecordedCall[];
} {
  const calls: RecordedCall[] = [];
  const fetch: FetchLike = async (url, init) => {
    const call: RecordedCall = { url, init };
    calls.push(call);
    return respond(call, calls.length - 1);
  };
  return { fetch, calls };
}

function headerRecord(headers: HeadersInit | undefined): Record<string, string> {
  if (headers === undefined) {
    return {};
  }
  const out: Record<string, string> = {};
  if (headers instanceof Headers) {
    headers.forEach((value, key) => {
      out[key.toLowerCase()] = value;
    });
    return out;
  }
  if (Array.isArray(headers)) {
    for (const [key, value] of headers) {
      out[key.toLowerCase()] = value;
    }
    return out;
  }
  for (const [key, value] of Object.entries(headers)) {
    out[key.toLowerCase()] = value;
  }
  return out;
}

describe('createFetchTransport — HTTP GET queries and APQ', () => {
  it('sends query operations via HTTP GET with query string parameters when preferGetForQueries is true', async () => {
    const fake = createFakeFetch(() => jsonResponse({ data: { species: [] } }));
    const transport = createFetchTransport({
      url: 'https://api.example.com/graphql?tenant=kanto#frag',
      fetch: fake.fetch,
      preferGetForQueries: true,
      headers: { authorization: 'Bearer tok', 'Content-Type': 'application/json' },
    });

    const artifact = queryArtifact();
    const response = await transport(
      requestFor(artifact, { variables: { limit: 10 } }),
      new AbortController().signal,
    );

    expect(response.data).toEqual({ species: [] });
    expect(fake.calls).toHaveLength(1);
    const call = fake.calls[0]!;
    expect(call.init.method).toBe('GET');
    expect(call.init.body).toBeUndefined();
    const headers = headerRecord(call.init.headers);
    expect(headers['content-type']).toBeUndefined();
    expect(headers['authorization']).toBe('Bearer tok');

    const parsed = new URL(call.url);
    expect(parsed.origin + parsed.pathname).toBe('https://api.example.com/graphql');
    expect(parsed.hash).toBe('#frag');
    expect(parsed.searchParams.get('tenant')).toBe('kanto');
    expect(parsed.searchParams.get('query')).toBe(artifact.raw);
    expect(parsed.searchParams.get('operationName')).toBe('SpeciesList');
    expect(parsed.searchParams.get('variables')).toBe('{"limit":10}');
  });

  it('keeps mutations on HTTP POST even when preferGetForQueries is true', async () => {
    const fake = createFakeFetch(() => jsonResponse({ data: { ok: true } }));
    const transport = createFetchTransport({
      url: '/graphql',
      fetch: fake.fetch,
      preferGetForQueries: true,
    });

    await transport(
      requestFor(mutationArtifact(), { variables: { id: 1 } }),
      new AbortController().signal,
    );

    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]!.init.method).toBe('POST');
    expect(typeof fake.calls[0]!.init.body).toBe('string');
  });

  it('uses HTTP GET for APQ hash-only reads and falls back to POST with the document on PersistedQueryNotFound', async () => {
    const fake = createFakeFetch((_call, index) =>
      index === 0
        ? jsonResponse({
            errors: [
              {
                message: 'PersistedQueryNotFound',
                extensions: { code: 'PERSISTED_QUERY_NOT_FOUND' },
              },
            ],
          })
        : jsonResponse({ data: { species: [{ id: 1 }] } }),
    );
    const transport = createFetchTransport({
      url: '/graphql',
      fetch: fake.fetch,
      preferGetForQueries: 'apq',
    });

    const artifact = queryArtifact();
    const response = await transport(
      requestFor(artifact, {
        variables: { limit: 5 },
        persistedQuery: {
          mode: 'apq',
          hash: artifact.hash,
          sendDocument: false,
          retryOnNotFound: true,
        },
      }),
      new AbortController().signal,
    );

    expect(response.data).toEqual({ species: [{ id: 1 }] });
    expect(fake.calls).toHaveLength(2);

    const first = fake.calls[0]!;
    expect(first.init.method).toBe('GET');
    expect(first.init.body).toBeUndefined();
    const firstUrl = new URL(first.url, 'https://local.test');
    expect(firstUrl.searchParams.get('query')).toBeNull();
    expect(firstUrl.searchParams.get('operationName')).toBe('SpeciesList');
    expect(firstUrl.searchParams.get('variables')).toBe('{"limit":5}');
    expect(JSON.parse(firstUrl.searchParams.get('extensions') ?? '{}')).toEqual({
      persistedQuery: { version: 1, sha256Hash: artifact.hash },
    });

    const second = fake.calls[1]!;
    expect(second.init.method).toBe('POST');
    if (typeof second.init.body !== 'string') {
      throw new Error('expected string POST body');
    }
    expect(JSON.parse(second.init.body)).toEqual({
      query: artifact.raw,
      operationName: 'SpeciesList',
      variables: { limit: 5 },
      extensions: { persistedQuery: { version: 1, sha256Hash: artifact.hash } },
    });
  });

  it('keeps non-APQ queries on POST when preferGetForQueries is "apq"', async () => {
    const fake = createFakeFetch(() => jsonResponse({ data: { species: [] } }));
    const transport = createFetchTransport({
      url: '/graphql',
      fetch: fake.fetch,
      preferGetForQueries: 'apq',
    });

    await transport(requestFor(queryArtifact()), new AbortController().signal);
    expect(fake.calls[0]!.init.method).toBe('POST');
  });
});

describe('createFetchTransport — GraphQL multipart file uploads', () => {
  it('encodes nested and deduplicated File/Blob variables as FormData per graphql-multipart-request-spec', async () => {
    const fake = createFakeFetch(() =>
      jsonResponse({ data: { uploadAvatar: { id: '1', url: '/u/1.png' } } }),
    );
    const transport = createFetchTransport({
      url: '/graphql',
      fetch: fake.fetch,
      preferGetForQueries: true,
      headers: {
        authorization: 'Bearer upload-token',
        'Content-Type': 'application/json',
      },
    });

    const avatar = new File(['png-bytes'], 'avatar.png', { type: 'image/png' });
    const rawBlob = new Blob(['raw-data'], { type: 'application/octet-stream' });
    const artifact = mutationArtifact();

    const response = await transport(
      requestFor(artifact, {
        variables: {
          input: {
            avatar,
            backup: avatar,
            attachments: [{ file: rawBlob, label: 'readme' }],
          },
        },
      }),
      new AbortController().signal,
    );

    expect(response.data).toEqual({ uploadAvatar: { id: '1', url: '/u/1.png' } });
    expect(fake.calls).toHaveLength(1);
    const call = fake.calls[0]!;
    expect(call.init.method).toBe('POST');

    const headers = headerRecord(call.init.headers);
    expect(headers['content-type']).toBeUndefined();
    expect(headers['authorization']).toBe('Bearer upload-token');

    if (!(call.init.body instanceof FormData)) {
      throw new Error('expected FormData body');
    }
    const form = call.init.body;
    const rawOperations = form.get('operations');
    const rawMap = form.get('map');
    if (typeof rawOperations !== 'string' || typeof rawMap !== 'string') {
      throw new Error('expected string operations and map parts');
    }
    expect(JSON.parse(rawOperations)).toEqual({
      query: artifact.raw,
      operationName: 'UploadAvatar',
      variables: {
        input: {
          avatar: null,
          backup: null,
          attachments: [{ file: null, label: 'readme' }],
        },
      },
    });
    expect(JSON.parse(rawMap)).toEqual({
      '0': ['variables.input.avatar', 'variables.input.backup'],
      '1': ['variables.input.attachments.0.file'],
    });

    const part0 = form.get('0');
    const part1 = form.get('1');
    if (!(part0 instanceof File) || !(part1 instanceof Blob)) {
      throw new Error('expected File and Blob parts');
    }
    expect(part0.name).toBe('avatar.png');
    expect(await part0.text()).toBe('png-bytes');
    expect(await part1.text()).toBe('raw-data');
    expect(form.get('2')).toBeNull();
  });

  it('never switches to GET when a query carries a File/Blob variable', async () => {
    const fake = createFakeFetch(() => jsonResponse({ data: { search: [] } }));
    const transport = createFetchTransport({
      url: '/graphql',
      fetch: fake.fetch,
      preferGetForQueries: true,
    });

    const image = new Blob(['img'], { type: 'image/png' });
    await transport(
      requestFor(queryArtifact('SearchByImage'), { variables: { image } }),
      new AbortController().signal,
    );

    expect(fake.calls[0]!.init.method).toBe('POST');
    expect(fake.calls[0]!.init.body).toBeInstanceOf(FormData);
  });
});

describe('createFetchTransport — dynamic headers', () => {
  it('resolves a synchronous headers function per request across POST, GET, and multipart', async () => {
    let counter = 0;
    const fake = createFakeFetch(() => jsonResponse({ data: { species: [] } }));
    const transport = createFetchTransport({
      url: '/graphql',
      fetch: fake.fetch,
      preferGetForQueries: true,
      headers: (request) => {
        counter += 1;
        return {
          authorization: `Bearer token-${counter}`,
          'x-op': request.operationName,
        };
      },
    });

    await transport(requestFor(queryArtifact('First')), new AbortController().signal);
    await transport(requestFor(mutationArtifact('Second')), new AbortController().signal);
    await transport(
      requestFor(mutationArtifact('Upload'), {
        variables: { file: new Blob(['x'], { type: 'text/plain' }) },
      }),
      new AbortController().signal,
    );

    expect(fake.calls).toHaveLength(3);
    expect(headerRecord(fake.calls[0]!.init.headers)['authorization']).toBe('Bearer token-1');
    expect(headerRecord(fake.calls[0]!.init.headers)['x-op']).toBe('First');
    expect(headerRecord(fake.calls[1]!.init.headers)['authorization']).toBe('Bearer token-2');
    expect(headerRecord(fake.calls[1]!.init.headers)['x-op']).toBe('Second');
    expect(headerRecord(fake.calls[2]!.init.headers)['authorization']).toBe('Bearer token-3');
    expect(headerRecord(fake.calls[2]!.init.headers)['x-op']).toBe('Upload');
  });

  it('awaits an async headers function on every round trip including APQ retries', async () => {
    let token = 'expired-token';
    const fake = createFakeFetch((_call, index) => {
      if (index === 0) {
        token = 'refreshed-token';
        return jsonResponse({ errors: [{ message: 'PersistedQueryNotFound' }] });
      }
      return jsonResponse({ data: { species: [] } });
    });
    const transport = createFetchTransport({
      url: '/graphql',
      fetch: fake.fetch,
      headers: async (_request, signal) => {
        expect(signal).toBeInstanceOf(AbortSignal);
        await Promise.resolve();
        return { authorization: `Bearer ${token}` };
      },
    });

    const artifact = queryArtifact('SpeciesList');
    const response = await transport(
      requestFor(artifact, {
        persistedQuery: {
          mode: 'apq',
          hash: artifact.hash,
          sendDocument: false,
          retryOnNotFound: true,
        },
      }),
      new AbortController().signal,
    );

    expect(response.data).toEqual({ species: [] });
    expect(fake.calls).toHaveLength(2);
    expect(headerRecord(fake.calls[0]!.init.headers)['authorization']).toBe('Bearer expired-token');
    expect(headerRecord(fake.calls[1]!.init.headers)['authorization']).toBe(
      'Bearer refreshed-token',
    );
  });
});

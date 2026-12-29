/**
 * The transport a Nuxt app posts through: Nuxt's `$fetch.raw` with a streamed body, read the way the
 * runtime reads any `Response` (JSON, or `multipart/mixed` for an incremental document).
 */
import type { Artifact, TransportRequest } from '@flamme-graphql/runtime';
import { HttpError } from '@flamme-graphql/runtime';
import { describe, expect, it } from 'vitest';

import { createNuxtTransport, type RawFetch } from '../src/runtime/transport.js';

/** One recorded `$fetch.raw` call. */
interface Call {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string | FormData;
}

/** A `$fetch.raw` stand-in answering every call with one response. */
function rawFetch(
  body: string,
  init: { status?: number; type?: string } = {},
): {
  readonly fetch: RawFetch;
  readonly calls: Call[];
} {
  const calls: Call[] = [];
  const fetch: RawFetch = (url, options) => {
    calls.push({ url, headers: options.headers, body: options.body });
    const response = new Response(body, {
      status: init.status ?? 200,
      headers: { 'content-type': init.type ?? 'application/json' },
    });
    const raw = { status: response.status, headers: response.headers, _data: response.body };
    return Promise.resolve(raw);
  };
  return { fetch, calls };
}

/** The document every request carries. */
const DOCUMENT: Artifact<'query'> = {
  name: 'Q',
  kind: 'query',
  hash: 'q',
  raw: 'query Q { a }',
  rootType: 'Query',
  selection: { fields: {} },
  stripVariables: [],
  pluginData: {},
};

/** A transport request for the document, incremental when `deferred` names a label. */
function request(deferred?: readonly string[]): TransportRequest {
  return {
    query: 'query Q { a }',
    operationName: 'Q',
    hash: 'q',
    variables: { id: 1 },
    artifact:
      deferred === undefined
        ? DOCUMENT
        : {
            ...DOCUMENT,
            deferred: deferred.map((label) => ({ label, path: [], kind: 'fragment' as const })),
          },
  };
}

describe('the Nuxt transport', () => {
  it('posts the document with the forwarded headers and answers the JSON body', async () => {
    const { fetch, calls } = rawFetch('{"data":{"a":1}}');
    const transport = createNuxtTransport('/graphql', { cookie: 'session=1' }, fetch);
    await expect(transport(request(), new AbortController().signal)).resolves.toEqual({
      data: { a: 1 },
    });
    expect(calls).toEqual([
      {
        url: '/graphql',
        headers: { cookie: 'session=1', 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'query Q { a }', variables: { id: 1 }, operationName: 'Q' }),
      },
    ]);
  });

  it('asks for multipart delivery for an incremental document and reads it', async () => {
    const multipart = [
      '',
      '---',
      'content-type: application/json',
      '',
      '{"data":{"a":1},"hasNext":false}',
      '-----',
      '',
    ].join('\r\n');
    const { fetch, calls } = rawFetch(multipart, { type: 'multipart/mixed; boundary="-"' });
    const transport = createNuxtTransport('/graphql', {}, fetch);
    const response = await transport(request(['later']), new AbortController().signal);
    expect(calls[0]?.headers['accept']).toContain('multipart/mixed');
    expect(response).toMatchObject({ data: { a: 1 } });
  });

  it('fails with HttpError on an error status and on a body that is not an object', async () => {
    const failing = createNuxtTransport('/graphql', {}, rawFetch('boom', { status: 500 }).fetch);
    await expect(failing(request(), new AbortController().signal)).rejects.toBeInstanceOf(
      HttpError,
    );
    const scalar = createNuxtTransport('/graphql', {}, rawFetch('1').fetch);
    await expect(scalar(request(), new AbortController().signal)).rejects.toThrow(
      /non-object body/u,
    );
  });

  it('encodes File and Blob variables as graphql-multipart-request-spec FormData without content-type', async () => {
    const { fetch, calls } = rawFetch('{"data":{"upload":true}}');
    const avatar = new File(['hello'], 'avatar.png', { type: 'image/png' });
    const blob = new Blob(['extra'], { type: 'text/plain' });
    const transport = createNuxtTransport(
      '/graphql',
      { cookie: 'session=1', 'Content-Type': 'application/json' },
      fetch,
    );
    const uploadRequest: TransportRequest = {
      ...request(),
      variables: {
        avatar,
        nested: { backup: avatar, note: blob },
        label: 'profile',
      },
      extensions: { idempotencyKey: 'k-1' },
    };

    await expect(transport(uploadRequest, new AbortController().signal)).resolves.toEqual({
      data: { upload: true },
    });
    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.headers).toEqual({ cookie: 'session=1' });
    expect(call.body).toBeInstanceOf(FormData);
    if (!(call.body instanceof FormData)) {
      throw new Error('expected multipart FormData body');
    }
    const operations = call.body.get('operations');
    const map = call.body.get('map');
    expect(typeof operations).toBe('string');
    expect(typeof map).toBe('string');
    expect(JSON.parse(typeof operations === 'string' ? operations : '')).toEqual({
      query: 'query Q { a }',
      operationName: 'Q',
      variables: { avatar: null, nested: { backup: null, note: null }, label: 'profile' },
      extensions: { idempotencyKey: 'k-1' },
    });
    expect(JSON.parse(typeof map === 'string' ? map : '')).toEqual({
      '0': ['variables.avatar', 'variables.nested.backup'],
      '1': ['variables.nested.note'],
    });
    const part0 = call.body.get('0');
    expect(part0).toBeInstanceOf(File);
    expect(part0 instanceof File ? part0.name : undefined).toBe('avatar.png');
    expect(call.body.get('1')).toBeInstanceOf(Blob);
  });

  it('resolves dynamic async per-request headers merged case-insensitively over static base headers on JSON and multipart requests', async () => {
    const { fetch, calls } = rawFetch('{"data":{"a":1}}');
    let token = 't-1';
    const transport = createNuxtTransport(
      '/graphql',
      { cookie: 'session=1', authorization: 'Bearer forwarded', 'x-base': 'yes' },
      fetch,
      async (req) => ({
        Authorization: `Bearer ${token}`,
        'x-op': req.operationName,
      }),
    );

    await transport(request(), new AbortController().signal);
    token = 't-2';
    const file = new File(['abc'], 'a.txt', { type: 'text/plain' });
    await transport({ ...request(), variables: { file } }, new AbortController().signal);

    expect(calls[0]?.headers).toEqual({
      cookie: 'session=1',
      'x-base': 'yes',
      'content-type': 'application/json',
      Authorization: 'Bearer t-1',
      'x-op': 'Q',
    });
    expect(calls[1]?.headers).toEqual({
      cookie: 'session=1',
      'x-base': 'yes',
      Authorization: 'Bearer t-2',
      'x-op': 'Q',
    });
  });
});

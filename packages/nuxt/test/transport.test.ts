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
  readonly body: string;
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
});

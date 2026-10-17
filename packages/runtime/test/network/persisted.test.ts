/**
 * The persisted-query transport (Q4 slice 1): the HTTP transport sends
 * `extensions.persistedQuery = { version: 1, sha256Hash }` with the document left
 * out, and turns the server's `PersistedQueryNotFound` / `PersistedQueryNotSupported`
 * answer into exactly one retry that carries the full document.
 *
 * Every other path must stay byte-identical to the pre-persisted transport, so the
 * tests below compare the disabled body and the error taxonomy with today's shapes.
 */
import { describe, expect, it } from 'vitest';

import { GraphQLHttpError, HttpError } from '../../src/errors.js';
import { createFetchTransport, type FetchLike } from '../../src/network/transport.js';
import type { TransportRequest } from '../../src/client.js';
import { infoArtifact } from '../client/fixture.js';

/** One captured call: the parsed JSON body the transport wrote. */
interface Call {
  readonly body: Record<string, unknown>;
  readonly signal: AbortSignal | null | undefined;
}

/** The object view of a parsed JSON body, or `{}`. */
function recordOf(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return {};
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a parsed JSON object is a plain record
  return value as Record<string, unknown>;
}

/** A fake `fetch` that records bodies and answers from a per-call responder. */
function recorder(
  respond: (body: Record<string, unknown>, index: number) => Response,
): { readonly fetch: FetchLike; readonly calls: readonly Call[] } {
  const calls: Call[] = [];
  const fetch: FetchLike = (_input, init) => {
    const raw = typeof init.body === 'string' ? init.body : '';
    const parsed: unknown = JSON.parse(raw);
    const body = recordOf(parsed);
    calls.push({ body, signal: init.signal });
    return Promise.resolve(respond(body, calls.length - 1));
  };
  return { fetch, calls };
}

/** A JSON answer with the GraphQL content type. */
function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** The `PersistedQueryNotFound` body an APQ endpoint answers with. */
const NOT_FOUND = { errors: [{ message: 'PersistedQueryNotFound' }] };

/** A persisted `TransportRequest` for the `Info` artifact. */
function persistedRequest(retryOnNotFound = true, sendDocument = false): TransportRequest {
  const artifact = infoArtifact();
  return {
    query: artifact.raw,
    operationName: artifact.name,
    hash: artifact.hash,
    variables: { id: 1 },
    artifact,
    persistedQuery: { mode: 'apq', hash: artifact.hash, sendDocument, retryOnNotFound },
  };
}

/** A plain `TransportRequest`: no persisted marker at all. */
function plainRequest(): TransportRequest {
  const artifact = infoArtifact();
  return {
    query: artifact.raw,
    operationName: artifact.name,
    hash: artifact.hash,
    variables: { id: 1 },
    artifact,
  };
}

describe('the persisted-query HTTP body', () => {
  it('sends the id alone, with no document text on the wire', async () => {
    const artifact = infoArtifact();
    const fake = recorder(() => json({ data: { __typename: 'Query' } }));
    const transport = createFetchTransport({ url: '/graphql', fetch: fake.fetch });

    await transport(persistedRequest(), new AbortController().signal);

    expect(fake.calls).toHaveLength(1);
    const body = fake.calls[0]?.body ?? {};
    expect('query' in body).toBe(false);
    expect(body['variables']).toEqual({ id: 1 });
    expect(body['operationName']).toBe('Info');
    expect(body['extensions']).toEqual({
      persistedQuery: { version: 1, sha256Hash: artifact.hash },
    });
    expect(JSON.stringify(body)).not.toContain(artifact.raw.slice(0, 40));
  });

  it('sends the document plus the extension when the request already carries it', async () => {
    const fake = recorder(() => json({ data: {} }));
    const transport = createFetchTransport({ url: '/graphql', fetch: fake.fetch });

    await transport(persistedRequest(true, true), new AbortController().signal);

    const body = fake.calls[0]?.body ?? {};
    expect(body['query']).toBe(infoArtifact().raw);
    expect(body['extensions']).toEqual({
      persistedQuery: { version: 1, sha256Hash: infoArtifact().hash },
    });
  });

  it('is byte-identical to the pre-persisted body when the mode is off', async () => {
    const fake = recorder(() => json({ data: {} }));
    const transport = createFetchTransport({ url: '/graphql', fetch: fake.fetch });

    await transport(plainRequest(), new AbortController().signal);

    expect(fake.calls[0]?.body).toEqual({
      query: infoArtifact().raw,
      variables: { id: 1 },
      operationName: 'Info',
    });
    expect(fake.calls[0]?.body['extensions']).toBeUndefined();
  });
});

describe('request extensions', () => {
  it('sends them next to the persisted-query marker, on the id-only body and on the retry', async () => {
    const fake = recorder((body) =>
      body['query'] === undefined ? json(NOT_FOUND) : json({ data: { ok: true } }),
    );
    const transport = createFetchTransport({ url: '/graphql', fetch: fake.fetch });

    await transport(
      { ...persistedRequest(), extensions: { idempotencyKey: 'entry-1' } },
      new AbortController().signal,
    );

    const marker = { version: 1, sha256Hash: infoArtifact().hash };
    expect(fake.calls.map((call) => call.body['extensions'])).toEqual([
      { idempotencyKey: 'entry-1', persistedQuery: marker },
      { idempotencyKey: 'entry-1', persistedQuery: marker },
    ]);
  });

  it('merges a static body.extensions under them instead of letting it replace them', async () => {
    const fake = recorder((body) =>
      body['query'] === undefined ? json(NOT_FOUND) : json({ data: { ok: true } }),
    );
    const transport = createFetchTransport({
      url: '/graphql',
      fetch: fake.fetch,
      body: { clientName: 'web', extensions: { clientVersion: '1.0', idempotencyKey: 'static' } },
    });

    await transport(
      { ...persistedRequest(), extensions: { idempotencyKey: 'entry-3' } },
      new AbortController().signal,
    );

    const marker = { version: 1, sha256Hash: infoArtifact().hash };
    const expected = { clientVersion: '1.0', idempotencyKey: 'entry-3', persistedQuery: marker };
    expect(fake.calls.map((call) => call.body['extensions'])).toEqual([expected, expected]);
    expect(fake.calls.map((call) => call.body['clientName'])).toEqual(['web', 'web']);
  });

  it('sends them alone when persisted queries are off', async () => {
    const fake = recorder(() => json({ data: {} }));
    const transport = createFetchTransport({ url: '/graphql', fetch: fake.fetch });

    await transport(
      { ...plainRequest(), extensions: { idempotencyKey: 'entry-2', replayOnly: true } },
      new AbortController().signal,
    );

    expect(fake.calls[0]?.body).toEqual({
      query: infoArtifact().raw,
      variables: { id: 1 },
      operationName: 'Info',
      extensions: { idempotencyKey: 'entry-2', replayOnly: true },
    });
  });
});

describe('the not-found retry', () => {
  it('retries exactly once with the full document', async () => {
    const fake = recorder((body) =>
      body['query'] === undefined ? json(NOT_FOUND) : json({ data: { ok: true } }),
    );
    const transport = createFetchTransport({ url: '/graphql', fetch: fake.fetch });

    const response = await transport(persistedRequest(), new AbortController().signal);

    expect(response.data).toEqual({ ok: true });
    expect(fake.calls).toHaveLength(2);
    expect('query' in (fake.calls[0]?.body ?? {})).toBe(false);
    expect(fake.calls[1]?.body['query']).toBe(infoArtifact().raw);
    expect(fake.calls[1]?.body['extensions']).toEqual({
      persistedQuery: { version: 1, sha256Hash: infoArtifact().hash },
    });
    expect(fake.calls[1]?.signal).toBe(fake.calls[0]?.signal);
  });

  it('retries once on PersistedQueryNotSupported as well', async () => {
    const fake = recorder((body) =>
      body['query'] === undefined
        ? json({ errors: [{ message: 'PersistedQueryNotSupported' }] })
        : json({ data: { ok: true } }),
    );
    const transport = createFetchTransport({ url: '/graphql', fetch: fake.fetch });

    const response = await transport(persistedRequest(), new AbortController().signal);

    expect(response.data).toEqual({ ok: true });
    expect(fake.calls).toHaveLength(2);
  });

  it('retries once even when the retry misses again, then reports the miss', async () => {
    const fake = recorder(() => json(NOT_FOUND));
    const transport = createFetchTransport({ url: '/graphql', fetch: fake.fetch });

    await expect(transport(persistedRequest(), new AbortController().signal)).rejects.toBeInstanceOf(
      GraphQLHttpError,
    );
    expect(fake.calls).toHaveLength(2);
  });

  it('does not retry when the config forbids it', async () => {
    const fake = recorder(() => json(NOT_FOUND));
    const transport = createFetchTransport({ url: '/graphql', fetch: fake.fetch });

    const error = await transport(persistedRequest(false), new AbortController().signal).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(GraphQLHttpError);
    if (!(error instanceof GraphQLHttpError)) {
      throw new Error('expected a GraphQLHttpError');
    }
    expect(error.body).toContain('PersistedQueryNotFound');
    expect(fake.calls).toHaveLength(1);
  });

  it('never retries a GraphQL execution error', async () => {
    const fake = recorder(() => json({ errors: [{ message: 'Kaboom' }] }));
    const transport = createFetchTransport({ url: '/graphql', fetch: fake.fetch });

    await expect(transport(persistedRequest(), new AbortController().signal)).rejects.toBeInstanceOf(
      GraphQLHttpError,
    );
    expect(fake.calls).toHaveLength(1);
  });

  it('never retries an HTTP failure', async () => {
    const fake = recorder(() => json({ message: 'nope' }, 500));
    const transport = createFetchTransport({ url: '/graphql', fetch: fake.fetch });

    const error = await transport(persistedRequest(), new AbortController().signal).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(HttpError);
    if (!(error instanceof HttpError)) {
      throw new Error('expected an HttpError');
    }
    expect(error.status).toBe(500);
    expect(fake.calls).toHaveLength(1);
  });
});

describe('the taxonomy is unchanged', () => {
  it('maps the same failures to the same errors with the mode off and on', async () => {
    const cases: readonly { readonly status: number; readonly body: string }[] = [
      { status: 500, body: 'server exploded' },
      { status: 200, body: 'not json' },
      { status: 200, body: '[]' },
      { status: 200, body: JSON.stringify({ errors: [{ message: 'Kaboom' }] }) },
    ];
    const messages = await Promise.all(
      cases.flatMap((entry) =>
        [plainRequest(), persistedRequest()].map(async (request) => {
          const fake = recorder(() => new Response(entry.body, { status: entry.status }));
          const transport = createFetchTransport({ url: '/graphql', fetch: fake.fetch });
          const error = await transport(request, new AbortController().signal).catch(
            (caught: unknown) => caught,
          );
          expect(error).toBeInstanceOf(Error);
          return error instanceof Error ? error.message : 'not an error';
        }),
      ),
    );
    for (let index = 0; index < messages.length; index += 2) {
      expect(messages[index]).toBe(messages[index + 1]);
    }
  });
});

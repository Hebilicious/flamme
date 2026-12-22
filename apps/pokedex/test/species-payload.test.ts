/**
 * The species screen's payload **on the wire**, through the app's own transport and the fixture
 * handler over a real socket.
 *
 * This file used to be the `@defer` end-to-end test: the fixture held the chain's patch back by
 * `deferDelayMs`, and the test waited for the first payload, then for the patch to fill the chain.
 * The owner's rule is that a screen a reader looks at must not stage itself, so the app's documents
 * ask for neither the fixture's `delay` (its artificial latency) nor a deferred patch any more, and
 * what is pinned here is the shape the fix has: **one** request, no multipart, no `delay:`, and the
 * chain in the first paint.
 *
 * The fixture's defer capability is deliberately untouched and still covered — `createGraphqlHandler`'s
 * `deferDelayMs` and its `multipart/mixed` writer in `server/test/incremental.test.ts`, the client's
 * patch merging in `packages/runtime/test/incremental.test.ts`, the boundary in
 * `packages/vue/test/deferred.test.ts` — and `Species.delay` still exists in the schema and still
 * sleeps in the resolver, which is what `server/test/handler.test.ts` drives.
 */
import { createServer, type Server } from 'node:http';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { TransportFn, TransportRequest } from '@flamme-graphql/runtime';

import { createTransport } from '../src/client.js';
import { createGraphqlHandler, type GraphQLHandler } from '../server/handler.js';
import { mountApp, waitFor, type MountedApp } from './helpers/app.js';
import { COMPOSED_PAGE_OPERATION } from './helpers/mock-transport.js';

/** One HTTP request, as the recording transport saw it. */
interface Recorded {
  readonly operationName: string;
  /** The `id` variable the request carried, for the counts that exclude the neighbour warming. */
  readonly id: unknown;
  /** The document the app actually sent, which is what "no delay, no defer" is read from. */
  readonly query: string;
  /** `true` when the request asked for incremental delivery (`accept: multipart/mixed`). */
  readonly incremental: boolean;
}

let current: GraphQLHandler;
let server: Server;
let endpoint: string;

beforeAll(async () => {
  current = createGraphqlHandler();
  server = createServer((request, response) => {
    void current(request, response);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('the fixture server did not report a port');
  }
  endpoint = `http://127.0.0.1:${address.port}/graphql`;
});

beforeEach(() => {
  current = createGraphqlHandler();
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
});

/**
 * A counting transport over the app's real one, so "one request" is a count of HTTP requests and
 * "no multipart" is read off the response rather than inferred.
 */
function countingTransport(): {
  readonly transport: TransportFn;
  readonly calls: Recorded[];
  countFor(operationName: string, id: number): number;
  /** The requests for this operation and id that asked for a `multipart/mixed` answer. */
  incrementalFor(operationName: string, id: number): number;
  /** The documents sent for this operation and id, as the app wrote them. */
  documentsFor(operationName: string, id: number): readonly string[];
} {
  const inner = createTransport(endpoint);
  const calls: Recorded[] = [];
  const transport: TransportFn = async (request: TransportRequest, signal) => {
    const query = request.query;
    const incremental = (request.artifact.deferred?.length ?? 0) > 0;
    calls.push({
      operationName: request.operationName,
      id: request.variables['id'],
      query,
      incremental,
    });
    return inner(request, signal);
  };
  const forId = (operationName: string, id: number): readonly Recorded[] =>
    calls.filter((call) => call.operationName === operationName && call.id === id);
  return {
    transport,
    calls,
    countFor: (operationName, id) => forId(operationName, id).length,
    incrementalFor: (operationName, id) =>
      forId(operationName, id).filter((call) => call.incremental).length,
    documentsFor: (operationName, id) => forId(operationName, id).map((call) => call.query),
  };
}

/** The chain links the screen renders. */
function chainLinks(app: MountedApp): readonly string[] {
  return app.wrapper
    .find('[data-testid="evolution-chain"]')
    .findAll('a')
    .map((link) => link.attributes('href') ?? '');
}

describe('the species screen’s one payload, over HTTP', () => {
  it('asks for no latency and no defer, and paints its chain from the one answer', async () => {
    const fixture = countingTransport();
    const app = await mountApp({ transport: fixture.transport, path: '/1' });

    await waitFor(
      () => app.wrapper.find('[data-testid="flavor-text"]').text().length > 0,
      app.client,
      'the species data',
      8000,
    );

    expect(fixture.countFor(COMPOSED_PAGE_OPERATION, 1)).toBe(1);
    const [document] = fixture.documentsFor(COMPOSED_PAGE_OPERATION, 1);
    expect(document).toBeDefined();
    expect(document).not.toContain('delay');
    expect(document).not.toContain('@defer');
    expect(fixture.incrementalFor(COMPOSED_PAGE_OPERATION, 1)).toBe(0);
    expect(document).toContain('fragment SpeciesTypes on Species');

    await waitFor(() => chainLinks(app).length === 3, app.client, 'the chain', 8000);
    expect(chainLinks(app)).toEqual(['/1', '/2', '/3']);
    expect(app.wrapper.findAll('[data-testid="species-preview-placeholder"]')).toHaveLength(0);
    expect(fixture.countFor(COMPOSED_PAGE_OPERATION, 1)).toBe(1);
    expect(fixture.countFor('Info', 1)).toBe(0);
    app.dispose();
  });

  it('reads a second navigation from the warm the first screen started, not from a new read', async () => {
    const fixture = countingTransport();
    const app = await mountApp({ transport: fixture.transport, path: '/1' });
    await waitFor(() => chainLinks(app).length === 3, app.client, 'the first chain', 8000);

    const infoTwoBefore = fixture.countFor('Info', 2);
    await app.router.push('/2');

    await waitFor(
      () => app.wrapper.find('.nameplate .display').text() === 'Ivysaur',
      app.client,
      'the second species',
      8000,
    );
    await waitFor(() => chainLinks(app).length === 3, app.client, 'the second chain', 8000);
    expect(chainLinks(app)).toEqual(['/1', '/2', '/3']);
    expect(fixture.countFor(COMPOSED_PAGE_OPERATION, 1)).toBe(1);
    expect(fixture.countFor(COMPOSED_PAGE_OPERATION, 2)).toBe(1);
    expect(fixture.countFor('Info', 2)).toBe(infoTwoBefore);
    app.dispose();
  });
});

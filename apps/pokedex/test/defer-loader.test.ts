/**
 * The `@defer` demonstration over real HTTP: the app's own transport, the fixture handler that writes
 * `multipart/mixed`, and the route's generated loader.
 *
 * `createGraphqlHandler({ deferDelayMs })` holds the evolution-chain patch back for a fixed delay
 * after the initial payload — the same way `vite.fixture-api.ts` does for the browser (600 ms there).
 * That window is what makes the claim measurable: the navigation must settle on the first payload
 * (with the chain still on the wire), the chain row must be unfilled at first paint, and the patch
 * must fill it without a second request. The fixture writes nothing but the initial payload and the
 * patch, so the window is the client parser's own doing.
 */
import { createServer, type Server } from 'node:http';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { IncrementalPatch, TransportFn, TransportRequest } from '@flamme/runtime';

import { createTransport } from '../src/client.js';
import { createGraphqlHandler, type GraphQLHandler } from '../server/handler.js';
import { mountApp, waitFor, type MountedApp } from './helpers/app.js';
import { COMPOSED_PAGE_OPERATION } from './helpers/mock-transport.js';

/** One HTTP request, as the recording transport saw it. */
interface Recorded {
  readonly operationName: string;
  /** The `id` variable the request carried, for the counts that exclude the neighbour warming. */
  readonly id: unknown;
}

let current: GraphQLHandler;
let server: Server;
let endpoint: string;

beforeAll(async () => {
  current = createGraphqlHandler({ deferDelayMs: 400 });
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
  current = createGraphqlHandler({ deferDelayMs: 400 });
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
 * A counting transport over the app's real one, so "one request" is a count of HTTP requests.
 *
 * `streamingFor` counts the responses whose **patch iterable** has not finished: the transport itself
 * resolves at the first payload (that is what `readMultipartResponse` does), so the open stream is
 * the only observable "the server is still writing". Every count is keyed by the request's `id`: the
 * species screen warms the page beside it with a composed request of its own, and that is not the
 * read under test.
 */
function countingTransport(): {
  readonly transport: TransportFn;
  readonly calls: Recorded[];
  count(operationName: string): number;
  /** How many requests this operation made **about `id` itself** (not the neighbour warming). */
  countFor(operationName: string, id: number): number;
  /** How many of `id`'s responses for this operation are still streaming. */
  streamingFor(operationName: string, id: number): number;
} {
  const inner = createTransport(endpoint);
  const calls: Recorded[] = [];
  const open = new Map<string, number>();
  const transport: TransportFn = async (request: TransportRequest, signal) => {
    const { operationName } = request;
    calls.push({ operationName, id: request.variables['id'] });
    const response = await inner(request, signal);
    const patches = response.patches;
    if (patches === undefined) {
      return response;
    }
    const key = `${operationName}::${String(request.variables['id'])}`;
    open.set(key, (open.get(key) ?? 0) + 1);
    return {
      ...response,
      patches: (async function* tracked(): AsyncGenerator<IncrementalPatch> {
        try {
          yield* patches;
        } finally {
          open.set(key, (open.get(key) ?? 1) - 1);
        }
      })(),
    };
  };
  return {
    transport,
    calls,
    count: (operationName) => calls.filter((call) => call.operationName === operationName).length,
    countFor: (operationName, id) =>
      calls.filter((call) => call.operationName === operationName && call.id === id).length,
    streamingFor: (operationName, id) => open.get(`${operationName}::${String(id)}`) ?? 0,
  };
}

/** The chain links the boundary renders once its patch has landed. */
function chainLinks(app: MountedApp): readonly string[] {
  return app.wrapper
    .find('[data-testid="evolution-chain"]')
    .findAll('a')
    .map((link) => link.attributes('href') ?? '');
}

describe('the deferred chain over HTTP', () => {
  it('settles the navigation at the first payload, then fills the chain from the patch', async () => {
    const fixture = countingTransport();
    const app = await mountApp({ transport: fixture.transport, path: '/1' });
    // The route's documents load in the background, so the screen is on display before its first
    // payload, with the panels' own placeholders. Wait for the payload itself: the response is then
    // open and still streaming its chain patch.
    await waitFor(
      () => fixture.streamingFor(COMPOSED_PAGE_OPERATION, 1) === 1,
      app.client,
      'the first payload',
      8000,
    );
    await waitFor(
      () => app.wrapper.find('[data-testid="flavor-text"]').text().length > 0,
      app.client,
      'the species data',
      8000,
    );

    // The navigation's one request is the deepest matched record's composed document (`Info` plus
    // the `(types)` group's `SpeciesTypes`), and it is still streaming its chain patch when the page
    // paints: the species is readable while the response is still on the wire.
    expect(fixture.countFor(COMPOSED_PAGE_OPERATION, 1)).toBe(1);
    expect(fixture.streamingFor(COMPOSED_PAGE_OPERATION, 1)).toBe(1);
    // the components' own document reads are cache reads: `Info` and `SpeciesTypes` are not
    // requested for species 1 at all, not even by a read that starts while the composed response is
    // streaming (the screen's neighbour warming asks for species 2, which is a different id)
    expect(fixture.countFor('Info', 1)).toBe(0);
    expect(fixture.countFor('SpeciesTypes', 1)).toBe(0);
    expect(chainLinks(app)).toHaveLength(0);
    expect(app.wrapper.findAll('[data-testid="species-preview-placeholder"]')).toHaveLength(3);

    await waitFor(
      () => chainLinks(app).length === 3,
      app.client,
      'the deferred chain',
      8000,
    );

    expect(chainLinks(app)).toEqual(['/1', '/2', '/3']);
    expect(app.wrapper.findAll('[data-testid="species-preview-placeholder"]')).toHaveLength(0);
    // one request carried both payloads; nothing was re-fetched to fill the boundary
    expect(fixture.countFor(COMPOSED_PAGE_OPERATION, 1)).toBe(1);
    expect(fixture.countFor('Info', 1)).toBe(0);
    app.dispose();
  });

  it('does the same on a second navigation, with the cache already warm from the first', async () => {
    const fixture = countingTransport();
    const app = await mountApp({ transport: fixture.transport, path: '/1' });
    await waitFor(() => chainLinks(app).length === 3, app.client, 'the first chain', 8000);

    // the second navigation starts from a cache that already holds part of the target record (the
    // first page's evolution chain wrote Species:2), which is the case the browser hit. What is on
    // the wire for species 2 *before* it is: its neighbour warming from the screen that is leaving.
    const infoTwoBefore = fixture.countFor('Info', 2);
    const typesTwoBefore = fixture.countFor('SpeciesTypes', 2);
    await app.router.push('/2');

    // The navigation commits at once, and the screen renders from what the cache already holds: the
    // first screen's warm for species 2 finished while it was on display, so this page's chain comes
    // out of the cache rather than out of a new request.
    await waitFor(
      () => app.wrapper.find('.nameplate .display').text() === 'Ivysaur',
      app.client,
      'the second species',
      8000,
    );
    await waitFor(() => chainLinks(app).length === 3, app.client, 'the second chain', 8000);
    expect(chainLinks(app)).toEqual(['/1', '/2', '/3']);
    // one composed read per species: the second navigation was answered by the warm the first screen
    // had started for species 2 (it is next to 1), which is why neither of species 2's participant
    // documents was requested on its own
    expect(fixture.countFor(COMPOSED_PAGE_OPERATION, 1)).toBe(1);
    expect(fixture.countFor(COMPOSED_PAGE_OPERATION, 2)).toBe(1);
    expect(fixture.countFor('Info', 2)).toBe(infoTwoBefore);
    expect(fixture.countFor('SpeciesTypes', 2)).toBe(typesTwoBefore);
    app.dispose();
  });
});

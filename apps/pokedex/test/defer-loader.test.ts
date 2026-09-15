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
 * `streaming` counts the responses whose **patch iterable** has not finished: the transport itself
 * resolves at the first payload (that is what `readMultipartResponse` does), so the open stream is
 * the only observable "the server is still writing".
 */
function countingTransport(): {
  readonly transport: TransportFn;
  readonly calls: Recorded[];
  count(operationName: string): number;
  streaming(operationName: string): number;
} {
  const inner = createTransport(endpoint);
  const calls: Recorded[] = [];
  const open = new Map<string, number>();
  const transport: TransportFn = async (request: TransportRequest, signal) => {
    const { operationName } = request;
    calls.push({ operationName });
    const response = await inner(request, signal);
    const patches = response.patches;
    if (patches === undefined) {
      return response;
    }
    open.set(operationName, (open.get(operationName) ?? 0) + 1);
    return {
      ...response,
      patches: (async function* tracked(): AsyncGenerator<IncrementalPatch> {
        try {
          yield* patches;
        } finally {
          open.set(operationName, (open.get(operationName) ?? 1) - 1);
        }
      })(),
    };
  };
  return {
    transport,
    calls,
    count: (operationName) => calls.filter((call) => call.operationName === operationName).length,
    streaming: (operationName) => open.get(operationName) ?? 0,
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
    await waitFor(
      () => app.wrapper.find('[data-testid="dex-number"]').text() === '1',
      app.client,
      'the first payload',
      8000,
    );

    // The navigation's one request is the deepest matched record's composed document (`Info` plus
    // the `(types)` group's `SpeciesTypes`), and it is still streaming its chain patch when the
    // navigation settles at the first payload: the species is painted while the response is still
    // on the wire.
    expect(fixture.count(COMPOSED_PAGE_OPERATION)).toBe(1);
    expect(fixture.streaming(COMPOSED_PAGE_OPERATION)).toBe(1);
    // the components' own document reads are cache reads: `Info` and `SpeciesTypes` are not
    // requested at all, not even by a read that starts while the composed response is streaming
    expect(fixture.count('Info')).toBe(0);
    expect(fixture.count('SpeciesTypes')).toBe(0);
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
    expect(fixture.count(COMPOSED_PAGE_OPERATION)).toBe(1);
    expect(fixture.count('Info')).toBe(0);
    app.dispose();
  });

  it('does the same on a second navigation, with the cache already warm from the first', async () => {
    const fixture = countingTransport();
    const app = await mountApp({ transport: fixture.transport, path: '/1' });
    await waitFor(() => chainLinks(app).length === 3, app.client, 'the first chain', 8000);

    // the second navigation starts from a cache that already holds part of the target record (the
    // first page's evolution chain wrote Species:2), which is the case the browser hit
    await app.router.push('/2');
    expect(app.wrapper.find('[data-testid="dex-number"]').text()).toBe('2');
    expect(chainLinks(app)).toHaveLength(0);
    expect(app.wrapper.findAll('[data-testid="species-preview-placeholder"]')).toHaveLength(3);

    await waitFor(() => chainLinks(app).length === 3, app.client, 'the second chain', 8000);
    expect(chainLinks(app)).toEqual(['/1', '/2', '/3']);
    // one composed request per navigation, both of them the group's chain, and no participant read
    expect(fixture.count(COMPOSED_PAGE_OPERATION)).toBe(2);
    expect(fixture.count('Info')).toBe(0);
    app.dispose();
  });
});

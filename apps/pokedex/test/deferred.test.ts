/**
 * The `@defer` demonstration (spec §7.13): the species page defers its evolution chain, so the first
 * paint already has the name, dex number and sprite while the chain is still on the way — and the
 * chain arrives in a patch of the **same** request.
 *
 * The transport here is the app's real one minus the socket: the fixture payload the mock builds is
 * split into the initial part (everything but the chain) and one patch (the chain), which is exactly
 * what `apps/pokedex/server/handler.ts` writes on the wire.
 */
import { describe, expect, it } from 'vitest';

import type { IncrementalPatch, TransportFn, TransportRequest } from '@flamme/runtime';

import { mountApp, waitFor } from './helpers/app.js';
import {
  COMPOSED_OPERATIONS,
  COMPOSED_PAGE_OPERATION,
  FIXTURE_SPECIES,
  createMockTransport,
} from './helpers/mock-transport.js';

/**
 * The documents that select the deferred chain: the composed documents a navigation can run and the
 * page's own participant `Info` (which is what a page-owned read requests). Every one of them is
 * split and parked, so the first paint is the deferred state whichever of them answers.
 */
const CHAIN_OPERATIONS: ReadonlySet<string> = new Set([...COMPOSED_OPERATIONS, 'Info']);

/** The plain-object view of a value, or `null`. */
function recordOf(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- after the guard above the value is a plain object, and this is the only narrowing the test needs
  return value as Record<string, unknown>;
}

/** The chain of species 1, kept out of the initial payload by the wrapper below. */
function splitSpeciesResponse(data: Record<string, unknown>): {
  readonly initial: Record<string, unknown>;
  readonly chain: readonly unknown[];
} {
  const species = recordOf(data['species']);
  if (species === null) {
    return { initial: data, chain: [] };
  }
  const record = { ...species };
  const chain = Array.isArray(record['evolution_chain']) ? record['evolution_chain'] : [];
  delete record['evolution_chain'];
  return { initial: { ...data, species: record }, chain };
}

/**
 * The transport that splits a chain-carrying document into a first payload and one parked chain
 * patch. `release` lets a test choose the moment the chain arrives, which is what makes the first
 * paint observable.
 *
 * `composedRequests` counts the navigation's own composed requests separately from every
 * chain-carrying request: the composed one is what a navigation costs, and a participant read that
 * fired during the stream would show up as a second chain-carrying request.
 */
function gatedIncrementalTransport(mock: ReturnType<typeof createMockTransport>): {
  readonly transport: TransportFn;
  readonly release: () => void;
  readonly requests: () => number;
  readonly composedRequests: () => number;
} {
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let chainRequests = 0;
  let composed = 0;
  const transport: TransportFn = async (request: TransportRequest, signal) => {
    // The species screen warms the species beside it through the route's own composed read: it
    // carries the chain's selection but it is a read of *another* id, so it is neither counted nor
    // gated. What this counts is the read of the species under test.
    if (!CHAIN_OPERATIONS.has(request.operationName) || request.variables['id'] !== 1) {
      return mock.transport(request, signal);
    }
    chainRequests += 1;
    if (request.operationName === COMPOSED_PAGE_OPERATION) {
      composed += 1;
    }
    const response = await mock.transport(request, signal);
    const data = response.data;
    if (data === undefined || data === null) {
      return response;
    }
    const { initial, chain } = splitSpeciesResponse(data);
    return {
      data: initial,
      hasNext: true,
      patches: (async function* generate(): AsyncGenerator<IncrementalPatch> {
        await gate;
        yield {
          path: ['species'],
          data: { evolution_chain: chain },
          label: 'evolutionChain',
          hasNext: false,
        };
      })(),
    };
  };
  return {
    transport,
    release: () => release?.(),
    requests: () => chainRequests,
    composedRequests: () => composed,
  };
}

/** The chain links the boundary renders once its patch has landed. */
function chainLinks(app: Awaited<ReturnType<typeof mountApp>>): readonly string[] {
  return app.wrapper
    .find('[data-testid="evolution-chain"]')
    .findAll('a')
    .map((link) => link.attributes('href') ?? '');
}

describe('the deferred evolution chain', () => {
  it('paints the species first, then the chain, from the navigation’s one composed request', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES, delayMs: 1 });
    const gated = gatedIncrementalTransport(mock);

    // the app's real wiring: the generated composed loader is in `meta.loaders`, so this navigation
    // is the one the browser performs. It must settle on the first payload, with the chain parked.
    const app = await mountApp({ transport: gated.transport, path: '/1' });

    // First paint, with the patch still gated: the navigation settled on the first payload, the
    // species is here and the chain is not. The chain row shows its three placeholders and no links.
    //
    // The row is the boundary's **default** slot, not its `#fallback`: a store created after the
    // first payload reads the label as `ready` because the runtime's `deferredPresent` counts a
    // `@loading` frame as a delivered key (`packages/runtime/src/incremental.ts`). The fallback slot
    // needs that runtime fix; what this test proves is the router half, which is what makes the
    // deferral observable at all (see `research/parity-router-report.md`).
    // The route's documents load in the background, so the page mounts before the first payload:
    // wait for it, then read the first paint. The patch is still gated, so the species is here and
    // the chain is not.
    await waitFor(
      () => app.wrapper.find('[data-testid="dex-number"]').text() === '1',
      app.client,
      'the first payload',
    );
    expect(chainLinks(app)).toHaveLength(0);
    expect(app.wrapper.findAll('[data-testid="species-preview-placeholder"]')).toHaveLength(3);
    expect(app.wrapper.find('[data-testid="favorite"]').exists()).toBe(true);
    // one composed request, and no participant read of its own while that request is streaming
    expect(gated.composedRequests()).toBe(1);
    expect(gated.requests()).toBe(1);

    gated.release();
    await waitFor(
      () => chainLinks(app).length === 3,
      app.client,
      'the deferred chain never arrived',
    );

    // Second paint: the real chain replaces the placeholders, and the navigation stayed one request.
    expect(app.wrapper.findAll('[data-testid="species-preview-placeholder"]')).toHaveLength(0);
    expect(chainLinks(app)).toEqual(['/1', '/2', '/3']);
    expect(gated.composedRequests()).toBe(1);
    expect(gated.requests()).toBe(1);
    app.dispose();
  });

  it('does the same when the page owns its read (`loaders: false`)', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES, delayMs: 1 });
    const gated = gatedIncrementalTransport(mock);

    // `loaders: false` moves the generated loaders out of the guard's list while the records keep
    // them, so the page's own mount is what triggers the same read.
    const app = await mountApp({ transport: gated.transport, path: '/1', loaders: false });
    await waitFor(() => app.wrapper.find('[data-testid="dex-number"]').text() === '1', app.client);

    expect(app.wrapper.find('[data-testid="evolution-chain-fallback"]').exists()).toBe(true);
    expect(chainLinks(app)).toHaveLength(0);

    gated.release();
    await waitFor(
      () => chainLinks(app).length === 3,
      app.client,
      'the deferred chain never arrived',
    );

    expect(app.wrapper.find('[data-testid="evolution-chain-fallback"]').exists()).toBe(false);
    expect(chainLinks(app)).toEqual(['/1', '/2', '/3']);
    expect(gated.requests()).toBe(1);
    app.dispose();
  });
});

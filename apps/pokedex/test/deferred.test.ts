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
import { createMockTransport, FIXTURE_SPECIES } from './helpers/mock-transport.js';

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

describe('the deferred evolution chain', () => {
  it('paints the species first, then the chain, in one request', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES, delayMs: 1 });
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let infoRequests = 0;

    /** Answers `Info` incrementally and every other operation as the mock does. */
    const transport: TransportFn = async (request: TransportRequest, signal) => {
      if (request.operationName !== 'Info') {
        return mock.transport(request, signal);
      }
      infoRequests += 1;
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

    // `loaders: false` reproduces the page's own read (`behaviour 6`): the generated loader would
    // await the request, and the parked patch would deadlock the navigation.
    const app = await mountApp({ transport, path: '/1', loaders: false });
    await waitFor(() => app.wrapper.find('[data-testid="dex-number"]').text() === '1', app.client);

    // First paint: the species is here, the chain is not — the row shows its three placeholders.
    expect(app.wrapper.find('[data-testid="evolution-chain-fallback"]').exists()).toBe(true);
    expect(app.wrapper.find('[data-testid="evolution-chain"]').findAll('a')).toHaveLength(0);
    expect(app.wrapper.find('[data-testid="flavor-text"]').text().length).toBeGreaterThan(0);

    release?.();
    await waitFor(
      () => app.wrapper.find('[data-testid="evolution-chain"]').findAll('a').length === 3,
      app.client,
      'the deferred chain never arrived',
    );

    // Second paint: the real chain replaces the placeholders, and the whole thing was one request.
    expect(app.wrapper.find('[data-testid="evolution-chain-fallback"]').exists()).toBe(false);
    const links = app.wrapper.find('[data-testid="evolution-chain"]').findAll('a');
    expect(links.map((link) => link.attributes('href'))).toEqual(['/1', '/2', '/3']);
    expect(infoRequests).toBe(1);
    app.dispose();
  });
});

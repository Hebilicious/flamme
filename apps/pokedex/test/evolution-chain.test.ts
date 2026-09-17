/**
 * The evolution chain across a move between two species.
 *
 * The chain is a `@defer`red fragment of the species page, so on a species → species move the boxes
 * wait for the new species' patch while the reader is looking at them. The owner's report was an
 * empty chain in exactly that window, and the rule that answers it is here: the previous species'
 * forms stay **painted in the boxes** until the new chain's sprites are decoded, so no frame of a move
 * shows an empty chain box. A cold load (no previous chain) keeps the skeletons it always had.
 *
 * The transport parks the chain patch of the species under test (`deferred.test.ts` does the same for
 * species 1), so the in-flight window is observable in a test rather than being a matter of timing.
 */
import { describe, expect, it } from 'vitest';

import type { IncrementalPatch, TransportFn, TransportRequest } from '@flamme/runtime';

import { mountApp, waitFor, type MountedApp } from './helpers/app.js';
import {
  COMPOSED_OPERATIONS,
  createMockTransport,
  dexFixture,
  type SpeciesFixture,
} from './helpers/mock-transport.js';

/**
 * Six species in two families: 1-3 evolve into each other, 4-6 do too. A move from 3 to 4 is a move
 * whose chain differs, which is the case the boxes have to cover.
 */
const TWO_FAMILIES: readonly SpeciesFixture[] = dexFixture(6).map((species) =>
  species.id >= 4 ? Object.assign({}, species, { evolutionChain: [4, 5, 6] }) : species,
);

/** The documents that carry the chain: the composed ones and the page's own participant read. */
const CHAIN_OPERATIONS: ReadonlySet<string> = new Set([...COMPOSED_OPERATIONS, 'Info']);

/** The plain-object view of a value, or `null`. */
function recordOf(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the guard above is the narrowing
  return value as Record<string, unknown>;
}

/** The species a payload carries, with its chain taken out, and the chain itself. */
function splitChain(data: Record<string, unknown>): {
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

/** A transport whose chain patch for one species is parked until the test releases it. */
function gatedChain(mock: ReturnType<typeof createMockTransport>, gatedId: number): {
  readonly transport: TransportFn;
  readonly release: () => void;
} {
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const transport: TransportFn = async (request: TransportRequest, signal) => {
    const response = await mock.transport(request, signal);
    if (!CHAIN_OPERATIONS.has(request.operationName) || request.variables['id'] !== gatedId) {
      return response;
    }
    const data = recordOf(response.data);
    if (data === null) {
      return response;
    }
    const { initial, chain } = splitChain(data);
    return {
      data: initial,
      hasNext: true,
      patches: (async function* generate(): AsyncGenerator<IncrementalPatch> {
        await gate;
        yield { path: ['species'], data: { evolution_chain: chain }, label: 'evolutionChain', hasNext: false };
      })(),
    };
  };
  return { transport, release: () => release?.() };
}

/** The `<img>` sources inside the chain's three boxes, box by box. */
function chainSprites(app: MountedApp): readonly (string | null)[] {
  return app.wrapper
    .findAll('[data-testid="evolution-chain"] .preview, [data-testid="evolution-chain"] .preview-placeholder')
    .map((box) => box.find('img').exists() ? (box.find('img').attributes('src') ?? null) : null);
}

/** The chain's links, which only the loaded forms carry. */
function chainLinks(app: MountedApp): readonly string[] {
  return app.wrapper.findAll('[data-testid="evolution-chain"] a').map((link) => link.attributes('href') ?? '');
}

/** Waits for the species screen to show one species' number. */
async function opened(app: MountedApp, id: number): Promise<void> {
  await waitFor(
    () => app.wrapper.find('.nameplate .dex-number').text().endsWith(String(id)),
    app.client,
    `the species ${String(id)} screen`,
  );
}

describe('the chain across a move between species', () => {
  it('keeps the previous forms painted while the new chain is in flight', async () => {
    const mock = createMockTransport({ species: TWO_FAMILIES, delayMs: 1 });
    const gated = gatedChain(mock, 4);
    const app = await mountApp({ transport: gated.transport, path: '/3' });
    await waitFor(() => chainLinks(app).length === 3, app.client, 'the chain of species 3');
    expect(chainSprites(app)).toEqual([
      'https://sprites.test/1.png',
      'https://sprites.test/2.png',
      'https://sprites.test/3.png',
    ]);

    // the move: species 4's chain is parked, so the boxes are the ones in flight
    await app.router.push('/4');
    await opened(app, 4);
    expect(chainLinks(app)).toHaveLength(0);
    expect(app.wrapper.findAll('[data-testid="evolution-chain"] .preview-placeholder')).toHaveLength(3);
    // the boxes are **not** empty: they are painting the chain of the species the reader left
    expect(chainSprites(app)).toEqual([
      'https://sprites.test/1.png',
      'https://sprites.test/2.png',
      'https://sprites.test/3.png',
    ]);
    // and no box fell back to its skeleton
    expect(app.wrapper.findAll('[data-testid="evolution-chain"] .preview-slot')).toHaveLength(0);

    gated.release();
    await waitFor(() => chainLinks(app).length === 3, app.client, 'the chain of species 4');
    expect(chainLinks(app)).toEqual(['/4', '/5', '/6']);
    expect(chainSprites(app)).toEqual([
      'https://sprites.test/4.png',
      'https://sprites.test/5.png',
      'https://sprites.test/6.png',
    ]);
    app.dispose();
  });

  it('shows the skeletons on a cold load, where there is no previous chain to keep', async () => {
    const mock = createMockTransport({ species: TWO_FAMILIES, delayMs: 1 });
    const gated = gatedChain(mock, 4);
    const app = await mountApp({ transport: gated.transport, path: '/4' });
    await opened(app, 4);
    expect(chainLinks(app)).toHaveLength(0);
    // nothing was on screen to keep: the slot reserves its box and shows its own skeleton
    expect(chainSprites(app)).toEqual([null, null, null]);
    gated.release();
    await waitFor(() => chainLinks(app).length === 3, app.client, 'the chain of species 4');
    expect(chainSprites(app)).toEqual([
      'https://sprites.test/4.png',
      'https://sprites.test/5.png',
      'https://sprites.test/6.png',
    ]);
    app.dispose();
  });
});

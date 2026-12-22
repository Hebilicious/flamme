/**
 * The generation switcher on the **species** screen.
 *
 * A learnset is per generation (`Species.moves(generation: Int)`): the same species learns a
 * different list in Red/Blue than in Scarlet/Violet, and the moves panel pages one partition. The
 * chips pick it on the list screen and on the species screen too, over the one URL key
 * (`/?gen=1`, `src/generation-filter.ts`), so the two screens agree and a shared URL reproduces the
 * view.
 *
 * The species screen's read carries **every** generation (`moves(generation: 0)`), which is what makes
 * a chip press a local filter: these tests count the requests across every press.
 */
import { flushPromises } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';

import { mountApp, waitFor, type MountedApp } from './helpers/app.js';
import {
  createMockTransport,
  isWarmRequest,
  type MoveFixture,
  type SpeciesFixture,
} from './helpers/mock-transport.js';

/** One move, in the shape the fixture's connection answers with. */
function move(name: string, learnedAt: number, generation: number): MoveFixture {
  return {
    learned_at: learnedAt,
    method: 'level-up',
    generation,
    move: { name, accuracy: 100, power: 40, pp: 35, type: 'Normal' },
  };
}

/**
 * Species 1 appears in two generations (three moves in Gen 9, two in Gen 1); species 2 only ever
 * appeared in Gen 1, which is what a chosen generation it is not in has to fall back from (248 of
 * the fixture's 1025 species are in that position).
 */
const SPECIES: readonly SpeciesFixture[] = [
  {
    id: 1,
    name: 'Bulbasaur',
    flavorText: 'A strange seed was planted on its back at birth.',
    sprite: 'https://sprites.test/1.png',
    types: ['Grass', 'Poison'],
    evolutionChain: [1],
    generation: 1,
    moves: [
      move('Tackle', 1, 9),
      move('Vine Whip', 7, 9),
      move('Razor Leaf', 13, 9),
      move('Growl', 1, 1),
      move('Leech Seed', 15, 1),
    ],
  },
  {
    id: 2,
    name: 'Ivysaur',
    flavorText: 'When the bulb on its back grows large, it appears to lose the ability to stand.',
    sprite: 'https://sprites.test/2.png',
    types: ['Grass', 'Poison'],
    evolutionChain: [1],
    generation: 1,
    moves: [move('Tackle', 1, 1), move('Vine Whip', 9, 1)],
  },
];

const mounted: MountedApp[] = [];

afterEach(() => {
  for (const app of mounted.splice(0)) {
    try {
      app.dispose();
    } catch {}
  }
});

/** Mounts one species screen and waits for its readouts. */
async function openSpecies(
  transport: ReturnType<typeof createMockTransport>['transport'],
  path = '/1',
): Promise<MountedApp> {
  const app = await mountApp({ transport, path });
  mounted.push(app);
  await waitFor(() => rows(app).length > 0, app.client, 'the moves panel');
  return app;
}

async function showGenerations(app: MountedApp) {
  await app.wrapper.find('.cartridge').trigger('click');
  await flushPromises();
}

function rows(app: MountedApp) {
  return app.wrapper.findAll('.learnset .result').map((row) => row.find('strong').text());
}

/** The `gen` key of the route's query, or `null` when the reader has no choice. */
function chosenGeneration(app: MountedApp): string | null {
  const value = app.router.currentRoute.value.query['gen'];
  return typeof value === 'string' ? value : null;
}

/** The generation whose chip is pressed, or `null`. */
function activeGeneration(app: MountedApp): number | null {
  for (const generation of [1, 2, 3, 4, 5, 6, 7, 8, 9]) {
    const chip = app.wrapper.find(`[data-testid="species-gen-${String(generation)}"]`);
    if (chip.exists() && chip.attributes('aria-pressed') === 'true') {
      return generation;
    }
  }
  return null;
}

/** The requests the app made for the page under test, without the screen's neighbour warming. */
function pageReads(mock: ReturnType<typeof createMockTransport>, id: number): number {
  return mock.calls.filter((call) => !isWarmRequest(call, id)).length;
}

describe('the learnset generation', () => {
  it('shows the species’ newest generation by default, with its own moves', async () => {
    const mock = createMockTransport({ species: SPECIES });
    const app = await openSpecies(mock.transport);

    await showGenerations(app);
    expect(app.wrapper.find('[data-testid="species-gen-1"]').exists()).toBe(true);
    expect(app.wrapper.find('[data-testid="species-gen-9"]').exists()).toBe(true);
    expect(app.wrapper.find('[data-testid="species-gen-8"]').attributes('disabled')).toBeDefined();
    expect(activeGeneration(app)).toBe(9);
    expect(rows(app)).toEqual(['Tackle', 'Vine Whip', 'Razor Leaf']);
    expect(app.wrapper.find('.learnset .results [role="status"]').text()).toBe('3 moves');
  });

  it('filters in memory: a chip press changes the learnset and costs no request', async () => {
    const mock = createMockTransport({ species: SPECIES });
    const app = await openSpecies(mock.transport);
    const reads = pageReads(mock, 1);

    await showGenerations(app);
    await app.wrapper.find('[data-testid="species-gen-1"]').trigger('click');
    await flushPromises();
    expect(chosenGeneration(app)).toBe('1');

    await showGenerations(app);
    expect(activeGeneration(app)).toBe(1);
    expect(rows(app)).toEqual(['Growl', 'Leech Seed']);
    expect(pageReads(mock, 1)).toBe(reads);

    await app.wrapper.find('[data-testid="species-gen-9"]').trigger('click');
    await flushPromises();
    await showGenerations(app);
    expect(activeGeneration(app)).toBe(9);
    expect(rows(app)).toEqual(['Tackle', 'Vine Whip', 'Razor Leaf']);
    expect(pageReads(mock, 1)).toBe(reads);
  });

  it('is the same URL key the dex list’s chips read, in both directions', async () => {
    const mock = createMockTransport({ species: SPECIES });
    const app = await openSpecies(mock.transport);

    await showGenerations(app);
    await app.wrapper.find('[data-testid="species-gen-1"]').trigger('click');
    await flushPromises();
    expect(chosenGeneration(app)).toBe('1');
    expect(app.router.currentRoute.value.path).toBe('/1');

    await app.wrapper.find('[data-testid="dex-slab"]').trigger('click');
    await waitFor(() => app.wrapper.findAll('.dex-row').length > 0, app.client, 'the dex list');
    expect(app.router.currentRoute.value.fullPath).toBe('/dex?gen=1');
    expect(app.wrapper.find('[data-testid="dex-gen-1"]').attributes('aria-pressed')).toBe('true');
    expect(app.wrapper.find('[data-testid="dex-gen-all"]').attributes('aria-pressed')).toBe(
      'false',
    );

    await app.wrapper.find('[data-testid="dex-gen-all"]').trigger('click');
    await flushPromises();
    expect(chosenGeneration(app)).toBeNull();

    await app.wrapper.find('.dex-row[data-id="1"] .dex-row-link').trigger('click');
    await waitFor(() => rows(app).length > 0, app.client, 'the species screen again');
    expect(app.router.currentRoute.value.fullPath).toBe('/1');
    await showGenerations(app);
    expect(activeGeneration(app)).toBe(9);
  });

  it('falls back to the species’ own newest generation when it has none in the chosen one', async () => {
    const mock = createMockTransport({ species: SPECIES });
    const app = await openSpecies(mock.transport);

    await showGenerations(app);
    await app.wrapper.find('[data-testid="species-gen-9"]').trigger('click');
    await flushPromises();
    await app.router.push({ path: '/2', query: { gen: '9' } });
    await waitFor(
      () => app.wrapper.find('[data-testid="dex-number"]').text() === '2',
      app.client,
      'species 2',
    );

    expect(app.wrapper.find('.cartridge').text()).toContain('No Gen IX');
    expect(app.wrapper.find('.cartridge').attributes('aria-label')).toContain('Gen IX unavailable');
    await showGenerations(app);
    expect(app.wrapper.find('[data-testid="species-gen-9"]').attributes('disabled')).toBeDefined();
    expect(activeGeneration(app)).toBe(1);
    expect(rows(app)).toEqual(['Tackle', 'Vine Whip']);
    expect(chosenGeneration(app)).toBe('9');
  });

  it('reserves the selector’s space while the read is in flight', async () => {
    const mock = createMockTransport({ species: SPECIES, delayMs: 200 });
    const app = await mountApp({ transport: mock.transport, path: '/1' });
    mounted.push(app);

    const row = app.wrapper.find('[data-testid="species-generations"]');
    expect(row.exists()).toBe(true);
    expect(row.attributes('disabled')).toBeDefined();
    await waitFor(
      () => app.wrapper.find('.cartridge').attributes('disabled') === undefined,
      app.client,
      'the available generations',
    );
    await showGenerations(app);
    expect(app.wrapper.findAll('.move-generations button:not(:disabled)')).toHaveLength(2);
  });
});

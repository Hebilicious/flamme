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
    } catch {
      // already disposed by the test itself
    }
  }
});

/** Mounts one species screen and waits for its readouts. */
async function openSpecies(
  transport: ReturnType<typeof createMockTransport>['transport'],
  path = '/1',
): Promise<MountedApp> {
  const app = await mountApp({ transport, path });
  mounted.push(app);
  await waitFor(
    () => app.wrapper.find('[data-testid="move-name"]').text().length > 0,
    app.client,
    'the moves panel',
  );
  return app;
}

/** The counter's text, `1 / 3`. */
function counter(app: MountedApp): string {
  return app.wrapper.find('[data-testid="move-counter"]').text();
}

/** The move on display. */
function moveName(app: MountedApp): string {
  return app.wrapper.find('[data-testid="move-name"]').text();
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
  it('shows the species’ newest generation by default, with the counter following it', async () => {
    const mock = createMockTransport({ species: SPECIES });
    const app = await openSpecies(mock.transport);

    // both of the species' generations are offered, and the newest one is the one on screen
    expect(app.wrapper.find('[data-testid="species-gen-1"]').exists()).toBe(true);
    expect(app.wrapper.find('[data-testid="species-gen-9"]').exists()).toBe(true);
    expect(app.wrapper.find('[data-testid="species-gen-8"]').exists()).toBe(false);
    expect(activeGeneration(app)).toBe(9);
    expect(counter(app)).toBe('1 / 3');
    expect(moveName(app)).toBe('Tackle');
  });

  it('filters in memory: a chip press changes the learnset and costs no request', async () => {
    const mock = createMockTransport({ species: SPECIES });
    const app = await openSpecies(mock.transport);
    const reads = pageReads(mock, 1);

    await app.wrapper.find('[data-testid="species-gen-1"]').trigger('click');
    await flushPromises();
    expect(chosenGeneration(app)).toBe('1');

    // the Gen 1 partition: two moves, the first of them Growl, and the counter follows it
    expect(activeGeneration(app)).toBe(1);
    expect(counter(app)).toBe('1 / 2');
    expect(moveName(app)).toBe('Growl');
    // one read of the species carried every generation, so the press cost nothing
    expect(pageReads(mock, 1)).toBe(reads);

    // the arrows page the partition, not the union
    await app.wrapper.find('[data-testid="move-next"]').trigger('click');
    await flushPromises();
    expect(counter(app)).toBe('2 / 2');
    expect(moveName(app)).toBe('Leech Seed');

    // back to the newest generation: a different partition, the same zero requests
    await app.wrapper.find('[data-testid="species-gen-9"]').trigger('click');
    await flushPromises();
    expect(activeGeneration(app)).toBe(9);
    expect(counter(app)).toBe('1 / 3');
    expect(pageReads(mock, 1)).toBe(reads);
  });

  it('is the same URL key the dex list’s chips read, in both directions', async () => {
    const mock = createMockTransport({ species: SPECIES });
    const app = await openSpecies(mock.transport);

    await app.wrapper.find('[data-testid="species-gen-1"]').trigger('click');
    await flushPromises();
    // the choice is in the URL, which is what makes it shareable and reloadable
    expect(chosenGeneration(app)).toBe('1');
    expect(app.router.currentRoute.value.path).toBe('/1');

    // the lid's `dex` slab carries the choice back to the list, whose own chip is pressed
    await app.wrapper.find('[data-testid="dex-slab"]').trigger('click');
    await waitFor(
      () => app.wrapper.findAll('.dex-row').length > 0,
      app.client,
      'the dex list',
    );
    expect(app.router.currentRoute.value.fullPath).toBe('/dex?gen=1');
    expect(app.wrapper.find('[data-testid="dex-gen-1"]').attributes('aria-pressed')).toBe('true');
    expect(app.wrapper.find('[data-testid="dex-gen-all"]').attributes('aria-pressed')).toBe('false');

    // and the reverse: clearing the choice on the list reaches the species screen through its link
    await app.wrapper.find('[data-testid="dex-gen-all"]').trigger('click');
    await flushPromises();
    expect(chosenGeneration(app)).toBeNull();

    await app.wrapper.find('.dex-row[data-id="1"] .dex-row-link').trigger('click');
    await waitFor(
      () => app.wrapper.find('[data-testid="move-name"]').text().length > 0,
      app.client,
      'the species screen again',
    );
    expect(app.router.currentRoute.value.fullPath).toBe('/1');
    expect(activeGeneration(app)).toBe(9);
  });

  it('falls back to the species’ own newest generation when it has none in the chosen one', async () => {
    const mock = createMockTransport({ species: SPECIES });
    const app = await openSpecies(mock.transport);

    // Gen 9 chosen, then a species that was last printed in Gen 1. The move carries the choice the
    // way the app's own prev/next links do (src/species-path.ts); a bare `push('/2')` would be a URL
    // with no choice at all, which is not a move the app can make.
    await app.wrapper.find('[data-testid="species-gen-9"]').trigger('click');
    await flushPromises();
    await app.router.push({ path: '/2', query: { gen: '9' } });
    await waitFor(
      () => app.wrapper.find('[data-testid="dex-number"]').text() === '2',
      app.client,
      'species 2',
    );

    // the panel shows a learnset rather than nothing, and the chips say which one it fell back to
    expect(app.wrapper.find('[data-testid="species-gen-9"]').exists()).toBe(false);
    expect(activeGeneration(app)).toBe(1);
    expect(counter(app)).toBe('1 / 2');
    // the choice itself is untouched in the URL: it still names Gen 9, and the next species that has
    // one shows it
    expect(chosenGeneration(app)).toBe('9');
  });

  it('reserves the chips’ height while the read is in flight', async () => {
    // The control is part of the panel's geometry: if it only appeared once the learnset landed, the
    // move readout under it would step down by the row's height on every cold open.
    const mock = createMockTransport({ species: SPECIES, delayMs: 200 });
    const app = await mountApp({ transport: mock.transport, path: '/1' });
    mounted.push(app);

    const row = app.wrapper.find('[data-testid="species-generations"]');
    expect(row.exists()).toBe(true);
    // pending: the row is there with no chips in it
    expect(row.findAll('.gen-chip')).toHaveLength(0);

    await waitFor(
      () => app.wrapper.findAll('[data-testid="species-generations"] .gen-chip').length > 0,
      app.client,
      'the chips',
    );
    // loaded: the same row, now with the species' two generations
    expect(app.wrapper.findAll('[data-testid="species-generations"] .gen-chip')).toHaveLength(2);
  });
});

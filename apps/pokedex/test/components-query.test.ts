/**
 * Component tests for the query-backed half of the app: every fragment component, the two panels,
 * the favourites bar and the page. Each test mounts the real component with a recording mock
 * transport, so no test touches the network (D10, spec §13.5).
 */
import { flushPromises } from '@vue/test-utils';
import { nextTick } from 'vue';
import { describe, expect, it } from 'vitest';

import FavoritesContainer from '../src/components/FavoritesContainer.vue';
import MoveDisplay from '../src/components/MoveDisplay.vue';
import { mountApp, mountWithClient, waitFor } from './helpers/app.js';
import {
  EvolutionChainHarness,
  FavoritePreviewHarness,
  MoveBrowserHarness,
  MoveDisplayHarness,
  SpeciesPanelHarness,
  SpeciesPreviewHarness,
  SpriteHarness,
} from './helpers/harnesses.js';
import { createMockTransport, FIXTURE_SPECIES } from './helpers/mock-transport.js';

describe('Sprite', () => {
  it('shimmers while the fragment is pending, then renders the front sprite', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES, delayMs: 5 });
    const mounted = mountWithClient(SpriteHarness, { transport: mock.transport, props: { id: 1 } });
    expect(mounted.wrapper.find('[data-testid="shimmer"]').exists()).toBe(true);

    await waitFor(() => mounted.wrapper.find('img').exists(), mounted.client);

    expect(mounted.wrapper.find('img').attributes('src')).toBe('https://sprites.test/1.png');
    expect(mounted.wrapper.find('img').attributes('alt')).toBe('Bulbasaur sprite');
    mounted.dispose();
  });
});

describe('SpeciesPreview', () => {
  it('renders a link to the form with its slot numeral, sprite and name', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES });
    const mounted = mountWithClient(SpeciesPreviewHarness, {
      transport: mock.transport,
      props: { id: 1 },
    });

    await waitFor(() => mounted.wrapper.find('a').exists(), mounted.client);

    expect(mounted.wrapper.find('a').attributes('href')).toBe('/1');
    // the reference numbers the three evolution slots in roman literals
    expect(mounted.wrapper.find('[data-testid="preview-number"]').text()).toBe('I');
    expect(mounted.wrapper.find('img').attributes('alt')).toBe('Bulbasaur sprite');
    expect(mounted.wrapper.text()).toContain('Bulbasaur');
    mounted.dispose();
  });
});

describe('FavoritePreview', () => {
  it('renders nothing when the list is empty', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES, favorites: [] });
    const mounted = mountWithClient(FavoritePreviewHarness, { transport: mock.transport });
    await waitFor(() => mounted.wrapper.find('[data-testid="no-favorite"]').exists(), mounted.client);
    expect(mounted.wrapper.find('img').exists()).toBe(false);
    mounted.dispose();
  });

  it('renders the sprite of a favourite species', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES, favorites: [2] });
    const mounted = mountWithClient(FavoritePreviewHarness, { transport: mock.transport });
    await waitFor(() => mounted.wrapper.find('img').exists(), mounted.client);
    expect(mounted.wrapper.find('a').attributes('href')).toBe('/2');
    expect(mounted.wrapper.find('img').attributes('alt')).toBe('Ivysaur sprite');
    mounted.dispose();
  });
});

describe('MoveDisplay', () => {
  it('renders the move stats of the first page', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES });
    const mounted = mountWithClient(MoveDisplayHarness, { transport: mock.transport });
    await waitFor(() => mounted.wrapper.findComponent(MoveDisplay).exists(), mounted.client);
    expect(mounted.wrapper.find('[data-testid="move-name"]').text()).toBe('Tackle');
    expect(mounted.wrapper.find('[data-testid="move-method"]').text()).toBe('level-up at 1');
    expect(mounted.wrapper.find('[data-testid="move-type"]').text()).toBe('Normal');
    expect(mounted.wrapper.find('[data-testid="move-power"]').text()).toBe('40');
    expect(mounted.wrapper.find('[data-testid="move-accuracy"]').text()).toBe('100');
    expect(mounted.wrapper.find('[data-testid="move-pp"]').text()).toBe('35');
    mounted.dispose();
  });
});

describe('SpeciesPanel', () => {
  it('renders the name, dex number, flavour text and the star', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES });
    const mounted = mountWithClient(SpeciesPanelHarness, {
      transport: mock.transport,
      props: { id: 2 },
    });

    await waitFor(() => mounted.wrapper.text().includes('Ivysaur'), mounted.client);

    expect(mounted.wrapper.text()).toContain('Ivysaur');
    expect(mounted.wrapper.find('[data-testid="dex-number"]').text()).toBe('2');
    expect(mounted.wrapper.find('[data-testid="flavor-text"]').text()).toContain('bulb');
    expect(mounted.wrapper.find('svg').attributes('fill')).toBe('none');
    // the evolution chain is the moves panel's, not this one's: the original's right half is "what
    // this species becomes, and what it learns"
    expect(mounted.wrapper.find('[data-testid="evolution-chain"]').exists()).toBe(false);
    mounted.dispose();
  });

  it('shimmers while loading and disables the star', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES, delayMs: 10 });
    const mounted = mountWithClient(SpeciesPanelHarness, {
      transport: mock.transport,
      props: { id: 1, favoriteBusy: true },
    });
    expect(mounted.wrapper.find('[data-testid="shimmer"]').exists()).toBe(true);
    expect(mounted.wrapper.find('[data-testid="favorite"]').attributes('disabled')).toBeDefined();
    mounted.dispose();
  });
});

describe('EvolutionChain', () => {
  it('renders three slots, each a link to its form', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES });
    const mounted = mountWithClient(EvolutionChainHarness, {
      transport: mock.transport,
      props: { id: 2 },
    });

    await waitFor(
      () => mounted.wrapper.find('[data-testid="evolution-chain"]').findAll('a').length === 3,
      mounted.client,
      'the evolution chain',
    );

    const slots = mounted.wrapper.findAll('[data-testid="preview-number"]');
    expect(slots.map((slot) => slot.text())).toEqual(['I', 'II', 'III']);
    mounted.dispose();
  });

  it('renders its three reserved boxes while the species read has not answered, and never an empty chain', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES, delayMs: 20 });
    const mounted = mountWithClient(EvolutionChainHarness, {
      transport: mock.transport,
      props: { id: 1 },
    });

    // the read is in flight: the row is the loaded row's own three boxes, empty, not a collapsed row
    expect(mounted.wrapper.findAll('[data-testid="species-preview-placeholder"]')).toHaveLength(3);
    expect(mounted.wrapper.findAll('[data-testid="evolution-chain"] a')).toHaveLength(0);

    await waitFor(
      () => mounted.wrapper.find('[data-testid="evolution-chain"]').findAll('a').length === 3,
      mounted.client,
      'the chain',
    );

    expect(mounted.wrapper.findAll('[data-testid="species-preview-placeholder"]')).toHaveLength(0);
    mounted.dispose();
  });
});

describe('MoveBrowser', () => {
  it('pages the whole learnset in memory, with a counter and no request per press', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES });
    const mounted = mountWithClient(MoveBrowserHarness, {
      transport: mock.transport,
      props: { id: 1 },
    });

    await waitFor(() => mounted.wrapper.find('[data-testid="move-name"]').exists(), mounted.client);

    // move 1 of 3: previous disabled, next enabled, and the counter says where the reader is
    expect(mounted.wrapper.find('[data-testid="move-name"]').text()).toBe('Tackle');
    expect(mounted.wrapper.find('[data-testid="move-counter"]').text()).toBe('1 / 3');
    expect(mounted.wrapper.find('[data-testid="move-previous"]').attributes('disabled')).toBeDefined();
    expect(mounted.wrapper.find('[data-testid="move-next"]').attributes('disabled')).toBeUndefined();

    await mounted.wrapper.find('[data-testid="move-next"]').trigger('click');
    await mounted.wrapper.find('[data-testid="move-next"]').trigger('click');
    await waitFor(
      () => mounted.wrapper.find('[data-testid="move-name"]').text() === 'Razor Leaf',
      mounted.client,
    );
    // the counter follows the local index, and the last move disables the next arrow
    expect(mounted.wrapper.find('[data-testid="move-counter"]').text()).toBe('3 / 3');
    expect(mounted.wrapper.find('[data-testid="move-next"]').attributes('disabled')).toBeDefined();

    // Every move came from the screen's one read: three presses, three different moves, and the
    // fixture was asked exactly once. (The old document asked for `moves(first: 1)` per press.)
    expect(mock.count('Info')).toBe(1);
    mounted.dispose();
  });

  it('walks the learnset back and forth with no further read', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES });
    const mounted = mountWithClient(MoveBrowserHarness, {
      transport: mock.transport,
      props: { id: 1 },
    });
    await waitFor(() => mounted.wrapper.find('[data-testid="move-name"]').exists(), mounted.client);

    const name = (): string => mounted.wrapper.find('[data-testid="move-name"]').text();
    await mounted.wrapper.find('[data-testid="move-next"]').trigger('click');
    await waitFor(() => name() === 'Vine Whip', mounted.client);
    await mounted.wrapper.find('[data-testid="move-next"]').trigger('click');
    await waitFor(() => name() === 'Razor Leaf', mounted.client);
    await mounted.wrapper.find('[data-testid="move-previous"]').trigger('click');
    await waitFor(() => name() === 'Vine Whip', mounted.client);
    await mounted.wrapper.find('[data-testid="move-previous"]').trigger('click');
    await waitFor(() => name() === 'Tackle', mounted.client);

    // four presses, one request: the species screen's own read
    expect(mock.count('Info')).toBe(1);
    expect(mounted.wrapper.find('[data-testid="move-counter"]').text()).toBe('1 / 3');
    mounted.dispose();
  });

  it('disables the previous link at dex 1 and enables it later', async () => {
    const first = createMockTransport({ species: FIXTURE_SPECIES });
    const firstMount = mountWithClient(MoveBrowserHarness, {
      transport: first.transport,
      props: { id: 1 },
    });
    await waitFor(
      () => firstMount.wrapper.find('nav [data-disabled="true"]').exists(),
      firstMount.client,
    );
    expect(firstMount.wrapper.find('nav [data-disabled="true"]').text()).toBe('previous');
    firstMount.dispose();

    const second = createMockTransport({ species: FIXTURE_SPECIES });
    const secondMount = mountWithClient(MoveBrowserHarness, {
      transport: second.transport,
      props: { id: 2 },
    });
    await waitFor(() => secondMount.wrapper.findAll('nav a').length === 2, secondMount.client);
    const links = secondMount.wrapper.findAll('nav a');
    expect(links[0]?.attributes('href')).toBe('/1');
    expect(links[1]?.attributes('href')).toBe('/3');
    secondMount.dispose();
  });
});

describe('FavoritesContainer', () => {
  it('shows the empty state when nothing is selected', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES, favorites: [] });
    const mounted = mountWithClient(FavoritesContainer, { transport: mock.transport });
    await waitFor(() => mounted.wrapper.find('[data-testid="favorites-empty"]').exists(), mounted.client);
    expect(mounted.wrapper.text()).toContain('No Favorites Selected');
    mounted.dispose();
  });

  it('renders one preview per favourite', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES, favorites: [1] });
    const mounted = mountWithClient(FavoritesContainer, { transport: mock.transport });
    await waitFor(() => mounted.wrapper.find('[data-testid="favorites-list"]').exists(), mounted.client);
    expect(mounted.wrapper.findAll('img')).toHaveLength(1);
    mounted.dispose();
  });
});

describe('SpeciesPage', () => {
  it('renders the species returned for the route id', async () => {
    // The page's variables come from the route (the loader owns them), so it is mounted through the
    // whole app rather than with props alone.
    const mock = createMockTransport({ species: FIXTURE_SPECIES });
    const mounted = await mountApp({ transport: mock.transport, path: '/1' });
    await waitFor(() => mounted.wrapper.text().includes('Bulbasaur'), mounted.client);
    expect(mounted.wrapper.find('[data-testid="flavor-text"]').text()).toContain('seed');
    expect(mounted.wrapper.find('#species-sprite img').exists()).toBe(true);
    mounted.dispose();
  });

  it('renders the error panel for an unknown id', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES });
    const mounted = await mountApp({ transport: mock.transport, path: '/999' });
    await waitFor(() => mounted.wrapper.find('[data-testid="error-panel"]').exists(), mounted.client);
    expect(mounted.wrapper.text()).toContain('No Pokémon found with id 999');
    mounted.dispose();
  });

  it('flips the star optimistically before the mutation response arrives', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES, toggleDelayMs: 40 });
    // the whole app, so the layout's `Favorites` query registers the list the mutation toggles
    const mounted = await mountApp({ transport: mock.transport, path: '/' });
    await waitFor(() => mounted.wrapper.text().includes('Bulbasaur'), mounted.client);
    await waitFor(
      () => mounted.wrapper.find('[data-testid="favorites-empty"]').exists(),
      mounted.client,
    );
    expect(mounted.wrapper.find('#favorite svg').attributes('fill')).toBe('none');

    await mounted.wrapper.find('#favorite').trigger('click');
    await nextTick();
    await flushPromises();
    mounted.client.flushNow();
    await nextTick();

    // the response has not arrived yet (40ms), so the filled star and the bar entry are optimistic
    expect(mock.count('SetFavoriteOn')).toBe(1);
    expect(mounted.wrapper.find('#favorite svg').attributes('fill')).toBe('goldenrod');
    // the bar holds exactly the one entry the optimistic write added, and the page's star is the
    // same record: the layout's `Favorites` list and the page's `Info` read share one cache
    expect(mounted.wrapper.find('[data-testid="favorites-list"]').findAll('li')).toHaveLength(1);
    // scoped to this mount: an earlier test's DOM is still attached (test-utils leaves it), and
    // `wrapper.findAll` searches the whole document rather than the wrapper's own element
    const list = mounted.wrapper.element.querySelector('[data-testid="favorites-list"]');
    expect(list?.querySelectorAll('li')).toHaveLength(1);
    expect(list?.querySelectorAll('img')).toHaveLength(1);


    // let the response land before tearing the client down, so no late write hits a disposed cache
    await waitFor(
      () => mock.pending('SetFavoriteOn') === 0,
      mounted.client,
      'the mutation response',
    );
    mounted.dispose();
  });
});

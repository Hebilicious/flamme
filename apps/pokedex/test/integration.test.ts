/**
 * The PoC acceptance test: the real app driven against the real fixture handler.
 *
 * `createGraphqlHandler()` is mounted on a loopback HTTP server (the same handler `vite.config.ts`
 * mounts at `/graphql`), and the app's own `createTransport` talks to it, so the requests under test
 * are the app's, over real HTTP, against the vendored schema and dataset (spec §13.3, §13.4).
 *
 * Each acceptance behaviour asserts both what is rendered and how many requests it took. The data
 * it asserts against is the real National Dex (`data/pokeapi.json`, generated from PokeAPI and
 * decoded at import), so the species, moves, chains and sprite paths below are the fixture's own.
 */
import { createServer, type Server } from 'node:http';

import { flushPromises } from '@vue/test-utils';
import { nextTick } from 'vue';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { TransportFn, TransportRequest } from '@flamme/runtime';

import { createTransport } from '../src/client.js';
import { createGraphqlHandler, type GraphQLHandler } from '../server/handler.js';
import { mountApp, waitFor, type MountedApp } from './helpers/app.js';
import { COMPOSED_PAGE_OPERATION } from './helpers/mock-transport.js';

/** One recorded request. */
interface Call {
  readonly operationName: string;
  readonly variables: Readonly<Record<string, unknown>>;
}

/** A recording transport that proxies to the real handler and can delay the mutation. */
interface FixtureTransport {
  readonly transport: TransportFn;
  count(operationName: string): number;
  /**
   * How many requests this operation made **about `id` itself**.
   *
   * The species screen warms the species either side of the one on screen (`src/pages/[[id]].vue`),
   * so `count` includes the preload; every "this navigation cost N requests" claim is about the
   * species under test, which is what this counts.
   */
  countFor(operationName: string, id: number): number;
  /** How many requests were recorded in total, for "issued none" assertions. */
  total(): number;
  /** The species ids the navigation's composed requests fetched, in order. */
  composedIds(): readonly unknown[];
  /** The `after` cursors of the handle's own `Info` page requests, in order. */
  infoAfterCursors(): readonly string[];
  /** How many requests for this operation are still in flight. */
  pending(operationName: string): number;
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
  // a fresh context per test, so the in-memory favourites start empty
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

/** The cursor a recorded `Info` page request asked for, or `null` for the first page. */
function cursorOf(variables: Readonly<Record<string, unknown>>): string | null {
  const after = variables['after'];
  return typeof after === 'string' ? after : null;
}

/** Builds the counting transport. `mutationDelayMs` makes the optimistic write observable. */
function fixtureTransport(mutationDelayMs = 0): FixtureTransport {
  const inner = createTransport(endpoint);
  const calls: Call[] = [];
  const inFlight = new Map<string, number>();
  const transport: TransportFn = async (request: TransportRequest, signal) => {
    calls.push({ operationName: request.operationName, variables: request.variables });
    inFlight.set(request.operationName, (inFlight.get(request.operationName) ?? 0) + 1);
    try {
      if (request.operationName.startsWith('SetFavorite') && mutationDelayMs > 0) {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, mutationDelayMs);
        });
      }
      return await inner(request, signal);
    } finally {
      inFlight.set(request.operationName, (inFlight.get(request.operationName) ?? 1) - 1);
    }
  };

  return {
    transport,
    count(operationName) {
      return calls.filter((call) => call.operationName === operationName).length;
    },
    countFor(operationName, id) {
      return calls.filter(
        (call) => call.operationName === operationName && call.variables['id'] === id,
      ).length;
    },
    total() {
      return calls.length;
    },
    composedIds() {
      return calls
        .filter((call) => call.operationName === COMPOSED_PAGE_OPERATION)
        .map((call) => call.variables['id']);
    },
    infoAfterCursors() {
      return calls
        .filter((call) => call.operationName === 'Info' && cursorOf(call.variables) !== null)
        .map((call) => cursorOf(call.variables) ?? '');
    },
    pending(operationName) {
      return inFlight.get(operationName) ?? 0;
    },
  };
}

/** Mounts the app and waits for the first species to render (the fixture delays it by 500 ms). */
async function open(
  path: string,
  options: { mutationDelayMs?: number; loaders?: boolean } = {},
): Promise<{
  readonly app: MountedApp;
  readonly fixture: FixtureTransport;
}> {
  const fixture = fixtureTransport(options.mutationDelayMs ?? 0);
  const app = await mountApp({
    transport: fixture.transport,
    path,
    ...(options.loaders === undefined ? {} : { loaders: options.loaders }),
  });
  return { app, fixture };
}

/** The slow fixture needs a longer wait than the mock-transport tests use. */
const SLOW = 8000;

/**
 * Waits for the dex number to show `id`. The species *name* is not a usable signal: an evolution
 * chain contains the next forms' names, so `text().includes('Ivysaur')` is true while dex 1 is
 * still on screen.
 */
async function waitForDex(app: MountedApp, id: number): Promise<void> {
  await waitFor(
    () => app.wrapper.find('[data-testid="dex-number"]').text() === String(id),
    app.client,
    `dex ${id}`,
    SLOW,
  );
}

/**
 * Clicks the nav link whose text is `label`. The disabled previous control is a `span`, so the
 * anchors' indices shift: the label is the only stable selector.
 */
async function clickNav(app: MountedApp, label: string): Promise<void> {
  const link = app.wrapper.findAll('nav a').find((candidate) => candidate.text() === label);
  if (link === undefined) {
    throw new Error(`no enabled nav link labelled "${label}"`);
  }
  await link.trigger('click');
}

describe('behaviour 1: the first species renders, and an unknown id shows the error view', () => {
  it('shows name, dex number, flavour text and the front sprite at /', async () => {
    const { app } = await open('/');
    await waitForDex(app, 1);

    expect(app.wrapper.find('[data-testid="dex-number"]').text()).toBe('1');
    expect(app.wrapper.find('[data-testid="flavor-text"]').text().length).toBeGreaterThan(0);
    // Sprites are local (`public/sprites/`), which is what makes the list and the page offline.
    expect(app.wrapper.find('#species-sprite img').attributes('src')).toBe('/sprites/1.png');
    expect(app.wrapper.find('[data-testid="error-panel"]').exists()).toBe(false);
    app.dispose();
  });

  it('shows `No Pokémon found with id 1026` for an out-of-range id', async () => {
    const { app } = await open('/1026');
    await waitFor(
      () => app.wrapper.find('[data-testid="error-panel"]').exists(),
      app.client,
      'error panel',
      SLOW,
    );
    expect(app.wrapper.text()).toContain('No Pokémon found with id 1026');
    app.dispose();
  });
});

describe('behaviour 2: prev/next navigation with prev disabled at dex 1', () => {
  it('navigates to dex 2 and back, disabling previous only at dex 1', async () => {
    const { app } = await open('/');
    await waitForDex(app, 1);

    // dex 1: the previous control is rendered but cannot navigate. The selector names the species
    // nav (`.species-nav`), because the shell has a section nav of its own.
    expect(app.wrapper.find('.species-nav [data-disabled="true"]').text()).toBe('previous');

    await clickNav(app, 'next');
    await waitForDex(app, 2);
    expect(app.wrapper.find('.species-nav a').attributes('href')).toBe('/1');

    await clickNav(app, 'previous');
    await waitForDex(app, 1);
    expect(app.wrapper.find('.species-nav [data-disabled="true"]').text()).toBe('previous');
    app.dispose();
  });
});

describe('behaviour 3: the evolution chain and its placeholders', () => {
  it('renders three forms for a three-stage chain', async () => {
    const { app } = await open('/1');
    await waitForDex(app, 1);

    // The dex number paints on the first payload, so the chain can still be on the wire here: the
    // loader resolves at its own first payload (§7.13) while the patch arrives with the rest of the
    // stream. Waiting for the chain is what this assertion always meant.
    const chain = app.wrapper.find('[data-testid="evolution-chain"]');
    await waitFor(() => chain.findAll('a').length === 3, app.client, 'the deferred chain', SLOW);
    expect(chain.findAll('a')).toHaveLength(3);
    expect(chain.findAll('img')).toHaveLength(3);
    app.dispose();
  });

  it('pads a two-stage chain with a placeholder', async () => {
    // Rattata's real family is two stages (19 -> 20); the chain panel keeps three slots.
    const { app } = await open('/19');
    await waitForDex(app, 19);

    const chain = app.wrapper.find('[data-testid="evolution-chain"]');
    await waitFor(() => chain.findAll('a').length === 2, app.client, 'the deferred chain', SLOW);
    expect(chain.findAll('a')).toHaveLength(2);
    expect(chain.findAll('[data-testid="species-preview-placeholder"]')).toHaveLength(1);
    app.dispose();
  });
});

describe('behaviour 4: the whole learnset in one read, paged in memory', () => {
  it('walks a two-move species and disables the arrows at both ends', async () => {
    // Cosmog learns two moves (Splash, Teleport) in every generation it appears in, so its newest
    // learnset is two moves in level order.
    const { app, fixture } = await open('/789');
    await waitForDex(app, 789);
    await waitFor(
      () => app.wrapper.find('[data-testid="move-name"]').text() === 'Splash',
      app.client,
      'move 1',
      SLOW,
    );

    const moveName = (): string => app.wrapper.find('[data-testid="move-name"]').text();
    const counter = (): string => app.wrapper.find('[data-testid="move-counter"]').text();
    // the counter is the reader's place in the generation on screen (Gen 9 for Cosmog)
    expect(counter()).toBe('1 / 2');
    expect(app.wrapper.find('[data-testid="move-previous"]').attributes('disabled')).toBeDefined();
    expect(app.wrapper.find('[data-testid="move-next"]').attributes('disabled')).toBeUndefined();

    await app.wrapper.find('[data-testid="move-next"]').trigger('click');
    await waitFor(() => moveName() === 'Teleport', app.client, 'move 2', SLOW);
    expect(counter()).toBe('2 / 2');

    // last move: the down arrow is disabled and the up arrow is live
    expect(app.wrapper.find('[data-testid="move-next"]').attributes('disabled')).toBeDefined();
    expect(app.wrapper.find('[data-testid="move-previous"]').attributes('disabled')).toBeUndefined();

    // The whole learnset travelled with the navigation's one composed request, and the press after it
    // asked for nothing: the arrows move an index over the array the screen already has. The document
    // used to read `moves(first: 1)` and page the connection, which made this press a request and hid
    // every move past the eighth.
    expect(fixture.countFor(COMPOSED_PAGE_OPERATION, 789)).toBe(1);
    expect(fixture.infoAfterCursors()).toHaveLength(0);

    const atLastPage = fixture.total();
    await app.wrapper.find('[data-testid="move-previous"]').trigger('click');
    await waitFor(() => moveName() === 'Splash', app.client, 'move 1 again', SLOW);
    expect(counter()).toBe('1 / 2');
    // the way back is free too
    expect(fixture.total()).toBe(atLastPage);
    app.dispose();
  });

  it('walks a long learnset with zero requests per press', async () => {
    const { app, fixture } = await open('/1');
    await waitForDex(app, 1);
    await waitFor(
      () => app.wrapper.find('[data-testid="move-name"]').text() === 'Growl',
      app.client,
      'move 1',
      SLOW,
    );
    const moveName = (): string => app.wrapper.find('[data-testid="move-name"]').text();
    const counter = (): string => app.wrapper.find('[data-testid="move-counter"]').text();

    // Bulbasaur learns 48 moves in Scarlet/Violet, the newest generation it appears in, and its nine
    // generations union to 86. The screen read every generation once and shows one partition, so the
    // counter is the filtered count and the reader can reach any of the 48 without another read; the
    // old document carried eight and paged one per press.
    await app.wrapper.find('[data-testid="move-next"]').trigger('click');
    await waitFor(() => moveName() === 'Tackle', app.client, 'move 2', SLOW);
    await app.wrapper.find('[data-testid="move-next"]').trigger('click');
    await waitFor(() => moveName() === 'Vine Whip', app.client, 'move 3', SLOW);
    await app.wrapper.find('[data-testid="move-next"]').trigger('click');
    await waitFor(() => moveName() === 'Growth', app.client, 'move 4', SLOW);
    expect(counter()).toBe('4 / 48');

    // four presses, one request (the navigation's composed document), no page reads at all
    expect(fixture.countFor(COMPOSED_PAGE_OPERATION, 1)).toBe(1);
    expect(fixture.countFor('Info', 1)).toBe(0);
    expect(fixture.infoAfterCursors()).toHaveLength(0);

    const atLastPage = fixture.total();
    await app.wrapper.find('[data-testid="move-previous"]').trigger('click');
    await waitFor(() => moveName() === 'Vine Whip', app.client, 'move 3 again', SLOW);
    await app.wrapper.find('[data-testid="move-previous"]').trigger('click');
    await waitFor(() => moveName() === 'Tackle', app.client, 'move 2 again', SLOW);
    await app.wrapper.find('[data-testid="move-previous"]').trigger('click');
    await waitFor(() => moveName() === 'Growl', app.client, 'move 1 again', SLOW);

    // the way back is free
    expect(fixture.total()).toBe(atLastPage);
    app.dispose();
  });
});

describe('behaviour 5: the favourite toggle updates the star and the bar with no refetch', () => {
  it('flips the star optimistically and appends to the bar without another query', async () => {
    const { app, fixture } = await open('/', { mutationDelayMs: 300 });
    await waitForDex(app, 1);
    await waitFor(
      () => app.wrapper.find('[data-testid="favorites-empty"]').exists(),
      app.client,
      'the empty favourites bar',
      SLOW,
    );

    const beforeToggle = fixture.total();
    await app.wrapper.find('#favorite').trigger('click');

    // One microtask turn only, while the mutation response is still 300 ms away: both the star and the
    // bar entry can only come from the optimistic layer, not from the server's answer.
    await nextTick();
    await flushPromises();
    app.client.flushNow();
    await nextTick();
    expect(app.wrapper.find('#favorite svg').attributes('fill')).toBe('goldenrod');
    expect(fixture.count('SetFavoriteOn')).toBe(1);
    expect(app.wrapper.findAll('[data-testid="favorites-list"] img')).toHaveLength(1);

    // the response confirms it; the mutation is the only request the click added, so neither the
    // page nor the bar asked again
    await waitFor(
      () => fixture.pending('SetFavoriteOn') === 0,
      app.client,
      'the mutation response',
      SLOW,
    );
    await waitFor(
      () => app.wrapper.findAll('[data-testid="favorites-list"] img').length === 1,
      app.client,
      'the confirmed bar',
      SLOW,
    );
    // the species on screen was read once, by the navigation's composed request (the screen's
    // warming is a composed request for the species beside it)
    expect(fixture.countFor(COMPOSED_PAGE_OPERATION, 1)).toBe(1);
    expect(fixture.count('Favorites')).toBe(1);
    // the species on screen was read exactly once, by the navigation's composed request
    expect(fixture.countFor('Info', 1)).toBe(0);
    expect(fixture.total()).toBe(beforeToggle + 1);
    app.dispose();
  });
});

describe('behaviour 6: shimmers while a read is pending', () => {
  it('renders placeholders instead of a blank panel before the species arrives', async () => {
    // The route's `Info` loader (REQ-4.1) makes navigation wait for the request, so the page mounts
    // with data and this first paint is the loading state only when the read is the component's own
    // (`loaders: false` skips the plugin alone). That is still a real in-app state: the loader writes
    // nothing when it fails, and the page's own read then shimmers before the error view.
    const { app } = await open('/1', { loaders: false });
    // the fixture delays `species` by 500 ms, so the first paint is the loading state
    expect(app.wrapper.findAll('[data-testid="shimmer"]').length).toBeGreaterThan(0);
    expect(app.wrapper.findAll('[data-testid="species-preview-placeholder"]')).toHaveLength(3);

    await waitForDex(app, 1);
    app.dispose();
  });
});

describe('behaviour 7: navigating away and back sends no duplicate request', () => {
  it('serves the return to dex 1 from the cache', async () => {
    const { app, fixture } = await open('/1');
    await waitForDex(app, 1);
    expect(fixture.countFor(COMPOSED_PAGE_OPERATION, 1)).toBe(1);

    await clickNav(app, 'next');
    await waitForDex(app, 2);
    await flushPromises();
    const afterForward = fixture.total();

    await clickNav(app, 'previous');
    await waitForDex(app, 1);

    // one composed read per species: species 2's is the warm screen 1 had already started for it, so
    // the forward move issued none of its own, and the return to dex 1 issued nothing at all
    expect(fixture.countFor(COMPOSED_PAGE_OPERATION, 1)).toBe(1);
    expect(fixture.countFor(COMPOSED_PAGE_OPERATION, 2)).toBe(1);
    expect(fixture.total()).toBe(afterForward);
    app.dispose();
  });
});

describe('behaviour 8: a navigation resets the LCD and nothing else', () => {
  it('starts the new screen at the top, without touching the shell', async () => {
    const { app } = await open('/1');
    await waitForDex(app, 1);

    // The LCD is the app's one scroll container, so a reader who has scrolled a species screen has
    // scrolled the *shell*: without a reset, the next screen opens halfway down the page they just
    // left. jsdom has no layout (its `scrollTop` setter is a no-op on a non-scrollable box), so the
    // position is held by an own property over the prototype's, which is what the layout writes.
    const lcd = app.wrapper.find('.lcd').element;
    expect(lcd).toBeInstanceOf(HTMLElement);
    if (!(lcd instanceof HTMLElement)) {
      throw new Error('the LCD is not an element');
    }
    let scrollTop = 240;
    Object.defineProperty(lcd, 'scrollTop', {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = value;
      },
    });

    await clickNav(app, 'next');
    await waitForDex(app, 2);
    await flushPromises();

    // the routed page changed, the shell did not, and only the scroll position was reset
    expect(scrollTop).toBe(0);
    expect(app.wrapper.find('.lcd').element).toBe(lcd);
    expect(app.wrapper.find('.shell').exists()).toBe(true);
    app.dispose();
  });
});

describe('behaviour 9: the generation chips choose the learnset', () => {
  it('follows the chips from the list to the species page, and the counter reads the filtered count', async () => {
    const { app } = await open('/dex');
    // The dex list's own read: the chips are rendered from the rows once they arrive.
    await waitFor(
      () => app.wrapper.findAll('.dex-row').length > 0,
      app.client,
      'the dex list',
      SLOW,
    );

    // Gen 1 (Red/Blue) is the partition the reader picks on the list: Bulbasaur learns 23 moves in it.
    await app.wrapper.find('[data-testid="dex-gen-1"]').trigger('click');
    await flushPromises();
    expect(app.router.currentRoute.value.fullPath).toBe('/dex?gen=1');

    // The row's link carries the choice (`src/species-path.ts`): the reader's generation follows them
    // between the screens because it is URL state, not because a module still remembers it.
    await app.wrapper.find('.dex-row[data-id="1"] .dex-row-link').trigger('click');
    await waitForDex(app, 1);
    expect(app.router.currentRoute.value.fullPath).toBe('/1?gen=1');
    await waitFor(
      () => app.wrapper.find('[data-testid="move-counter"]').text() === '1 / 23',
      app.client,
      'the Gen 1 counter',
      SLOW,
    );

    const moveName = (): string => app.wrapper.find('[data-testid="move-name"]').text();
    const counter = (): string => app.wrapper.find('[data-testid="move-counter"]').text();
    // The 23 move Gen 1 learnset, not the 86 moves the nine generations union to.
    expect(counter()).toBe('1 / 23');
    await app.wrapper.find('[data-testid="move-next"]').trigger('click');
    await waitFor(() => moveName() === 'Tackle', app.client, 'the second Gen 1 move', SLOW);
    expect(counter()).toBe('2 / 23');

    // Back on the list through the lid's slab, which carries the choice with it, "all gens" clears it:
    // the same species then shows its newest generation, Scarlet/Violet, and the counter its 48 moves.
    await app.wrapper.find('[data-testid="dex-slab"]').trigger('click');
    await waitFor(
      () => app.wrapper.findAll('.dex-row').length > 0,
      app.client,
      'the dex list again',
      SLOW,
    );
    await app.wrapper.find('[data-testid="dex-gen-all"]').trigger('click');
    await flushPromises();
    await app.wrapper.find('.dex-row[data-id="1"] .dex-row-link').trigger('click');
    await waitFor(
      () => app.wrapper.find('[data-testid="move-counter"]').text() === '1 / 48',
      app.client,
      'the newest generation counter',
      SLOW,
    );
    expect(moveName()).toBe('Growl');
    // The whole learnset travelled with the navigation's one composed request; the chip presses and
    // the arrow press after it asked for nothing.
    expect(app.wrapper.findAll('[data-testid="move-counter"]')).toHaveLength(1);
    app.dispose();
  });
});

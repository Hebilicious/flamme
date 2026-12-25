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

import type { TransportFn, TransportRequest } from '@flamme-graphql/runtime';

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
   * The species screen warms the species either side of the one on screen (`src/pages/[[id]]/+page.vue`),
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

    const chain = app.wrapper.find('[data-testid="evolution-chain"]');
    await waitFor(() => chain.findAll('a').length === 3, app.client, 'the chain', SLOW);
    expect(chain.findAll('a')).toHaveLength(3);
    expect(chain.findAll('img')).toHaveLength(3);
    app.dispose();
  });

  it('pads a two-stage chain with a placeholder', async () => {
    const { app } = await open('/19');
    await waitForDex(app, 19);

    const chain = app.wrapper.find('[data-testid="evolution-chain"]');
    await waitFor(() => chain.findAll('a').length === 2, app.client, 'the chain', SLOW);
    expect(chain.findAll('a')).toHaveLength(2);
    expect(chain.findAll('[data-testid="species-preview-placeholder"]')).toHaveLength(1);
    app.dispose();
  });
});

describe('behaviour 4: the whole learnset in one read, windowed in memory', () => {
  it('shows the whole two-move learnset in one window and inspects either move locally', async () => {
    const { app, fixture } = await open('/789');
    await waitForDex(app, 789);
    const rows = app.wrapper.findAll('.learnset .result');
    expect(rows.map((row) => row.find('strong').text())).toEqual(['Splash', 'Teleport']);
    expect(app.wrapper.find('.learnset .results [role="status"]').text()).toBe('2 moves');
    expect(app.wrapper.find('[aria-label="Previous page"]').exists()).toBe(false);
    expect(app.wrapper.find('[aria-label="Next page"]').exists()).toBe(false);
    expect(app.wrapper.find('.move-summary').exists()).toBe(false);
    const reads = fixture.total();
    await rows[1]!.trigger('click');
    expect(app.wrapper.find('.effect a').attributes('href')).toBe('/moves?move=teleport');
    await rows[0]!.trigger('click');
    expect(app.wrapper.find('.effect a').attributes('href')).toBe('/moves?move=splash');
    expect(fixture.countFor(COMPOSED_PAGE_OPERATION, 789)).toBe(1);
    expect(fixture.infoAfterCursors()).toHaveLength(0);
    expect(fixture.total()).toBe(reads);
    app.dispose();
  });

  it('walks a long learnset with zero requests while scrolling', async () => {
    const { app, fixture } = await open('/1');
    await waitForDex(app, 1);
    const names = () =>
      app.wrapper.findAll('.learnset .result').map((row) => row.find('strong').text());
    const first = names();
    expect(first.slice(0, 4)).toEqual(['Growl', 'Tackle', 'Vine Whip', 'Growth']);
    expect(app.wrapper.find('.learnset .results [role="status"]').text()).toBe('48 moves');
    const window = app.wrapper.find('.learnset .records');
    const rendered = () => app.wrapper.findAll('.learnset .result');
    const visited = new Set<string>();
    const scroll = async (top: number) => {
      window.element.scrollTop = top;
      await window.trigger('scroll');
      for (const row of rendered()) visited.add(row.attributes('data-index')!);
      return names();
    };
    expect(window.element.scrollTop).toBe(0);
    const reads = fixture.total();
    expect(await scroll(0)).toEqual(first);
    const second = await scroll(800);
    expect(second).not.toEqual(first);
    const third = await scroll(1600);
    expect(third).not.toEqual(second);
    await scroll(2400);
    expect(rendered().at(-1)?.attributes('data-index')).toBe('47');
    expect(visited.size).toBe(48);
    expect(await scroll(1600)).toEqual(third);
    expect(await scroll(800)).toEqual(second);
    expect(await scroll(0)).toEqual(first);
    expect(fixture.countFor(COMPOSED_PAGE_OPERATION, 1)).toBe(1);
    expect(fixture.countFor('Info', 1)).toBe(0);
    expect(fixture.infoAfterCursors()).toHaveLength(0);
    expect(fixture.total()).toBe(reads);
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

    await nextTick();
    await flushPromises();
    app.client.flushNow();
    await nextTick();
    expect(app.wrapper.find('#favorite svg').attributes('fill')).toBe('goldenrod');
    expect(fixture.count('SetFavoriteOn')).toBe(1);
    expect(app.wrapper.findAll('[data-testid="favorites-list"] img')).toHaveLength(1);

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
    expect(fixture.countFor(COMPOSED_PAGE_OPERATION, 1)).toBe(1);
    expect(fixture.count('Favorites')).toBe(1);
    expect(fixture.countFor('Info', 1)).toBe(0);
    expect(fixture.total()).toBe(beforeToggle + 1);
    app.dispose();
  });
});

describe('behaviour 6: shimmers while a read is pending', () => {
  it('renders placeholders instead of a blank panel before the species arrives', async () => {
    const { app } = await open('/1', { loaders: false });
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

    expect(scrollTop).toBe(0);
    expect(app.wrapper.find('.lcd').element).toBe(lcd);
    expect(app.wrapper.find('.shell').exists()).toBe(true);
    app.dispose();
  });
});

describe('behaviour 9: the generation chips choose the learnset', () => {
  it('follows the chips from the list to the species page, and the table shows the filtered count', async () => {
    const { app } = await open('/dex');
    await waitFor(
      () => app.wrapper.findAll('.dex-row').length > 0,
      app.client,
      'the dex list',
      SLOW,
    );

    await app.wrapper.find('[data-testid="dex-gen-1"]').trigger('click');
    await flushPromises();
    expect(app.router.currentRoute.value.fullPath).toBe('/dex?gen=1');

    await app.wrapper.find('.dex-row[data-id="1"] .dex-row-link').trigger('click');
    await waitForDex(app, 1);
    expect(app.router.currentRoute.value.fullPath).toBe('/1?gen=1');
    const count = () => app.wrapper.find('.learnset .results [role="status"]').text();
    const rows = () => app.wrapper.findAll('.learnset .result');
    expect(count()).toBe('23 moves');
    expect(rows()[1]!.text()).toContain('Tackle');
    await rows()[0]!.trigger('keydown', { key: 'End' });
    expect(rows().at(-1)?.attributes('data-index')).toBe('22');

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
    await waitForDex(app, 1);
    expect(count()).toBe('48 moves');
    expect(rows()[0]!.text()).toContain('Growl');
    expect(app.wrapper.findAll('.records[aria-label="Learnset"]')).toHaveLength(1);
    app.dispose();
  });
});

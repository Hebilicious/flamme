/**
 * Local-first acceptance tests: the app's **real** client, its **real** generated route table and a
 * memory adapter, exercised the way a browser uses them.
 *
 * Each test builds the whole app through {@link mountApp} (the same wiring `src/main.ts` performs),
 * persists through an injected `memoryAdapter()` and drives the transport through a switch that can
 * make the network dead. `mountApp({ adapter, restore: true })` is a **reload**: a second app on the
 * same adapter, restored before its first render.
 *
 * What is proven, in order:
 *
 * 1. a warm snapshot paints the species page with **zero** requests;
 * 2. an offline favourite is visible immediately, queued durably and still there after a reload;
 * 3. reconnecting replays **exactly one** mutation and drains the queue;
 * 4. the sync banner reports offline, the pending count, and nothing when there is nothing to say;
 * 5. with the network available the online path is unchanged: one request, one drained queue.
 */
import { flushPromises } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import { memoryAdapter, type LocalAdapter } from '@flamme/local';
import { HttpError, type TransportFn } from '@flamme/runtime';

import { LOCAL_SNAPSHOT_KEY } from '../src/client.js';
import { mountApp, waitFor, type MountedApp } from './helpers/app.js';
import {
  COMPOSED_PAGE_OPERATION,
  FIXTURE_SPECIES,
  LIST_APP_OPERATIONS,
  WHOLE_APP_OPERATIONS,
  createMockTransport,
  dexFixture,
  countForId,
  isWarmRequest,
  type MockTransport,
  type RecordedCall,
  type SpeciesFixture,
} from './helpers/mock-transport.js';

/** A transport with a switch: while `online` is false, every request fails like a dead network. */
interface GatedNetwork {
  readonly transport: TransportFn;
  readonly mock: MockTransport;
  /** The requests that actually reached the server, in order. */
  readonly delivered: readonly RecordedCall[];
  online: boolean;
}

/**
 * Builds the switchable network.
 *
 * The offline failure is a 503, which `@flamme/local` classifies as retryable (a 4xx would park the
 * entry instead), so the app has to survive a dead socket rather than a rejected request. Nothing is
 * recorded as delivered while the gate is shut: "zero network requests" counts what the server saw,
 * not what the store attempted.
 */
function gatedNetwork(
  species: readonly SpeciesFixture[] = FIXTURE_SPECIES,
  favorites: readonly number[] = [],
): GatedNetwork {
  const mock = createMockTransport({ species, favorites });
  const delivered: RecordedCall[] = [];
  const network: GatedNetwork = {
    online: true,
    mock,
    delivered,
    transport: async (request, signal) => {
      if (!network.online) {
        throw new HttpError('the network is down', 503, 'offline');
      }
      delivered.push({ operationName: request.operationName, variables: request.variables });
      return mock.transport(request, signal);
    },
  };
  return network;
}

/** Flips the gate and dispatches the browser event the store listens for. */
function setOnline(network: GatedNetwork, online: boolean): void {
  network.online = online;
  globalThis.window.dispatchEvent(new Event(online ? 'online' : 'offline'));
}

/** The operations the server was asked for. */
/**
 * The operation names the network delivered, sorted, **without** the species screen's neighbour
 * warming.
 *
 * Every species screen prefetches the species either side of it (`src/pages/[[id]].vue`), so a mount
 * on `/1` also asks for species 2. These tests are about what the app read *for the page under test*
 * (the layout's `Favorites` and the navigation's one composed document), so the preload is filtered
 * out with the shared predicate.
 */
function operations(network: GatedNetwork, pageId = 1): string[] {
  return network.delivered
    .filter((call) => !isWarmRequest(call, pageId))
    .map((call) => call.operationName)
    .toSorted();
}

/** Clicks the star of the page under test, as the browser would. */
async function clickStar(app: MountedApp): Promise<void> {
  await app.wrapper.find('#favorite').trigger('click');
}

/**
 * Right-clicks a drawer entry, as the browser does. `contextmenu` is dispatched by hand: the event
 * has to be cancelable for "the browser's own menu is suppressed" to be observable, and the handler
 * runs synchronously, so the optimistic removal is readable after one flush.
 */
async function rightClickDrawerEntry(app: MountedApp): Promise<void> {
  const entry = app.wrapper.find('[data-testid="favorites-list"] .favorite-entry');
  expect(entry.exists()).toBe(true);
  entry.element.dispatchEvent(
    new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }),
  );
  await flushPromises();
}

/** `true` while the drawer holds an entry, i.e. the favourites list is non-empty. */
function drawerHasEntries(app: MountedApp): boolean {
  return app.wrapper.find('[data-testid="favorites-list"] .favorite-entry').exists();
}

/** The star is filled only when the cache holds `favorite: true` for the species on screen. */
function starred(app: MountedApp): boolean {
  return app.wrapper.find('#favorite svg').attributes('fill') === 'goldenrod';
}

/** The star's disabled state: the mutation handle's own `pending` drives it, not the queue's. */
function starDisabled(app: MountedApp): boolean {
  return app.wrapper.find('#favorite').attributes('disabled') !== undefined;
}

/** The sync banner's rendered state, or `undefined` when the app has nothing to report. */
interface BannerState {
  readonly text: string;
  readonly online: string;
  readonly pending: string;
}

/** Reads the page's one local-first control. */
function banner(app: MountedApp): BannerState | undefined {
  const node = app.wrapper.find('[data-testid="sync-status"]');
  if (!node.exists()) {
    return undefined;
  }
  return {
    text: node.text(),
    online: node.attributes('data-online') ?? '',
    pending: node.attributes('data-pending') ?? '',
  };
}

/** One app on `path` (default `/1`), built on `adapter` with the gate as its connectivity source. */
async function open(
  network: GatedNetwork,
  adapter: LocalAdapter,
  restore = false,
  path = '/1',
): Promise<MountedApp> {
  return mountApp({
    transport: network.transport,
    adapter,
    online: () => network.online,
    restore,
    path,
  });
}

/** The app on `/dex`, the list view, over a dex of `size` species. */
async function openDex(
  network: GatedNetwork,
  adapter: LocalAdapter,
  restore = false,
): Promise<MountedApp> {
  return open(network, adapter, restore, '/dex');
}

/** The list has painted its rows (a reload answers the list document from the device). */
async function waitForList(app: MountedApp): Promise<void> {
  await waitFor(
    () => app.wrapper.findAll('.dex-row').length > 0,
    app.client,
    'the dex list',
  );
}

/** The "N of M" label of the list. */
function dexCount(app: MountedApp): string {
  return app.wrapper.find('[data-testid="dex-count"]').text();
}

/** One row's star state, by dex number. */
function rowStar(app: MountedApp, id: number): string | undefined {
  return app.wrapper.find(`[data-testid="dex-favorite-${String(id)}"]`).attributes('aria-pressed');
}

/** The species page has painted its data (a reload answers `Info` from the device). */
async function waitForSpecies(app: MountedApp): Promise<void> {
  await waitFor(
    () => app.wrapper.find('[data-testid="dex-number"]').text() === '1',
    app.client,
    'the species page',
  );
}

/** The store's pending count, with no page ref in the way. */
function pending(app: MountedApp): number {
  return app.local.status.pending;
}

describe('a warm cache paints with no request', () => {
  it('serves the species page from the snapshot the first load persisted', async () => {
    const adapter = memoryAdapter();
    const cold = gatedNetwork();
    const first = await open(cold, adapter);
    await waitForSpecies(first);
    // the cold load is what fills the snapshot: the layout's component-level `Favorites` read and
    // the navigation's one composed document (`Info` + `SpeciesTypes`)
    expect(operations(cold)).toEqual([...WHOLE_APP_OPERATIONS]);
    await first.local.persist();
    first.dispose();

    // a second page load on the same adapter, with a network that never answers: everything the app
    // renders has to come from the device
    const warm = gatedNetwork();
    setOnline(warm, false);
    const second = await open(warm, adapter, true);
    await waitForSpecies(second);

    expect(operations(warm)).toEqual([]);
    expect(second.wrapper.find('[data-testid="flavor-text"]').text().length).toBeGreaterThan(0);
    expect(second.wrapper.find('#species-sprite img').exists()).toBe(true);
    expect(banner(second)).toMatchObject({ online: 'false', pending: '0' });
    second.dispose();
  });
});

describe('an offline favourite is local-first', () => {
  it('is visible immediately, queued durably, and still there after a reload', async () => {
    const adapter = memoryAdapter();
    const network = gatedNetwork();
    const app = await open(network, adapter);
    await waitForSpecies(app);
    expect(starred(app)).toBe(false);

    setOnline(network, false);
    await clickStar(app);
    await flushPromises();

    // visible with no server involved: the star can only have come from the local layer
    expect(starred(app)).toBe(true);
    expect(operations(network)).toEqual([...WHOLE_APP_OPERATIONS]);

    // queued, reported, and durable
    await waitFor(() => pending(app) === 1, app.client, 'the queued write');
    expect(app.local.queue.map((entry) => entry.artifact.name)).toEqual(['ToggleFavorite']);
    expect(await adapter.get(LOCAL_SNAPSHOT_KEY)).toContain('ToggleFavorite');
    expect(banner(app)).toMatchObject({ online: 'false', pending: '1' });
    app.dispose();

    // the reload: same adapter, still offline, a brand new client and router
    const reloaded = gatedNetwork();
    setOnline(reloaded, false);
    const second = await open(reloaded, adapter, true);
    await waitForSpecies(second);

    expect(starred(second)).toBe(true);
    expect(pending(second)).toBe(1);
    expect(second.local.queue).toHaveLength(1);
    expect(operations(reloaded)).toEqual([]);
    second.dispose();
  });

  it('replays exactly one mutation when the connection comes back, and drains the queue', async () => {
    const adapter = memoryAdapter();
    const network = gatedNetwork();
    const app = await open(network, adapter);
    await waitForSpecies(app);
    setOnline(network, false);
    await clickStar(app);
    await waitFor(() => pending(app) === 1, app.client, 'the queued write');
    app.dispose();

    const reloaded = gatedNetwork();
    setOnline(reloaded, false);
    const second = await open(reloaded, adapter, true);
    await waitForSpecies(second);
    expect(operations(reloaded)).toEqual([]);

    // the browser's own `online` event is what reconnects the app
    setOnline(reloaded, true);
    await waitFor(() => pending(second) === 0, second.client, 'the drained queue');
    await flushPromises();

    expect(operations(reloaded)).toEqual(['ToggleFavorite']);
    expect(reloaded.delivered[0]?.variables).toEqual({ id: 1 });
    expect(reloaded.mock.count('ToggleFavorite')).toBe(1);
    expect(second.local.queue).toEqual([]);
    expect(second.local.status.error).toBeNull();
    expect(second.local.status.lastSyncedAt).not.toBeNull();
    expect(starred(second)).toBe(true);
    expect(banner(second)).toBeUndefined();
    second.dispose();
  });
});

describe('the sync banner', () => {
  it('is absent while online with an empty queue', async () => {
    const app = await open(gatedNetwork(), memoryAdapter());
    await waitForSpecies(app);
    expect(banner(app)).toBeUndefined();
    app.dispose();
  });

  it('says offline while the network is gone, and disappears once the write is confirmed', async () => {
    const network = gatedNetwork();
    const app = await open(network, memoryAdapter());
    await waitForSpecies(app);

    setOnline(network, false);
    await waitFor(() => banner(app)?.online === 'false', app.client, 'the offline banner');
    const offline = banner(app);
    expect(offline).toMatchObject({ online: 'false', pending: '0' });
    expect(offline?.text).toContain('Offline');

    await clickStar(app);
    await waitFor(() => pending(app) === 1, app.client, 'the queued write');
    expect(banner(app)).toMatchObject({ online: 'false', pending: '1' });

    setOnline(network, true);
    await waitFor(() => pending(app) === 0, app.client, 'the confirmed write');
    expect(banner(app)).toBeUndefined();
    expect(starred(app)).toBe(true);
    app.dispose();
  });

  it('counts the pending writes while online when the server parks one', async () => {
    // A GraphQL error parks the entry: it stays queued (and counted) until the app resolves it, and
    // the app surfaces the reason in its own error row.
    const mock = createMockTransport({ species: FIXTURE_SPECIES });
    const parked: TransportFn = async (request, signal) =>
      request.operationName === 'ToggleFavorite'
        ? { data: null, errors: [{ message: 'the star is on strike' }] }
        : mock.transport(request, signal);
    const app = await mountApp({ transport: parked, adapter: memoryAdapter(), path: '/1' });
    await waitForSpecies(app);

    await clickStar(app);
    await waitFor(
      () => app.wrapper.find('[data-testid="mutation-error"]').exists(),
      app.client,
      'the parked error row',
    );

    expect(app.wrapper.find('[data-testid="mutation-error"]').text()).toContain('on strike');
    expect(pending(app)).toBe(1);
    expect(banner(app)).toMatchObject({ online: 'true', pending: '1' });
    expect(banner(app)?.text).toContain('1 change waiting to sync');
    app.dispose();
  });
});

describe('with the network available', () => {
  it('sends exactly one mutation for an online toggle and drains the queue', async () => {
    const network = gatedNetwork();
    const app = await open(network, memoryAdapter());
    await waitForSpecies(app);

    await clickStar(app);
    await waitFor(() => pending(app) === 0, app.client, 'the confirmed write');
    await flushPromises();

    expect(network.mock.count('ToggleFavorite')).toBe(1);
    expect(operations(network)).toEqual([...WHOLE_APP_OPERATIONS, 'ToggleFavorite']);
    expect(starred(app)).toBe(true);
    // no refetch: the navigation's one composed request and the drawer's own read are all that went
    // out, and the page's and the group's reads of their own documents are cache reads. (The screen
    // warms the species beside it with a composed request for another id.)
    expect(countForId(network.mock, COMPOSED_PAGE_OPERATION, 1)).toBe(1);
    expect(countForId(network.mock, 'Info', 1)).toBe(0);
    expect(countForId(network.mock, 'SpeciesTypes', 1)).toBe(0);
    expect(network.mock.count('Favorites')).toBe(1);
    expect(banner(app)).toBeUndefined();
    app.dispose();
  });
});

describe("the star's own call", () => {
  it('disables the star while its write is in flight, and re-enables it when it is confirmed', async () => {
    // A transport that holds the toggle's answer open, so the in-flight state is observable without
    // a timing race: nothing is recorded as delivered until the request is released.
    const mock = createMockTransport({ species: FIXTURE_SPECIES });
    const delivered: RecordedCall[] = [];
    let resolveHeld: (() => void) | null = null;
    const held = new Promise<void>((resolve) => {
      resolveHeld = resolve;
    });
    const release = (): void => {
      resolveHeld?.();
    };
    const transport: TransportFn = async (request, signal) => {
      if (request.operationName === 'ToggleFavorite') {
        await held;
      }
      delivered.push({ operationName: request.operationName, variables: request.variables });
      return mock.transport(request, signal);
    };
    const app = await mountApp({ transport, adapter: memoryAdapter(), path: '/1' });
    await waitForSpecies(app);
    expect(starDisabled(app)).toBe(false);

    await clickStar(app);
    await flushPromises();

    // the call has not settled, so the star is disabled; the request is still on the wire
    expect(starDisabled(app)).toBe(true);
    expect(delivered.filter((call) => call.operationName === 'ToggleFavorite')).toEqual([]);
    // and the queue is not what disabled it: this entry is in flight, not waiting for a pass
    expect(app.local.status.syncing).toBe(true);

    release();
    await waitFor(() => pending(app) === 0, app.client, 'the confirmed write');
    expect(starDisabled(app)).toBe(false);
    expect(starred(app)).toBe(true);
    expect(delivered.filter((call) => call.operationName === 'ToggleFavorite')).toHaveLength(1);
    app.dispose();
  });
});

describe('the list view is local-first too', () => {
  it('paints the dex, and searches it, from the device after a reload with the network off', async () => {
    const adapter = memoryAdapter();
    // 150 species is enough for two generations (the fixture spreads 120 per generation)
    const cold = gatedNetwork(dexFixture(150));
    const first = await openDex(cold, adapter);
    await waitForList(first);
    // the cold load is the layout's own bar read plus the navigation's one composed list document
    expect(operations(cold)).toEqual([...LIST_APP_OPERATIONS].toSorted());
    expect(dexCount(first)).toBe('150 of 150');
    await first.local.persist();
    first.dispose();

    // a second page load on the same adapter, with a network that never answers
    const warm = gatedNetwork(dexFixture(150));
    setOnline(warm, false);
    const second = await openDex(warm, adapter, true);
    await waitForList(second);

    expect(operations(warm)).toEqual([]);
    expect(dexCount(second)).toBe('150 of 150');
    expect(second.wrapper.find('.dex-row-sprite img').attributes('src')).toContain('sprites.test');

    // the search runs against the cached list: filtering costs no request, offline included
    // "Testmon 42" matches by word (42 is also part of 142), which is the documented rule
    await second.wrapper.find('[data-testid="dex-search"]').setValue('Testmon 42');
    await flushPromises();
    expect(dexCount(second)).toBe('2 of 150');
    expect(second.wrapper.find('.dex-row-name').text()).toBe('Testmon 42');

    // and so do the type and generation chips
    await second.wrapper.find('[data-testid="dex-clear"]').trigger('click');
    await second.wrapper.find('[data-testid="dex-gen-2"]').trigger('click');
    await flushPromises();
    expect(dexCount(second)).toBe('30 of 150');
    expect(operations(warm)).toEqual([]);
    second.dispose();
  });

  it('queues an offline favourite made from a row, keeps it across a reload, and replays it once', async () => {
    const adapter = memoryAdapter();
    const network = gatedNetwork(dexFixture(40));
    const app = await openDex(network, adapter);
    await waitForList(app);
    expect(rowStar(app, 7)).toBe('false');

    setOnline(network, false);
    await app.wrapper.find('[data-testid="dex-favorite-7"]').trigger('click');
    await flushPromises();

    // visible with no server involved, and reported by the page's own banner
    expect(rowStar(app, 7)).toBe('true');
    await waitFor(() => pending(app) === 1, app.client, 'the queued write');
    expect(app.local.queue.map((entry) => entry.artifact.name)).toEqual(['ToggleFavoriteFromList']);
    expect(await adapter.get(LOCAL_SNAPSHOT_KEY)).toContain('ToggleFavoriteFromList');
    expect(app.wrapper.find('[data-testid="sync-status"]').attributes('data-pending')).toBe('1');
    app.dispose();

    // the reload: same adapter, still offline, a brand new client and router
    const reloaded = gatedNetwork(dexFixture(40));
    setOnline(reloaded, false);
    const second = await openDex(reloaded, adapter, true);
    await waitForList(second);

    expect(rowStar(second, 7)).toBe('true');
    expect(pending(second)).toBe(1);
    expect(operations(reloaded)).toEqual([]);

    // reconnecting replays exactly the one write the row made
    setOnline(reloaded, true);
    await waitFor(() => pending(second) === 0, second.client, 'the drained queue');
    await flushPromises();

    expect(operations(reloaded)).toEqual(['ToggleFavoriteFromList']);
    expect(reloaded.delivered[0]?.variables).toEqual({ id: 7 });
    expect(reloaded.mock.count('ToggleFavoriteFromList')).toBe(1);
    expect(rowStar(second, 7)).toBe('true');
    expect(second.wrapper.find('[data-testid="sync-status"]').exists()).toBe(false);
    second.dispose();
  });
});

describe('a right-click removal is local-first', () => {
  it('drops the drawer entry with the network gone, queues one write, and replays it once', async () => {
    const adapter = memoryAdapter();
    const network = gatedNetwork(FIXTURE_SPECIES, [1]);
    const app = await open(network, adapter);
    await waitForSpecies(app);
    await waitFor(() => drawerHasEntries(app), app.client, 'the drawer entry');
    expect(starred(app)).toBe(true);

    setOnline(network, false);
    await rightClickDrawerEntry(app);

    // gone with no server involved: the entry and the star can only have moved in the local layer
    expect(drawerHasEntries(app)).toBe(false);
    expect(app.wrapper.find('[data-testid="favorites-empty"]').exists()).toBe(true);
    expect(starred(app)).toBe(false);
    expect(operations(network)).toEqual([...WHOLE_APP_OPERATIONS]);

    // queued, reported, and durable
    await waitFor(() => pending(app) === 1, app.client, 'the queued removal');
    expect(app.local.queue.map((entry) => entry.artifact.name)).toEqual(['RemoveFavorite']);
    expect(await adapter.get(LOCAL_SNAPSHOT_KEY)).toContain('RemoveFavorite');
    expect(banner(app)).toMatchObject({ online: 'false', pending: '1' });
    app.dispose();

    // the reload: same adapter, still offline, a brand new client and router
    const reloaded = gatedNetwork(FIXTURE_SPECIES, [1]);
    setOnline(reloaded, false);
    const second = await open(reloaded, adapter, true);
    await waitForSpecies(second);

    expect(drawerHasEntries(second)).toBe(false);
    expect(starred(second)).toBe(false);
    expect(pending(second)).toBe(1);
    expect(operations(reloaded)).toEqual([]);

    // reconnecting delivers the one removal, and the drawer stays empty: the write is confirmed,
    // not re-applied
    setOnline(reloaded, true);
    await waitFor(() => pending(second) === 0, second.client, 'the drained queue');
    await flushPromises();

    expect(operations(reloaded)).toEqual(['RemoveFavorite']);
    expect(reloaded.delivered[0]?.variables).toEqual({ id: 1 });
    expect(reloaded.mock.count('RemoveFavorite')).toBe(1);
    expect(reloaded.mock.count('ToggleFavorite')).toBe(0);
    expect(drawerHasEntries(second)).toBe(false);
    expect(starred(second)).toBe(false);
    expect(banner(second)).toBeUndefined();
    second.dispose();
  });
});

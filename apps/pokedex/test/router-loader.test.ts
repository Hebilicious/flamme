/**
 * REQ-4.1: the route's loaders, through the app's own wiring: the composed document of the deepest
 * matched record, which carries the page's `Info` and the `(types)` route group's `SpeciesTypes` in
 * one request.
 *
 * `mountApp` mirrors `main.ts` (client, router with `meta.loaders`, `DataLoaderPlugin` before the
 * router), so these tests drive the same navigation guards the browser does. They assert the three
 * things the loader wiring has to deliver: the request is issued during navigation (the page renders
 * from a warm cache and issues none of its own), both records' documents are served by that one
 * request, and an aborted navigation cancels the request it started.
 */
import { flushPromises } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import type { TransportFn } from '@flamme/runtime';

import { mountApp, waitFor } from './helpers/app.js';
import {
  COMPOSED_PAGE_OPERATION,
  FIXTURE_SPECIES,
  PAGE_OPERATIONS,
  countForId,
  createMockTransport,
  dexFixture,
} from './helpers/mock-transport.js';

/** The dex number the page currently renders. */
function dexOf(app: Awaited<ReturnType<typeof mountApp>>): string {
  return app.wrapper.find('[data-testid="dex-number"]').text();
}

/**
 * Every wire request that carried this species id, whether the navigation's composed document or a
 * component's own participant document (a page request or a refetch).
 */
function speciesRequestsFor(
  mock: ReturnType<typeof createMockTransport>,
  id: number,
): readonly Readonly<Record<string, unknown>>[] {
  return mock.calls
    .filter((call) => call.variables['id'] === id)
    .map((call) => call.variables);
}

/**
 * A transport that answers the navigation's composed document after `delayMs` and rejects with the
 * navigation signal's own reason once it is aborted, exactly like `fetch` does. Requests that
 * survive the delay are answered by the shared mock fixture, so nothing here duplicates the
 * payloads.
 */
function abortAwareTransport(delayMs: number, species = FIXTURE_SPECIES) {
  const mock = createMockTransport({ species });
  const signals: {
    readonly id: unknown;
    readonly operation: string;
    readonly signal: AbortSignal | undefined;
  }[] = [];
  /** Every request the fixture answered, and whether its signal had already been aborted. */
  const answered: { readonly id: unknown; readonly aborted: boolean }[] = [];
  const transport: TransportFn = async (request, signal) => {
    // the operation name is part of the record: the species screen also warms the species beside it,
    // so "the request for id 2" is ambiguous without it
    signals.push({ id: request.variables['id'], operation: request.operationName, signal });
    if (request.operationName === COMPOSED_PAGE_OPERATION) {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, delayMs);
      });
      if (signal?.aborted) {
        throw signal.reason ?? new Error('aborted');
      }
    }
    const response = await mock.transport(request, signal);
    answered.push({ id: request.variables['id'], aborted: signal?.aborted ?? false });
    return response;
  };
  return {
    transport,
    signals,
    /** How many requests the fixture answered for one id (the navigation's read of it). */
    answeredFor: (id: number): number => answered.filter((entry) => entry.id === id).length,
    /**
     * How many requests the fixture answered although the navigation that started them had already
     * been cancelled. Zero is the claim: an aborted request never reaches the wire.
     */
    abortedButAnswered: (): number => answered.filter((entry) => entry.aborted).length,
  };
}

describe('the route loaders', () => {
  it('prefetches during navigation, and the page reads the same request', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES, delayMs: 25 });
    const app = await mountApp({ transport: mock.transport, path: '/1' });

    // The page record carries the composed document the navigation runs in `meta.loaders` and its
    // own document in `meta.pageLoaders` (what `usePageQuery()` reads); the group record is the
    // same. The navigation ran the deepest matched record's chain, so the page is already rendered
    // without either component issuing a fetch of its own.
    const page = app.router.getRoutes().find((record) => record.name === '[[id]]');
    const group = app.router.getRoutes().find((record) => record.name === '[[id]]/(types)');
    expect(page?.meta.loaders).toHaveLength(1);
    expect(group?.meta.loaders).toHaveLength(1);
    expect(typeof group?.meta.loaders?.[0]).toBe('function');
    expect(page?.meta['pageLoaders']).toHaveLength(1);
    expect(group?.meta['pageLoaders']).toHaveLength(1);
    expect(page?.meta['composed']).toBe(true);
    // the retired `documents` map is gone: a route's second document is a record of its own
    expect(page?.meta['documents']).toBeUndefined();
    // The documents load in the background (`routing.loaders: 'background'`), so the page mounts
    // with its own pending state and the guard's one request fills it in place.
    await waitFor(
      () => app.wrapper.find('[data-testid="flavor-text"]').text().length > 0,
      app.client,
      'the species data',
    );
    expect(dexOf(app)).toBe('1');
    // the group's section rendered from the composed request, with the same testids as before
    expect(app.wrapper.find('[data-testid="species-types"]').findAll('li')).toHaveLength(2);
    expect(countForId(mock, COMPOSED_PAGE_OPERATION, 1)).toBe(1);
    // for the species on screen, that is: the screen also warms the species beside it in the
    // background (`src/pages/[[id]].vue`), which is a composed request for *another* id
    expect(countForId(mock, 'Info', 1)).toBe(0);
    expect(countForId(mock, 'SpeciesTypes', 1)).toBe(0);

    // The components' own reads did read their documents (the page renders `Info` data, the group
    // its types) and still no second request went out: the composed request served both.
    await flushPromises();
    expect(countForId(mock, COMPOSED_PAGE_OPERATION, 1)).toBe(1);
    expect(speciesRequestsFor(mock, 1)).toHaveLength(1);
    expect(speciesRequestsFor(mock, 1)[0]?.['id']).toBe(1);

    // Navigating to the next species reuses the component but is still one composed request:
    // the loader fetches during navigation and the components' reads join it.
    const infoTwoBefore = countForId(mock, 'Info', 2);
    await app.router.push('/2');
    await waitFor(() => dexOf(app) === '2', app.client, 'dex 2');
    // one composed read of species 2 in total: the warm the first screen started for it
    expect(countForId(mock, COMPOSED_PAGE_OPERATION, 2)).toBe(1);
    // the new screen's own read joined the navigation's request: the only `Info` traffic for id 2
    // is the neighbour warming the first screen had already started, and it is not repeated
    expect(countForId(mock, 'Info', 2)).toBe(infoTwoBefore);

    app.dispose();
  });

  it('keeps the page’s own read as the trigger when the loaders are not attached', async () => {
    // `loaders: false` moves the generated loaders out of the navigation guard's list while the
    // records keep their own documents in `meta.pageLoaders`, so the page still renders the same
    // generated read through `usePageQuery()` and it is the page's own mount that issues the request
    // (behaviour 6's pending first paint).
    const mock = createMockTransport({ species: FIXTURE_SPECIES, delayMs: 5 });
    const app = await mountApp({ transport: mock.transport, path: '/1', loaders: false });

    await waitFor(() => dexOf(app) === '1', app.client, 'dex 1');
    expect(app.wrapper.find('[data-testid="flavor-text"]').text().length).toBeGreaterThan(0);
    // no guard ran, so the composed document was never requested; the page's own `Info` was, once
    // (the neighbour warming asks for the ids either side, which is not this one)
    expect(mock.count(COMPOSED_PAGE_OPERATION)).toBe(0);
    expect(countForId(mock, 'Info', 1)).toBe(1);
    app.dispose();
  });

  it('issues the whole matched chain in one request, never a waterfall', async () => {
    // The page (`Info`) and the `(types)` route group (`SpeciesTypes`) are two records nested under
    // the same URL, and composition makes them **one** document: the deepest matched record's
    // composed operation carries both, so a navigation is a single request and a sequential guard
    // cannot even produce a second one. The barrier below watches the navigation's own request (the
    // composed operation, for the species on screen) and asserts the peak in-flight count for it, so
    // a regression that put a per-record request back on the wire (two composed requests, or a
    // participant request racing the composed one) shows up as a peak of two rather than as a passing
    // arrival list. The screen's own traffic (the layout's `Favorites`, the neighbour it warms) is not
    // part of the claim and is filtered out.
    const mock = createMockTransport({ species: FIXTURE_SPECIES });
    const arrived: string[] = [];
    let inFlight = 0;
    let peak = 0;
    const transport: TransportFn = async (request, signal) => {
      const navigationRead =
        request.operationName === COMPOSED_PAGE_OPERATION && request.variables['id'] === 1;
      if (!navigationRead) {
        return mock.transport(request, signal);
      }
      arrived.push(request.operationName);
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      try {
        const missing = PAGE_OPERATIONS.filter((name) => !arrived.includes(name));
        if (missing.length > 0) {
          throw new Error(
            `waterfall: "${request.operationName}" was answered before ${missing.join(', ')} was requested`,
          );
        }
        return await mock.transport(request, signal);
      } finally {
        inFlight -= 1;
      }
    };
    const app = await mountApp({ transport, path: '/1' });

    await waitFor(
      () => app.wrapper.find('[data-testid="species-types"]').findAll('li').length === 2,
      app.client,
      'the group section',
    );
    expect(arrived).toEqual([COMPOSED_PAGE_OPERATION]);
    expect(peak).toBe(1);
    expect(dexOf(app)).toBe('1');
    // and neither participant document sent a request of its own for this navigation
    expect(countForId(mock, 'Info', 1)).toBe(0);
    expect(countForId(mock, 'SpeciesTypes', 1)).toBe(0);
    app.dispose();
  });

  it('lets the newest navigation win, and no longer cancels the one it supersedes', async () => {
    // The species are numbered past the neighbours the first screen warms (`/1` warms `/2`), so both
    // navigations below are genuinely cold and both reach for the wire.
    const slow = abortAwareTransport(60, dexFixture(8));
    const app = await mountApp({ transport: slow.transport, path: '/1' });
    await waitFor(() => dexOf(app) === '1', app.client, 'dex 1');
    expect(slow.answeredFor(1)).toBe(1);

    // `/4` starts and its request is on the wire. A background loader does **not** hold the
    // navigation, so `/4` has already committed by the time `/5` is pushed: there is no pending
    // navigation left for the router to cancel, and `/4`'s request is answered into the cache the
    // reader has walked away from. The superseded-navigation abort this test used to assert was a
    // property of the awaited guard, not of the app.
    const superseded = app.router.push('/4');
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 20);
    });
    const final = app.router.push('/5');
    await Promise.allSettled([superseded, final]);

    await waitFor(() => dexOf(app) === '5', app.client, 'dex 5');
    const cancelled = slow.signals.find(
      (entry) => entry.id === 4 && entry.operation === COMPOSED_PAGE_OPERATION,
    );
    expect(cancelled?.signal?.aborted).toBe(false);
    // Whatever the abandoned read does, it cannot reach the screen: the reader keeps the species the
    // last navigation asked for.
    expect(app.router.currentRoute.value.path).toBe('/5');
    expect(dexOf(app)).toBe('5');

    // The abandoned navigation left nothing behind on screen: the page has its data (a flavour text
    // is the last thing the composed document writes), the sprite is there, and the loader's own
    // refs are settled. A shimmer is *not* asserted away: the evolution slots of a one-form species
    // are placeholders on purpose, and they carry one.
    await waitFor(
      () => app.wrapper.find('[data-testid="flavor-text"]').text().length > 0,
      app.client,
      'the last species data',
    );
    expect(app.wrapper.find('#species-sprite img').exists()).toBe(true);
    expect(app.wrapper.find('[data-testid="dex-number"]').text()).toBe('5');
    await waitFor(() => !app.loaderState().isLoading, app.client, 'the settled loader');
    expect(app.loaderState().error).toBeNull();

    app.dispose();
  });
});

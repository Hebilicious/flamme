/**
 * REQ-4.1: the route's loaders, through the app's own wiring: the composed document of the deepest
 * matched record, which is the species page's `Info` (the species' types included, through the
 * `SpeciesTypes` fragment it spreads) in one request.
 *
 * `mountApp` mirrors `main.ts` (client, router with `meta.loaders`, `DataLoaderPlugin` before the
 * router), so these tests drive the same navigation guards the browser does. They assert the three
 * things the loader wiring has to deliver: the request is issued during navigation (the page renders
 * from a warm cache and issues none of its own), the page's document is served by that one request,
 * and an aborted navigation cancels the request it started.
 */
import { flushPromises } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import type { TransportFn } from '@flamme-graphql/runtime';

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

    const page = app.router.getRoutes().find((record) => record.name === '[[id]]');
    expect(page?.meta.loaders).toHaveLength(1);
    expect(page?.meta['pageLoaders']).toHaveLength(1);
    expect(page?.meta['composed']).toBe(true);
    expect(page?.meta['documents']).toBeUndefined();
    await waitFor(
      () => app.wrapper.find('[data-testid="flavor-text"]').text().length > 0,
      app.client,
      'the species data',
    );
    expect(dexOf(app)).toBe('1');
    expect(app.wrapper.find('[data-testid="species-types"]').findAll('li')).toHaveLength(2);
    expect(countForId(mock, COMPOSED_PAGE_OPERATION, 1)).toBe(1);
    expect(countForId(mock, 'Info', 1)).toBe(0);

    await flushPromises();
    expect(countForId(mock, COMPOSED_PAGE_OPERATION, 1)).toBe(1);
    expect(speciesRequestsFor(mock, 1)).toHaveLength(1);
    expect(speciesRequestsFor(mock, 1)[0]?.['id']).toBe(1);

    const infoTwoBefore = countForId(mock, 'Info', 2);
    await app.router.push('/2');
    await waitFor(() => dexOf(app) === '2', app.client, 'dex 2');
    expect(countForId(mock, COMPOSED_PAGE_OPERATION, 2)).toBe(1);
    expect(countForId(mock, 'Info', 2)).toBe(infoTwoBefore);

    app.dispose();
  });

  it('keeps the page’s own read as the trigger when the loaders are not attached', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES, delayMs: 5 });
    const app = await mountApp({ transport: mock.transport, path: '/1', loaders: false });

    await waitFor(() => dexOf(app) === '1', app.client, 'dex 1');
    expect(app.wrapper.find('[data-testid="flavor-text"]').text().length).toBeGreaterThan(0);
    expect(mock.count(COMPOSED_PAGE_OPERATION)).toBe(0);
    expect(countForId(mock, 'Info', 1)).toBe(1);
    app.dispose();
  });

  it('issues the whole matched chain in one request, never a waterfall', async () => {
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
      'the chips row',
    );
    expect(arrived).toEqual([COMPOSED_PAGE_OPERATION]);
    expect(peak).toBe(1);
    expect(dexOf(app)).toBe('1');
    expect(countForId(mock, 'Info', 1)).toBe(0);
    app.dispose();
  });

  it('lets the newest navigation win, and no longer cancels the one it supersedes', async () => {
    const slow = abortAwareTransport(60, dexFixture(8));
    const app = await mountApp({ transport: slow.transport, path: '/1' });
    await waitFor(() => dexOf(app) === '1', app.client, 'dex 1');
    expect(slow.answeredFor(1)).toBe(1);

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
    expect(app.router.currentRoute.value.path).toBe('/5');
    expect(dexOf(app)).toBe('5');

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

/**
 * REQ-4.1: the route's `Info` loader, through the app's own wiring.
 *
 * `mountApp` mirrors `main.ts` (client, router with `meta.loaders`, `DataLoaderPlugin` before the
 * router), so these tests drive the same navigation guards the browser does. They assert the three
 * things the loader wiring has to deliver: the request is issued during navigation (the page renders
 * from a warm cache and issues none of its own), the page's read shares that one request, and an
 * aborted navigation cancels the request it started.
 */
import { flushPromises } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import type { TransportFn } from '@flamme/runtime';

import { mountApp, waitFor } from './helpers/app.js';
import { FIXTURE_SPECIES, PAGE_OPERATIONS, createMockTransport } from './helpers/mock-transport.js';

/** The dex number the page currently renders. */
function dexOf(app: Awaited<ReturnType<typeof mountApp>>): string {
  return app.wrapper.find('[data-testid="dex-number"]').text();
}

/** Every wire request the mock transport recorded for `Info` with this species id. */
function infoRequestsFor(
  mock: ReturnType<typeof createMockTransport>,
  id: number,
): readonly Readonly<Record<string, unknown>>[] {
  return mock.calls
    .filter((call) => call.operationName === 'Info' && call.variables['id'] === id)
    .map((call) => call.variables);
}

/**
 * A transport that answers `Info` after `delayMs` and rejects with the navigation signal's own
 * reason once it is aborted, exactly like `fetch` does. Requests that survive the delay are answered
 * by the shared mock fixture, so nothing here duplicates the payloads.
 */
function abortAwareTransport(delayMs: number) {
  const mock = createMockTransport({ species: FIXTURE_SPECIES });
  const signals: { readonly id: unknown; readonly signal: AbortSignal | undefined }[] = [];
  const transport: TransportFn = async (request, signal) => {
    signals.push({ id: request.variables['id'], signal });
    if (request.operationName === 'Info') {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, delayMs);
      });
      if (signal?.aborted) {
        throw signal.reason ?? new Error('aborted');
      }
    }
    return mock.transport(request, signal);
  };
  return {
    transport,
    signals,
    /** How many requests reached the fixture, i.e. were not aborted. */
    answered: (): number => mock.count('Info'),
  };
}

describe('the route Info loader', () => {
  it('prefetches during navigation, and the page reads the same request', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES, delayMs: 25 });
    const app = await mountApp({ transport: mock.transport, path: '/1' });

    // The page record is what carries the generated loaders — one per declared document — and it
    // awaited the requests: the page is already rendered when the navigation resolves, without the
    // component issuing its own fetch.
    const page = app.router.getRoutes().find((record) => record.name === '[[id]]');
    expect(page?.meta.loaders).toHaveLength(PAGE_OPERATIONS.length);
    expect(typeof page?.meta.loaders?.[0]).toBe('function');
    // the named document is addressable by its handle, and its loader is the same instance the
    // guard ran (one request per document, never two)
    const documents: unknown = page?.meta['documents'];
    expect(documents).toMatchObject({ types: page?.meta.loaders?.[1] });
    expect(dexOf(app)).toBe('1');
    expect(app.wrapper.find('[data-testid="flavor-text"]').text().length).toBeGreaterThan(0);
    expect(mock.count('Info')).toBe(1);

    // The component's `useQuery` did read the document (it renders `Info` data) and still no second
    // request went out: the loader's request is the one that served it.
    await flushPromises();
    expect(mock.count('Info')).toBe(1);
    expect(infoRequestsFor(mock, 1)).toHaveLength(1);

    // Navigating to the next species reuses the component but is still one request per species:
    // the loader fetches during navigation and the component's read joins it.
    await app.router.push('/2');
    expect(dexOf(app)).toBe('2');
    expect(infoRequestsFor(mock, 2)).toHaveLength(1);
    expect(mock.count('Info')).toBe(2);

    app.dispose();
  });

  it('keeps the page’s own read as the trigger when the loaders are not attached', async () => {
    // `loaders: false` moves the generated loaders out of the navigation guard's list while the
    // records keep them, so the page still renders the same generated read through `usePageQuery()`
    // and it is the page's own mount that issues the request (behaviour 6's pending first paint).
    const mock = createMockTransport({ species: FIXTURE_SPECIES, delayMs: 5 });
    const app = await mountApp({ transport: mock.transport, path: '/1', loaders: false });

    await waitFor(() => dexOf(app) === '1', app.client, 'dex 1');
    expect(app.wrapper.find('[data-testid="flavor-text"]').text().length).toBeGreaterThan(0);
    expect(mock.count('Info')).toBe(1);
    app.dispose();
  });

  it('cancels the request of a navigation that is superseded', async () => {
    const slow = abortAwareTransport(60);
    const app = await mountApp({ transport: slow.transport, path: '/1' });
    expect(dexOf(app)).toBe('1');
    expect(slow.answered()).toBe(1);

    // `/2` starts and its loader request is in flight; `/3` supersedes it, which aborts the pending
    // navigation's controller and with it the request.
    const superseded = app.router.push('/2');
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 20);
    });
    const final = app.router.push('/3');
    await Promise.allSettled([superseded, final]);

    await waitFor(() => dexOf(app) === '3', app.client, 'dex 3');
    const cancelled = slow.signals.find((entry) => entry.id === 2);
    expect(cancelled?.signal?.aborted).toBe(true);
    // Only species 1 and 3 were answered; the aborted request never reached the fixture.
    expect(slow.answered()).toBe(2);

    // The cancelled navigation left nothing behind: no shimmer, no page stuck in a loading state,
    // and the loader's own refs are settled.
    expect(app.wrapper.find('[data-testid="shimmer"]').exists()).toBe(false);
    expect(app.wrapper.find('[data-testid="dex-number"]').text()).toBe('3');
    expect(app.loaderState().isLoading).toBe(false);
    expect(app.loaderState().error).toBeNull();

    app.dispose();
  });
});

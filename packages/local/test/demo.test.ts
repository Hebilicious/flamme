/**
 * The acceptance fixture: the Pokédex's shape, migrated to local-first, end to end.
 *
 * Every step uses the real thing: `createClient`, the generated route table through
 * `setGeneratedRoutes` + `createFlammeRouter`, `usePageQuery()` with no argument, `useQuery` for the
 * favourites bar, the local-first store with a memory adapter, and a transport that can be taken
 * offline. The test walks the four acceptance behaviours in order: a warm cache paints with no
 * request, an offline favourite is visible and queued, a reload restores the queue and the local
 * write, and reconnecting replays the queue and drains it.
 */
import { describe, expect, it } from 'vitest';

import { createDemoApp, type DemoApp } from './fixture/app.js';
import { favoritesArtifact } from './fixture/documents.js';
import { createDemoTransport } from './fixture/transport.js';
import { recordingAdapter, tick } from './helpers.js';

/** The operations the demo transport was asked for, by name. */
function operations(app: DemoApp): string[] {
  return app.transport.calls.map((call) => call.operationName);
}

describe('the local-first Pokédex', () => {
  it('paints from the cache with no request once the snapshot is warm', async () => {
    const adapter = recordingAdapter();
    const first = await createDemoApp({ adapter });
    await first.goto('/1');
    expect(first.probe.species?.species?.name).toBe('Bulbasaur');
    expect(operations(first).toSorted()).toEqual(['Favorites', 'Info']);
    await first.local.persist();
    first.unmount();

    // a second page load: the cache is warm, so the route's loader and the bar are both hits
    const warmTransport = createDemoTransport();
    const second = await createDemoApp({ adapter, transport: warmTransport, restoreFirst: true });
    await second.goto('/1');
    await tick();

    expect(second.probe.renders).toBeGreaterThan(0);
    expect(second.probe.species?.species?.name).toBe('Bulbasaur');
    expect(operations(second)).toEqual([]);
    second.unmount();
  });

  it('shows an offline favourite immediately, queues it, and restores it after a reload', async () => {
    const adapter = recordingAdapter();
    const transport = createDemoTransport();
    const app = await createDemoApp({ adapter, transport, restoreFirst: true });
    await app.goto('/1');
    await tick();
    expect(app.probe.favorite).toBe(false);
    expect(app.probe.favorites?.favorites).toEqual([]);

    transport.online = false;
    const outcome = await app.probe.toggle?.();
    await tick();

    expect(outcome).toMatchObject({ status: 'queued' });
    // visible immediately: the star and the favourites bar both moved
    expect(app.probe.favorite).toBe(true);
    expect(app.probe.favorites?.favorites.length).toBe(1);
    // queued durably and reported
    expect(app.local.status.pending).toBe(1);
    expect(app.local.queue[0]?.artifact.name).toBe('ToggleFavorite');
    expect(operations(app).toSorted()).toEqual(['Favorites', 'Info']);
    expect(adapter.read('flamme.local.v1')).toContain('ToggleFavorite');
    await app.local.persist();
    app.unmount();

    // a reload while the mutation is still queued and the host is still offline: the queue and the
    // local write both come back, and nothing is sent (the transport is offline before hydration)
    const reloadedTransport = createDemoTransport();
    reloadedTransport.online = false;
    const reloaded = await createDemoApp({
      adapter,
      transport: reloadedTransport,
      restoreFirst: true,
    });
    await reloaded.goto('/1');
    await tick();

    // the snapshot answered both reads, so the reload paints the queued favourite with no request
    expect(reloaded.local.status.pending).toBe(1);
    expect(reloaded.probe.favorite).toBe(true);
    expect(reloaded.probe.favorites?.favorites.length).toBe(1);
    expect(operations(reloaded)).toEqual([]);

    // reconnecting replays in order, drains the queue, and the server's state agrees
    reloadedTransport.online = true;
    await reloaded.local.flush();
    await tick();

    // the only request of the whole reload is the queued mutation, replayed in order
    expect(operations(reloaded)).toEqual(['ToggleFavorite']);
    expect(reloaded.transport.calls[0]?.variables).toEqual({ id: 1 });
    expect(reloaded.local.status.pending).toBe(0);
    expect(reloaded.local.status.error).toBeNull();
    expect(reloaded.local.status.lastSyncedAt).not.toBeNull();
    expect(reloaded.local.queue).toEqual([]);
    expect(reloaded.transport.server.favorite).toBe(true);
    expect(reloaded.probe.favorite).toBe(true);
    reloaded.unmount();
  });

  it('replays a persisted queue on the next load without the app touching the store', async () => {
    const adapter = recordingAdapter();
    const transport = createDemoTransport();
    const app = await createDemoApp({ adapter, transport, restoreFirst: true });
    await app.goto('/1');
    transport.online = false;
    await app.probe.toggle?.();
    await app.local.persist();
    app.unmount();

    // the next page load is online again: hydration itself drives the replay
    const nextTransport = createDemoTransport();
    const next = await createDemoApp({ adapter, transport: nextTransport, restoreFirst: true });
    await next.goto('/1');
    await tick();

    expect(operations(next)).toContain('ToggleFavorite');
    expect(next.probe.favorite).toBe(true);
    expect(next.local.status.pending).toBe(0);
    expect(next.local.status.lastSyncedAt).not.toBeNull();
    next.unmount();
  });

  /**
   * The regression that the Pokédex integration found and this suite had missed.
   *
   * The three tests above only ever read the favourites list **while the entry was still queued**
   * (its membership came from the optimistic layer) or asserted the `favorite` scalar after a
   * confirmation. A confirmation that wrote the response's record fields but not its `@list`
   * operations therefore passed here and failed in `apps/pokedex`, where the bar lost the entry the
   * moment the queued toggle was confirmed: the layer holding the membership was dropped, and the
   * base layer had never been told about it.
   */
  it('keeps the confirmed list membership once the queue drains', async () => {
    const adapter = recordingAdapter();
    const transport = createDemoTransport();
    const app = await createDemoApp({ adapter, transport, restoreFirst: true });
    await app.goto('/1');
    await tick();
    expect(app.probe.favorites?.favorites).toEqual([]);

    // online: the delivery happens inside `mutate()`, so the optimistic layer is already dropped by
    // the time the call returns, and only the confirmed base layer can answer the list read
    const outcome = await app.probe.toggle?.();
    await tick();

    expect(outcome).toMatchObject({ status: 'confirmed' });
    expect(app.local.status.pending).toBe(0);
    const list = app.client.readQuery(favoritesArtifact(), {}).data?.favorites;
    expect(Array.isArray(list) ? list.map((entry) => entry.id) : []).toEqual([1]);
    // the bar renders from the same list, with no request and no queued entry left to lean on
    expect(app.probe.favorites?.favorites.map((entry) => entry.id)).toEqual([1]);
    expect(operations(app)).toEqual(['Favorites', 'Info', 'ToggleFavorite']);
    app.unmount();
  });
});

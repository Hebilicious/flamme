// @vitest-environment jsdom
import { createApp } from 'vue';
import { createMemoryHistory } from 'vue-router';
import { describe, expect, it } from 'vitest';

import { createMockClient, requestLog } from '@flamme-graphql/runtime/testing';

import { createFlammeRouter } from '../src/auto.js';
import type { FlammeRoute } from '../src/define.js';
import { DataLoaderPlugin, prefetch, prefetchFragment, queryLoader } from '../src/loader.js';
import { prefetchRoute } from '../src/prefetch-route.js';
import { nameOnlyArtifact, speciesInfoArtifact, speciesPayload } from './fixture.js';

describe('router causal tagging', () => {
  it('tags route-load, route-prefetch, and deduped warm-to-navigation joins', async () => {
    const mock = createMockClient({ keys: { Species: ['id'] }, unmatched: 'park' });
    const log = requestLog(mock);
    const SpeciesRouteQuery = speciesInfoArtifact();
    const SpeciesNameFragment = nameOnlyArtifact();

    let onClaim: (() => void) | undefined;
    const loader = queryLoader({
      client: mock.client,
      artifact: SpeciesRouteQuery,
      variables: (route) => ({ id: Number(route.params['id']) }),
      claim: () => {
        onClaim?.();
        return true;
      },
    });
    const routes: readonly FlammeRoute[] = [
      {
        name: 'home',
        path: '/',
        meta: { flamme: 'page' },
        component: { render: () => null },
        params: [],
        loaders: [],
      },
      {
        name: 'species',
        path: '/species/:id',
        meta: { flamme: 'page' },
        component: { render: () => null },
        params: ['id'],
        loaders: [{ load: () => loader }],
        composedChain: ['Species'],
      },
    ];

    const { router, dataLoader } = await createFlammeRouter({
      client: mock.client,
      routes,
      history: createMemoryHistory(),
    });
    const app = createApp({ render: () => null });
    app.use(DataLoaderPlugin, dataLoader());
    app.use(router);
    await router.push('/');
    await router.isReady();

    const ROUTE_SECRET = 'router-query-secret-xyz';
    mock.respond(SpeciesRouteQuery, { data: speciesPayload(25, 'Pikachu') });
    await router.push(`/species/25?token=${ROUTE_SECRET}`);
    expect(log.entries).toHaveLength(1);
    expect(log.entries[0]?.cause).toEqual({ reason: 'route-load', detail: '/species/:id' });
    expect(log.entries[0]?.outcome).toBe('network');
    expect(JSON.stringify(log.entries)).not.toContain(ROUTE_SECRET);

    const claimed = new Promise<void>((resolve) => {
      onClaim = resolve;
    });
    const warmPromise = prefetchRoute(mock.client, router, `/species/7?token=${ROUTE_SECRET}`);
    const navPromise = router.push(`/species/7?token=${ROUTE_SECRET}`);
    await claimed;
    await Promise.resolve();
    mock.respond(SpeciesRouteQuery, { data: speciesPayload(7, 'Squirtle') });
    await Promise.all([warmPromise, navPromise]);

    const warmLeader = log.entries.find(
      (entry) => entry.cause.reason === 'route-prefetch' && entry.cause.detail === '/species/:id',
    );
    const navJoiner = log.entries.find(
      (entry) => entry.cause.reason === 'route-load' && entry.outcome === 'deduped',
    );
    expect(warmLeader?.causes.map((cause) => cause.reason)).toEqual([
      'route-prefetch',
      'route-load',
    ]);
    expect(navJoiner?.after).toBe(warmLeader?.correlationId);
    expect(JSON.stringify(log.entries)).not.toContain(ROUTE_SECRET);

    mock.respond(SpeciesRouteQuery, { data: speciesPayload(4, 'Charmander') });
    await prefetch(mock.client, SpeciesRouteQuery, { id: 4 });
    expect(log.entries.at(-1)?.cause).toEqual({
      reason: 'route-prefetch',
      detail: 'SpeciesInfo',
    });

    mock.respond(SpeciesRouteQuery, { data: speciesPayload(1, 'Bulbasaur') });
    await prefetchFragment(
      mock.client,
      SpeciesNameFragment,
      { parent: 'Species:1', variables: {} },
      { parent: SpeciesRouteQuery, variables: { id: 1 } },
    );
    expect(log.entries.at(-1)?.cause).toEqual({
      reason: 'route-prefetch',
      detail: 'NameOnly',
    });

    log.stop();
    mock.dispose();
  });
});

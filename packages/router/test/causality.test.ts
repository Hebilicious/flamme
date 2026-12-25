// @vitest-environment jsdom
import { createApp } from 'vue';
import { createMemoryHistory } from 'vue-router';
import { describe, expect, it } from 'vitest';

import type { Artifact } from '@flamme-graphql/runtime';
import { createMockClient, requestLog } from '@flamme-graphql/runtime/testing';

import { createFlammeRouter } from '../src/auto.js';
import type { FlammeRoute } from '../src/define.js';
import { DataLoaderPlugin, prefetch, prefetchFragment, queryLoader } from '../src/loader.js';
import { prefetchRoute } from '../src/prefetch-route.js';

const SpeciesRouteQuery: Artifact<
  'query',
  { readonly species: { readonly id: number; readonly name: string } | null },
  { readonly id: number }
> = {
  name: 'SpeciesRoute',
  kind: 'query',
  hash: 'species-route-causality-hash',
  raw: 'query SpeciesRoute($id: Int!) { species(id: $id) { id name } }',
  rootType: 'Query',
  stripVariables: [],
  pluginData: {},
  input: { fields: { id: 'Int!' }, types: {}, defaults: { id: 1 }, runtimeScalars: {} },
  selection: {
    fields: {
      species: {
        type: 'Species',
        modifiers: 'Species',
        keyRaw: 'species(id: $id)',
        visible: true,
        selection: {
          fields: {
            __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
            id: { type: 'ID', modifiers: 'Int!', keyRaw: 'id', visible: true },
            name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
          },
        },
      },
    },
  },
};

const SpeciesNameFragment: Artifact<'fragment', { readonly name: string }> = {
  name: 'SpeciesName',
  kind: 'fragment',
  hash: 'species-name-causality-hash',
  raw: 'fragment SpeciesName on Species { name }',
  rootType: 'Species',
  stripVariables: [],
  pluginData: {},
  selection: {
    fields: {
      __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
      name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
    },
  },
};

describe('router causal tagging', () => {
  it('tags route-load, route-prefetch, and deduped warm-to-navigation joins', async () => {
    const mock = createMockClient({ keys: { Species: ['id'] }, unmatched: 'park' });
    const log = requestLog(mock);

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
    mock.respond(SpeciesRouteQuery, {
      data: { species: { __typename: 'Species', id: 25, name: 'Pikachu' } },
    });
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
    mock.respond(SpeciesRouteQuery, {
      data: { species: { __typename: 'Species', id: 7, name: 'Squirtle' } },
    });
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

    mock.respond(SpeciesRouteQuery, {
      data: { species: { __typename: 'Species', id: 4, name: 'Charmander' } },
    });
    await prefetch(mock.client, SpeciesRouteQuery, { id: 4 });
    expect(log.entries.at(-1)?.cause).toEqual({
      reason: 'route-prefetch',
      detail: 'SpeciesRoute',
    });

    mock.respond(SpeciesRouteQuery, {
      data: { species: { __typename: 'Species', id: 1, name: 'Bulbasaur' } },
    });
    await prefetchFragment(
      mock.client,
      SpeciesNameFragment,
      { parent: 'Species:1', variables: {} },
      { parent: SpeciesRouteQuery, variables: { id: 1 } },
    );
    expect(log.entries.at(-1)?.cause).toEqual({
      reason: 'route-prefetch',
      detail: 'SpeciesName',
    });

    log.stop();
    mock.dispose();
  });
});

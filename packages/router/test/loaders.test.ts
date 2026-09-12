/**
 * `createRouteLoaders`: the client is bound once, and the loaders, prefetches and fragment
 * prefetches that come out of the factory take no client argument (REQ-2).
 *
 * The factory is exercised against the real client so the assertions are about the wiring, not about
 * a stub: every call below reaches the same transport the client was built with.
 */
import { createClient, type TransportFn, type TransportRequest } from '@flamme/runtime';
import { describe, expect, it } from 'vitest';
import type { RouteLocationNormalizedLoaded } from 'vue-router';

import { createRouteLoaders } from '../src/loaders.js';
import {
  helloArtifact,
  helloPayload,
  nameOnlyArtifact,
  speciesInfoArtifact,
  speciesPayload,
  speciesRecord,
} from './fixture.js';
import { createDeferredTransport, flush } from './transport.js';

/**
 * A resolved-route stand-in: the loader's variables getter only reads `params`, and building a real
 * routed location for it would test vue-router rather than the factory.
 */
function routeWith(params: Readonly<Record<string, string>>): RouteLocationNormalizedLoaded {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a `{ params }` stand-in is all the getter under test reads
  return { params } as unknown as RouteLocationNormalizedLoaded;
}

/** The predicate the factory tests hand the loader and read back off its definition. */
function idPresent(route: RouteLocationNormalizedLoaded): boolean {
  return route.params['id'] !== undefined;
}

/** The client and the requests it made, for the factory tests. */
function countingClient(): {
  readonly client: ReturnType<typeof createClient>;
  readonly requests: TransportRequest[];
} {
  const requests: TransportRequest[] = [];
  const fetch: TransportFn = (request) => {
    requests.push(request);
    return Promise.resolve({ data: helloPayload('bound') });
  };
  return { client: createClient({ fetch }), requests };
}

describe('createRouteLoaders', () => {
  it('builds a loader with no client argument and keeps the read’s definition', () => {
    const { client } = countingClient();
    const loaders = createRouteLoaders(client);
    const loader = loaders.query({
      artifact: helloArtifact(),
      variables: (route) => ({ id: Number(route.params['id']) }),
      policy: 'CacheAndNetwork',
      enabled: idPresent,
    });

    expect(loaders.client).toBe(client);
    expect(loader.artifact.name).toBe('Hello');
    expect(loader.policy).toBe('CacheAndNetwork');
    expect(loader.enabled).toBe(idPresent);
    expect(loader.variables(routeWith({ id: '4' }))).toEqual({ id: 4 });
  });

  it('leaves policy and enabled undefined when the definition omits them', () => {
    const loaders = createRouteLoaders(countingClient().client);
    const loader = loaders.query({ artifact: helloArtifact(), variables: { id: 1 } });

    expect(loader.policy).toBeUndefined();
    expect(loader.enabled).toBeUndefined();
    expect(loader.variables(routeWith({}))).toEqual({ id: 1 });
  });

  it('prefetches a query through the bound client', async () => {
    const { client, requests } = countingClient();
    const loaders = createRouteLoaders(client);

    const result = await loaders.prefetch(helloArtifact(), { id: 3 });

    expect(result.data?.message).toBe('bound');
    expect(requests).toHaveLength(1);
    expect(requests[0]?.variables).toEqual({ id: 3 });
  });

  it('prefetches a fragment through the bound client', async () => {
    const transport = createDeferredTransport();
    const client = createClient({ fetch: transport.fetch });
    const loaders = createRouteLoaders(client);

    const warm = loaders.prefetchFragment(
      nameOnlyArtifact(),
      { parent: speciesRecord(8), variables: {} },
      { parent: speciesInfoArtifact(), variables: { id: 8 } },
    );
    await flush();
    expect(transport.requests).toHaveLength(1);

    transport.respond({ data: speciesPayload(8, 'Wartortle') });
    const result = await warm;

    expect(result.data).toEqual({ name: 'Wartortle' });
  });
});

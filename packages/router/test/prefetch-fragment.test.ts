/**
 * `prefetchFragment`: warming one fragment's data for a known parent reference.
 *
 * A fragment has no request of its own, so these tests use the **real** client and a deferred
 * transport to prove the two properties that matter: already-warm data costs no request, and a
 * prefetch that races an identical in-flight read joins it instead of issuing a second one.
 */
import { createClient } from '@flamme/runtime';
import { describe, expect, it } from 'vitest';

import { prefetchFragment } from '../src/loader.js';
import {
  nameOnlyArtifact,
  speciesInfoArtifact,
  speciesPayload,
  speciesRecord,
} from './fixture.js';
import { createDeferredTransport, flush } from './transport.js';

describe('prefetchFragment', () => {
  it('warms the fragment through the parent document and resolves its masked data', async () => {
    const transport = createDeferredTransport();
    const client = createClient({ fetch: transport.fetch });
    const parent = speciesInfoArtifact();
    const fragment = nameOnlyArtifact();
    const reference = { parent: speciesRecord(7), variables: {} };

    const warm = prefetchFragment(client, fragment, reference, {
      parent,
      variables: { id: 7 },
    });
    await flush();

    expect(transport.requests).toHaveLength(1);
    expect(transport.requests[0]?.operationName).toBe('SpeciesInfo');
    expect(transport.requests[0]?.variables).toEqual({ id: 7 });

    transport.respond({ data: speciesPayload(7, 'Squirtle') });
    const result = await warm;

    expect(result.data).toEqual({ name: 'Squirtle' });
    expect(result.partial).toBe(false);
  });

  it('reads an already-warm fragment without issuing a request', async () => {
    const transport = createDeferredTransport();
    const client = createClient({ fetch: transport.fetch });
    const parent = speciesInfoArtifact();
    const fragment = nameOnlyArtifact();

    const first = prefetchFragment(client, fragment, { parent: speciesRecord(4), variables: {} }, {
      parent,
      variables: { id: 4 },
    });
    await flush();
    transport.respond({ data: speciesPayload(4, 'Charmander') });
    await first;
    expect(transport.requests).toHaveLength(1);

    // The same reference, read back for free: the fragment is in the cache.
    const again = await prefetchFragment(client, fragment, { parent: speciesRecord(4), variables: {} }, {
      parent,
      variables: { id: 4 },
    });

    expect(again.data).toEqual({ name: 'Charmander' });
    expect(transport.requests).toHaveLength(1);
  });

  it('deduplicates against an in-flight identical parent read', async () => {
    const transport = createDeferredTransport();
    const client = createClient({ fetch: transport.fetch });
    const parent = speciesInfoArtifact();
    const fragment = nameOnlyArtifact();

    // Something else is already reading the same document with the same variables: a component's
    // `useQuery`, another prefetch, or the route's loader.
    const inFlight = client.query(parent, { variables: { id: 9 } });
    await flush();
    expect(transport.requests).toHaveLength(1);

    const warm = prefetchFragment(client, fragment, { parent: speciesRecord(9), variables: {} }, {
      parent,
      variables: { id: 9 },
    });
    await flush();
    expect(transport.requests).toHaveLength(1);

    transport.respond({ data: speciesPayload(9, 'Blastoise') });
    const [shared, result] = await Promise.all([inFlight, warm]);

    expect(transport.requests).toHaveLength(1);
    expect(shared.data?.species?.name).toBe('Blastoise');
    expect(result.data).toEqual({ name: 'Blastoise' });
  });

  it('joins a concurrent prefetchFragment of the same reference into one request', async () => {
    const transport = createDeferredTransport();
    const client = createClient({ fetch: transport.fetch });
    const parent = speciesInfoArtifact();
    const fragment = nameOnlyArtifact();
    const reference = { parent: speciesRecord(2), variables: {} };

    const first = prefetchFragment(client, fragment, reference, { parent, variables: { id: 2 } });
    const second = prefetchFragment(client, fragment, reference, { parent, variables: { id: 2 } });
    await flush();
    expect(transport.requests).toHaveLength(1);

    transport.respond({ data: speciesPayload(2, 'Ivysaur') });
    const [a, b] = await Promise.all([first, second]);

    expect(transport.requests).toHaveLength(1);
    expect(a.data).toEqual({ name: 'Ivysaur' });
    expect(b.data).toEqual({ name: 'Ivysaur' });
  });

  it('reads nothing and requests nothing for a null reference', async () => {
    const transport = createDeferredTransport();
    const client = createClient({ fetch: transport.fetch });

    const result = await prefetchFragment(client, nameOnlyArtifact(), null, {
      parent: speciesInfoArtifact(),
      variables: { id: 1 },
    });

    expect(result.data).toBeNull();
    expect(transport.requests).toHaveLength(0);
  });

  it('forwards the signal so an aborted hover cancels the parent request', async () => {
    const transport = createDeferredTransport();
    const client = createClient({ fetch: transport.fetch });
    const controller = new AbortController();
    const reason = new Error('hover ended');

    const warm = prefetchFragment(
      client,
      nameOnlyArtifact(),
      { parent: speciesRecord(1), variables: {} },
      { parent: speciesInfoArtifact(), variables: { id: 1 }, signal: controller.signal },
    );
    await flush();
    expect(transport.requests).toHaveLength(1);

    const settled = warm.catch((error: unknown) => error);
    controller.abort(reason);
    expect(await settled).toBe(reason);
  });

  it('rethrows the parent failure when the fragment read stays empty', async () => {
    const transport = createDeferredTransport();
    const client = createClient({ fetch: transport.fetch });

    const warm = prefetchFragment(
      client,
      nameOnlyArtifact(),
      { parent: speciesRecord(3), variables: {} },
      { parent: speciesInfoArtifact(), variables: { id: 3 } },
    );
    await flush();
    transport.respond({ data: null, errors: [{ message: 'No Pokémon found with id 3' }] });

    const error: unknown = await warm.catch((reason: unknown) => reason);
    expect(Array.isArray(error)).toBe(true);
    expect(error).toEqual([{ message: 'No Pokémon found with id 3' }]);
  });

  it('honours the policy of the parent request', async () => {
    const transport = createDeferredTransport();
    const client = createClient({ fetch: transport.fetch });
    const parent = speciesInfoArtifact();

    // `CacheOnly` cannot reach the network: the fragment stays empty and no request is issued.
    const missed = await prefetchFragment(
      client,
      nameOnlyArtifact(),
      { parent: speciesRecord(5), variables: {} },
      { parent, variables: { id: 5 }, policy: 'CacheOnly' },
    );

    expect(missed.data).toBeNull();
    expect(transport.requests).toHaveLength(0);
  });
});

/**
 * Behaviour 8 — mutations: the payload write, `artifact.operations` through the list manager, the
 * optimistic layer and its rollback, and the `fetching`/`errors`/`data` surface (§5.2, §6.2, §7.4).
 */
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  createClient,
  NetworkError,
  type Artifact,
  type Client,
  type DocumentStore,
} from '../../src/index.js';
import {
  createMockTransport,
  flush,
  requestsFor,
  type MockTransport,
} from '../helpers/mockTransport.js';
import {
  KEYS,
  DEFAULT_KEYS,
  favoritesArtifact,
  favoritesPayload,
  toggleFavoriteArtifact,
  toggleFavoriteArtifactWithPath,
  togglePayload,
  unknownListArtifact,
  type FavoritesData,
  type ToggleData,
} from './fixture.js';
import { favoriteIds, settled } from './support.js';

interface Runtime {
  readonly client: Client;
  readonly mock: MockTransport;
}

function subject(): Runtime {
  const mock = createMockTransport();
  const client = createClient({
    fetch: mock.fetch,
    keys: KEYS,
    defaultKeys: DEFAULT_KEYS,
  });
  return { client, mock };
}

/** A `Favorites` store with its cache subscription installed, seeded from the network. */
async function favorites(runtime: Runtime): Promise<DocumentStore<FavoritesData>> {
  runtime.mock.respond('Favorites', () => ({ data: favoritesPayload([1, 2]) }));
  const store = runtime.client.observe<FavoritesData>({
    artifact: favoritesArtifact(),
    variables: {},
  });
  store.subscribe(() => {});
  await store.send({});
  return store;
}

describe('behaviour 8 — mutations', () => {
  it('sends the document, writes the payload and exposes fetching/errors/data', async () => {
    const { client, mock } = subject();
    mock.respond('ToggleFavorite', () => ({ data: togglePayload(3, true) }));
    const store = client.observe<ToggleData>({
      artifact: toggleFavoriteArtifact(),
      variables: { id: 3 },
    });

    expect(store.state.fetching).toBe(false);
    const result = await store.send({ variables: { id: 3 } });

    const requests = requestsFor(mock, 'ToggleFavorite');
    expect(requests).toHaveLength(1);
    expect(requests[0]?.variables).toEqual({ id: 3 });
    expect(result.data?.toggleFavorite?.species?.favorite).toBe(true);
    expect(result.errors).toBeNull();
    expect(result.fetching).toBe(false);
    expect(result.source).toBe('network');
    expect(client.cache.storage.hasRecord('Species:3')).toBe(true);
    expect(client.cache.storage.get('Species:3', 'favorite')).toBe(true);
  });

  it('applies artifact.operations so a favourites list updates with no extra request', async () => {
    const { client, mock } = subject();
    const favoritesStore = await favorites({ client, mock });
    expect(favoriteIds(favoritesStore.state.data)).toEqual([1, 2]);
    const requestsBefore = mock.requests.length;

    mock.respond('ToggleFavorite', () => ({ data: togglePayload(3, true) }));
    const mutation = client.observe<ToggleData>({
      artifact: toggleFavoriteArtifact(),
      variables: { id: 3 },
    });
    await mutation.send({ variables: { id: 3 } });
    client.flushNow();

    expect(client.cache.lists.ids('FavoriteSpecies')).toContain('Species:3');
    expect(favoriteIds(favoritesStore.state.data)).toEqual([1, 2, 3]);
    expect(mock.requests).toHaveLength(requestsBefore + 1);
  });

  it('applies an artifact-level operation along its payload path (insert at the front)', async () => {
    const { client, mock } = subject();
    await favorites({ client, mock });

    mock.respond('ToggleFavorite', () => ({ data: togglePayload(4, true) }));
    const mutation = client.observe<ToggleData>({
      artifact: toggleFavoriteArtifactWithPath(),
      variables: { id: 4 },
    });
    await mutation.send({ variables: { id: 4 } });

    expect(client.cache.lists.ids('FavoriteSpecies')).toEqual([
      'Species:4',
      'Species:1',
      'Species:2',
    ]);
  });

  it('tolerates an operation naming an unregistered list (FLM4003 is a warning, not a failure)', async () => {
    const { client, mock } = subject();
    mock.respond('ToggleUnknown', () => ({ data: togglePayload(5, true) }));
    const mutation = client.observe<ToggleData>({
      artifact: unknownListArtifact(),
      variables: { id: 5 },
    });

    const result = await mutation.send({ variables: { id: 5 } });

    expect(result.errors).toBeNull();
    expect(client.cache.storage.hasRecord('Species:5')).toBe(true);
  });

  it('shows the optimistic layer before the response and rolls it back on error', async () => {
    const { client, mock } = subject();
    const favoritesStore = await favorites({ client, mock });
    client.cache.storage.set(
      'Species:7',
      '__typename',
      'Species',
      client.cache.storage.baseLayer(),
    );
    client.cache.storage.set('Species:7', 'id', 7, client.cache.storage.baseLayer());
    client.cache.storage.set('Species:7', 'name', 'Squirtle', client.cache.storage.baseLayer());
    client.cache.storage.set('Species:7', 'pokedexNumber', 7, client.cache.storage.baseLayer());
    const mutation = client.observe<ToggleData>({
      artifact: toggleFavoriteArtifact(),
      variables: { id: 7 },
    });

    const pending = mutation.send({
      variables: { id: 7 },
      optimistic: { toggleFavorite: { species: { id: 7, favorite: true } } },
    });
    await flush();

    expect(mutation.state.source).toBe('optimistic');
    expect(mutation.state.fetching).toBe(true);
    expect(mutation.state.data?.toggleFavorite?.species?.id).toBe(7);
    expect(client.cache.lists.ids('FavoriteSpecies')).toContain('Species:7');
    expect(favoriteIds(favoritesStore.state.data)).toEqual([1, 2, 7]);

    mock.respond('ToggleFavorite', { fail: 'network' });
    const { error } = await settled(pending, mutation);

    expect(error).toBeInstanceOf(NetworkError);
    expect(mutation.state.errors?.[0]).toBeInstanceOf(NetworkError);
    expect(mutation.state.fetching).toBe(false);
    expect(mutation.state.stale).toBe(true);
    expect(client.cache.lists.ids('FavoriteSpecies')).not.toContain('Species:7');
    expect(favoriteIds(favoritesStore.state.data)).toEqual([1, 2]);
  });

  it('resolves the optimistic layer into the cache on success', async () => {
    const { client, mock } = subject();
    await favorites({ client, mock });
    const mutation = client.observe<ToggleData>({
      artifact: toggleFavoriteArtifact(),
      variables: { id: 8 },
    });

    const pending = mutation.send({
      variables: { id: 8 },
      optimistic: { toggleFavorite: { species: { id: 8, favorite: true } } },
    });
    await flush();
    expect(mutation.state.source).toBe('optimistic');

    mock.respond('ToggleFavorite', { data: togglePayload(8, false) });
    await pending;

    expect(mutation.state.source).toBe('network');
    expect(mutation.state.data?.toggleFavorite?.species?.favorite).toBe(false);
    expect(mutation.state.stale).toBe(false);
    expect(client.cache.lists.ids('FavoriteSpecies')).toContain('Species:8');
  });

  it('mutate is the one-shot form of the same path', async () => {
    const { client, mock } = subject();
    mock.respond('ToggleFavorite', () => ({ data: togglePayload(9, true) }));

    const result = await client.mutate(toggleFavoriteArtifact(), { variables: { id: 9 } });

    expect(result.data?.toggleFavorite?.species?.id).toBe(9);
    expect(requestsFor(mock, 'ToggleFavorite')).toHaveLength(1);
  });

  it('mutate runs zero-variable mutations without options or variables', async () => {
    const { client, mock } = subject();
    const zeroVarMutation: Artifact<
      'mutation',
      { readonly ping: boolean },
      Record<string, never>
    > = {
      name: 'Ping',
      kind: 'mutation',
      hash: 'ping-mutation-hash',
      raw: 'mutation Ping { ping }',
      rootType: 'Mutation',
      selection: {
        fields: {
          ping: { type: 'Boolean', modifiers: 'Boolean!', keyRaw: 'ping', visible: true },
        },
      },
      stripVariables: [],
      pluginData: {},
    };

    mock.respond('Ping', { data: { ping: true } });
    const first = await client.mutate(zeroVarMutation);
    expect(first.data).toEqual({ ping: true });
    expect(requestsFor(mock, 'Ping')[0]?.variables).toEqual({});

    mock.respond('Ping', { data: { ping: false } });
    const second = await client.mutate(zeroVarMutation, { signal: new AbortController().signal });
    expect(second.data).toEqual({ ping: false });
    expect(requestsFor(mock, 'Ping')[1]?.variables).toEqual({});
  });

  it('settles joined one-shot mutations from a single response and releases the layer', async () => {
    const { client, mock } = subject();
    const send = () => client.mutate(toggleFavoriteArtifact(), { variables: { id: 9 } });
    const leader = send();
    const joined = send();
    mock.respond('ToggleFavorite', { data: togglePayload(9, true) });
    const [first, second] = await Promise.all([leader, joined]);
    expect(first.data?.toggleFavorite?.species?.favorite).toBe(true);
    expect(second).toEqual(first);
    expect(requestsFor(mock, 'ToggleFavorite')).toHaveLength(1);
    expect(client.cache.storage.layers).toHaveLength(1);
  });

  it('releases a failed one-shot mutation before the next attempt', async () => {
    const { client, mock } = subject();
    const send = () => client.mutate(toggleFavoriteArtifact(), { variables: { id: 9 } });
    mock.respond('ToggleFavorite', { fail: 'network' });
    await expect(send()).rejects.toBeInstanceOf(NetworkError);
    expect(client.cache.storage.layers).toHaveLength(1);
    mock.respond('ToggleFavorite', { data: togglePayload(9, true) });
    expect((await send()).data?.toggleFavorite?.species?.favorite).toBe(true);
  });

  it('sends a second mutation with identical variables after the first settles', async () => {
    const { client, mock } = subject();
    mock.respond('ToggleFavorite', { data: togglePayload(9, true) });
    mock.respond('ToggleFavorite', { data: togglePayload(9, false) });
    const mutation = toggleFavoriteArtifact();
    await client.mutate(mutation, { variables: { id: 9 } });
    const second = await client.mutate(mutation, { variables: { id: 9 } });
    expect(requestsFor(mock, 'ToggleFavorite')).toHaveLength(2);
    expect(second.data?.toggleFavorite?.species?.favorite).toBe(false);
  });

  it.each(['CacheAndNetwork', 'CacheOnly', 'CacheOrNetwork'] as const)(
    'keeps mutations NetworkOnly by default when client cachePolicy is %s',
    async (cachePolicy) => {
      const mock = createMockTransport();
      const client = createClient({
        fetch: mock.fetch,
        keys: KEYS,
        defaultKeys: DEFAULT_KEYS,
        cachePolicy,
      });

      mock.respond('ToggleFavorite', { data: togglePayload(9, true) });
      const first = await client.mutate(toggleFavoriteArtifact(), { variables: { id: 9 } });
      expect(mock.aborted).toBe(0);
      expect(first.source).toBe('network');
      expect(first.errors).toBeNull();
      expect(first.data?.toggleFavorite?.species?.favorite).toBe(true);

      const controller = new AbortController();
      mock.respond('ToggleFavorite', { data: togglePayload(9, false) });
      const second = await client.mutate(toggleFavoriteArtifact(), {
        variables: { id: 9 },
        signal: controller.signal,
      });
      expect(mock.aborted).toBe(0);
      expect(requestsFor(mock, 'ToggleFavorite')).toHaveLength(2);
      expect(second.source).toBe('network');
      expect(second.errors).toBeNull();
      expect(second.data?.toggleFavorite?.species?.favorite).toBe(false);
    },
  );

  it('mutate threads an AbortSignal to the transport and rolls the layer back', async () => {
    const { client, mock } = subject();
    const controller = new AbortController();

    const pending = client.mutate(toggleFavoriteArtifact(), {
      variables: { id: 3 },
      signal: controller.signal,
      optimistic: { toggleFavorite: { species: { id: 3, favorite: true } } },
    });
    await flush();
    expect(mock.inFlight).toBe(1);
    expect(client.cache.storage.get('Species:3', 'favorite')).toBe(true);

    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });

    expect(mock.aborted).toBe(1);
    expect(client.cache.storage.get('Species:3', 'favorite')).toBeUndefined();
  });

  it('discards an out-of-order failed concurrent optimistic mutation without leaking layers or logging FLM4007', async () => {
    const parked: Array<{
      readonly id: number;
      readonly resolve: (value: { readonly data: Record<string, unknown> }) => void;
      readonly reject: (error: unknown) => void;
    }> = [];
    const client = createClient({
      fetch: (request) =>
        new Promise((resolve, reject) => {
          parked.push({ id: Number(request.variables['id']), resolve, reject });
        }),
      keys: KEYS,
      defaultKeys: DEFAULT_KEYS,
    });
    const warnings: string[] = [];
    const originalWarn = console.warn;
    console.warn = (message: string) => {
      warnings.push(message);
    };

    try {
      const first = client.mutate(toggleFavoriteArtifact(), {
        variables: { id: 1 },
        optimistic: { toggleFavorite: { species: { id: 1, favorite: true } } },
      });
      const second = client.mutate(toggleFavoriteArtifact(), {
        variables: { id: 2 },
        optimistic: { toggleFavorite: { species: { id: 2, favorite: true } } },
      });
      await flush();

      expect(client.cache.storage.layers).toHaveLength(3);
      expect(client.cache.storage.get('Species:1', 'favorite')).toBe(true);
      expect(client.cache.storage.get('Species:2', 'favorite')).toBe(true);

      parked.find((entry) => entry.id === 1)?.reject(new Error('first failed'));
      await expect(first).rejects.toBeInstanceOf(NetworkError);
      await flush();

      expect(client.cache.storage.layers).toHaveLength(2);
      expect(client.cache.storage.get('Species:1', 'favorite')).toBeUndefined();
      expect(client.cache.storage.get('Species:2', 'favorite')).toBe(true);
      expect(warnings.filter((line) => line.includes('FLM4007'))).toEqual([]);

      parked.find((entry) => entry.id === 2)?.resolve({ data: togglePayload(2, true) });
      await second;
      await flush();

      expect(client.cache.storage.layers).toHaveLength(1);
      expect(client.cache.storage.get('Species:1', 'favorite')).toBeUndefined();
      expect(client.cache.storage.get('Species:2', 'favorite')).toBe(true);
    } finally {
      console.warn = originalWarn;
    }
  });

  it('resolves an out-of-order successful concurrent optimistic mutation without throwing LIFO errors', async () => {
    const parked: Array<{
      readonly id: number;
      readonly resolve: (value: { readonly data: Record<string, unknown> }) => void;
      readonly reject: (error: unknown) => void;
    }> = [];
    const client = createClient({
      fetch: (request) =>
        new Promise((resolve, reject) => {
          parked.push({ id: Number(request.variables['id']), resolve, reject });
        }),
      keys: KEYS,
      defaultKeys: DEFAULT_KEYS,
    });

    const first = client.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: { toggleFavorite: { species: { id: 1, favorite: true } } },
    });
    const second = client.mutate(toggleFavoriteArtifact(), {
      variables: { id: 2 },
      optimistic: { toggleFavorite: { species: { id: 2, favorite: true } } },
    });
    await flush();

    expect(client.cache.storage.layers).toHaveLength(3);

    parked.find((entry) => entry.id === 1)?.resolve({ data: togglePayload(1, true) });
    const firstResult = await first;
    await flush();

    expect(firstResult.data?.toggleFavorite?.species?.favorite).toBe(true);
    expect(client.cache.storage.layers).toHaveLength(2);
    expect(client.cache.storage.get('Species:1', 'favorite')).toBe(true);
    expect(client.cache.storage.get('Species:2', 'favorite')).toBe(true);

    parked.find((entry) => entry.id === 2)?.reject(new Error('second failed'));
    await expect(second).rejects.toBeInstanceOf(NetworkError);
    await flush();

    expect(client.cache.storage.layers).toHaveLength(1);
    expect(client.cache.storage.get('Species:1', 'favorite')).toBe(true);
    expect(client.cache.storage.get('Species:2', 'favorite')).toBeUndefined();
  });

  it('preserves confirmed writes when a newer topmost mutation confirms before an older optimistic mutation rejects', async () => {
    const parked: Array<{
      readonly id: number;
      readonly resolve: (value: { readonly data: Record<string, unknown> }) => void;
      readonly reject: (error: unknown) => void;
    }> = [];
    const client = createClient({
      fetch: (request) =>
        new Promise((resolve, reject) => {
          parked.push({ id: Number(request.variables['id']), resolve, reject });
        }),
      keys: KEYS,
      defaultKeys: DEFAULT_KEYS,
    });

    const first = client.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: { toggleFavorite: { species: { id: 1, favorite: true } } },
    });
    const second = client.mutate(toggleFavoriteArtifact(), {
      variables: { id: 2 },
      optimistic: { toggleFavorite: { species: { id: 2, favorite: true } } },
    });
    await flush();

    expect(client.cache.storage.layers).toHaveLength(3);

    parked.find((entry) => entry.id === 2)?.resolve({ data: togglePayload(2, true) });
    await second;
    await flush();

    expect(client.cache.storage.layers).toHaveLength(2);
    expect(client.cache.storage.get('Species:2', 'favorite')).toBe(true);

    parked.find((entry) => entry.id === 1)?.reject(new Error('older failed'));
    await expect(first).rejects.toBeInstanceOf(NetworkError);
    await flush();

    expect(client.cache.storage.layers).toHaveLength(1);
    expect(client.cache.storage.get('Species:1', 'favorite')).toBeUndefined();
    expect(client.cache.storage.get('Species:2', 'favorite')).toBe(true);
  });

  it('preserves confirmed writes and never leaks layers across arbitrary concurrent optimistic settlement orders', async () => {
    const settlementPlanArb = fc
      .shuffledSubarray([1, 2, 3], { minLength: 2, maxLength: 3 })
      .chain((ids) =>
        fc.tuple(
          fc.constant(ids),
          fc.shuffledSubarray(ids, { minLength: ids.length, maxLength: ids.length }),
          fc.array(fc.boolean(), { minLength: ids.length, maxLength: ids.length }),
        ),
      );

    await fc.assert(
      fc.asyncProperty(settlementPlanArb, async ([startOrder, settleOrder, outcomes]) => {
        const parked = new Map<
          number,
          {
            readonly resolve: (value: { readonly data: Record<string, unknown> }) => void;
            readonly reject: (error: unknown) => void;
          }
        >();
        const client = createClient({
          fetch: (request) =>
            new Promise((resolve, reject) => {
              parked.set(Number(request.variables['id']), { resolve, reject });
            }),
          keys: KEYS,
          defaultKeys: DEFAULT_KEYS,
        });

        const promises = new Map<number, Promise<unknown>>();
        for (const id of startOrder) {
          promises.set(
            id,
            client.mutate(toggleFavoriteArtifact(), {
              variables: { id },
              optimistic: { toggleFavorite: { species: { id, favorite: true } } },
            }),
          );
        }
        await flush();
        expect(client.cache.storage.layers).toHaveLength(1 + startOrder.length);

        const confirmed = new Set<number>();
        const rejected = new Set<number>();
        const settledOutcomes: boolean[] = [];
        const settleNext = async (index: number): Promise<void> => {
          if (index >= settleOrder.length) {
            return;
          }
          const id = settleOrder[index]!;
          const ok = outcomes[index]!;
          const entry = parked.get(id)!;
          const promise = promises.get(id)!;
          if (ok) {
            entry.resolve({ data: togglePayload(id, true) });
            await promise;
            confirmed.add(id);
            settledOutcomes.push(true);
          } else {
            entry.reject(new Error(`failed-${id}`));
            const caught = await promise.then(
              () => null,
              (error: unknown) => error,
            );
            settledOutcomes.push(caught instanceof NetworkError);
            rejected.add(id);
          }
          await flush();
          expect(client.cache.storage.layers).toHaveLength(1 + (settleOrder.length - index - 1));
          await settleNext(index + 1);
        };
        await settleNext(0);
        expect(settledOutcomes.every(Boolean)).toBe(true);

        expect(client.cache.storage.layers).toHaveLength(1);
        for (const id of confirmed) {
          expect(client.cache.storage.get(`Species:${id}`, 'favorite')).toBe(true);
        }
        for (const id of rejected) {
          expect(client.cache.storage.get(`Species:${id}`, 'favorite')).toBeUndefined();
        }
        client.dispose();
      }),
      { numRuns: 30, seed: 20261231 },
    );
  });
});

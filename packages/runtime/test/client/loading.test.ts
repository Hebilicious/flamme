/**
 * Behaviour 9 — `@loading` frames reach the store while a query is in flight and disappear when the
 * data lands (§7.1, §7.2, §8.7).
 */
import { describe, expect, it } from 'vitest';

import { createClient, isLoaded, isPending, Pending } from '../../src/index.js';
import { createMockTransport, flush } from '../helpers/mockTransport.js';
import {
  KEYS,
  DEFAULT_KEYS,
  INFO_VARIABLES,
  ROOT,
  infoArtifact,
  infoArtifactWithoutLoading,
  infoPayload,
  infoSelection,
  type InfoData,
} from './fixture.js';

function client() {
  const mock = createMockTransport();
  return {
    mock,
    client: createClient({ fetch: mock.fetch, keys: KEYS, defaultKeys: DEFAULT_KEYS }),
  };
}

describe('behaviour 9 — @loading frames', () => {
  it('produces a cascading frame with count placeholders while the first query is in flight', async () => {
    const { client: runtime, mock } = client();
    const store = runtime.observe<InfoData>({
      artifact: infoArtifact(),
      variables: INFO_VARIABLES,
    });
    store.subscribe(() => {});

    const pending = store.send({ variables: INFO_VARIABLES });
    await flush();

    const data = store.state.data;
    expect(store.state.fetching).toBe(true);
    expect(store.state.partial).toBe(false);
    expect(isPending(data?.species)).toBe(true);
    expect(isPending(data?.species?.moves)).toBe(true);
    expect(isPending(data?.species?.moves?.pageInfo)).toBe(true);
    const edges = data?.species?.moves?.edges;
    expect(Array.isArray(edges)).toBe(true);
    expect(edges).toHaveLength(3);
    for (const entry of edges ?? []) {
      expect(entry).toBeInstanceOf(Pending);
    }
    expect(isLoaded(data?.species)).toBe(false);

    mock.respond('Info', () => ({ data: infoPayload() }));
    await pending;

    expect(store.state.fetching).toBe(false);
    expect(isPending(store.state.data?.species)).toBe(false);
    expect(isLoaded(store.state.data?.species)).toBe(true);
    expect(store.state.data?.species?.name).toBe('Bulbasaur');
    expect(store.state.data?.species?.moves?.edges).toHaveLength(1);
  });

  it('uses the stored value for a field outside the loading subtree', async () => {
    const { client: runtime, mock } = client();
    const store = runtime.observe<InfoData>({
      artifact: infoArtifact(),
      variables: INFO_VARIABLES,
    });
    store.subscribe(() => {});
    const pending = store.send({ variables: INFO_VARIABLES });
    await flush();
    expect(isPending(store.state.data?.species?.favorite)).toBe(true);
    mock.respond('Info', () => ({ data: infoPayload({ favorite: true }) }));
    await pending;
    expect(store.state.data?.species?.favorite).toBe(true);
  });

  it('never shows a frame for an artifact without @loading', async () => {
    const { client: runtime, mock } = client();
    const store = runtime.observe<InfoData>({
      artifact: infoArtifactWithoutLoading(),
      variables: INFO_VARIABLES,
    });
    store.subscribe(() => {});

    const pending = store.send({ variables: INFO_VARIABLES });
    await flush();

    expect(store.state.data).toBeNull();
    expect(store.state.partial).toBe(true);

    mock.respond('Info', () => ({ data: infoPayload() }));
    await pending;
    expect(store.state.data?.species?.name).toBe('Bulbasaur');
  });

  it('fills only the missing @loading fields once the parent composite resolves (continue, §7.1)', async () => {
    const { client: runtime } = client();
    const store = runtime.observe<InfoData>({
      artifact: infoArtifact(),
      variables: INFO_VARIABLES,
    });
    store.subscribe(() => {});
    await flush();

    runtime.cache.write({
      selection: infoSelection,
      parent: ROOT,
      data: {
        species: {
          __typename: 'Species',
          id: 1,
          name: 'Bulbasaur',
          pokedexNumber: 1,
          favorite: false,
          sprites: { __typename: 'SpeciesSprites', front: 'front-1.png', back: 'back-1.png' },
        },
      },
      variables: INFO_VARIABLES,
    });
    runtime.flushNow();

    expect(store.state.data?.species?.name).toBe('Bulbasaur');
    expect(isPending(store.state.data?.species)).toBe(false);
    expect(isLoaded(store.state.data?.species)).toBe(true);
    expect(isPending(store.state.data?.species?.moves)).toBe(true);
    expect(store.state.data?.species?.moves?.edges).toHaveLength(3);

    runtime.cache.write({
      selection: infoSelection,
      parent: ROOT,
      data: { species: infoPayload().species },
      variables: INFO_VARIABLES,
    });
    runtime.flushNow();
    expect(isPending(store.state.data?.species?.moves)).toBe(false);
    expect(store.state.data?.species?.moves?.edges).toHaveLength(1);
  });

  it('keeps the previous data visible instead of framing over it', async () => {
    const { client: runtime, mock } = client();
    const store = runtime.observe<InfoData>({
      artifact: infoArtifact(),
      variables: INFO_VARIABLES,
    });
    store.subscribe(() => {});
    mock.respond('Info', { data: infoPayload() });
    await store.send({ variables: INFO_VARIABLES });

    const refetch = store.send({ variables: INFO_VARIABLES, policy: 'NetworkOnly' });
    await flush();
    expect(store.state.fetching).toBe(true);
    expect(isPending(store.state.data?.species)).toBe(false);
    expect(store.state.data?.species?.name).toBe('Bulbasaur');

    mock.respond('Info', { data: infoPayload({ moveName: 'again' }) });
    await refetch;
    expect(store.state.fetching).toBe(false);
  });
});

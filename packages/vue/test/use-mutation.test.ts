/**
 * Behaviour 6: `useMutation` (§8.5).
 *
 * `mutate` runs the client's optimistic layer, `fetching` is true for exactly the request's lifetime,
 * `errors` and `data` carry the outcome, and a failure rolls the layer back so the cache snapshot
 * returns to what it was before the optimistic write.
 */
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import { createFlamme } from '../src/index.js';
import { createClient, type SubscriptionSelection } from '@flamme-graphql/runtime';

import { Info, ToggleFavorite, registerFragments, speciesPayload } from './fakes/artifacts.js';
import { FakeClient, asClient } from './fakes/fake-client.js';
import FavoriteButton from './fixtures/FavoriteButton.vue';

/** The masked species record the optimistic write and the rollback both touch. */
const speciesSelection: SubscriptionSelection = {
  fields: {
    __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
    id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
    favorite: { type: 'Boolean', modifiers: 'Boolean!', keyRaw: 'favorite', visible: true },
  },
};

function favoriteOf(client: FakeClient): unknown {
  return client.readMasked<{ favorite?: unknown }>(speciesSelection, 'Species:1')?.favorite ?? null;
}

describe('useMutation', () => {
  it('exposes the handle and flips the optimistic value before the response lands', async () => {
    const client = new FakeClient();
    registerFragments(client.cache);
    client.writeArtifact(Info, { species: speciesPayload() }, { id: 1 });
    const plugin = createFlamme({ client: asClient(client) }).plugin;
    const wrapper = mount(FavoriteButton, { global: { plugins: [plugin] } });
    const handle = wrapper.vm.handle;

    expect(typeof handle.mutate).toBe('function');
    expect(handle.pending.value).toBe(false);
    expect(handle.fetching.value).toBe(false);
    expect(handle.errors.value).toBeNull();
    expect(handle.data.value).toBeNull();
    expect(favoriteOf(client)).toBe(false);

    const pending = handle.mutate({
      variables: { id: 1 },
      optimistic: { toggleFavorite: { id: 1, favorite: true } },
    });

    expect(handle.fetching.value).toBe(true);
    expect(handle.pending.value).toBe(true);
    expect(favoriteOf(client)).toBe(true);
    await flushPromises();
    expect(wrapper.get('[data-testid="favorite"]').attributes('data-pending')).toBe('true');

    client.resolveNext({
      data: { toggleFavorite: { __typename: 'Species', id: 1, favorite: true } },
    });
    const data = await pending;

    expect(data).toEqual({ toggleFavorite: { id: 1, favorite: true } });
    expect(handle.fetching.value).toBe(false);
    expect(handle.errors.value).toBeNull();
    expect(handle.data.value?.toggleFavorite.favorite).toBe(true);
    expect(favoriteOf(client)).toBe(true);
    expect(client.sentRequests).toHaveLength(1);
    expect(client.sentRequests[0]?.request.operationName).toBe('ToggleFavorite');
    wrapper.unmount();
  });

  it('rolls the optimistic write back when the transport fails', async () => {
    const client = new FakeClient();
    registerFragments(client.cache);
    client.writeArtifact(Info, { species: speciesPayload() }, { id: 1 });
    const plugin = createFlamme({ client: asClient(client) }).plugin;
    const wrapper = mount(FavoriteButton, { global: { plugins: [plugin] } });
    const handle = wrapper.vm.handle;

    const pending = handle.mutate({
      variables: { id: 1 },
      optimistic: { toggleFavorite: { id: 1, favorite: true } },
    });
    expect(favoriteOf(client)).toBe(true);

    client.rejectNext(new Error('network down'));

    await expect(pending).rejects.toThrow('network down');
    expect(handle.fetching.value).toBe(false);
    expect(handle.data.value).toBeNull();
    expect(favoriteOf(client)).toBe(false);
    wrapper.unmount();
  });

  it('rolls back and preserves structured GraphQL errors consistently with client.mutate', async () => {
    const client = new FakeClient();
    registerFragments(client.cache);
    client.writeArtifact(Info, { species: speciesPayload() }, { id: 1 });
    const plugin = createFlamme({ client: asClient(client) }).plugin;
    const wrapper = mount(FavoriteButton, { global: { plugins: [plugin] } });
    const handle = wrapper.vm.handle;

    const structuredErrors = [
      {
        message: 'No Pokémon found with id 1',
        path: ['toggleFavorite'],
        locations: [{ line: 2, column: 3 }],
        extensions: { code: 'NOT_FOUND', id: 1 },
      },
      {
        message: 'Secondary detail',
        extensions: { code: 'EXTRA' },
      },
    ] as const;

    const pending = handle.mutate({
      variables: { id: 1 },
      optimistic: { toggleFavorite: { id: 1, favorite: true } },
    });
    client.resolveNext({ data: null, errors: structuredErrors });

    await expect(pending).rejects.toEqual(structuredErrors);
    expect(handle.fetching.value).toBe(false);
    expect(handle.errors.value).toEqual(structuredErrors);
    expect(favoriteOf(client)).toBe(false);
    wrapper.unmount();
  });

  it('captures and rethrows structured GraphQL errors from a real client.mutate rejection', async () => {
    const structuredErrors = [
      {
        message: 'Forbidden',
        path: ['toggleFavorite'],
        locations: [{ line: 1, column: 12 }],
        extensions: { code: 'FORBIDDEN' },
      },
    ] as const;
    const client = createClient({
      fetch: async () => ({ data: null, errors: structuredErrors }),
      keys: { Species: ['id'] },
    });
    const plugin = createFlamme({ client }).plugin;
    const wrapper = mount(FavoriteButton, { global: { plugins: [plugin] } });
    const handle = wrapper.vm.handle;

    await expect(handle.mutate({ variables: { id: 1 } })).rejects.toEqual(structuredErrors);
    expect(handle.errors.value).toEqual(structuredErrors);
    expect(handle.fetching.value).toBe(false);
    wrapper.unmount();
  });

  it('resolves null instead of rejecting when throwOnError is false', async () => {
    const client = new FakeClient();
    registerFragments(client.cache);
    client.writeArtifact(Info, { species: speciesPayload() }, { id: 1 });
    const plugin = createFlamme({ client: asClient(client) }).plugin;
    const wrapper = mount(FavoriteButton, { global: { plugins: [plugin] } });
    const handle = wrapper.vm.handle;

    const pending = handle.mutate({
      variables: { id: 1 },
      optimistic: { toggleFavorite: { id: 1, favorite: true } },
      throwOnError: false,
    });
    client.resolveNext({ data: null, errors: [{ message: 'No Pokémon found with id 1' }] });

    await expect(pending).resolves.toBeNull();
    expect(handle.errors.value?.[0]?.message).toBe('No Pokémon found with id 1');
    expect(favoriteOf(client)).toBe(false);
    expect(handle.fetching.value).toBe(false);
    wrapper.unmount();
  });

  it('passes the artifact and variables the handle was built for', async () => {
    const client = new FakeClient();
    registerFragments(client.cache);
    const plugin = createFlamme({ client: asClient(client) }).plugin;
    const wrapper = mount(FavoriteButton, { global: { plugins: [plugin] } });
    const handle = wrapper.vm.handle;

    const pending = handle.mutate({ variables: { id: 7 } });
    expect(client.sentRequests[0]?.request.artifact).toBe(ToggleFavorite);
    expect(client.sentRequests[0]?.request.variables).toEqual({ id: 7 });
    client.resolveNext({
      data: { toggleFavorite: { __typename: 'Species', id: 7, favorite: true } },
    });
    await pending;
    expect(handle.data.value?.toggleFavorite.id).toBe(7);
    wrapper.unmount();
  });
});

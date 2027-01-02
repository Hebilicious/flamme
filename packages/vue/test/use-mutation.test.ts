/**
 * Behaviour 6: `useMutation` (§8.5).
 *
 * `mutate` runs the client's optimistic layer, `fetching` is true for exactly the request's lifetime,
 * `errors` and `data` carry the outcome, and a failure rolls the layer back so the cache snapshot
 * returns to what it was before the optimistic write.
 */
import { defineComponent, h } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import { createFlamme, useMutation } from '../src/index.js';
import {
  GraphQLHttpError,
  HttpError,
  NetworkError,
  createClient,
  type Artifact,
  type SubscriptionSelection,
  type TransportRequest,
  type TransportResponse,
} from '@flamme-graphql/runtime';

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

  it('populates errors.value on network and HTTP rejections for both throwOnError: false and true, and clears stale errors on a new call', async () => {
    let mode: 'ok' | 'network' | 'http' | 'graphql-http' | 'hold' = 'ok';
    let releaseHeld: ((response: TransportResponse) => void) | undefined;
    const client = createClient({
      fetch: () => {
        if (mode === 'ok') {
          return Promise.resolve({
            data: { toggleFavorite: { __typename: 'Species', id: 1, favorite: true } },
          });
        }
        if (mode === 'network') {
          return Promise.reject(new NetworkError('connection refused'));
        }
        if (mode === 'http') {
          return Promise.reject(
            new HttpError('HTTP 503 Service Unavailable', 503, 'upstream down'),
          );
        }
        if (mode === 'graphql-http') {
          return Promise.reject(new GraphQLHttpError('Malformed JSON', 200, 'not json'));
        }
        return new Promise<TransportResponse>((resolve) => {
          releaseHeld = resolve;
        });
      },
      keys: { Species: ['id'] },
    });
    const plugin = createFlamme({ client }).plugin;
    const wrapper = mount(FavoriteButton, { global: { plugins: [plugin] } });
    const handle = wrapper.vm.handle;

    expect(await handle.mutate({ variables: { id: 1 } })).toEqual({
      toggleFavorite: { id: 1, favorite: true },
    });
    expect(handle.data.value).toEqual({ toggleFavorite: { id: 1, favorite: true } });

    mode = 'network';
    const suppressed = await handle.mutate({ variables: { id: 1 }, throwOnError: false });
    expect(suppressed).toBeNull();
    expect(handle.data.value).toBeNull();
    expect(handle.errors.value).toHaveLength(1);
    const networkFailure = handle.errors.value?.[0];
    expect(networkFailure).toBeInstanceOf(NetworkError);
    expect(networkFailure).toMatchObject({
      name: 'NetworkError',
      code: 'FLM3001',
      message: expect.stringContaining('connection refused'),
    });
    expect(handle.fetching.value).toBe(false);

    mode = 'http';
    const httpOutcome = await handle.mutateOutcome({ variables: { id: 1 }, throwOnError: false });
    expect(httpOutcome.status).toBe('failed');
    const httpErrors = httpOutcome.status === 'failed' ? httpOutcome.errors : [];
    expect(httpErrors).toHaveLength(1);
    expect(httpErrors[0]).toBeInstanceOf(HttpError);
    expect(httpErrors[0]).toMatchObject({
      name: 'HttpError',
      code: 'FLM3002',
      status: 503,
      body: 'upstream down',
    });
    expect(handle.errors.value?.[0]).toBeInstanceOf(HttpError);

    mode = 'graphql-http';
    const gqlHttpOutcome = await handle.mutateOutcome({
      variables: { id: 1 },
      throwOnError: false,
    });
    expect(gqlHttpOutcome.status).toBe('failed');
    const gqlHttpErrors = gqlHttpOutcome.status === 'failed' ? gqlHttpOutcome.errors : [];
    expect(gqlHttpErrors[0]).toBeInstanceOf(GraphQLHttpError);
    expect(gqlHttpErrors[0]).toMatchObject({
      name: 'GraphQLHttpError',
      code: 'FLM3003',
      status: 200,
      body: 'not json',
    });

    mode = 'http';
    await expect(handle.mutate({ variables: { id: 1 }, throwOnError: true })).rejects.toThrow(
      /503/,
    );
    expect(handle.errors.value?.[0]).toBeInstanceOf(HttpError);
    expect(handle.errors.value?.[0]).toMatchObject({
      name: 'HttpError',
      code: 'FLM3002',
      status: 503,
    });
    expect(handle.fetching.value).toBe(false);

    mode = 'hold';
    const nextCall = handle.mutate({ variables: { id: 1 } });
    expect(handle.errors.value).toBeNull();
    expect(handle.fetching.value).toBe(true);
    await flushPromises();
    expect(releaseHeld).toBeDefined();

    releaseHeld!({
      data: { toggleFavorite: { __typename: 'Species', id: 1, favorite: true } },
    });
    const confirmed = await nextCall;
    expect(confirmed).toEqual({ toggleFavorite: { id: 1, favorite: true } });
    expect(handle.errors.value).toBeNull();
    expect(handle.fetching.value).toBe(false);
    wrapper.unmount();
  });

  it('supports zero-argument mutate() and mutateOutcome() on variable-free mutations', async () => {
    const PingMutation: Artifact<'mutation', { readonly ping: boolean }, Record<string, never>> = {
      name: 'PingMutation',
      kind: 'mutation',
      hash: 'ping-mutation-hash',
      raw: 'mutation PingMutation { ping }',
      rootType: 'Mutation',
      selection: {
        fields: {
          ping: { type: 'Boolean', modifiers: 'Boolean!', keyRaw: 'ping', visible: true },
        },
      },
      stripVariables: [],
      pluginData: {},
    };
    const seenVariables: unknown[] = [];
    const client = createClient({
      fetch: async (request) => {
        seenVariables.push(request.variables);
        return { data: { ping: true } };
      },
    });
    const plugin = createFlamme({ client }).plugin;
    let handle!: ReturnType<typeof useMutation<typeof PingMutation>>;
    const Host = defineComponent({
      setup() {
        handle = useMutation(PingMutation);
        return () => h('div');
      },
    });
    const wrapper = mount(Host, { global: { plugins: [plugin] } });

    expect(await handle.mutate()).toEqual({ ping: true });
    expect(await handle.mutateOutcome()).toEqual({ status: 'confirmed', data: { ping: true } });
    expect(seenVariables).toEqual([{}, {}]);
    wrapper.unmount();
  });

  it('forwards and merges hook-level and call-level context and headers into TransportRequest', async () => {
    const seen: TransportRequest[] = [];
    const client = createClient({
      fetch: async (request) => {
        seen.push(request);
        return {
          data: { toggleFavorite: { __typename: 'Species', id: 1, favorite: true } },
        };
      },
      keys: { Species: ['id'] },
    });
    const plugin = createFlamme({ client }).plugin;
    let handle!: ReturnType<typeof useMutation<typeof ToggleFavorite>>;
    const Host = defineComponent({
      setup() {
        handle = useMutation(ToggleFavorite, {
          context: { trace: 'hook', source: 'default' },
          headers: { Authorization: 'Bearer hook', 'X-Scope': 'base' },
        });
        return () => h('div');
      },
    });
    const wrapper = mount(Host, { global: { plugins: [plugin] } });

    await handle.mutate({ variables: { id: 1 } });
    await handle.mutate({
      variables: { id: 1 },
      context: { source: 'call', attempt: 2 },
      headers: { authorization: 'Bearer call', 'X-Request-Id': 'req-2' },
    });

    expect(seen).toHaveLength(2);
    expect(seen[0]?.context).toEqual({ trace: 'hook', source: 'default' });
    expect(seen[0]?.headers).toEqual({ Authorization: 'Bearer hook', 'X-Scope': 'base' });
    expect(seen[1]?.context).toEqual({ trace: 'hook', source: 'call', attempt: 2 });
    expect(seen[1]?.headers).toEqual({
      'X-Scope': 'base',
      authorization: 'Bearer call',
      'X-Request-Id': 'req-2',
    });
    wrapper.unmount();
  });

  it('enforces latest-call-wins so an older settling remote mutation cannot overwrite a newer call data or errors', async () => {
    const resolvers = new Map<
      number,
      {
        readonly resolve: (value: TransportResponse) => void;
        readonly reject: (reason: unknown) => void;
      }
    >();
    const arrived = new Map<number, () => void>();
    const waitForRequest = (id: number): Promise<void> =>
      resolvers.has(id)
        ? Promise.resolve()
        : new Promise<void>((done) => {
            arrived.set(id, done);
          });
    const client = createClient({
      fetch: (request) =>
        new Promise<TransportResponse>((resolve, reject) => {
          const id = Number(request.variables['id']);
          resolvers.set(id, { resolve, reject });
          arrived.get(id)?.();
        }),
      keys: { Species: ['id'] },
    });
    const plugin = createFlamme({ client }).plugin;
    const wrapper = mount(FavoriteButton, { global: { plugins: [plugin] } });
    const handle = wrapper.vm.handle;

    const first = handle.mutateOutcome({ variables: { id: 1 }, throwOnError: false });
    const second = handle.mutateOutcome({ variables: { id: 2 }, throwOnError: false });
    expect(handle.fetching.value).toBe(true);
    await Promise.all([waitForRequest(1), waitForRequest(2)]);

    resolvers.get(2)!.resolve({
      data: { toggleFavorite: { __typename: 'Species', id: 2, favorite: true } },
    });
    const secondOutcome = await second;
    expect(secondOutcome).toEqual({
      status: 'confirmed',
      data: { toggleFavorite: { id: 2, favorite: true } },
    });
    expect(handle.data.value).toEqual({ toggleFavorite: { id: 2, favorite: true } });
    expect(handle.errors.value).toBeNull();
    expect(handle.fetching.value).toBe(true);

    resolvers.get(1)!.reject(new Error('stale failure'));
    const firstOutcome = await first;
    expect(firstOutcome.status).toBe('failed');
    expect(handle.data.value).toEqual({ toggleFavorite: { id: 2, favorite: true } });
    expect(handle.errors.value).toBeNull();
    expect(handle.fetching.value).toBe(false);

    const third = handle.mutateOutcome({ variables: { id: 3 }, throwOnError: false });
    const fourth = handle.mutateOutcome({ variables: { id: 4 }, throwOnError: false });
    await Promise.all([waitForRequest(3), waitForRequest(4)]);
    resolvers.get(4)!.resolve({ data: null, errors: [{ message: 'newer error' }] });
    await fourth;
    expect(handle.errors.value).toEqual([{ message: 'newer error' }]);
    expect(handle.data.value).toBeNull();

    resolvers.get(3)!.resolve({
      data: { toggleFavorite: { __typename: 'Species', id: 3, favorite: false } },
    });
    const thirdOutcome = await third;
    expect(thirdOutcome).toEqual({
      status: 'confirmed',
      data: { toggleFavorite: { id: 3, favorite: false } },
    });
    expect(handle.errors.value).toEqual([{ message: 'newer error' }]);
    expect(handle.data.value).toBeNull();
    expect(handle.fetching.value).toBe(false);
    wrapper.unmount();
  });
});

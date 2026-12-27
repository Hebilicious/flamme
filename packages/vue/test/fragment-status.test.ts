// @vitest-environment jsdom
/**
 * `useFragment` pending/errors surviving settlement, recovery coordination, rebinding, and
 * `useQuery` `keepPreviousData` / `clearData` boundaries (FLM-162).
 */
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { defineComponent, h, nextTick, ref } from 'vue';
import type { Artifact, FragmentRef } from '@flamme-graphql/runtime';

import { createFlamme, useFragment, useQuery } from '../src/index.js';
import { waitFor } from './helpers.js';

interface BioKey {
  readonly ' $fragments': { readonly UserBio: FragmentRef };
}

interface BioData {
  readonly bio: string | null;
}

interface UserPageData {
  readonly user: ({ readonly id: string; readonly name: string } & BioKey) | null;
}

const TYPENAME = { type: 'String', modifiers: 'String!', keyRaw: '__typename' } as const;
const ID = { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true } as const;
const NAME = { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true } as const;
const BIO = { type: 'String', modifiers: 'String', keyRaw: 'bio', visible: true } as const;

const BIO_REFETCH_TARGET = {
  field: 'node',
  argName: 'id',
  argType: 'ID!',
  keyField: 'id',
  targetType: 'User',
  inlineFragment: true,
} as const;

const BioRefetch: Artifact<'query'> = {
  name: 'UserBio_Refetch_Query',
  kind: 'query',
  hash: 'bio-refetch',
  raw: 'query UserBio_Refetch_Query($id: ID!) { node(id: $id) { ... on User { id bio } } }',
  rootType: 'Query',
  stripVariables: [],
  pluginData: {},
  refetchTarget: BIO_REFETCH_TARGET,
  selection: {
    fields: {
      node: {
        type: 'Node',
        modifiers: 'Node',
        keyRaw: 'node(id: $id)',
        visible: true,
        abstractFields: {
          User: { fields: { __typename: TYPENAME, id: ID, bio: BIO } },
        },
      },
    },
  },
};

const UserBio: Artifact<'fragment', BioData, unknown, BioKey> = {
  name: 'UserBio',
  kind: 'fragment',
  hash: 'user-bio',
  raw: 'fragment UserBio on User { bio }',
  rootType: 'User',
  stripVariables: [],
  pluginData: {},
  refetchArtifact: BioRefetch,
  refetchTarget: BIO_REFETCH_TARGET,
  selection: {
    fields: { __typename: TYPENAME, bio: BIO },
  },
};

const UserPage: Artifact<'query', UserPageData, { readonly id: string }> = {
  name: 'UserPage',
  kind: 'query',
  hash: 'user-page',
  raw: 'query UserPage($id: ID!) { user(id: $id) { id name ...UserBio } }',
  rootType: 'Query',
  stripVariables: [],
  pluginData: {},
  selection: {
    fields: {
      user: {
        type: 'User',
        modifiers: 'User',
        keyRaw: 'user(id: $id)',
        nullable: true,
        visible: true,
        selection: {
          fields: {
            __typename: TYPENAME,
            id: ID,
            name: NAME,
            bio: { ...BIO, visible: false },
          },
          fragments: { UserBio: { arguments: {} } },
        },
      },
    },
  },
};

describe('useFragment pending, errors, and recovery coordination (FLM-162)', () => {
  it('coordinates with an in-flight parent query without duplicate recovery fetches and exposes errors even when mounted after settlement', async () => {
    const operations: string[] = [];
    let releaseQuery!: () => void;
    const flamme = createFlamme({
      fetchMissing: true,
      fetch: async (request) => {
        operations.push(request.operationName);
        if (request.operationName === 'UserPage') {
          await new Promise<void>((resolve) => {
            releaseQuery = resolve;
          });
          return {
            data: { user: { __typename: 'User', id: '1', name: 'Ash', bio: null } },
            errors: [{ message: 'Bio failed', path: ['user', 'bio'] }],
          };
        }
        return { data: null, errors: [{ message: 'Unexpected duplicate recovery' }] };
      },
    });

    flamme.client.cache.write({
      selection: {
        fields: {
          user: {
            type: 'User',
            modifiers: 'User',
            keyRaw: 'user(id: $id)',
            visible: true,
            selection: { fields: { __typename: TYPENAME, id: ID, name: NAME } },
          },
        },
      },
      data: { user: { __typename: 'User', id: '1', name: 'Ash' } },
      variables: { id: '1' },
    });

    const Child = defineComponent({
      props: { user: { type: Object as () => BioKey, required: true } },
      setup(props) {
        const frag = useFragment(() => props.user, UserBio);
        return () =>
          h(
            'p',
            {
              'data-pending': String(frag.pending.value),
              'data-error': frag.errors.value?.[0]?.message ?? '',
            },
            frag.data.value?.bio ?? 'empty',
          );
      },
    });

    const showLateChild = ref(false);
    const Parent = defineComponent({
      setup() {
        const query = useQuery(UserPage, () => ({ id: '1' }));
        return () =>
          h('div', [
            query.data.value?.user ? h(Child, { user: query.data.value.user }) : null,
            showLateChild.value && query.data.value?.user
              ? h('section', [h(Child, { user: query.data.value.user })])
              : null,
          ]);
      },
    });

    const wrapper = mount(Parent, { global: { plugins: [flamme.plugin] } });
    await waitFor(
      () => operations.length === 1 && wrapper.find('p').attributes('data-pending') === 'true',
    );
    expect(operations).toEqual(['UserPage']);
    expect(wrapper.get('p').attributes('data-pending')).toBe('true');

    releaseQuery();
    await waitFor(
      () =>
        wrapper.find('p').attributes('data-pending') === 'false' &&
        wrapper.find('p').attributes('data-error') === 'Bio failed',
    );
    expect(operations).toEqual(['UserPage']);
    expect(wrapper.get('p').attributes('data-pending')).toBe('false');
    expect(wrapper.get('p').attributes('data-error')).toBe('Bio failed');

    showLateChild.value = true;
    await nextTick();
    expect(wrapper.get('section p').attributes('data-error')).toBe('Bio failed');

    wrapper.unmount();
    flamme.dispose();
  });

  it('surfaces fetchMissing recovery errors on useFragment().errors and drops previous record state on rebinding', async () => {
    const flamme = createFlamme({
      fetchMissing: true,
      fetch: async () => {
        throw new Error('Recovery offline');
      },
    });
    const base = flamme.client.cache.storage.baseLayer();
    flamme.client.cache.storage.set('User:1', '__typename', 'User', base);
    flamme.client.cache.storage.set('User:1', 'id', '1', base);
    flamme.client.cache.storage.set('User:2', '__typename', 'User', base);
    flamme.client.cache.storage.set('User:2', 'id', '2', base);
    flamme.client.cache.storage.set('User:2', 'bio', 'Misty bio', base);

    const target = ref<BioKey>({
      ' $fragments': { UserBio: { parent: 'User:1', variables: {} } },
    });

    const Host = defineComponent({
      setup() {
        const frag = useFragment(() => target.value, UserBio, { fetchMissing: true });
        return { frag };
      },
      render() {
        return h('div');
      },
    });

    const wrapper = mount(Host, { global: { plugins: [flamme.plugin] } });
    await waitFor(() => wrapper.vm.frag.errors.value !== null);
    expect(wrapper.vm.frag.data.value).toBeNull();
    expect(wrapper.vm.frag.errors.value?.[0]?.message).toContain('Recovery offline');

    target.value = {
      ' $fragments': { UserBio: { parent: 'User:2', variables: {} } },
    };
    await nextTick();

    expect(wrapper.vm.frag.data.value).toEqual({ bio: 'Misty bio' });
    expect(wrapper.vm.frag.errors.value).toBeNull();

    wrapper.unmount();
    flamme.dispose();
  });

  it('surfaces GraphQL errors from fetchMissing recovery and allows recovery while unrelated optimistic layers are open', async () => {
    const calls: string[] = [];
    const flamme = createFlamme({
      fetchMissing: true,
      fetch: async (request) => {
        calls.push(request.operationName);
        if (request.variables['id'] === '1') {
          return {
            data: { node: { __typename: 'User', id: '1', bio: null } },
            errors: [{ message: 'Bio forbidden', path: ['node', 'bio'] }],
          };
        }
        if (request.variables['id'] === '4') {
          return {
            data: { node: { __typename: 'User', id: '4', bio: 'Recovered with field overlay' } },
          };
        }
        return {
          data: { node: { __typename: 'User', id: '2', bio: 'Recovered despite unrelated layer' } },
        };
      },
    });
    const base = flamme.client.cache.storage.baseLayer();
    flamme.client.cache.storage.set('User:1', '__typename', 'User', base);
    flamme.client.cache.storage.set('User:1', 'id', '1', base);
    flamme.client.cache.storage.set('User:2', '__typename', 'User', base);
    flamme.client.cache.storage.set('User:2', 'id', '2', base);
    flamme.client.cache.storage.set('User:4', '__typename', 'User', base);
    flamme.client.cache.storage.set('User:4', 'id', '4', base);

    const unrelatedLayer = flamme.client.cache.createLayer(true);
    flamme.client.cache.storage.set('User:99', '__typename', 'User', unrelatedLayer);
    flamme.client.cache.storage.set('User:99', 'id', '99', unrelatedLayer);
    flamme.client.cache.storage.set('User:4', 'name', 'Optimistic', unrelatedLayer);

    const target = ref<BioKey>({
      ' $fragments': { UserBio: { parent: 'User:2', variables: {} } },
    });

    const Host = defineComponent({
      setup() {
        const frag = useFragment(() => target.value, UserBio, { fetchMissing: true });
        return { frag };
      },
      render() {
        return h('div');
      },
    });

    const wrapper = mount(Host, { global: { plugins: [flamme.plugin] } });
    await waitFor(() => wrapper.vm.frag.data.value?.bio === 'Recovered despite unrelated layer');
    expect(wrapper.vm.frag.errors.value).toBeNull();

    target.value = {
      ' $fragments': { UserBio: { parent: 'User:4', variables: {} } },
    };
    await waitFor(() => wrapper.vm.frag.data.value?.bio === 'Recovered with field overlay');
    expect(wrapper.vm.frag.errors.value).toBeNull();

    target.value = {
      ' $fragments': { UserBio: { parent: 'User:1', variables: {} } },
    };
    await waitFor(() => wrapper.vm.frag.errors.value !== null);
    expect(wrapper.vm.frag.errors.value?.[0]?.message).toBe('Bio forbidden');
    expect(wrapper.vm.frag.data.value).toEqual({ bio: null });

    const ownLayer = flamme.client.cache.createLayer(true);
    flamme.client.cache.storage.set('User:3', '__typename', 'User', ownLayer);
    flamme.client.cache.storage.set('User:3', 'id', '3', ownLayer);
    const callsBeforeOwn = calls.length;
    target.value = {
      ' $fragments': { UserBio: { parent: 'User:3', variables: {} } },
    };
    await nextTick();
    await Promise.resolve();
    expect(calls.length).toBe(callsBeforeOwn);

    flamme.client.cache.storage.set('User:5', '__typename', 'User', base);
    flamme.client.cache.storage.set('User:5', 'id', '5', base);
    ownLayer.deleted.add('User:5');
    target.value = {
      ' $fragments': { UserBio: { parent: 'User:5', variables: {} } },
    };
    await nextTick();
    await Promise.resolve();
    expect(calls.length).toBe(callsBeforeOwn);

    flamme.client.cache.clearLayer(ownLayer, { resolve: false });
    flamme.client.cache.clearLayer(unrelatedLayer, { resolve: false });
    wrapper.unmount();
    flamme.dispose();
  });

  it('releases keepPreviousData once new variables settle and clears immediately on clearData()', async () => {
    let call = 0;
    let releaseSecond: (() => void) | undefined;
    const flamme = createFlamme({
      fetch: async (request) => {
        call += 1;
        if (call === 1) {
          return {
            data: { user: { __typename: 'User', id: '1', name: 'Ash', bio: 'Kanto' } },
          };
        }
        await new Promise<void>((resolve) => {
          releaseSecond = resolve;
        });
        return { data: null, errors: [{ message: `Missing ${String(request.variables['id'])}` }] };
      },
    });
    const id = ref('1');
    const Host = defineComponent({
      setup() {
        const query = useQuery(UserPage, () => ({ id: id.value }));
        return { query };
      },
      render() {
        return h('div');
      },
    });

    const wrapper = mount(Host, { global: { plugins: [flamme.plugin] } });
    await waitFor(() => wrapper.vm.query.data.value?.user?.name === 'Ash');
    expect(wrapper.vm.query.data.value?.user?.name).toBe('Ash');

    id.value = '2';
    await waitFor(() => wrapper.vm.query.fetching.value && releaseSecond !== undefined);
    expect(wrapper.vm.query.fetching.value).toBe(true);
    expect(wrapper.vm.query.data.value?.user?.name).toBe('Ash');

    releaseSecond?.();
    await waitFor(() => !wrapper.vm.query.fetching.value);
    expect(wrapper.vm.query.fetching.value).toBe(false);
    expect(wrapper.vm.query.data.value).toBeNull();
    expect(wrapper.vm.query.errors.value?.[0]?.message).toBe('Missing 2');

    flamme.client.cache.clearData();
    await nextTick();
    expect(wrapper.vm.query.data.value).toBeNull();

    wrapper.unmount();
    flamme.dispose();
  });
});

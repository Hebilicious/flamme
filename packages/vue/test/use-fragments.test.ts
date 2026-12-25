// @vitest-environment jsdom
/**
 * `useFragments` against the real `Client` (FLM-213): positional alignment, deduplicated
 * subscriptions, zero-churn reorder, structural sharing, tick-batched `fetchMissing`, batched
 * `NetworkOnly` `refetch()`, SSR 1-pass rendering, and scope/retain disposal.
 */
import {
  Client,
  createFragmentRef,
  fragmentKey,
  type Artifact,
  type FragmentRef,
  type RefetchTargetSpec,
  type TransportRequest,
} from '@flamme-graphql/runtime';
import { mount } from '@vue/test-utils';
import { computed, defineComponent, h, nextTick, ref } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { describe, expect, it, vi } from 'vitest';

import { bindClient, createFlamme, useFragments } from '../src/index.js';
import { resetWarnings } from '../src/dev.js';
import { waitFor } from './helpers.js';

interface MoveCardData {
  readonly slug: string;
  readonly name: string;
  readonly meta: { readonly power: number | null };
}

interface MoveCardKey {
  readonly ' $fragments': {
    readonly MoveCard: FragmentRef;
  };
}

interface MoveCardLoadingKey {
  readonly ' $fragments': {
    readonly MoveCardLoading: FragmentRef;
  };
}

interface LocalizedCardData {
  readonly id: string;
  readonly label: string;
}

interface LocalizedCardKey {
  readonly ' $fragments': {
    readonly LocalizedCard: FragmentRef;
  };
}

const TYPENAME = { type: 'String', modifiers: 'String!', keyRaw: '__typename' } as const;

const MOVE_TARGET: RefetchTargetSpec = {
  field: 'move',
  argName: 'slug',
  argType: 'String!',
  keyField: 'slug',
  targetType: 'Move',
  inlineFragment: false,
  batchField: 'moves',
  batchArg: 'slugs',
  batchArgType: '[String!]',
};

const MOVE_SELECTION = {
  fields: {
    __typename: TYPENAME,
    slug: { type: 'String', modifiers: 'String!', keyRaw: 'slug', visible: true },
    name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
    meta: {
      type: 'MoveMeta',
      modifiers: 'MoveMeta!',
      keyRaw: 'meta',
      visible: true,
      selection: {
        fields: {
          __typename: TYPENAME,
          power: { type: 'Int', modifiers: 'Int', keyRaw: 'power', visible: true },
        },
      },
    },
  },
} as const;

const MoveCardCompanion: Artifact<'query'> = {
  name: 'MoveCard_Refetch_Query',
  kind: 'query',
  hash: 'move-card-refetch-hash',
  raw: 'query MoveCard_Refetch_Query($slug: String!) { move(slug: $slug) { __typename slug name meta { __typename power } } }',
  rootType: 'Query',
  stripVariables: [],
  pluginData: {},
  refetchTarget: MOVE_TARGET,
  selection: {
    fields: {
      move: {
        type: 'Move',
        modifiers: 'Move',
        keyRaw: 'move(slug: $slug)',
        visible: true,
        selection: MOVE_SELECTION,
      },
    },
  },
};

const MoveCard: Artifact<'fragment', MoveCardData, never, MoveCardKey> = {
  name: 'MoveCard',
  kind: 'fragment',
  hash: 'move-card-hash',
  raw: 'fragment MoveCard on Move { slug name meta { power } }',
  rootType: 'Move',
  stripVariables: [],
  pluginData: {},
  refetchArtifact: MoveCardCompanion,
  refetchTarget: MOVE_TARGET,
  selection: MOVE_SELECTION,
};

const MoveCardWithLoading: Artifact<'fragment', MoveCardData, never, MoveCardLoadingKey> = {
  name: 'MoveCardLoading',
  kind: 'fragment',
  hash: 'move-card-loading-hash',
  raw: 'fragment MoveCardLoading on Move @loading { slug name meta { power } }',
  rootType: 'Move',
  stripVariables: [],
  pluginData: {},
  enableLoadingState: 'global',
  selection: {
    fields: {
      __typename: TYPENAME,
      slug: {
        type: 'String',
        modifiers: 'String!',
        keyRaw: 'slug',
        visible: true,
        loading: { kind: 'value' },
      },
      name: {
        type: 'String',
        modifiers: 'String!',
        keyRaw: 'name',
        visible: true,
        loading: { kind: 'value' },
      },
      meta: {
        type: 'MoveMeta',
        modifiers: 'MoveMeta!',
        keyRaw: 'meta',
        visible: true,
        loading: { kind: 'continue' },
        selection: {
          fields: {
            __typename: TYPENAME,
            power: {
              type: 'Int',
              modifiers: 'Int',
              keyRaw: 'power',
              visible: true,
              loading: { kind: 'value' },
            },
          },
        },
      },
    },
  },
};

const LocalizedCard: Artifact<
  'fragment',
  LocalizedCardData,
  { readonly locale: string },
  LocalizedCardKey
> = {
  name: 'LocalizedCard',
  kind: 'fragment',
  hash: 'localized-card-hash',
  raw: 'fragment LocalizedCard($locale: String!) on Move { id label(locale: $locale) }',
  rootType: 'Move',
  stripVariables: [],
  pluginData: {},
  selection: {
    fields: {
      __typename: TYPENAME,
      id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
      label: {
        type: 'String',
        modifiers: 'String!',
        keyRaw: 'label(locale: $locale)',
        visible: true,
      },
    },
  },
};

function seedMove(client: Client, slug: string, name: string, power: number | null): void {
  client.cache.write({
    selection: MOVE_SELECTION,
    parent: `Move:${slug}`,
    data: {
      __typename: 'Move',
      slug,
      name,
      meta: { __typename: 'MoveMeta', power },
    },
    variables: {},
  });
}

describe('useFragments against the real Client (FLM-213)', () => {
  it('preserves 1:1 alignment, stable frozen [], duplicate dedupe, zero-churn reorder, and FLM4002 warning rules', async () => {
    resetWarnings();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const client = new Client({
        keys: { Move: ['slug'] },
        fetch: async () => ({ data: null }),
      });
      seedMove(client, 'tackle', 'Tackle', 40);
      seedMove(client, 'ember', 'Ember', 40);
      seedMove(client, 'surf', 'Surf', 90);

      const subscribeSpy = vi.spyOn(client, 'subscribeFragment');
      const plugin = createFlamme({ client }).plugin;
      const list = ref<readonly (MoveCardKey | null | undefined)[] | null | undefined>(null);

      let handle!: ReturnType<typeof useFragments<typeof MoveCard>>;
      let dataRecomputes = 0;
      const Host = defineComponent({
        setup() {
          handle = useFragments(() => list.value, MoveCard);
          const derived = computed(() => {
            dataRecomputes += 1;
            return handle.data.value;
          });
          return () => h('div', String(derived.value.length));
        },
      });

      const wrapper = mount(Host, { global: { plugins: [plugin] } });
      const emptyFirst = handle.data.value;
      expect(emptyFirst).toEqual([]);
      expect(Object.isFrozen(emptyFirst)).toBe(true);

      list.value = [];
      await nextTick();
      expect(handle.data.value).toBe(emptyFirst);

      list.value = undefined;
      await nextTick();
      expect(handle.data.value).toBe(emptyFirst);

      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- deliberate runtime test of @include/@skip excluded spread entry
      const excluded = { [fragmentKey]: { MoveCard: undefined } } as unknown as MoveCardKey;
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- deliberate runtime test of malformed object lacking $fragments
      const malformed = { slug: 'oops' } as unknown as MoveCardKey;
      const loadingPlaceholder = client.cache.read<MoveCardKey>({
        selection: {
          fields: {
            slug: {
              type: 'String',
              modifiers: 'String!',
              keyRaw: 'slug',
              visible: true,
              loading: { kind: 'value' },
            },
          },
        },
        loading: true,
      }).data;

      list.value = [
        createFragmentRef(MoveCard, 'tackle'),
        null,
        excluded,
        createFragmentRef(MoveCard, 'tackle'),
        undefined,
        loadingPlaceholder,
        malformed,
        createFragmentRef(MoveCard, 'ember'),
      ];
      await nextTick();

      expect(client.cache.subscriptions.size).toBe(2);
      const snap1 = handle.data.value;
      expect(Object.isFrozen(snap1)).toBe(true);
      expect(snap1).toHaveLength(8);
      expect(snap1[0]?.name).toBe('Tackle');
      expect(snap1[1]).toBeNull();
      expect(snap1[2]).toBeNull();
      expect(snap1[3]).toBe(snap1[0]);
      expect(snap1[4]).toBeNull();
      expect(snap1[5]).toBeNull();
      expect(snap1[6]).toBeNull();
      expect(snap1[7]?.name).toBe('Ember');
      expect(handle.pending.value).toBe(true);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]?.[0])).toContain('FLM4002');

      subscribeSpy.mockClear();
      list.value = [createFragmentRef(MoveCard, 'ember'), createFragmentRef(MoveCard, 'tackle')];
      await nextTick();
      expect(subscribeSpy).not.toHaveBeenCalled();
      expect(client.cache.subscriptions.size).toBe(2);
      const snap2 = handle.data.value;
      expect(snap2[0]).toBe(snap1[7]);
      expect(snap2[1]).toBe(snap1[0]);

      list.value = [createFragmentRef(MoveCard, 'ember'), createFragmentRef(MoveCard, 'tackle')];
      await nextTick();
      expect(handle.data.value).toBe(snap2);
      expect(subscribeSpy).not.toHaveBeenCalled();

      seedMove(client, 'surf', 'Surf', 90);
      list.value = [
        createFragmentRef(MoveCard, 'ember'),
        createFragmentRef(MoveCard, 'tackle'),
        createFragmentRef(MoveCard, 'surf'),
      ];
      await nextTick();
      const snapBeforeBatch = handle.data.value;
      const recomputesBeforeMultiWrite = dataRecomputes;
      const prevEmberMeta = snapBeforeBatch[0]?.meta;
      const prevSurf = snapBeforeBatch[2];
      client.cache.write({
        selection: {
          fields: {
            __typename: TYPENAME,
            slug: { type: 'String', modifiers: 'String!', keyRaw: 'slug', visible: true },
            name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
          },
        },
        parent: 'Move:ember',
        data: { __typename: 'Move', slug: 'ember', name: 'Ember II' },
        variables: {},
      });
      client.cache.write({
        selection: {
          fields: {
            __typename: TYPENAME,
            slug: { type: 'String', modifiers: 'String!', keyRaw: 'slug', visible: true },
            name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
          },
        },
        parent: 'Move:tackle',
        data: { __typename: 'Move', slug: 'tackle', name: 'Tackle II' },
        variables: {},
      });
      client.flushNow();

      const snap3 = handle.data.value;
      expect(snap3[0]?.name).toBe('Ember II');
      expect(snap3[0]?.meta).toBe(prevEmberMeta);
      expect(snap3[1]?.name).toBe('Tackle II');
      expect(snap3[2]).toBe(prevSurf);
      await nextTick();
      expect(dataRecomputes).toBe(recomputesBeforeMultiWrite + 1);

      wrapper.unmount();
      expect(client.cache.subscriptions.size).toBe(0);
      client.dispose();
    } finally {
      warn.mockRestore();
    }
  });

  it('deduplicates @loading(count: n) frames and separates distinct variables and deferred occurrences', async () => {
    resetWarnings();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const client = new Client({
        keys: { Move: ['slug'] },
        fetch: async () => ({ data: null }),
      });
      const base = client.cache.storage.baseLayer();
      client.cache.storage.set('Move:tackle', '__typename', 'Move', base);
      client.cache.storage.set('Move:tackle', 'id', 'tackle', base);
      client.cache.storage.set('Move:tackle', 'label(locale: "en")', 'Tackle', base);
      client.cache.storage.set('Move:tackle', 'label(locale: "ja")', 'たいあたり', base);

      const plugin = createFlamme({ client }).plugin;
      const loadingFrames: readonly MoveCardLoadingKey[] = [
        { [fragmentKey]: { MoveCardLoading: { parent: '_ROOT_', variables: {} } } },
        { [fragmentKey]: { MoveCardLoading: { parent: '_ROOT_', variables: {} } } },
        { [fragmentKey]: { MoveCardLoading: { parent: '_ROOT_', variables: {} } } },
      ];

      let loadingHandle!: ReturnType<typeof useFragments<typeof MoveCardWithLoading>>;
      let localizedHandle!: ReturnType<typeof useFragments<typeof LocalizedCard>>;

      const Host = defineComponent({
        setup() {
          loadingHandle = useFragments(() => loadingFrames, MoveCardWithLoading);
          localizedHandle = useFragments(
            () => [
              {
                [fragmentKey]: {
                  LocalizedCard: {
                    parent: 'Move:tackle',
                    variables: { locale: 'en' },
                    deferredOccurrence: { requestId: 1, path: ['a'] },
                  },
                },
              },
              {
                [fragmentKey]: {
                  LocalizedCard: {
                    parent: 'Move:tackle',
                    variables: { locale: 'ja' },
                    deferredOccurrence: { requestId: 1, path: ['b'] },
                  },
                },
              },
            ],
            LocalizedCard,
          );
          return () => h('div');
        },
      });

      const wrapper = mount(Host, { global: { plugins: [plugin] } });
      expect(loadingHandle.data.value).toHaveLength(3);
      expect(loadingHandle.data.value[0]).not.toBeNull();
      expect(loadingHandle.data.value[1]).toBe(loadingHandle.data.value[0]);
      expect(loadingHandle.data.value[2]).toBe(loadingHandle.data.value[0]);
      expect(loadingHandle.pending.value).toBe(true);
      expect(warn).not.toHaveBeenCalled();

      expect(localizedHandle.data.value).toEqual([
        { id: 'tackle', label: 'Tackle' },
        { id: 'tackle', label: 'たいあたり' },
      ]);
      expect(client.cache.subscriptions.size).toBe(3);

      wrapper.unmount();
      client.dispose();
    } finally {
      warn.mockRestore();
    }
  });

  it('batches fetchMissing in one tick, surfaces GraphQL errors, handles clearData, and executes deduplicated batched refetch with abort-on-supersede', async () => {
    const requests: TransportRequest[] = [];
    const signals: AbortSignal[] = [];
    const releasers: (() => void)[] = [];
    let refetchCall = 0;

    const client = new Client({
      keys: { Move: ['slug'] },
      fetch: async (request, signal) => {
        requests.push(request);
        signals.push(signal);
        if (requests.length === 1) {
          return {
            data: {
              moves: [
                {
                  __typename: 'Move',
                  slug: 'surf',
                  name: 'Surf',
                  meta: { __typename: 'MoveMeta', power: 90 },
                },
                {
                  __typename: 'Move',
                  slug: 'tackle',
                  name: 'Tackle',
                  meta: { __typename: 'MoveMeta', power: null },
                },
              ],
            },
            errors: [{ message: 'Tackle power restricted', path: ['moves', 1, 'meta', 'power'] }],
          };
        }
        refetchCall += 1;
        if (refetchCall === 1) {
          await new Promise<void>((resolve) => {
            releasers.push(resolve);
            signal.addEventListener('abort', () => resolve(), { once: true });
          });
          return {
            data: {
              moves: [
                {
                  __typename: 'Move',
                  slug: 'tackle',
                  name: 'Stale Tackle',
                  meta: { __typename: 'MoveMeta', power: 1 },
                },
              ],
            },
          };
        }
        return {
          data: {
            moves: [
              {
                __typename: 'Move',
                slug: 'tackle',
                name: 'Refetched Tackle',
                meta: { __typename: 'MoveMeta', power: 50 },
              },
              {
                __typename: 'Move',
                slug: 'surf',
                name: 'Refetched Surf',
                meta: { __typename: 'MoveMeta', power: 95 },
              },
            ],
          },
        };
      },
    });
    const base = client.cache.storage.baseLayer();
    client.cache.storage.set('Move:tackle', '__typename', 'Move', base);
    client.cache.storage.set('Move:tackle', 'slug', 'tackle', base);
    client.cache.storage.set('Move:surf', '__typename', 'Move', base);
    client.cache.storage.set('Move:surf', 'slug', 'surf', base);

    const plugin = createFlamme({ client }).plugin;
    let handle!: ReturnType<typeof useFragments<typeof MoveCard>>;
    const Host = defineComponent({
      setup() {
        handle = useFragments(
          () => [
            createFragmentRef(MoveCard, 'tackle'),
            createFragmentRef(MoveCard, 'tackle'),
            createFragmentRef(MoveCard, 'surf'),
          ],
          MoveCard,
          { fetchMissing: true },
        );
        return () => h('div');
      },
    });

    const wrapper = mount(Host, { global: { plugins: [plugin] } });
    await waitFor(() => handle.data.value[0]?.name === 'Tackle' && !handle.pending.value);

    expect(requests).toHaveLength(1);
    expect(requests[0]?.query).toContain('moves(slugs: $ids)');
    expect(requests[0]?.variables).toEqual({ ids: ['tackle', 'surf'] });
    expect(handle.data.value[0]?.name).toBe('Tackle');
    expect(handle.data.value[1]).toBe(handle.data.value[0]);
    expect(handle.data.value[2]?.name).toBe('Surf');
    expect(handle.errors.value?.[0]?.message).toBe('Tackle power restricted');

    const firstRefetch = handle.refetch();
    await waitFor(() => requests.length === 2);
    expect(handle.pending.value).toBe(true);
    expect(requests[1]?.variables).toEqual({ ids: ['tackle', 'surf'] });

    const secondRefetch = handle.refetch();
    expect(signals[1]?.aborted).toBe(true);
    for (const release of releasers) {
      release();
    }
    await Promise.all([firstRefetch, secondRefetch]);

    expect(handle.pending.value).toBe(false);
    expect(handle.errors.value).toBeNull();
    expect(handle.data.value[0]?.name).toBe('Refetched Tackle');
    expect(handle.data.value[2]?.name).toBe('Refetched Surf');

    client.cache.clearData();
    expect(handle.data.value).toEqual([null, null, null]);
    expect(handle.errors.value).toBeNull();

    wrapper.unmount();
    client.dispose();
  });

  it('renders synchronously in 1-pass SSR, disposes cleanly, supports detached retain, and works through bindClient', async () => {
    const client = new Client({
      keys: { Move: ['slug'] },
      fetch: async () => ({ data: null }),
    });
    seedMove(client, 'tackle', 'Tackle', 40);
    seedMove(client, 'surf', 'Surf', 90);
    const flamme = createFlamme({ client });

    const SsrApp = defineComponent({
      setup() {
        const { data } = useFragments(
          () => [createFragmentRef(MoveCard, 'tackle'), createFragmentRef(MoveCard, 'surf')],
          MoveCard,
        );
        return () =>
          h(
            'ul',
            data.value.map((item) => h('li', item?.name ?? 'none')),
          );
      },
    });

    const { createSSRApp } = await import('vue');
    const app = createSSRApp(SsrApp);
    app.use(flamme.plugin);
    const html = await renderToString(app);
    expect(html).toContain('<li>Tackle</li><li>Surf</li>');

    const shopClient = new Client({
      name: 'shop',
      keys: { Move: ['slug'] },
      fetch: async () => ({ data: null }),
    });
    seedMove(shopClient, 'tackle', 'Shop Tackle', 40);
    const multi = createFlamme({ clients: { shop: { client: shopClient } } });
    const shop = bindClient('shop');
    const BoundHost = defineComponent({
      setup() {
        const { data } = shop.useFragments(() => [createFragmentRef(MoveCard, 'tackle')], MoveCard);
        return () => h('p', data.value[0]?.name ?? '');
      },
    });
    const boundWrapper = mount(BoundHost, { global: { plugins: [multi.plugin] } });
    expect(boundWrapper.get('p').text()).toBe('Shop Tackle');
    boundWrapper.unmount();
    expect(shopClient.cache.subscriptions.size).toBe(0);

    flamme.dispose();
    multi.dispose();
  });

  it('prevents stale in-flight auto-recovery from overwriting a newer refetch and refetches abstractFields', async () => {
    let releaseStaleRecovery!: () => void;
    let markStaleFinished!: () => void;
    const staleFinished = new Promise<void>((resolve) => {
      markStaleFinished = resolve;
    });
    let callCount = 0;
    const client = new Client({
      keys: { Move: ['slug'] },
      fetch: async () => {
        callCount += 1;
        if (callCount === 1) {
          await new Promise<void>((resolve) => {
            releaseStaleRecovery = resolve;
          });
          queueMicrotask(markStaleFinished);
          return {
            data: {
              move: { __typename: 'Move', slug: 'tackle', name: 'Stale', meta: { power: 10 } },
            },
            errors: [{ message: 'Stale recovery error', path: ['move', 'meta', 'power'] }],
          };
        }
        return {
          data: {
            move: {
              __typename: 'Move',
              slug: 'tackle',
              name: 'Fresh Refetch',
              meta: { power: 50 },
            },
          },
        };
      },
    });
    const base = client.cache.storage.baseLayer();
    client.cache.storage.set('Move:tackle', '__typename', 'Move', base);
    client.cache.storage.set('Move:tackle', 'slug', 'tackle', base);

    const plugin = createFlamme({ client }).plugin;
    let handle!: ReturnType<typeof useFragments<typeof MoveCard>>;
    const Host = defineComponent({
      setup() {
        handle = useFragments(() => [createFragmentRef(MoveCard, 'tackle')], MoveCard, {
          fetchMissing: true,
        });
        return () => h('div');
      },
    });

    const wrapper = mount(Host, { global: { plugins: [plugin] } });
    await waitFor(() => callCount === 1);

    await handle.refetch();
    expect(handle.errors.value).toBeNull();
    expect(handle.data.value[0]?.name).toBe('Fresh Refetch');
    expect(handle.data.value[0]?.meta.power).toBe(50);

    releaseStaleRecovery();
    await staleFinished;
    await nextTick();
    await Promise.resolve();
    expect(handle.errors.value).toBeNull();
    expect(handle.data.value[0]?.name).toBe('Fresh Refetch');
    expect(handle.data.value[0]?.meta.power).toBe(50);

    wrapper.unmount();
    client.dispose();

    let releaseShared!: () => void;
    const sharedClient = new Client({
      keys: { Move: ['slug'] },
      fetch: async () => {
        await new Promise<void>((resolve) => {
          releaseShared = resolve;
        });
        return {
          data: {
            move: {
              __typename: 'Move',
              slug: 'surf',
              name: 'Shared Surf',
              meta: { power: 90 },
            },
          },
        };
      },
    });
    const sBase = sharedClient.cache.storage.baseLayer();
    sharedClient.cache.storage.set('Move:surf', '__typename', 'Move', sBase);
    sharedClient.cache.storage.set('Move:surf', 'slug', 'surf', sBase);
    const sharedPlugin = createFlamme({ client: sharedClient }).plugin;

    let survivorHandle!: ReturnType<typeof useFragments<typeof MoveCard>>;
    const SharedA = defineComponent({
      setup() {
        useFragments(() => [createFragmentRef(MoveCard, 'surf')], MoveCard, {
          fetchMissing: true,
        });
        return () => h('div');
      },
    });
    const SharedB = defineComponent({
      setup() {
        survivorHandle = useFragments(() => [createFragmentRef(MoveCard, 'surf')], MoveCard, {
          fetchMissing: true,
        });
        return () => h('div');
      },
    });
    const showA = ref(true);
    const SharedParent = defineComponent({
      setup() {
        return () => h('div', [showA.value ? h(SharedA) : null, h(SharedB)]);
      },
    });
    const sharedWrapper = mount(SharedParent, { global: { plugins: [sharedPlugin] } });
    await waitFor(() => typeof releaseShared === 'function');
    showA.value = false;
    await nextTick();
    releaseShared();
    await waitFor(() => survivorHandle.data.value[0]?.name === 'Shared Surf');
    expect(survivorHandle.partial.value).toBe(false);
    expect(survivorHandle.errors.value).toBeNull();
    sharedWrapper.unmount();
    sharedClient.dispose();

    const concurrentResolvers: Array<() => void> = [];
    let concurrentCall = 0;
    const concurrentClient = new Client({
      keys: { Move: ['slug'] },
      fetch: async () => {
        concurrentCall += 1;
        const idx = concurrentCall;
        await new Promise<void>((resolve) => {
          concurrentResolvers.push(resolve);
        });
        if (idx === 1) {
          return {
            data: {
              move: {
                __typename: 'Move',
                slug: 'ember',
                name: 'Older Refetch',
                meta: { power: 40 },
              },
            },
            errors: [{ message: 'Older warning', path: ['move', 'meta', 'power'] }],
          };
        }
        return {
          data: {
            move: {
              __typename: 'Move',
              slug: 'ember',
              name: 'Newer Refetch',
              meta: { power: 95 },
            },
          },
        };
      },
    });
    seedMove(concurrentClient, 'ember', 'Ember', 40);
    const concurrentPlugin = createFlamme({ client: concurrentClient }).plugin;
    let handleOne!: ReturnType<typeof useFragments<typeof MoveCard>>;
    let handleTwo!: ReturnType<typeof useFragments<typeof MoveCard>>;
    const ConcurrentHost = defineComponent({
      setup() {
        handleOne = useFragments(() => [createFragmentRef(MoveCard, 'ember')], MoveCard);
        handleTwo = useFragments(() => [createFragmentRef(MoveCard, 'ember')], MoveCard);
        return () => h('div');
      },
    });
    const concurrentWrapper = mount(ConcurrentHost, {
      global: { plugins: [concurrentPlugin] },
    });
    const first = handleOne.refetch();
    await waitFor(() => concurrentResolvers.length === 1);
    const second = handleTwo.refetch();
    await waitFor(() => concurrentResolvers.length === 2);

    concurrentResolvers[1]?.();
    await second;
    expect(handleTwo.data.value[0]?.name).toBe('Newer Refetch');
    expect(handleOne.data.value[0]?.name).toBe('Newer Refetch');

    concurrentResolvers[0]?.();
    await first;
    expect(handleOne.data.value[0]?.name).toBe('Newer Refetch');
    expect(handleOne.data.value[0]?.meta.power).toBe(95);
    expect(handleOne.errors.value?.[0]?.message).toBe('Older warning');

    concurrentWrapper.unmount();
    concurrentClient.dispose();

    const abstractTarget: RefetchTargetSpec = {
      field: 'node',
      argName: 'id',
      argType: 'ID!',
      keyField: 'id',
      targetType: 'Move',
      inlineFragment: true,
      batchField: 'nodes',
      batchArg: 'ids',
      batchArgType: '[ID!]!',
    };
    const abstractSelection = {
      fields: {
        __typename: TYPENAME,
        id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
        detail: {
          type: 'MoveDetail',
          modifiers: 'MoveDetail',
          keyRaw: 'detail',
          visible: true,
          selection: { fields: { __typename: TYPENAME } },
          abstractFields: {
            AttackDetail: {
              fields: {
                __typename: TYPENAME,
                damage: { type: 'Int', modifiers: 'Int!', keyRaw: 'damage', visible: true },
              },
            },
          },
        },
      },
    };
    interface AbstractMoveData {
      readonly id: string;
      readonly detail: { readonly __typename?: string; readonly damage?: number } | null;
    }
    interface AbstractMoveKey {
      readonly ' $fragments': { readonly AbstractMove: FragmentRef };
    }
    const AbstractMove: Artifact<'fragment', AbstractMoveData, never, AbstractMoveKey> = {
      name: 'AbstractMove',
      kind: 'fragment',
      hash: 'abstract-move-hash',
      raw: 'fragment AbstractMove on Move { id detail { ... on AttackDetail { damage } } }',
      rootType: 'Move',
      stripVariables: [],
      pluginData: {},
      refetchTarget: abstractTarget,
      refetchArtifact: {
        name: 'AbstractMove_Refetch_Query',
        kind: 'query',
        hash: 'abstract-move-refetch',
        raw: 'query AbstractMove_Refetch_Query($id: ID!) { node(id: $id) { ... on Move { __typename id detail { __typename ... on AttackDetail { damage } } } } }',
        rootType: 'Query',
        stripVariables: [],
        pluginData: {},
        refetchTarget: abstractTarget,
        selection: {
          fields: {
            node: {
              type: 'Node',
              modifiers: 'Node',
              keyRaw: 'node(id: $id)',
              visible: true,
              abstractFields: { Move: abstractSelection },
            },
          },
        },
      },
      selection: abstractSelection,
    };

    const abstractQueries: string[] = [];
    const abstractClient = new Client({
      fetch: async (request) => {
        abstractQueries.push(request.query);
        return {
          data: {
            node: {
              __typename: 'Move',
              id: 'm1',
              detail: { __typename: 'AttackDetail', damage: 120 },
            },
          },
        };
      },
    });
    abstractClient.cache.write({
      selection: abstractSelection,
      parent: 'Move:m1',
      data: {
        __typename: 'Move',
        id: 'm1',
        detail: { __typename: 'AttackDetail', damage: 40 },
      },
      variables: {},
    });

    const aPlugin = createFlamme({ client: abstractClient }).plugin;
    let abstractHandle!: ReturnType<typeof useFragments<typeof AbstractMove>>;
    const AbstractHost = defineComponent({
      setup() {
        abstractHandle = useFragments(
          () => [{ [fragmentKey]: { AbstractMove: { parent: 'Move:m1', variables: {} } } }],
          AbstractMove,
        );
        return () => h('div');
      },
    });
    const abstractWrapper = mount(AbstractHost, { global: { plugins: [aPlugin] } });
    expect(abstractHandle.data.value[0]?.detail?.damage).toBe(40);

    await abstractHandle.refetch();
    expect(abstractQueries).toHaveLength(1);
    expect(abstractQueries[0]).toContain('... on AttackDetail');
    expect(abstractQueries[0]).toContain('damage');
    expect(abstractHandle.data.value[0]?.detail?.damage).toBe(120);

    abstractWrapper.unmount();
    abstractClient.dispose();
  });
});

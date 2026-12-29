/**
 * Tests for FLM-170 Vue and local-first ergonomics:
 * - `useFragment().refetch()` retry recovery, superseding aborts, and unmount cancellation
 * - `useMutation` `{ local: false }`, overlapping `mutateOutcome()`, `discard()`, and truthful
 *   `'failed'` outcomes on remote failure with `throwOnError: false`
 * - `createFlamme({ mergeTypes })` forwarding to `CacheConfig.mergeTypes`
 */
import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h, ref } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLocalFirst, memoryAdapter } from '@flamme-graphql/local';
import type { Artifact, FragmentReference, TransportResponse } from '@flamme-graphql/runtime';

import {
  createFlamme,
  createFragmentRef,
  useFragment,
  useMutation,
  type fragmentKey,
} from '../src/index.js';
import { ToggleFavorite } from './fakes/artifacts.js';

afterEach(() => {
  vi.restoreAllMocks();
});

const abilityRefetchArtifact: Artifact<'query'> = {
  name: 'AbilityHolders_Refetch_Query',
  kind: 'query',
  hash: 'ability-holders-refetch-hash',
  raw: 'query AbilityHolders_Refetch_Query($slug: String!) { ability(slug: $slug) { slug description } }',
  rootType: 'Query',
  input: { fields: { slug: 'String!' }, types: {}, defaults: {}, runtimeScalars: {} },
  refetchTarget: {
    field: 'ability',
    keyField: 'slug',
    argName: 'slug',
    argType: 'String!',
    targetType: 'Ability',
    inlineFragment: false,
  },
  selection: {
    fields: {
      ability: {
        type: 'Ability',
        modifiers: 'Ability',
        keyRaw: 'ability(slug: $slug)',
        visible: true,
        selection: {
          fields: {
            slug: { type: 'String', modifiers: 'String!', keyRaw: 'slug', visible: true },
            description: {
              type: 'String',
              modifiers: 'String!',
              keyRaw: 'description',
              visible: true,
            },
          },
        },
      },
    },
  },
  stripVariables: [],
  pluginData: {},
};

const abilityFragment: Artifact<
  'fragment',
  { readonly slug: string; readonly description: string },
  unknown,
  { readonly [fragmentKey]: { readonly AbilityHolders: FragmentReference } }
> = {
  name: 'AbilityHolders',
  kind: 'fragment',
  hash: 'ability-holders-hash',
  raw: 'fragment AbilityHolders on Ability { slug description }',
  rootType: 'Ability',
  refetchArtifact: abilityRefetchArtifact,
  selection: {
    fields: {
      slug: { type: 'String', modifiers: 'String!', keyRaw: 'slug', visible: true },
      description: { type: 'String', modifiers: 'String!', keyRaw: 'description', visible: true },
    },
  },
  stripVariables: [],
  pluginData: {},
};

describe('FLM-170 Vue and local-first ergonomics', () => {
  it('supports useFragment().refetch() with createFragmentRef to retry and recover errors', async () => {
    let attempt = 0;
    const flamme = createFlamme({
      keys: { Ability: ['slug'] },
      fetch: async () => {
        attempt += 1;
        if (attempt === 1) {
          throw new Error('temporary network error');
        }
        return {
          data: {
            ability: {
              __typename: 'Ability',
              slug: 'overgrow',
              description: 'Boosts Grass-type moves in a pinch.',
            },
          },
        };
      },
    });

    let handle: ReturnType<typeof useFragment<typeof abilityFragment>> | undefined;
    const Host = defineComponent({
      setup() {
        const slug = ref('overgrow');
        handle = useFragment(
          () => createFragmentRef(abilityFragment, slug.value),
          abilityFragment,
          {
            fetchMissing: true,
          },
        );
        return () => h('div', handle?.data.value?.description ?? 'empty');
      },
    });

    const wrapper = mount(Host, { global: { plugins: [flamme.plugin] } });
    await flushPromises();

    expect(handle?.data.value).toBeNull();
    expect(handle?.errors.value?.[0]?.message).toContain('temporary network error');

    await handle?.refetch();
    await flushPromises();

    expect(handle?.errors.value).toBeNull();
    expect(handle?.data.value?.description).toBe('Boosts Grass-type moves in a pinch.');
    expect(wrapper.text()).toBe('Boosts Grass-type moves in a pinch.');
    wrapper.unmount();
  });

  it('aborts superseded refetches and cancels in-flight refetch on unmount', async () => {
    const signals: AbortSignal[] = [];
    const resolvers: Array<(value: TransportResponse) => void> = [];
    const flamme = createFlamme({
      keys: { Ability: ['slug'] },
      fetch: (_request, signal) => {
        signals.push(signal);
        return new Promise<TransportResponse>((resolve, reject) => {
          signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
          resolvers.push(resolve);
        });
      },
    });

    let handle: ReturnType<typeof useFragment<typeof abilityFragment>> | undefined;
    const Host = defineComponent({
      setup() {
        handle = useFragment(
          () => createFragmentRef(abilityFragment, 'overgrow'),
          abilityFragment,
          { fetchMissing: false },
        );
        return () => h('div', handle?.data.value?.description ?? 'empty');
      },
    });

    const wrapper = mount(Host, { global: { plugins: [flamme.plugin] } });

    const first = handle!.refetch();
    await vi.waitFor(() => expect(signals).toHaveLength(1));
    const second = handle!.refetch();
    await vi.waitFor(() => expect(signals).toHaveLength(2));
    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]?.aborted).toBe(false);

    resolvers[1]?.({
      data: {
        ability: { __typename: 'Ability', slug: 'overgrow', description: 'Second response wins.' },
      },
    });
    await Promise.all([first, second]);
    await flushPromises();

    expect(handle?.errors.value).toBeNull();
    expect(handle?.data.value?.description).toBe('Second response wins.');

    const third = handle!.refetch();
    await vi.waitFor(() => expect(signals).toHaveLength(3));
    expect(signals[2]?.aborted).toBe(false);
    wrapper.unmount();
    expect(signals[2]?.aborted).toBe(true);
    await third;
  });

  it('returns distinct per-call outcomes for overlapping mutateOutcome calls and supports discard()', async () => {
    const pending: Array<{
      readonly id: number;
      readonly resolve: (value: TransportResponse) => void;
    }> = [];
    const flamme = createFlamme({
      keys: { Species: ['id'] },
      local: createLocalFirst({ adapter: memoryAdapter(), online: () => true }),
      fetch: (request) =>
        new Promise<TransportResponse>((resolve) => {
          pending.push({ id: Number(request.variables['id']), resolve });
        }),
    });
    await flamme.ready;

    let handle: ReturnType<typeof useMutation<typeof ToggleFavorite>> | undefined;
    const Host = defineComponent({
      setup() {
        handle = useMutation(ToggleFavorite);
        return () => h('div');
      },
    });
    const wrapper = mount(Host, { global: { plugins: [flamme.plugin] } });

    const call1 = handle!.mutateOutcome({
      variables: { id: 1 },
      optimistic: { toggleFavorite: { id: 1, favorite: true } },
    });
    const call2 = handle!.mutateOutcome({
      variables: { id: 2 },
      optimistic: { toggleFavorite: { id: 2, favorite: true } },
    });

    await vi.waitFor(() => expect(pending).toHaveLength(1));
    pending[0]!.resolve({
      data: { toggleFavorite: { __typename: 'Species', id: 1, favorite: true } },
    });

    await vi.waitFor(() => expect(pending).toHaveLength(2));
    pending[1]!.resolve({ data: null, errors: [{ message: 'refused 2' }] });

    const [first, second] = await Promise.all([call1, call2]);
    expect(first).toMatchObject({
      status: 'confirmed',
      data: { toggleFavorite: { id: 1, favorite: true } },
    });
    expect(second.status).toBe('queued');
    expect(handle!.outcome.value?.status).toBe('confirmed');
    expect(flamme.local?.queue).toHaveLength(1);

    if (second.status === 'queued') {
      await handle!.discard(second.id);
    }
    expect(flamme.local?.queue).toHaveLength(0);
    wrapper.unmount();
  });

  it('bypasses the local-first queue with { local: false } and returns status failed on error with throwOnError: false', async () => {
    const sent: number[] = [];
    const flamme = createFlamme({
      keys: { Species: ['id'] },
      local: createLocalFirst({ adapter: memoryAdapter(), online: () => false }),
      fetch: async (request) => {
        const id = Number(request.variables['id']);
        sent.push(id);
        if (id === 999) {
          throw new Error('device storage full');
        }
        return {
          data: {
            toggleFavorite: { __typename: 'Species', id, favorite: true },
          },
        };
      },
    });
    await flamme.ready;

    let handle: ReturnType<typeof useMutation<typeof ToggleFavorite>> | undefined;
    const Host = defineComponent({
      setup() {
        handle = useMutation(ToggleFavorite, { local: false });
        return () => h('div');
      },
    });
    const wrapper = mount(Host, { global: { plugins: [flamme.plugin] } });

    const confirmed = await handle!.mutateOutcome({
      variables: { id: 25 },
      optimistic: { toggleFavorite: { id: 25, favorite: true } },
    });
    expect(sent).toEqual([25]);
    expect(flamme.local?.queue).toHaveLength(0);
    expect(confirmed).toEqual({
      status: 'confirmed',
      data: { toggleFavorite: { id: 25, favorite: true } },
    });

    const failed = await handle!.mutateOutcome({
      variables: { id: 999 },
      throwOnError: false,
    });
    expect(failed).toEqual({
      status: 'failed',
      errors: [expect.objectContaining({ message: expect.stringContaining('ToggleFavorite') })],
    });
    wrapper.unmount();
  });

  it('forwards mergeTypes from createFlamme to CacheConfig', () => {
    const flamme = createFlamme({
      keys: { Species: ['id'] },
      mergeTypes: ['SpeciesSprites'],
      fetch: async () => ({ data: {} }),
    });
    expect(flamme.client.cache.config.mergeTypes).toEqual(['SpeciesSprites']);
    flamme.dispose();
  });
});

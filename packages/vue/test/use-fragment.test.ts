/**
 * Behaviour 4: `useFragment` (§8.4, D3).
 *
 * The masked read returns the fragment's own selection plus the ` $fragments` marker, `null` when the
 * parent never spread the fragment (with one dev warning), tracks the reference's identity so a new
 * record re-reads and re-registers, and composes one level down through the marker.
 */
import { Client } from '@flamme-graphql/runtime';
import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';
import { describe, expect, it, vi } from 'vitest';

import { createFlamme, isPending, useFragment } from '../src/index.js';
import {
  Info,
  SpeciesPreview,
  SpriteInfo,
  registerFragments,
  speciesPayload,
} from './fakes/artifacts.js';
import type { SpeciesPreview$key, SpriteInfo$key } from './fakes/artifacts.js';
import { FakeClient, asClient } from './fakes/fake-client.js';
import { resetWarnings } from '../src/dev.js';
import FragmentInspector from './fixtures/FragmentInspector.vue';
import NestedPreview from './fixtures/NestedPreview.vue';

/** The masked species object a parent hands to a child for `species(id: id)`. */
function parentFor(client: FakeClient, id: number): SpeciesPreview$key {
  const species = client.readMasked<{ species?: SpeciesPreview$key }>(Info.selection, '_ROOT_', {
    id,
  })?.species;
  if (species === undefined) {
    throw new Error(`no masked species for id ${String(id)}`);
  }
  return species;
}

describe('useFragment', () => {
  it('returns the fragment’s masked selection and nothing else', async () => {
    const client = new FakeClient();
    registerFragments(client.cache);
    const plugin = createFlamme({ client: asClient(client) }).plugin;
    client.writeArtifact(Info, { species: speciesPayload() }, { id: 1 });

    const wrapper = mount(FragmentInspector, {
      props: { species: parentFor(client, 1) },
      global: { plugins: [plugin] },
    });
    const data = wrapper.vm.snapshot();

    expect(data?.name).toBe('Bulbasaur');
    expect(data?.pokedexNumber).toBe(1);
    expect(data === null ? null : Object.keys(data)).toEqual([
      'id',
      'name',
      'pokedexNumber',
      ' $fragments',
    ]);
    expect(wrapper.vm.isPending()).toBe(false);
    expect(wrapper.get('[data-testid="name"]').text()).toBe('Bulbasaur');
    wrapper.unmount();
  });

  it('re-reads and re-registers when the prop identity changes', async () => {
    const client = new FakeClient();
    registerFragments(client.cache);
    const plugin = createFlamme({ client: asClient(client) }).plugin;
    client.writeArtifact(Info, { species: speciesPayload() }, { id: 1 });
    client.writeArtifact(
      Info,
      { species: speciesPayload({ id: 2, name: 'Ivysaur', pokedexNumber: 2 }) },
      { id: 2 },
    );

    const wrapper = mount(FragmentInspector, {
      props: { species: parentFor(client, 1) },
      global: { plugins: [plugin] },
    });
    expect(wrapper.vm.snapshot()?.name).toBe('Bulbasaur');

    await wrapper.setProps({ species: parentFor(client, 2) });

    expect(wrapper.vm.snapshot()?.name).toBe('Ivysaur');
    expect(wrapper.get('[data-testid="name"]').text()).toBe('Ivysaur');

    client.cache.write({
      selection: SpeciesPreview.selection,
      parent: 'Species:1',
      data: { __typename: 'Species', id: 1, name: 'Bulbasaur!' },
      variables: {},
    });
    client.flushNow();
    await flushPromises();
    expect(wrapper.vm.snapshot()?.name).toBe('Ivysaur');
    expect(wrapper.vm.isPending()).toBe(false);

    client.cache.write({
      selection: SpeciesPreview.selection,
      parent: 'Species:2',
      data: { __typename: 'Species', id: 2, name: 'Venusaur', pokedexNumber: 2 },
      variables: {},
    });
    client.flushNow();
    await flushPromises();
    expect(wrapper.vm.snapshot()?.name).toBe('Venusaur');
    expect(wrapper.get('[data-testid="name"]').text()).toBe('Venusaur');
    wrapper.unmount();
  });

  it('returns null when the parent did not spread the fragment, and warns once', async () => {
    resetWarnings();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const client = new FakeClient();
    registerFragments(client.cache);
    const plugin = createFlamme({ client: asClient(client) }).plugin;

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- deliberate: the compile-time rejection is proven in `types.test-d.ts`, this is the JavaScript caller's runtime path
    const raw = { id: 1, name: 'Bulbasaur', pokedexNumber: 1 } as unknown as SpeciesPreview$key;
    const wrapper = mount(FragmentInspector, {
      props: { species: raw },
      global: { plugins: [plugin] },
    });

    expect(wrapper.vm.snapshot()).toBeNull();
    expect(wrapper.vm.isPending()).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toMatch(/without a `SpeciesPreview` spread.*FLM4002/);

    warn.mockClear();
    await wrapper.setProps({ species: null });
    expect(wrapper.vm.snapshot()).toBeNull();
    expect(warn).not.toHaveBeenCalled();

    warn.mockRestore();
    wrapper.unmount();
  });

  it('reads through a parent loading frame and reports it as pending', async () => {
    const client = new FakeClient();
    registerFragments(client.cache);
    const plugin = createFlamme({ client: asClient(client) }).plugin;
    client.writeArtifact(Info, { species: speciesPayload() }, { id: 1 });

    const frame = client.readTyped<{ species?: SpeciesPreview$key }>(Info, '_ROOT_', {
      id: 2,
    })?.species;
    if (frame === undefined) {
      throw new Error('the cold read produced no frame');
    }
    const wrapper = mount(FragmentInspector, {
      props: { species: frame },
      global: { plugins: [plugin] },
    });

    expect(wrapper.vm.isPending()).toBe(true);
    expect(isPending(wrapper.vm.snapshot())).toBe(true);

    await wrapper.setProps({ species: parentFor(client, 1) });
    expect(wrapper.vm.isPending()).toBe(false);
    expect(wrapper.vm.snapshot()?.name).toBe('Bulbasaur');
    wrapper.unmount();
  });

  it('composes nested fragments through the marker', async () => {
    const client = new FakeClient();
    registerFragments(client.cache);
    const plugin = createFlamme({ client: asClient(client) }).plugin;
    client.writeArtifact(Info, { species: speciesPayload() }, { id: 1 });

    const wrapper = mount(NestedPreview, {
      props: { species: parentFor(client, 1) },
      global: { plugins: [plugin] },
    });

    expect(wrapper.get('[data-testid="preview"]').text()).toBe('Bulbasaur');
    expect(wrapper.get('[data-testid="front"]').text()).toBe('/bulbasaur.png');

    client.cache.write({
      selection: SpriteInfo.selection,
      parent: 'Species:1',
      data: { sprites: { __typename: 'SpeciesSprites', front: '/ivysaur.png' } },
      variables: {},
    });
    client.flushNow();
    await flushPromises();

    expect(wrapper.get('[data-testid="front"]').text()).toBe('/ivysaur.png');
    expect(wrapper.get('[data-testid="preview"]').text()).toBe('Bulbasaur');
    wrapper.unmount();
  });

  it('preserves nested === identity and initial synchronous data through the real Client', () => {
    const client = new Client({
      keys: { Species: ['id'] },
      fetch: async () => ({ data: null }),
    });
    registerFragments(client.cache);
    client.cache.write({
      selection: Info.selection,
      data: { species: speciesPayload() },
      variables: { id: 1 },
    });
    const plugin = createFlamme({ client }).plugin;
    const speciesKey: SpriteInfo$key | null =
      client.readQuery(Info, { id: 1 }).data?.species ?? null;
    expect(speciesKey).not.toBeNull();

    let handle!: ReturnType<typeof useFragment<typeof SpriteInfo>>;
    const Host = defineComponent({
      setup() {
        handle = useFragment(() => speciesKey, SpriteInfo);
        return () => {
          const front = handle.data.value?.sprites.front;
          return h('div', typeof front === 'string' ? front : '');
        };
      },
    });

    const wrapper = mount(Host, { global: { plugins: [plugin] } });
    const initial = handle.data.value;
    expect(initial?.name).toBe('Bulbasaur');
    expect(initial?.sprites).toEqual({ front: '/bulbasaur.png' });

    client.cache.write({
      selection: {
        fields: {
          __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
          id: { type: 'ID', modifiers: 'Int!', keyRaw: 'id' },
          name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
        },
      },
      parent: 'Species:1',
      data: { __typename: 'Species', id: 1, name: 'Ivysaur' },
      variables: {},
    });
    client.flushNow();

    expect(handle.data.value?.name).toBe('Ivysaur');
    expect(handle.data.value?.sprites).toBe(initial?.sprites);

    wrapper.unmount();
    client.dispose();
  });
});

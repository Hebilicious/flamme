/**
 * Behaviour 10: the two loading predicates, re-exported and behaving per §8.7 on real handles.
 *
 * The composite case is the point: once the parent's own fields resolve, `isPending(parent)` is
 * `false` even though a nested field is still a frame, and `isPending(parent.moves)` is the check
 * for that nested field (the `@loading(cascade: continue)` consequence of §7.1).
 */
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import * as runtime from '@houdini-vue/runtime';

import { PendingValue, createHoudini, isLoaded, isPending } from '../src/index.js';
import {
  Info,
  infoPayload,
  registerFragments,
  speciesWithoutMoves,
} from './fakes/artifacts.js';
import { FakeClient, asClient } from './fakes/fake-client.js';
import SpeciesPanel from './fixtures/SpeciesPanel.vue';

describe('the loading predicates', () => {
  it('are the runtime’s own functions, re-exported', () => {
    expect(isPending).toBe(runtime.isPending);
    expect(isLoaded).toBe(runtime.isLoaded);
    expect(PendingValue).toBe(runtime.PendingValue);
  });

  it('are total: no value makes them throw', () => {
    const cyclic: Record<string, unknown> = {};
    cyclic['self'] = cyclic;
    for (const value of [null, undefined, Symbol('s'), () => undefined, cyclic, 0, 'text']) {
      expect(isPending(value)).toBe(false);
      expect(isLoaded(value)).toBe(true);
    }
    expect(isPending(PendingValue)).toBe(true);
    expect(isPending([PendingValue])).toBe(true);
    expect(isLoaded(PendingValue)).toBe(true);
  });

  it('reports false at a resolved parent and true at its pending nested field', async () => {
    const client = new FakeClient();
    registerFragments(client.cache);
    const plugin = createHoudini({ client: asClient(client) }).plugin;
    const wrapper = mount(SpeciesPanel, { props: { id: 1 }, global: { plugins: [plugin] } });
    const data = wrapper.vm.handle.data;

    // (1) nothing cached: the whole selection is a frame
    expect(isPending(data.value?.species)).toBe(true);
    expect(isPending(data.value?.species?.moves)).toBe(true);

    // (2) the species' own fields resolve while `moves` is still `@loading(count: 1)`
    client.writeArtifact(Info, { species: speciesWithoutMoves() }, { id: 1 });
    await flushPromises();

    expect(data.value?.species?.name).toBe('Bulbasaur');
    expect(isPending(data.value?.species)).toBe(false);
    expect(isLoaded(data.value?.species)).toBe(true);
    expect(isPending(data.value?.species?.moves)).toBe(true);
    expect(isPending(data.value?.species?.moves.edges)).toBe(true);

    // (3) the nested field resolves too
    client.writeArtifact(Info, infoPayload(), { id: 1 });
    await flushPromises();

    expect(isPending(data.value?.species)).toBe(false);
    expect(isPending(data.value?.species?.moves)).toBe(false);
    expect(isLoaded(data.value?.species)).toBe(true);
    wrapper.unmount();
  });
});

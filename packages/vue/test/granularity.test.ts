/**
 * Behaviour 3: reactivity granularity (§6.5, §8.2, D6).
 *
 * A component that reads one fragment does not re-render when an unrelated *record* changes or when a
 * field outside its selection changes: those writes never reach its cache key. A write the selection
 * does read rebuilds the snapshot, and a `computed` selector whose output is unchanged still blocks
 * the re-render (the identity gate). A change to the rendered value re-renders exactly once.
 */
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import { createHoudini } from '../src/index.js';
import { Info, SpeciesPreview, SpriteInfo, registerFragments, speciesPayload } from './fakes/artifacts.js';
import type { SpeciesPreview$key } from './fakes/artifacts.js';
import { FakeClient, asClient } from './fakes/fake-client.js';
import PreviewDexPanel from './fixtures/PreviewDexPanel.vue';
import PreviewPanel from './fixtures/PreviewPanel.vue';

/** The masked species object a parent hands to a child for `species(id: id)`. */
function parentFor(client: FakeClient, id: number): SpeciesPreview$key {
  const species = client.readMasked<{ species?: SpeciesPreview$key }>(Info.selection, '_ROOT_', { id })?.species;
  if (species === undefined) {
    throw new Error(`no masked species for id ${String(id)}`);
  }
  return species;
}

describe('reactivity granularity', () => {
  it('re-renders only the component whose rendered field changed', async () => {
    const client = new FakeClient();
    registerFragments(client.cache);
    const plugin = createHoudini({ client: asClient(client) }).plugin;
    client.writeArtifact(Info, { species: speciesPayload() }, { id: 1 });
    client.writeArtifact(Info, { species: speciesPayload({ id: 2, name: 'Ivysaur' }) }, { id: 2 });

    const first = { count: 0 };
    const second = { count: 0 };
    const one: VueWrapper = mount(PreviewPanel, {
      props: { species: parentFor(client, 1), counter: first },
      global: { plugins: [plugin] },
    });
    const two: VueWrapper = mount(PreviewPanel, {
      props: { species: parentFor(client, 2), counter: second },
      global: { plugins: [plugin] },
    });
    expect(one.get('[data-testid="preview-name"]').text()).toBe('Bulbasaur');
    expect(two.get('[data-testid="preview-name"]').text()).toBe('Ivysaur');

    // (1) an unrelated record: `Species:2`'s rendered field changes, `Species:1`'s component is untouched
    write(client, SpeciesPreview, 'Species:2', { __typename: 'Species', id: 2, name: 'Venusaur' });
    await flushPromises();
    expect(first.count).toBe(0);
    expect(second.count).toBe(1);
    expect(two.get('[data-testid="preview-name"]').text()).toBe('Venusaur');

    // (2) an unrelated field on the same record: `favorite` is in neither fragment's selection
    write(client, SpeciesPreview, 'Species:1', { __typename: 'Species', id: 1, favorite: true });
    await flushPromises();
    expect(first.count).toBe(0);
    expect(second.count).toBe(1);
    expect(one.get('[data-testid="preview-name"]').text()).toBe('Bulbasaur');

    // (3) the rendered field itself
    write(client, SpeciesPreview, 'Species:1', { __typename: 'Species', id: 1, name: 'Bulbasaur!' });
    await flushPromises();
    expect(first.count).toBe(1);
    expect(second.count).toBe(1);
    expect(one.get('[data-testid="preview-name"]').text()).toBe('Bulbasaur!');

    one.unmount();
    two.unmount();
  });

  it('does not re-render a computed selector whose output is unchanged', async () => {
    const client = new FakeClient();
    registerFragments(client.cache);
    const plugin = createHoudini({ client: asClient(client) }).plugin;
    client.writeArtifact(Info, { species: speciesPayload() }, { id: 1 });

    const counter = { count: 0 };
    const panel = mount(PreviewDexPanel, {
      props: { species: parentFor(client, 1), counter },
      global: { plugins: [plugin] },
    });
    expect(panel.get('[data-testid="preview-dex"]').text()).toBe('1');

    // `name` is inside the fragment's selection, so the snapshot is rebuilt and the selector runs
    // again; its output is `1` before and after, so the identity gate stops the re-render
    write(client, SpeciesPreview, 'Species:1', { __typename: 'Species', id: 1, name: 'Ivysaur' });
    await flushPromises();
    expect(counter.count).toBe(0);
    expect(panel.get('[data-testid="preview-dex"]').text()).toBe('1');

    // ... and the rendered value changing does re-render it
    write(client, SpeciesPreview, 'Species:1', { __typename: 'Species', id: 1, pokedexNumber: 2 });
    await flushPromises();
    expect(counter.count).toBe(1);
    expect(panel.get('[data-testid="preview-dex"]').text()).toBe('2');

    panel.unmount();
  });

  it('keeps a nested subtree identity and wakes only the fragment that reads it', async () => {
    const client = new FakeClient();
    registerFragments(client.cache);
    const plugin = createHoudini({ client: asClient(client) }).plugin;
    client.writeArtifact(Info, { species: speciesPayload() }, { id: 1 });

    const counter = { count: 0 };
    const panel = mount(PreviewPanel, {
      props: { species: parentFor(client, 1), counter },
      global: { plugins: [plugin] },
    });

    // `sprites.front` belongs to the *SpriteInfo* spread on the same record, not to SpeciesPreview
    write(client, SpriteInfo, 'Species:1', {
      sprites: { __typename: 'SpeciesSprites', front: '/ivysaur.png' },
    });
    await flushPromises();
    expect(counter.count).toBe(0);

    // the rendered field still changes exactly once
    write(client, SpeciesPreview, 'Species:1', { __typename: 'Species', id: 1, name: 'Ivysaur' });
    await flushPromises();
    expect(counter.count).toBe(1);
    panel.unmount();
  });
});

/** Writes one record through a fragment's own selection, then delivers the notification. */
function write(
  client: FakeClient,
  artifact: { readonly selection: Parameters<FakeClient['writeArtifact']>[0]['selection'] },
  parent: string,
  data: Record<string, unknown>,
): void {
  client.cache.write({ selection: artifact.selection, data, parent, variables: {} });
  client.flushNow();
}

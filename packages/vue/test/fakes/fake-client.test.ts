/** Harness self-test: the fake client over the real cache does what the Vue tests assume. */
import { describe, expect, it } from 'vitest';

import { isPending } from '@houdini-vue/runtime';

import { Info, NameOnly, registerFragments, infoPayload, speciesPayload } from './artifacts.js';
import { FakeClient } from './fake-client.js';

function createClient(): FakeClient {
  const client = new FakeClient();
  registerFragments(client.cache);
  return client;
}

const speciesReference = {
  parent: 'Species:1',
  variables: { id: 1 },
};

describe('the fake client', () => {
  it('writes a payload through the Info selection and reads it back masked', () => {
    const client = createClient();
    client.writeArtifact(Info, infoPayload(), { id: 1 });

    const result = client.readQuery(Info, { id: 1 });
    const species = result.data?.species;
    expect(species, 'the species branch is loaded').not.toBeNull();
    expect(species?.name).toBe('Bulbasaur');
    expect(species?.pokedexNumber).toBe(1);
    // masking: the parent reads its own fields and the marker, never the fragment's fields
    expect(Object.keys(species ?? {})).toContain(' $fragments');
    expect(result.partial).toBe(false);
  });

  it('notifies a fragment subscription and re-reads through the marker', () => {
    const client = createClient();
    client.writeArtifact(Info, infoPayload(), { id: 1 });

    const seen: unknown[] = [];
    const unsubscribe = client.subscribeFragment(NameOnly, speciesReference, (result) => {
      seen.push(result.data);
    });
    expect(client.cache.subscriptions.size).toBe(1);

    client.cache.write({
      selection: NameOnly.selection,
      parent: 'Species:1',
      data: { __typename: 'Species', id: 1, name: 'Ivysaur' },
      variables: { id: 1 },
    });
    client.flushNow();

    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ name: 'Ivysaur' });
    unsubscribe();
    expect(client.cache.subscriptions.size).toBe(0);
  });

  it('reports a fragment whose field was not written as pending', () => {
    const client = createClient();
    client.cache.write({
      selection: Info.selection,
      data: { species: { __typename: 'Species', id: 1, name: 'Bulbasaur' } },
      variables: { id: 1 },
    });
    client.flushNow();

    const result = client.readQuery(Info, { id: 1 });
    expect(result.partial).toBe(true);
    // the species container holds placeholders of its own (`pokedexNumber`, `favorite`, ...)
    expect(isPending(result.data?.species)).toBe(true);
    expect(isPending(result.data?.species)).toBe(true);
  });

  it('reads a fresh record as a marked loading frame', () => {
    const client = createClient();
    const result = client.readQuery(Info, { id: 1 });

    expect(result.data?.species).toBeDefined();
    expect(isPending(result.data?.species)).toBe(true);
  });

  it('keeps the snapshot identity when a field outside the selection changes', () => {
    const client = createClient();
    client.writeArtifact(Info, infoPayload(), { id: 1 });
    const before = client.readFragment(NameOnly, speciesReference).data;
    const notified: unknown[] = [];
    const unsubscribe = client.subscribeFragment(NameOnly, speciesReference, (result) => {
      notified.push(result.data);
    });

    client.cache.write({
      selection: Info.selection,
      parent: 'Species:1',
      data: speciesPayload({ favorite: true }),
      variables: { id: 1 },
    });
    client.flushNow();
    const after = client.readFragment(NameOnly, speciesReference).data;

    expect(after).toMatchObject({ name: 'Bulbasaur' });
    // field-scoped dirty keys: a field the selection does not read never wakes it (§6.12)
    expect(notified).toHaveLength(0);
    expect(after).toBe(before);
    unsubscribe();
  });
});

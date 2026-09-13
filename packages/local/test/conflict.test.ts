/**
 * The conflict policy: last write wins per field, with the server authoritative once it answers.
 *
 * The cases this file pins are the ones the policy is honest about, and the last test states the
 * case it does not cover (a concurrent remote edit to the same field is overwritten by the replay).
 */
import { describe, expect, it } from 'vitest';

import { infoArtifact, setNameArtifact, toggleFavoriteArtifact } from './fixture/documents.js';
import {
  createHarness,
  flushQueue,
  namePayload,
  setNameData,
  speciesData,
  toggleData,
  togglePayload,
} from './fixture/harness.js';

describe('conflicts', () => {
  it('lets the server value win when the response disagrees with the local write', async () => {
    const harness = createHarness();
    await harness.client.query(infoArtifact(), { variables: { id: 1 } });
    expect(harness.readSpecies()?.favorite).toBe(false);
    harness.transport.online = false;

    // the local intent says true
    await harness.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    expect(harness.readSpecies()?.favorite).toBe(true);

    // the server answers false: it is authoritative, and the local guess disappears
    harness.transport.script = () => ({ data: toggleData(false) });
    harness.transport.online = true;
    await harness.local.flush();
    await flushQueue();

    expect(harness.local.status.pending).toBe(0);
    expect(harness.readSpecies()?.favorite).toBe(false);
    expect(harness.client.serialize().records['Species:1']?.['favorite']).toBe(false);
    harness.dispose();
  });

  it('keeps a field the response does not mention on its base value', async () => {
    const harness = createHarness();
    await harness.client.query(infoArtifact(), { variables: { id: 1 } });
    harness.transport.online = false;
    // the local write touches `name`; the response only carries `favorite`, so the local `name`
    // disappears with the layer and the base value is visible again
    await harness.local.mutate(setNameArtifact(), {
      variables: { id: 1, name: 'Ivysaur' },
      optimistic: namePayload('Ivysaur'),
    });
    expect(harness.readSpecies()?.name).toBe('Ivysaur');

    harness.transport.script = () => ({ data: { setName: { species: { __typename: 'Species', id: 1 } } } });
    harness.transport.online = true;
    await harness.local.flush();
    await flushQueue();
    expect(harness.readSpecies()?.name).toBe('Bulbasaur');
    harness.dispose();
  });

  it('applies the response of each queued mutation in order, so the last one wins', async () => {
    const harness = createHarness();
    await harness.client.query(infoArtifact(), { variables: { id: 1 } });
    harness.transport.online = false;
    await harness.local.mutate(setNameArtifact(), {
      variables: { id: 1, name: 'Ivysaur' },
      optimistic: namePayload('Ivysaur'),
    });
    await harness.local.mutate(setNameArtifact(), {
      variables: { id: 1, name: 'Venusaur' },
      optimistic: namePayload('Venusaur'),
    });
    expect(harness.readSpecies()?.name).toBe('Venusaur');

    // the server answers each rename with a name it chose itself
    let answer = 0;
    harness.transport.script = () => {
      answer += 1;
      return { data: setNameData(answer === 1 ? 'SERVER-1' : 'SERVER-2') };
    };
    harness.transport.online = true;
    await harness.local.flush();
    await flushQueue();

    expect(harness.transport.calls.map((call) => call.variables['name'])).toEqual([
      undefined,
      'Ivysaur',
      'Venusaur',
    ]);
    expect(harness.readSpecies()?.name).toBe('SERVER-2');
    harness.dispose();
  });

  it('reports the remote value after a rebase, and keeps the local intent in the queue', async () => {
    const harness = createHarness();
    harness.transport.script = () => ({ data: speciesData({ name: 'Remote', favorite: false }) });
    await harness.client.query(infoArtifact(), { variables: { id: 1 } });
    harness.transport.online = false;
    await harness.local.mutate(setNameArtifact(), {
      variables: { id: 1, name: 'Local' },
      optimistic: namePayload('Local'),
    });
    // a confirmed write from elsewhere lands while the local intent is pending: the local layer is
    // on top, so the local value is what the app renders
    harness.transport.script = () => ({ data: speciesData({ name: 'Remote again', favorite: true }) });
    await harness.client.query(infoArtifact(), { variables: { id: 1 }, policy: 'NetworkOnly' });
    await flushQueue();
    expect(harness.readSpecies()?.name).toBe('Local');
    expect(harness.readSpecies()?.favorite).toBe(true);
    harness.dispose();
  });

  it('does not cover a concurrent remote edit to the field being replayed', async () => {
    const harness = createHarness();
    await harness.client.query(infoArtifact(), { variables: { id: 1 } });
    harness.transport.online = false;
    await harness.local.mutate(setNameArtifact(), {
      variables: { id: 1, name: 'Local' },
      optimistic: namePayload('Local'),
    });
    // another client renamed the species in the meantime; this replay overwrites it and the local
    // snapshot never learns the intermediate value (documented limitation, no version check)
    let renames = 0;
    harness.transport.script = (request) => {
      renames += 1;
      return { data: setNameData(String(request.variables['name'])) };
    };
    harness.transport.online = true;
    await harness.local.flush();
    await flushQueue();
    expect(renames).toBe(1);
    expect(harness.readSpecies()?.name).toBe('Local');
    harness.dispose();
  });
});

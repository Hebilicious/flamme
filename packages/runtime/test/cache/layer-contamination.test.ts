/**
 * The write layer rule (§6.2, §6.10 rule 6): a network payload is *confirmed* data and belongs to
 * the **base** layer, while only a mutation's optimistic payload belongs to the mutation's layer.
 *
 * The reviewer's `attacks/mutations/layer-contamination.test.ts` and
 * `attacks/ssr/a3-optimistic-serialize.test.ts` (case b) show the failure: `writeSelection` used to
 * default an explicit-layer-less write to `storage.topLayer()`, so any request answered while an
 * optimistic layer was open wrote *into* that layer. `serialize()` is base-only, so the confirmed
 * data vanished from the wire, and the mutation's rollback destroyed it in memory too.
 */
import { describe, expect, it } from 'vitest';

import { createClient } from '../../src/index.js';
import { createMockTransport, flush } from '../helpers/mockTransport.js';

/** The `species.name` a masked `Info` result carries, without asserting the result's shape. */
function speciesName(data: unknown): unknown {
  if (typeof data !== 'object' || data === null) {
    return undefined;
  }
  const species = (data as { readonly species?: unknown }).species;
  if (typeof species !== 'object' || species === null) {
    return undefined;
  }
  return (species as { readonly name?: unknown }).name;
}
import {
  DEFAULT_KEYS,
  INFO_VARIABLES,
  KEYS,
  infoArtifact,
  infoArtifactWithoutLoading,
  infoPayload,
  toggleFavoriteArtifact,
  type ToggleData,
} from '../client/fixture.js';

/** Rounds of macrotasks: the pipeline, the cache flush and the store's commit all run. */
const settle = async (count = 4): Promise<void> => {
  await Promise.all(Array.from({ length: count }, () => flush()));
};

describe('a network write never lands in an open optimistic layer', () => {
  it('keeps a confirmed query payload in serialize() while a mutation layer is open', async () => {
    const mock = createMockTransport();
    const client = createClient({ fetch: mock.fetch, keys: KEYS, defaultKeys: DEFAULT_KEYS });

    // the mutation is parked (no responder) and its optimistic layer is open
    const mutation = client.observe<ToggleData>({
      artifact: toggleFavoriteArtifact(),
      variables: { id: 9 },
    });
    const pending = mutation.send({
      variables: { id: 9 },
      optimistic: {
        toggleFavorite: {
          __typename: 'ToggleFavoritePayload',
          species: { __typename: 'Species', id: 9, favorite: true, name: 'GHOST-OPTIMISTIC' },
        },
      },
    });
    await settle();

    // a different request is answered while that layer is open
    const snapshot = infoPayload({ name: 'CONFIRMED-QUERY-DATA' });
    mock.respond('Info', { data: snapshot });
    await client.query(infoArtifact(), { variables: { ...INFO_VARIABLES } });
    client.flushNow();

    const live = client.readQuery(infoArtifact(), { ...INFO_VARIABLES }).data;
    const serialized = client.serialize();

    expect(speciesName(live)).toBe('CONFIRMED-QUERY-DATA');
    // the confirmed record is base-layer data, so the wire snapshot carries it…
    expect(serialized.records['Species:1']?.['name']).toBe('CONFIRMED-QUERY-DATA');
    // …and the optimistic record is still layer-only
    expect(serialized.records['Species:9']).toBeUndefined();

    // the mutation fails: the rollback must not take the confirmed payload with it
    mock.respond('ToggleFavorite', { fail: 'network' });
    await pending.catch(() => undefined);
    client.flushNow();
    await settle();

    const after = client.readQuery(infoArtifactWithoutLoading(), { ...INFO_VARIABLES });
    expect(after.data).not.toBeNull();
    expect(speciesName(after.data)).toBe('CONFIRMED-QUERY-DATA');
    expect(client.serialize().records['Species:1']?.['name']).toBe('CONFIRMED-QUERY-DATA');
  });

  it('writes an optimistic payload into the mutation layer only, and resolves it on success', async () => {
    const mock = createMockTransport();
    const client = createClient({ fetch: mock.fetch, keys: KEYS, defaultKeys: DEFAULT_KEYS });

    const artifact = toggleFavoriteArtifact();
    const mutation = client.observe<ToggleData>({ artifact, variables: { id: 9 } });
    const pending = mutation.send({
      variables: { id: 9 },
      optimistic: {
        toggleFavorite: {
          __typename: 'ToggleFavoritePayload',
          species: { __typename: 'Species', id: 9, favorite: true, name: 'GHOST-OPTIMISTIC' },
        },
      },
    });
    await settle();

    // live reads see the optimistic value while the wire snapshot does not (§6.10 rule 6)
    expect(client.serialize().records['Species:9']).toBeUndefined();
    expect(client.cache.storage.hasRecord('Species:9')).toBe(true);

    mock.respond('ToggleFavorite', {
      data: {
        toggleFavorite: {
          __typename: 'ToggleFavoritePayload',
          species: { __typename: 'Species', id: 9, favorite: true, name: 'Species 9' },
        },
      },
    });
    await pending;
    client.flushNow();
    await settle();

    // the layer resolved into the base: the confirmed value is now on the wire
    expect(client.serialize().records['Species:9']?.['name']).toBe('Species 9');
  });
});

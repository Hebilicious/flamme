// @vitest-environment jsdom
/**
 * The seam against the real local-first store.
 *
 * `@flamme/effect` does not depend on `@flamme/local`; it declares the one method it calls, and this
 * suite passes the real `LocalFirst` in to prove the declaration fits. What it pins is the whole
 * point of the seam: a write made offline **resolves through the Effect path** with `queued`, the
 * optimistic write is visible in the atoms while it is queued, the queue's own status counts it, and
 * draining the queue confirms the mutation and updates the atoms.
 */
import * as AsyncResult from 'effect/unstable/reactivity/AsyncResult';
import type * as Atom from 'effect/unstable/reactivity/Atom';
import * as AtomRegistry from 'effect/unstable/reactivity/AtomRegistry';
import * as Option from 'effect/Option';
import { createLocalFirst, memoryAdapter } from '@flamme/local';
import type { LocalFirst } from '@flamme/local';
import { NetworkError, createClient } from '@flamme/runtime';
import { describe, expect, it } from 'vitest';

import { Flamme, clientLayer, mutate } from '../src/index.js';
import { createFlammeAtoms } from '../src/vue/index.js';
import { countingTransport, settle, waitFor } from './vue/harness.js';
import { SetFavourite, SpeciesFavourite, favouritePayload, speciesPayload } from './vue/fixture.js';
import * as Effect from 'effect/Effect';

/** A store over a real client whose transport can be taken offline. */
function offlineStore(options: { favourite?: boolean } = {}) {
  const state = { online: false, failing: false };
  const wire = countingTransport((request) => {
    if (state.failing) {
      throw new NetworkError('offline');
    }
    return request.operationName === 'SetFavourite'
      ? { data: favouritePayload(1, options.favourite ?? true) }
      : { data: speciesPayload(1, 'Bulbasaur', options.favourite ?? true) };
  });
  const client = createClient({ fetch: wire.fetch });
  const local: LocalFirst = createLocalFirst({
    client,
    adapter: memoryAdapter(),
    online: () => state.online,
    events: null,
    schedule: () => () => undefined,
  });
  return { state, wire, client, local };
}

describe('the Effect path through the queue', () => {
  it('resolves queued offline, and confirmed once the queue drains', async () => {
    const { state, wire, client, local } = offlineStore();
    await local.restore();
    const layer = clientLayer(client, { local });
    // the record the query reads is on the device before it goes offline
    state.online = true;
    await client.query(SpeciesFavourite, { variables: { id: 1 } });
    state.online = false;
    wire.calls.length = 0;

    const queued = await Effect.runPromise(
      mutate(SetFavourite, {
        variables: { id: 1, favourite: true },
        optimistic: { setFavourite: { __typename: 'Species', id: 1, favourite: true } },
      }).pipe(Effect.provide(layer)),
    );

    expect(queued).toEqual({ status: 'queued', id: expect.any(String) });
    expect(local.status.pending).toBe(1);
    expect(wire.calls).toHaveLength(0);
    // the optimistic write is the device's state, not the server's
    expect(client.readQuery(SpeciesFavourite, { id: 1 }).data).toEqual({
      species: { id: 1, favourite: true },
    });

    state.online = true;
    await local.flush();

    expect(local.status.pending).toBe(0);
    expect(wire.calls.map((call) => call.name)).toEqual(['SetFavourite']);
    expect(client.readQuery(SpeciesFavourite, { id: 1 }).data).toEqual({
      species: { id: 1, favourite: true },
    });
    client.dispose();
  });

  it('is still queued when the transport fails while online: the queue owns the retry', async () => {
    const { state, wire, client, local } = offlineStore();
    await local.restore();
    // the platform says online, so the queue does try to deliver: the transport is what fails
    state.online = true;
    state.failing = true;
    const layer = clientLayer(client, { local });

    const outcome = await Effect.runPromise(
      mutate(SetFavourite, { variables: { id: 1, favourite: true } }).pipe(Effect.provide(layer)),
    );

    expect(outcome.status).toBe('queued');
    expect(wire.calls.length).toBeGreaterThanOrEqual(1);
    expect(local.status.pending).toBe(1);
    client.dispose();
  });

  it('parks a mutation the server rejects with a GraphQL error, as a typed failure', async () => {
    const wire = countingTransport(() => ({
      data: null,
      errors: [{ message: 'favourite is not allowed' }],
    }));
    const client = createClient({ fetch: wire.fetch });
    const local = createLocalFirst({
      client,
      adapter: memoryAdapter(),
      online: () => true,
      events: null,
      schedule: () => () => undefined,
    });
    await local.restore();

    const result = await Effect.runPromise(
      mutate(SetFavourite, { variables: { id: 1, favourite: true } }).pipe(
        Effect.provide(clientLayer(client, { local })),
        Effect.catchTag('FlammeParkedError', (error) => Effect.succeed(error.id)),
      ),
    );

    expect(typeof result).toBe('string');
    expect(local.queue).toHaveLength(1);
    client.dispose();
  });

  it('is the queue the Flamme service carries', async () => {
    const { client, local } = offlineStore();
    await local.restore();

    const seen = await Effect.runPromise(
      Effect.gen(function* () {
        return (yield* Flamme).queue;
      }).pipe(Effect.provide(clientLayer(client, { local }))),
    );

    expect(seen).toBe(local);
    client.dispose();
  });
});

describe('the atoms over a queued write', () => {
  it('shows the optimistic value while queued, and the confirmed value after the drain', async () => {
    const { state, client, local } = offlineStore();
    await local.restore();
    const atoms = createFlammeAtoms(clientLayer(client, { local }), {
      registry: AtomRegistry.make(),
    });

    // seed the cache with the server's current value, through the atoms
    state.online = true;
    const species = atoms.query(SpeciesFavourite, { id: 1 });
    const unmountQuery = atoms.registry.mount(species);
    await waitForSuccess(atoms, species);
    expect(
      AsyncResult.value(atoms.registry.get(species)).pipe(Option.getOrNull)?.species?.favourite,
    ).toBe(true);
    state.online = false;

    const mutation = atoms.mutate(SetFavourite);
    const unmountMutation = atoms.registry.mount(mutation);
    atoms.registry.set(mutation, {
      variables: { id: 1, favourite: false },
      optimistic: { setFavourite: { __typename: 'Species', id: 1, favourite: false } },
    });
    await waitForSuccess(atoms, mutation);
    await settle();

    // the atom carries the queue's outcome …
    expect(AsyncResult.value(atoms.registry.get(mutation)).pipe(Option.getOrNull)).toEqual({
      status: 'queued',
      id: expect.any(String),
    });
    // … and the query atom already shows the offline write
    expect(
      AsyncResult.value(atoms.registry.get(species)).pipe(Option.getOrNull)?.species?.favourite,
    ).toBe(false);
    expect(local.status.pending).toBe(1);

    state.online = true;
    await local.flush();
    await settle();

    expect(local.status.pending).toBe(0);
    expect(
      AsyncResult.value(atoms.registry.get(species)).pipe(Option.getOrNull)?.species?.favourite,
    ).toBe(true);

    unmountMutation();
    unmountQuery();
    atoms.dispose();
    client.dispose();
  });
});

/** Waits for an `AsyncResult` atom to hold a success. */
async function waitForSuccess(
  atoms: { readonly registry: AtomRegistry.AtomRegistry },
  atom: Atom.Atom<AsyncResult.AsyncResult<unknown, unknown>>,
): Promise<void> {
  return waitFor(() => AsyncResult.isSuccess(atoms.registry.get(atom)));
}

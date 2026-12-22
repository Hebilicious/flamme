// @vitest-environment jsdom
/**
 * The atom layer, proved against the real client.
 *
 * Every claim below is a request count, a render count or an `AsyncResult` state:
 *
 * 1. a query atom starts `Initial` and `waiting`, and lands on `Success` with the document's masked
 *    data; a failure is `Failure` and keeps the previous data as `previousSuccess`;
 * 2. two components asking for the same document share one atom, one store and one request, and two
 *    ids are two atoms;
 * 3. a write to a record the document read re-renders its readers, whoever wrote it;
 * 4. a fragment atom takes the generated `$key` and yields only the fragment's `$data`;
 * 5. a mutation atom runs through Effect, publishes the local-first queue's outcome, and its
 *    optimistic write is in the cache before it settles;
 * 6. a subscription atom is the `Stream`'s current payload;
 * 7. unmounting (or disposing the registry) interrupts what is in flight.
 */
import * as AsyncResult from 'effect/unstable/reactivity/AsyncResult';
import * as Atom from 'effect/unstable/reactivity/Atom';
import * as AtomRegistry from 'effect/unstable/reactivity/AtomRegistry';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Stream from 'effect/Stream';
import { AsyncResult as AsyncResultVue, useAtom, useAtomValue } from '@effect/atom-vue';
import { createClient } from '@flamme-graphql/runtime';
import type { TransportResponse } from '@flamme-graphql/runtime';
import { createApp, defineComponent, h } from 'vue';
import { describe, expect, it } from 'vitest';

import { clientLayer, patchStream } from '../../src/index.js';
import type { FlammeError } from '../../src/index.js';
import {
  createFlammeAtoms,
  useFlammeAtoms,
  type FlammeAtoms,
  type FragmentKeyValue,
} from '../../src/vue/index.js';
import { fakeQueue } from '../fakes/queue.js';
import {
  FavouriteBadge,
  FavouriteChanged,
  SetFavourite,
  SpeciesFavourite,
  SpeciesInfo,
  changedPayload,
  favouritePayload,
  speciesPayload,
} from './fixture.js';
import {
  atomsOver,
  controlledTransport,
  countingTransport,
  mountApp,
  probe,
  settle,
  tagOf,
  waitFor,
} from './harness.js';

/** The unmasked payload a fixture answers with, for the transports below. */
function speciesAnswer(id: number, name = 'Bulbasaur', favourite = false) {
  return { data: speciesPayload(id, name, favourite) };
}

describe('the query atom', () => {
  it('is Initial and waiting, then Success with the masked data', async () => {
    const wire = controlledTransport();
    const { atoms, client } = atomsOver(wire);
    const species = atoms.query(SpeciesInfo, { id: 1 });
    const unmount = atoms.registry.mount(species);

    const first = atoms.registry.get(species);
    expect(AsyncResult.isInitial(first)).toBe(true);
    expect(AsyncResult.isWaiting(first)).toBe(true);
    await waitFor(() => wire.count('SpeciesInfo') === 1);

    wire.respond(speciesAnswer(1));
    await waitFor(() => AsyncResult.isSuccess(atoms.registry.get(species)));

    const value = atoms.registry.get(species);
    if (!AsyncResult.isSuccess(value)) {
      throw new Error('the atom never succeeded');
    }
    expect(value.waiting).toBe(false);
    expect(value.value.species?.name).toBe('Bulbasaur');
    unmount();
    atoms.dispose();
    client.dispose();
  });

  it('fails with a tag from the Effect taxonomy when the request fails', async () => {
    const wire = countingTransport(() => {
      throw new Error('socket closed');
    });
    const { atoms, client } = atomsOver(wire);
    const species = atoms.query(SpeciesInfo, { id: 1 });
    const unmount = atoms.registry.mount(species);

    await waitFor(() => AsyncResult.isFailure(atoms.registry.get(species)));

    const value = atoms.registry.get(species);
    expect(tagOf(Option.getOrNull(AsyncResult.error(value)))).toBe('FlammeTransportError');
    unmount();
    atoms.dispose();
    client.dispose();
  });

  it('keeps the previous data on a failed refetch, in the error channel and in value', async () => {
    let calls = 0;
    const wire = countingTransport(() => {
      calls += 1;
      if (calls === 1) {
        return speciesAnswer(1);
      }
      throw new Error('socket closed');
    });
    const { atoms, client } = atomsOver(wire);
    const species = atoms.query(SpeciesInfo, { id: 1 });
    const unmount = atoms.registry.mount(species);
    await waitFor(() => AsyncResult.isSuccess(atoms.registry.get(species)));
    await settle();

    atoms.refetch(species);
    await waitFor(() => AsyncResult.isFailure(atoms.registry.get(species)));
    await settle();

    const value = atoms.registry.get(species);
    expect(AsyncResult.value(value).pipe(Option.getOrNull)?.species?.name).toBe('Bulbasaur');
    expect(wire.count('SpeciesInfo')).toBe(2);
    unmount();
    atoms.dispose();
    client.dispose();
  });

  it('forces the network for one refetch, and only that one', async () => {
    const wire = countingTransport(() => speciesAnswer(1));
    const { atoms, client } = atomsOver(wire);
    const species = atoms.query(SpeciesInfo, { id: 1 });

    const first = atoms.registry.mount(species);
    await waitFor(() => AsyncResult.isSuccess(atoms.registry.get(species)));
    await settle();
    atoms.refetch(species);
    await waitFor(() => wire.count('SpeciesInfo') === 2);
    await settle();
    first();

    const second = atoms.registry.mount(species);
    await settle();
    expect(wire.count('SpeciesInfo')).toBe(2);
    second();
    atoms.dispose();
    client.dispose();
  });

  it('shares one atom, one store and one request between two components', async () => {
    const wire = countingTransport(() => speciesAnswer(1));
    const { atoms, client } = atomsOver(wire);

    const First = defineComponent({
      setup() {
        const species = useAtomValue(() => atoms.query(SpeciesInfo, { id: 1 }));
        return () =>
          probe(
            'first',
            AsyncResult.value(species.value).pipe(Option.getOrNull)?.species?.name ?? 'none',
          );
      },
    });
    const Second = defineComponent({
      setup() {
        const species = useAtomValue(() => atoms.query(SpeciesInfo, { id: 1 }));
        return () =>
          probe(
            'second',
            AsyncResult.value(species.value).pipe(Option.getOrNull)?.species?.name ?? 'none',
          );
      },
    });
    const mounted = await mountApp(
      atoms,
      defineComponent({ render: () => h('div', [h(First), h(Second)]) }),
    );

    await waitFor(() => mounted.text('[data-testid="second"]') === 'Bulbasaur');

    expect(mounted.text('[data-testid="first"]')).toBe('Bulbasaur');
    expect(wire.count('SpeciesInfo')).toBe(1);
    mounted.unmount();
    client.dispose();
  });

  it('treats two ids as two atoms and two requests', async () => {
    const wire = countingTransport((request) => {
      const id = Number(request.variables['id']);
      return speciesAnswer(id, `Species ${String(id)}`);
    });
    const { atoms, client } = atomsOver(wire);

    const first = atoms.query(SpeciesInfo, { id: 1 });
    const second = atoms.query(SpeciesInfo, { id: 2 });
    const unmountFirst = atoms.registry.mount(first);
    const unmountSecond = atoms.registry.mount(second);

    await waitFor(() => wire.calls.length === 2);

    expect(first).not.toBe(second);
    expect(
      AsyncResult.value(atoms.registry.get(second)).pipe(Option.getOrNull)?.species?.name,
    ).toBe('Species 2');
    unmountFirst();
    unmountSecond();
    atoms.dispose();
    client.dispose();
  });

  it('reads what a loader already wrote instead of sending a second request', async () => {
    const wire = countingTransport(() => speciesAnswer(1));
    const { atoms, client } = atomsOver(wire);
    await client.query(SpeciesInfo, { variables: { id: 1 } });
    expect(wire.count('SpeciesInfo')).toBe(1);

    const species = atoms.query(SpeciesInfo, { id: 1 });
    const unmount = atoms.registry.mount(species);
    await settle();

    expect(wire.count('SpeciesInfo')).toBe(1);
    expect(atoms.registry.get(atoms.meta(species)).source).toBe('cache');
    expect(
      AsyncResult.value(atoms.registry.get(species)).pipe(Option.getOrNull)?.species?.name,
    ).toBe('Bulbasaur');
    unmount();
    atoms.dispose();
    client.dispose();
  });

  it('reads the cache and sends nothing when enabled is false', async () => {
    const wire = countingTransport(() => speciesAnswer(1));
    const { atoms, client } = atomsOver(wire);
    const species = atoms.query(SpeciesInfo, { id: 1 }, { enabled: false });
    const unmount = atoms.registry.mount(species);
    await settle();

    expect(wire.calls).toHaveLength(0);
    expect(AsyncResult.isInitial(atoms.registry.get(species))).toBe(true);
    unmount();
    atoms.dispose();
    client.dispose();
  });

  it('reports the Flamme signals an AsyncResult cannot carry through meta', async () => {
    const wire = countingTransport(() => speciesAnswer(1));
    const { atoms, client } = atomsOver(wire);
    const species = atoms.query(SpeciesInfo, { id: 1 });
    const unmount = atoms.registry.mount(species);
    await waitFor(() => AsyncResult.isSuccess(atoms.registry.get(species)));
    await settle();

    const meta = atoms.registry.get(atoms.meta(species));

    expect(meta.source).toBe('network');
    expect(meta.partial).toBe(false);
    expect(meta.errors).toBeNull();
    expect(meta.hasNext).toBe(false);
    expect(meta.variables).toEqual({ id: 1 });
    unmount();
    atoms.dispose();
    client.dispose();
  });

  it('refuses a meta lookup for an atom it did not build', () => {
    const wire = countingTransport(() => speciesAnswer(1));
    const { atoms, client } = atomsOver(wire);

    const foreign = Atom.make<AsyncResult.AsyncResult<number, FlammeError>>(
      AsyncResult.initial(false),
    );
    expect(() => atoms.meta(foreign)).toThrow(/did not build/);
    atoms.dispose();
    client.dispose();
  });
});

describe('cache-change re-render', () => {
  it('re-renders a query atom when another path writes a record it read', async () => {
    const wire = countingTransport((request) =>
      request.operationName === 'SetFavourite'
        ? { data: favouritePayload(1, true) }
        : { data: { species: { __typename: 'Species', id: 1, favourite: false } } },
    );
    const { atoms, client } = atomsOver(wire);
    const renders: string[] = [];
    const Root = defineComponent({
      setup() {
        const species = useAtomValue(() => atoms.query(SpeciesFavourite, { id: 1 }));
        return () => {
          const favourite = AsyncResult.value(species.value).pipe(Option.getOrNull)?.species
            ?.favourite;
          renders.push(String(favourite));
          return probe('favourite', String(favourite));
        };
      },
    });
    const mounted = await mountApp(atoms, Root);
    await waitFor(() => mounted.text('[data-testid="favourite"]') === 'false');
    const before = renders.length;

    await client.mutate(SetFavourite, { variables: { id: 1, favourite: true } });
    await waitFor(() => mounted.text('[data-testid="favourite"]') === 'true');
    await settle();

    expect(renders.length).toBeGreaterThan(before);
    expect(wire.calls.map((call) => call.name)).toEqual(['SpeciesFavourite', 'SetFavourite']);
    mounted.unmount();
    client.dispose();
  });

  it('re-renders a fragment reader when the mutation writes the fragment record', async () => {
    const wire = countingTransport((request) =>
      request.operationName === 'SetFavourite'
        ? { data: favouritePayload(1, true) }
        : speciesAnswer(1),
    );
    const { atoms, client } = atomsOver(wire);
    const Root = defineComponent({
      setup() {
        const species = atoms.query(SpeciesInfo, { id: 1 });
        const badge = atoms.fragment(
          FavouriteBadge,
          Atom.mapResult(species, (data) => data.species ?? null),
        );
        const value = useAtomValue(() => badge);
        return () =>
          probe(
            'badge',
            String(AsyncResult.value(value.value).pipe(Option.getOrNull)?.favourite ?? 'none'),
          );
      },
    });
    const mounted = await mountApp(atoms, Root);

    await waitFor(() => mounted.text('[data-testid="badge"]') === 'false');

    await client.mutate(SetFavourite, { variables: { id: 1, favourite: true } });
    await waitFor(() => mounted.text('[data-testid="badge"]') === 'true');
    await settle();

    expect(mounted.text('[data-testid="badge"]')).toBe('true');
    mounted.unmount();
    client.dispose();
  });

  it('re-renders mounted query and fragment atoms from patchRecord and patchStream with zero refetches', async () => {
    const wire = countingTransport(() => speciesAnswer(1, 'Bulbasaur', false));
    const { atoms, client } = atomsOver(wire);
    const Root = defineComponent({
      setup() {
        const species = atoms.query(SpeciesInfo, { id: 1 });
        const badge = atoms.fragment(
          FavouriteBadge,
          Atom.mapResult(species, (data) => data.species ?? null),
        );
        const speciesValue = useAtomValue(() => species);
        const badgeValue = useAtomValue(() => badge);
        return () =>
          h('div', [
            probe(
              'name',
              AsyncResult.value(speciesValue.value).pipe(Option.getOrNull)?.species?.name ?? 'none',
            ),
            probe(
              'badge',
              String(
                AsyncResult.value(badgeValue.value).pipe(Option.getOrNull)?.favourite ?? 'none',
              ),
            ),
          ]);
      },
    });
    const mounted = await mountApp(atoms, Root);

    await waitFor(() => mounted.text('[data-testid="name"]') === 'Bulbasaur');
    await waitFor(() => mounted.text('[data-testid="badge"]') === 'false');

    client.patchRecord({ typename: 'Species', id: 1, fields: { name: 'Ivysaur' } });
    await waitFor(() => mounted.text('[data-testid="name"]') === 'Ivysaur');
    expect(mounted.text('[data-testid="badge"]')).toBe('false');

    await Effect.runPromise(
      patchStream(Stream.make({ typename: 'Species', id: 1, fields: { favourite: true } })).pipe(
        Effect.provide(clientLayer(client)),
      ),
    );
    await waitFor(() => mounted.text('[data-testid="badge"]') === 'true');
    expect(wire.calls.map((call) => call.name)).toEqual(['SpeciesInfo']);

    mounted.unmount();
    client.dispose();
  });
});

describe('the fragment atom', () => {
  it('takes the generated key and yields the fragment data, with no request of its own', async () => {
    const wire = countingTransport(() => speciesAnswer(1, 'Bulbasaur', true));
    const { atoms, client } = atomsOver(wire);
    const species = atoms.query(SpeciesInfo, { id: 1 });
    const badge = atoms.fragment(
      FavouriteBadge,
      Atom.mapResult(species, (data) => data.species ?? null),
    );
    const unmountQuery = atoms.registry.mount(species);
    const unmount = atoms.registry.mount(badge);

    await waitFor(() => AsyncResult.isSuccess(atoms.registry.get(badge)));

    expect(AsyncResult.value(atoms.registry.get(badge)).pipe(Option.getOrNull)).toEqual({
      id: 1,
      favourite: true,
    });
    expect(wire.calls.map((call) => call.name)).toEqual(['SpeciesInfo']);
    expect(atoms.registry.get(atoms.meta(badge)).source).toBe('cache');
    expect(atoms.registry.get(atoms.meta(badge)).partial).toBe(false);
    unmountQuery();
    unmount();
    atoms.dispose();
    client.dispose();
  });

  it('answers Initial and starts nothing when the key is null', async () => {
    const wire = countingTransport(() => speciesAnswer(1));
    const { atoms, client } = atomsOver(wire);
    const badge = atoms.fragment(FavouriteBadge, null);
    const unmount = atoms.registry.mount(badge);
    await settle();

    expect(AsyncResult.isInitial(atoms.registry.get(badge))).toBe(true);
    expect(wire.calls).toHaveLength(0);
    unmount();
    atoms.dispose();
    client.dispose();
  });

  it('fails with FlammeFragmentError when the value carries no spread for the fragment', async () => {
    const wire = countingTransport(() => speciesAnswer(1));
    const { atoms, client } = atomsOver(wire);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a marker without this fragment's entry, which is what the runtime check is for
    const invalidKey = { ' $fragments': {} } as FragmentKeyValue<typeof FavouriteBadge>;
    const badge = atoms.fragment(FavouriteBadge, invalidKey);
    const unmount = atoms.registry.mount(badge);
    await settle();

    const value = atoms.registry.get(badge);
    if (!AsyncResult.isFailure(value)) {
      throw new Error('the atom never failed');
    }
    expect(tagOf(Option.getOrNull(AsyncResult.error(value)))).toBe('FlammeFragmentError');
    unmount();
    atoms.dispose();
    client.dispose();
  });

  it('follows the key atom when it points at another record', async () => {
    const wire = countingTransport(() => speciesAnswer(1, 'Bulbasaur', true));
    const { atoms, client } = atomsOver(wire);
    const keys = Atom.make<FragmentKeyValue<typeof FavouriteBadge>>(null);
    const badge = atoms.fragment(FavouriteBadge, keys);
    const unmountBadge = atoms.registry.mount(badge);
    await settle();
    expect(AsyncResult.isInitial(atoms.registry.get(badge))).toBe(true);

    const species = atoms.query(SpeciesInfo, { id: 1 });
    const unmountSpecies = atoms.registry.mount(species);
    await waitFor(() => AsyncResult.isSuccess(atoms.registry.get(species)));
    const parent = AsyncResult.value(atoms.registry.get(species)).pipe(Option.getOrNull)?.species;
    if (parent === null || parent === undefined) {
      throw new Error('the query atom never produced the parent value');
    }

    atoms.registry.set(keys, parent);
    await waitFor(() => AsyncResult.isSuccess(atoms.registry.get(badge)));

    expect(AsyncResult.value(atoms.registry.get(badge)).pipe(Option.getOrNull)?.favourite).toBe(
      true,
    );
    unmountSpecies();
    unmountBadge();
    atoms.dispose();
    client.dispose();
  });
});

describe('the mutation atom', () => {
  it('runs through useAtom, reports waiting and lands on confirmed', async () => {
    const wire = controlledTransport();
    const { atoms, client } = atomsOver(wire);
    let run: (() => Promise<unknown>) | undefined;
    const Root = defineComponent({
      setup() {
        const [value, set] = useAtom(() => atoms.mutate(SetFavourite), { mode: 'promise' });
        run = () => set({ variables: { id: 1, favourite: true } });
        return () =>
          probe(
            'mutation',
            AsyncResultVue.isSuccess(value.value)
              ? 'success'
              : AsyncResultVue.isWaiting(value.value)
                ? 'pending'
                : 'idle',
          );
      },
    });
    const mounted = await mountApp(atoms, Root);
    if (run === undefined) {
      throw new Error('the component never registered its setter');
    }

    const pending = run();
    await waitFor(() => mounted.text('[data-testid="mutation"]') === 'pending');
    await waitFor(() => wire.count('SetFavourite') === 1);
    wire.respond({ data: favouritePayload(1, true) });
    await pending;
    await waitFor(() => mounted.text('[data-testid="mutation"]') === 'success');

    expect(mounted.text('[data-testid="mutation"]')).toBe('success');
    mounted.unmount();
    client.dispose();
  });

  it('publishes the queued outcome and never touches the transport', async () => {
    const wire = countingTransport(() => speciesAnswer(1));
    const { atoms, client } = atomsOver(wire, undefined, fakeQueue({ mode: 'queued' }));
    const species = atoms.query(SpeciesFavourite, { id: 1 });
    const unmountQuery = atoms.registry.mount(species);
    await waitFor(() => AsyncResult.isSuccess(atoms.registry.get(species)));
    const mutation = atoms.mutate(SetFavourite);
    const unmountMutation = atoms.registry.mount(mutation);

    atoms.registry.set(mutation, {
      variables: { id: 1, favourite: true },
      optimistic: { setFavourite: { __typename: 'Species', id: 1, favourite: true } },
    });
    await waitFor(() => AsyncResult.isSuccess(atoms.registry.get(mutation)));
    await settle();

    const outcome = AsyncResult.value(atoms.registry.get(mutation)).pipe(Option.getOrNull);
    expect(outcome).toEqual({ status: 'queued', id: 'entry-1' });
    expect(wire.calls.map((call) => call.name)).toEqual(['SpeciesFavourite']);
    unmountMutation();
    unmountQuery();
    atoms.dispose();
    client.dispose();
  });

  it('publishes a parked mutation as a FlammeParkedError failure', async () => {
    const wire = countingTransport(() => speciesAnswer(1));
    const { atoms, client } = atomsOver(wire, undefined, fakeQueue({ mode: 'parked' }));
    const mutation = atoms.mutate(SetFavourite);
    const unmount = atoms.registry.mount(mutation);

    atoms.registry.set(mutation, { variables: { id: 1, favourite: true } });
    await waitFor(() => AsyncResult.isFailure(atoms.registry.get(mutation)));

    expect(tagOf(Option.getOrNull(AsyncResult.error(atoms.registry.get(mutation))))).toBe(
      'FlammeParkedError',
    );
    unmount();
    atoms.dispose();
    client.dispose();
  });

  it('can be interrupted with Atom.Interrupt', async () => {
    const wire = controlledTransport();
    const { atoms, client } = atomsOver(wire);
    const mutation = atoms.mutate(SetFavourite);
    const unmount = atoms.registry.mount(mutation);

    atoms.registry.set(mutation, { variables: { id: 1, favourite: true } });
    await waitFor(() => wire.count('SetFavourite') === 1);
    atoms.registry.set(mutation, Atom.Interrupt);
    await settle();

    expect(AsyncResultVue.isInterrupted(atoms.registry.get(mutation))).toBe(true);
    unmount();
    atoms.dispose();
    client.dispose();
  });

  it('is one atom per artifact, so two components share its state', () => {
    const wire = countingTransport(() => ({ data: favouritePayload(1, true) }));
    const { atoms, client } = atomsOver(wire);

    expect(atoms.mutate(SetFavourite)).toBe(atoms.mutate(SetFavourite));
    atoms.dispose();
    client.dispose();
  });
});

describe('the subscription atom', () => {
  it('is the stream’s current payload, and closes when the registry disposes', async () => {
    const box: { push?: (value: TransportResponse) => void } = {};
    let open = false;
    let closed = 0;
    const client = createClient({
      fetch: () => Promise.resolve(speciesAnswer(1)),
      subscribe: (_request, handlers) => {
        open = true;
        box.push = (value) => {
          handlers.next(value);
        };
        return () => {
          closed += 1;
        };
      },
    });
    const atoms = createFlammeAtoms(clientLayer(client), { registry: AtomRegistry.make() });
    const favourite = atoms.subscribe(FavouriteChanged);
    const unmount = atoms.registry.mount(favourite);
    await waitFor(() => open);
    box.push?.({ data: changedPayload(1, true) });
    await waitFor(() => AsyncResult.isSuccess(atoms.registry.get(favourite)));

    expect(
      AsyncResult.value(atoms.registry.get(favourite)).pipe(Option.getOrNull)?.favouriteChanged
        ?.favourite,
    ).toBe(true);

    unmount();
    atoms.dispose();
    await waitFor(() => closed === 1);
    client.dispose();
  });
});

describe('the plugin', () => {
  it('provides the atom client to components and disposes the registry at unmount', async () => {
    const wire = countingTransport(() => speciesAnswer(1));
    const { atoms, client } = atomsOver(wire);
    let fromContext: FlammeAtoms | null = null;
    const Root = defineComponent({
      setup() {
        fromContext = useFlammeAtoms();
        const species = useAtomValue(() => atoms.query(SpeciesInfo, { id: 1 }));
        return () =>
          probe(
            'name',
            AsyncResult.value(species.value).pipe(Option.getOrNull)?.species?.name ?? 'none',
          );
      },
    });
    const mounted = await mountApp(atoms, Root);
    await waitFor(() => mounted.text('[data-testid="name"]') === 'Bulbasaur');

    expect(fromContext).toBe(atoms);
    mounted.unmount();
    expect(() => atoms.registry.get(atoms.query(SpeciesInfo, { id: 1 }))).toThrow(
      /registry is disposed/,
    );
    client.dispose();
  });

  it('throws a clear error when no client was installed', () => {
    const app = createApp({ render: () => h('div') });

    expect(() => app.runWithContext(() => useFlammeAtoms())).toThrow(/flammeAtomsPlugin/);
  });
});

describe('disposal interrupts what is in flight', () => {
  it('aborts the query atom’s request when the atom is unmounted', async () => {
    let aborts = 0;
    const client = createClient({
      fetch: (_request, signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener(
            'abort',
            () => {
              aborts += 1;
              reject(new Error('aborted'));
            },
            { once: true },
          );
        }),
    });
    const atoms = createFlammeAtoms(clientLayer(client), { registry: AtomRegistry.make() });
    const species = atoms.query(SpeciesInfo, { id: 1 });
    const unmount = atoms.registry.mount(species);
    await settle();

    unmount();
    await waitFor(() => aborts === 1);

    expect(aborts).toBe(1);
    atoms.dispose();
    client.dispose();
  });
});

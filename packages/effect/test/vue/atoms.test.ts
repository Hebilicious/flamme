// @vitest-environment jsdom
/**
 * The query, mutation, fragment and subscription atoms, proved against the real client.
 *
 * Every claim below is a request count or a render count:
 *
 * 1. two components asking for the same document share one atom, one store and one request;
 * 2. the variables are part of that identity, so two ids are two atoms and two requests;
 * 3. the fetching flag is the store's own, so a pending request renders as pending;
 * 4. a mutation through an atom writes the cache and every reader of the record re-renders;
 * 5. a fragment read re-renders only the components that read it, not the parent query's readers;
 * 6. a subscription atom delivers its transport's payloads;
 * 7. disposing the atom (unmounting its component) aborts the request it started;
 * 8. a refetch through the atom's write is a second request for the same data.
 */
import * as Atom from 'effect/unstable/reactivity/Atom';
import { defineComponent, h, nextTick } from 'vue';
import { AsyncResult, useAtom, useAtomValue } from '@effect/atom-vue';
import { describe, expect, it } from 'vitest';

import {
  fragmentReferenceOf,
  mutationError,
  mutationPending,
  queryData,
  queryErrors,
  queryFetching,
  queryPartial,
  queryResult,
  querySelect,
} from '../../src/vue/index.js';
import { hangingTransport, mockSubscription } from '../fakes/transport.js';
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
  waitFor,
  type Counting,
} from './harness.js';

/** The species the fixture transport answers with, keyed by id. */
const NAMES: ReadonlyMap<number, string> = new Map([
  [1, 'Bulbasaur'],
  [2, 'Ivysaur'],
]);

/** The `id` of a request, defaulted the way the fixture's documents default it. */
function idOf(variables: Readonly<Record<string, unknown>>): number {
  return typeof variables['id'] === 'number' ? variables['id'] : 1;
}

/** Answers every fixture document from an in-memory payload. */
function transport(): Counting {
  return countingTransport((request) => {
    const id = idOf(request.variables);
    const name = NAMES.get(id) ?? `Unknown ${String(id)}`;
    if (request.operationName === 'SpeciesInfo') {
      return { data: speciesPayload(id, name) };
    }
    if (request.operationName === 'SpeciesFavourite') {
      return { data: { species: { __typename: 'Species', id, favourite: true } } };
    }
    if (request.operationName === 'SetFavourite') {
      return { data: favouritePayload(id, request.variables['favourite'] === true) };
    }
    return { data: null, errors: [{ message: `unexpected ${request.operationName}` }] };
  });
}

/** Runs one mutation atom from outside a component and waits for it to settle. */
async function runMutation(
  atoms: ReturnType<typeof atomsOver>['atoms'],
  input: { variables: { id: number; favourite: boolean } },
): Promise<void> {
  const mutation = atoms.mutate(SetFavourite);
  const unmount = atoms.registry.mount(mutation);
  atoms.registry.set(mutation, input);
  await settle();
  unmount();
}

describe('the query atom', () => {
  it('shares one atom, one store and one request between two components', async () => {
    const wire = transport();
    const { atoms, client } = atomsOver(wire);
    const First = defineComponent({
      name: 'First',
      setup() {
        const data = useAtomValue(() => queryData(atoms.query(SpeciesInfo, { id: 1 })));
        return () => probe('first', data.value?.species?.name ?? 'cold');
      },
    });
    const Second = defineComponent({
      name: 'Second',
      setup() {
        const data = useAtomValue(() => queryData(atoms.query(SpeciesInfo, { id: 1 })));
        return () => probe('second', data.value?.species?.name ?? 'cold');
      },
    });
    const Root = defineComponent({ render: () => h('div', [h(First), h(Second)]) });

    const mounted = await mountApp(atoms, Root);
    await waitFor(() => mounted.text('[data-testid="second"]') === 'Bulbasaur');

    expect(wire.count('SpeciesInfo')).toBe(1);
    expect(mounted.text('[data-testid="first"]')).toBe('Bulbasaur');
    // one atom per pair: a second read of the same pair is the identical atom, another pair is not
    expect(atoms.query(SpeciesInfo, { id: 1 })).toBe(atoms.query(SpeciesInfo, { id: 1 }));
    expect(atoms.query(SpeciesInfo, { id: 1 })).not.toBe(atoms.query(SpeciesInfo, { id: 2 }));

    mounted.unmount();
    atoms.dispose();
    client.dispose();
  });

  it('keys the atom on the artifact and the variables', async () => {
    const wire = transport();
    const { atoms, client } = atomsOver(wire);
    const Root = defineComponent({
      setup() {
        const one = useAtomValue(() => queryData(atoms.query(SpeciesInfo, { id: 1 })));
        const two = useAtomValue(() => queryData(atoms.query(SpeciesInfo, { id: 2 })));
        return () =>
          probe(
            'both',
            `${one.value?.species?.name ?? 'cold'}/${two.value?.species?.name ?? 'cold'}`,
          );
      },
    });
    const mounted = await mountApp(atoms, Root);
    await waitFor(() => mounted.text('[data-testid="both"]') === 'Bulbasaur/Ivysaur');
    expect(wire.count('SpeciesInfo')).toBe(2);
    expect(
      wire.calls.map((call) => idOf(call.variables)).toSorted((left, right) => left - right),
    ).toEqual([1, 2]);

    mounted.unmount();
    atoms.dispose();
    client.dispose();
  });

  it('reports the store’s fetching flag while the request is open', async () => {
    const wire = controlledTransport();
    const { atoms, client } = atomsOver(wire);
    const Root = defineComponent({
      setup() {
        const fetching = useAtomValue(() => queryFetching(atoms.query(SpeciesInfo, { id: 1 })));
        const data = useAtomValue(() => queryData(atoms.query(SpeciesInfo, { id: 1 })));
        return () =>
          probe('state', `${String(fetching.value)}/${data.value?.species?.name ?? 'cold'}`);
      },
    });
    const mounted = await mountApp(atoms, Root);
    // the request is committed to the store on a later task than the mount, so the flag is polled
    await waitFor(() => mounted.text('[data-testid="state"]') === 'true/cold');
    expect(wire.count('SpeciesInfo')).toBe(1);

    wire.respond({ data: speciesPayload(1, 'Bulbasaur') });
    await waitFor(() => mounted.text('[data-testid="state"]') === 'false/Bulbasaur');

    mounted.unmount();
    atoms.dispose();
    client.dispose();
  });

  it('reads the cache and never sends when the atom is disabled', async () => {
    const wire = transport();
    const { atoms, client } = atomsOver(wire);
    const Root = defineComponent({
      setup() {
        const data = useAtomValue(() =>
          queryData(atoms.query(SpeciesInfo, { id: 1 }, { enabled: false })),
        );
        return () => probe('name', data.value?.species?.name ?? 'cold');
      },
    });
    const mounted = await mountApp(atoms, Root);
    await settle();
    expect(mounted.text('[data-testid="name"]')).toBe('cold');
    expect(wire.calls).toHaveLength(0);

    mounted.unmount();
    atoms.dispose();
    client.dispose();
  });

  it('refetches through the atom’s write with NetworkOnly', async () => {
    const wire = transport();
    const { atoms, client } = atomsOver(wire);
    const Root = defineComponent({
      setup() {
        const data = useAtomValue(() => queryData(atoms.query(SpeciesInfo, { id: 1 })));
        return () => probe('name', data.value?.species?.name ?? 'cold');
      },
    });
    const mounted = await mountApp(atoms, Root);
    await waitFor(() => mounted.text('[data-testid="name"]') === 'Bulbasaur');
    expect(wire.count('SpeciesInfo')).toBe(1);

    atoms.refetch(atoms.query(SpeciesInfo, { id: 1 }));
    await waitFor(() => wire.count('SpeciesInfo') === 2);
    expect(wire.count('SpeciesInfo')).toBe(2);

    mounted.unmount();
    atoms.dispose();
    client.dispose();
  });

  it('honours the policy the caller passes to the atom', async () => {
    const wire = transport();
    const { atoms, client } = atomsOver(wire);
    const warm = atoms.query(SpeciesInfo, { id: 1 });
    const unmountWarm = atoms.registry.mount(warm);
    await waitFor(() => wire.count('SpeciesInfo') === 1);
    unmountWarm();

    // the cache holds the document, and NetworkOnly still sends: the policy reached the store
    const forced = atoms.query(SpeciesInfo, { id: 1 }, { policy: 'NetworkOnly' });
    const unmount = atoms.registry.mount(forced);
    await waitFor(() => wire.count('SpeciesInfo') === 2);
    expect(wire.count('SpeciesInfo')).toBe(2);

    unmount();
    atoms.dispose();
    client.dispose();
  });

  it('aborts the request when its last reader unmounts', async () => {
    const hanging = hangingTransport();
    const { atoms } = atomsOver({ fetch: hanging.transport, calls: [], count: () => 0 });
    const Root = defineComponent({
      setup() {
        const data = useAtomValue(() => queryData(atoms.query(SpeciesInfo, { id: 1 })));
        return () => probe('name', data.value?.species?.name ?? 'cold');
      },
    });
    const mounted = await mountApp(atoms, Root);
    await hanging.entered;
    expect(hanging.calls).toHaveLength(1);

    mounted.unmount();
    await waitFor(() => hanging.aborts.length === 1);
    expect(hanging.aborts).toHaveLength(1);
  });
});

describe('the mutation atom', () => {
  it('writes the cache through Effect and every reader of the record re-renders', async () => {
    const wire = transport();
    const { atoms, client } = atomsOver(wire);
    const Root = defineComponent({
      setup() {
        const favourite = useAtomValue(() => queryData(atoms.query(SpeciesFavourite, { id: 1 })));
        return () => probe('favourite', String(favourite.value?.species?.favourite ?? 'cold'));
      },
    });
    const mounted = await mountApp(atoms, Root);
    await waitFor(() => mounted.text('[data-testid="favourite"]') === 'true');
    expect(wire.count('SpeciesFavourite')).toBe(1);
    // one mutation atom per artifact: two components mutating the document share its pending state
    expect(atoms.mutate(SetFavourite)).toBe(atoms.mutate(SetFavourite));

    await runMutation(atoms, { variables: { id: 1, favourite: false } });

    expect(wire.count('SetFavourite')).toBe(1);
    expect(mounted.text('[data-testid="favourite"]')).toBe('false');

    mounted.unmount();
    atoms.dispose();
    client.dispose();
  });

  it('runs a mutation through useAtom and reports pending', async () => {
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
            AsyncResult.isSuccess(value.value)
              ? 'success'
              : AsyncResult.isWaiting(value.value)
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
    // the write is in flight: the atom is waiting on the Effect it runs
    await waitFor(() => mounted.text('[data-testid="mutation"]') === 'pending');
    expect(mounted.text('[data-testid="mutation"]')).toBe('pending');
    await waitFor(() => wire.count('SetFavourite') === 1);

    wire.respond({ data: favouritePayload(1, true) });
    await pending;
    await waitFor(() => mounted.text('[data-testid="mutation"]') === 'success');
    expect(mounted.text('[data-testid="mutation"]')).toBe('success');

    mounted.unmount();
    atoms.dispose();
    client.dispose();
  });
});

describe('the fragment atom', () => {
  it('re-renders only the components that read the fragment', async () => {
    const wire = transport();
    const { atoms, client } = atomsOver(wire);
    const renders: string[] = [];
    const Parent = defineComponent({
      name: 'Parent',
      setup() {
        const data = useAtomValue(() => queryData(atoms.query(SpeciesInfo, { id: 1 })));
        return () => {
          renders.push('parent');
          return probe('parent', data.value?.species?.name ?? 'cold');
        };
      },
    });
    const Child = defineComponent({
      name: 'Child',
      setup() {
        // the parent record the fragment reads, straight off the query atom's own value
        const record = querySelect(
          atoms.query(SpeciesInfo, { id: 1 }),
          (data) => data?.species ?? null,
        );
        const badge = atoms.fragment(FavouriteBadge, record);
        const favourite = useAtomValue(() => queryData(badge));
        return () => {
          renders.push('child');
          return probe('child', String(favourite.value?.favourite ?? 'cold'));
        };
      },
    });
    const Root = defineComponent({ render: () => h('div', [h(Parent), h(Child)]) });
    const mounted = await mountApp(atoms, Root);
    await waitFor(() => mounted.text('[data-testid="parent"]') === 'Bulbasaur');
    await settle();

    const parentRenders = renders.filter((render) => render === 'parent').length;
    const childRenders = renders.filter((render) => render === 'child').length;
    expect(parentRenders).toBeGreaterThan(0);
    expect(childRenders).toBeGreaterThan(0);

    // the mutation writes `favourite`: the parent does not select that field, the fragment does
    await runMutation(atoms, { variables: { id: 1, favourite: true } });
    await waitFor(() => mounted.text('[data-testid="child"]') === 'true');
    await nextTick();

    expect(renders.filter((render) => render === 'parent').length).toBe(parentRenders);
    expect(renders.filter((render) => render === 'child').length).toBeGreaterThan(childRenders);
    expect(wire.calls.map((call) => call.name)).toEqual(['SpeciesInfo', 'SetFavourite']);

    mounted.unmount();
    atoms.dispose();
    client.dispose();
  });

  it('reads null, and sends nothing, when the parent carries no spread', async () => {
    const wire = transport();
    const { atoms, client } = atomsOver(wire);
    const badge = atoms.fragment(FavouriteBadge, Atom.make<unknown>(null));
    const seen: (boolean | null)[] = [];
    const unmount = atoms.registry.subscribe(
      queryData(badge),
      (value) => {
        seen.push(value?.favourite ?? null);
      },
      { immediate: true },
    );

    expect(seen).toEqual([null]);
    expect(wire.calls).toHaveLength(0);
    unmount();
    atoms.dispose();
    client.dispose();
  });
});

describe('the subscription atom', () => {
  it('delivers the payloads its transport pushes', async () => {
    const wire = countingTransport(() => ({ data: null, errors: [{ message: 'unused' }] }));
    const subscription = mockSubscription();
    const { atoms, client } = atomsOver(wire, subscription.subscribe);
    const seen: string[] = [];
    const Root = defineComponent({
      setup() {
        const favourite = useAtomValue(() => queryData(atoms.subscribe(FavouriteChanged)));
        return () => {
          seen.push(String(favourite.value?.favouriteChanged?.favourite ?? 'cold'));
          return probe('subscription', 'live');
        };
      },
    });
    const mounted = await mountApp(atoms, Root);
    await subscription.opened;

    subscription.push({ data: changedPayload(1, true) });
    await waitFor(() => seen.includes('true'));
    expect(subscription.opens).toBe(1);

    mounted.unmount();
    await waitFor(() => subscription.closes === 1);
    expect(subscription.closes).toBe(1);

    atoms.dispose();
    client.dispose();
  });
});

describe('the selectors and the fragment lookup', () => {
  it('reads the whole result, the errors, the partial flag and the fetching flag', async () => {
    const wire = controlledTransport();
    const { atoms, client } = atomsOver(wire);
    const atom = atoms.query(SpeciesInfo, { id: 1 });
    const values: string[] = [];
    const unmount = atoms.registry.subscribe(
      queryData(atom),
      (data) => values.push(data?.species?.name ?? 'cold'),
      { immediate: true },
    );

    // the read is a cache miss: no data, no errors, no partial flag, and a request on its way
    expect(atoms.registry.get(queryData(atom))).toBeNull();
    expect(atoms.registry.get(queryPartial(atom))).toBe(false);
    expect(atoms.registry.get(queryErrors(atom))).toBeNull();
    await waitFor(() => atoms.registry.get(queryFetching(atom)));
    expect(atoms.registry.get(queryResult(atom))?.fetching).toBe(true);

    wire.respond({ data: speciesPayload(1, 'Bulbasaur') });
    await waitFor(() => values.includes('Bulbasaur'));
    expect(atoms.registry.get(queryFetching(atom))).toBe(false);
    expect(atoms.registry.get(queryPartial(atom))).toBe(false);

    unmount();
    atoms.dispose();
    client.dispose();
  });

  it('turns a transport failure into the result’s errors, not into a broken atom', async () => {
    const wire = countingTransport(() => ({
      data: null,
      errors: [{ message: 'the server said no' }],
    }));
    const { atoms, client } = atomsOver(wire);
    const atom = atoms.query(SpeciesInfo, { id: 1 });
    const unmount = atoms.registry.mount(atom);
    await waitFor(() => atoms.registry.get(queryErrors(atom)) !== null);

    expect(atoms.registry.get(queryErrors(atom))?.[0]?.message).toBe('the server said no');
    expect(atoms.registry.get(queryData(atom))).toBeNull();
    unmount();
    atoms.dispose();
    client.dispose();
  });

  it('finds the reference a parent record carries, and nothing else', () => {
    const reference = { parent: 'Species:1', variables: {} };
    expect(
      fragmentReferenceOf({ ' $fragments': { FavouriteBadge: reference } }, 'FavouriteBadge'),
    ).toBe(reference);
    expect(fragmentReferenceOf(null, 'FavouriteBadge')).toBeNull();
    expect(fragmentReferenceOf('nope', 'FavouriteBadge')).toBeNull();
    expect(fragmentReferenceOf({ id: 1 }, 'FavouriteBadge')).toBeNull();
    expect(
      fragmentReferenceOf({ ' $fragments': { Other: reference } }, 'FavouriteBadge'),
    ).toBeNull();
  });

  it('reports a mutation’s pending state and its failure through its own selectors', async () => {
    const wire = controlledTransport();
    const { atoms, client } = atomsOver(wire);
    const mutation = atoms.mutate(SetFavourite);
    const pending: boolean[] = [];
    const unmount = atoms.registry.subscribe(
      mutationPending(mutation),
      (value) => pending.push(value),
      {
        immediate: true,
      },
    );
    const dispose = atoms.registry.mount(mutation);
    atoms.registry.set(mutation, { variables: { id: 1, favourite: true } });
    await waitFor(() => pending.includes(true));
    // the fiber is waiting on the transport now, which is what makes the failure deterministic
    await waitFor(() => wire.open === 1);

    wire.fail(new Error('the network is down'));
    await waitFor(() => atoms.registry.get(mutationError(mutation)) !== null);
    // the runtime wraps the transport rejection in its own tagged error, named after the operation
    expect(atoms.registry.get(mutationError(mutation))?.message).toContain('SetFavourite');
    await waitFor(() => pending.at(-1) === false);

    dispose();
    unmount();
    atoms.dispose();
    client.dispose();
  });
});

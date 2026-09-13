// @vitest-environment jsdom
/**
 * The client runtime: one Flamme layer per app, one client, disposed at unmount.
 *
 * The layer is the app's, not the module's. `createFlammeAtoms` builds it eagerly (a router needs the
 * client before it exists), keeps the runtime atom alive so the layer's scope outlives every atom,
 * and `registry.dispose()` — what `flammeAtomsPlugin` runs on `app.onUnmount` — closes that scope,
 * which disposes the client.
 */
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { registryKey, useAtomValue } from '@effect/atom-vue';
import { isClientDisposed } from '@flamme/runtime';
import type { Client } from '@flamme/runtime';
import { createApp, defineComponent, inject, type App } from 'vue';
import { describe, expect, it } from 'vitest';

import { flammeLayer } from '../../src/layer.js';
import { Flamme, makeFlammeService } from '../../src/service.js';
import { createFlammeAtoms, queryData, useFlammeAtoms } from '../../src/vue/index.js';
import { SpeciesFavourite, SpeciesInfo, speciesPayload } from './fixture.js';
import { countingClient, countingTransport, mountApp, probe, waitFor } from './harness.js';

/** A layer that counts how often it is built and releases the client it wraps. */
function countingLayer(client: Client): {
  readonly layer: Layer.Layer<Flamme>;
  readonly builds: () => number;
  readonly releases: () => number;
} {
  let builds = 0;
  let releases = 0;
  const layer = Layer.effect(
    Flamme,
    Effect.acquireRelease(
      Effect.sync(() => {
        builds += 1;
        return makeFlammeService(client);
      }),
      () =>
        Effect.sync(() => {
          releases += 1;
          client.dispose();
        }),
    ),
  );
  return { layer, builds: () => builds, releases: () => releases };
}

/** The fixture's transport: one payload for `SpeciesInfo`, one for `SpeciesFavourite`. */
function transport(): ReturnType<typeof countingTransport> {
  return countingTransport((request) => {
    const id = typeof request.variables['id'] === 'number' ? request.variables['id'] : 1;
    if (request.operationName === 'SpeciesInfo') {
      return { data: speciesPayload(id, 'Bulbasaur') };
    }
    return { data: { species: { __typename: 'Species', id, favourite: true } } };
  });
}

describe('the app runtime', () => {
  it('builds the layer once, whatever the number of atoms, and disposes it at the end', async () => {
    const wire = transport();
    const client = countingClient(wire);
    const counted = countingLayer(client);
    const atoms = createFlammeAtoms(counted.layer);

    // eager: the client exists before anything mounts, which is what a router needs
    expect(counted.builds()).toBe(1);
    expect(counted.releases()).toBe(0);

    const Root = defineComponent({
      setup() {
        const one = useAtomValue(() => queryData(atoms.query(SpeciesInfo, { id: 1 })));
        const two = useAtomValue(() => queryData(atoms.query(SpeciesFavourite, { id: 1 })));
        return () =>
          probe(
            'names',
            `${one.value?.species?.name ?? 'cold'}/${two.value?.species?.id === undefined ? 'cold' : 'loaded'}`,
          );
      },
    });
    const mounted = await mountApp(atoms, Root);
    await waitFor(() => mounted.text('[data-testid="names"]') === 'Bulbasaur/loaded');

    // one layer for the whole app, however many atoms were read
    expect(counted.builds()).toBe(1);
    expect(counted.releases()).toBe(0);
    expect(wire.calls).toHaveLength(2);

    mounted.unmount();
    atoms.dispose();

    expect(counted.releases()).toBe(1);
    expect(isClientDisposed(client)).toBe(true);
  });

  it('disposes the registry, the layer and the client when the app unmounts', async () => {
    const wire = transport();
    const client = countingClient(wire);
    const counted = countingLayer(client);
    const atoms = createFlammeAtoms(counted.layer);
    const Root = defineComponent({
      setup() {
        const one = useAtomValue(() => queryData(atoms.query(SpeciesInfo, { id: 1 })));
        return () => probe('name', one.value?.species?.name ?? 'cold');
      },
    });
    const mounted = await mountApp(atoms, Root);
    await waitFor(() => mounted.text('[data-testid="name"]') === 'Bulbasaur');

    mounted.unmount();

    expect(counted.releases()).toBe(1);
    expect(isClientDisposed(client)).toBe(true);
  });

  it('builds the client a config describes, and hands it to the router', () => {
    const wire = transport();
    const atoms = createFlammeAtoms(flammeLayer({ transport: wire.fetch }));
    expect(isClientDisposed(atoms.client)).toBe(false);
    expect(atoms.registry).toBeDefined();

    atoms.dispose();
    expect(isClientDisposed(atoms.client)).toBe(true);
  });

  it('reports a layer whose build fails', () => {
    // `flammeLayer` never fails; a layer that dies while building is reported where the client would
    // have been handed out, so `main.ts` never binds a router to a client that does not exist
    const failing = Layer.effect(Flamme, Effect.die(new Error('no endpoint')));
    expect(() => createFlammeAtoms(failing)).toThrowError(/could not be built/);
  });

  it('provides the registry `@effect/atom-vue` reads, and the atom client itself', async () => {
    const wire = transport();
    const client = countingClient(wire);
    const atoms = createFlammeAtoms(countingLayer(client).layer);
    const seen: unknown[] = [];
    const Root = defineComponent({
      setup() {
        seen.push(inject(registryKey, null));
        seen.push(useFlammeAtoms());
        return () => probe('nothing', 'ok');
      },
    });
    const mounted = await mountApp(atoms, Root);
    await waitFor(() => seen.length === 2);

    // `useAtom` in this app reads this app's registry, not the package's module-scope default
    expect(seen[0]).toBe(atoms.registry);
    expect(seen[1]).toBe(atoms);

    mounted.unmount();
    client.dispose();
  });

  it('reports a composable used without the plugin', () => {
    const app: App = createApp({ render: () => null });
    expect(() => app.runWithContext(() => useFlammeAtoms())).toThrowError(/FLM4013/);
  });

  it('builds one client per app, never a shared one', () => {
    const wire = transport();
    const first = createFlammeAtoms(flammeLayer({ transport: wire.fetch }));
    const second = createFlammeAtoms(flammeLayer({ transport: wire.fetch }));
    expect(first.client).not.toBe(second.client);
    expect(first.registry).not.toBe(second.registry);
    first.dispose();
    second.dispose();
  });
});

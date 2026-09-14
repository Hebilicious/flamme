// @vitest-environment jsdom
/**
 * The client runtime: one Flamme layer per app, one client, one registry, disposed at unmount.
 *
 * `createFlammeAtoms` builds the layer eagerly so the client exists before the first render, which
 * is what lets a router be bound to the same client in `main.ts`. These tests pin that: the client
 * is the one the layer's service carries (and the one a `local` factory was given), a layer that
 * cannot be built throws rather than handing back a half-built app, and `dispose` is idempotent.
 */
import * as AtomRegistry from 'effect/unstable/reactivity/AtomRegistry';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { registryKey } from '@effect/atom-vue';
import { createClient } from '@flamme/runtime';
import type { Client } from '@flamme/runtime';
import { createApp, defineComponent, h, inject } from 'vue';
import { describe, expect, it } from 'vitest';

import { Flamme, clientLayer, flammeLayer } from '../../src/index.js';
import {
  createFlammeAtoms,
  flammeAtomsKey,
  flammeAtomsPlugin,
  type FlammeAtoms,
} from '../../src/vue/index.js';
import { fakeQueue } from '../fakes/queue.js';
import { countingTransport } from './harness.js';

describe('createFlammeAtoms', () => {
  it('builds the client eagerly and exposes it', () => {
    const wire = countingTransport(() => ({ data: {} }));
    const client: Client = createClient({ fetch: wire.fetch });

    const atoms = createFlammeAtoms(clientLayer(client), { registry: AtomRegistry.make() });

    expect(atoms.client).toBe(client);
    atoms.dispose();
    client.dispose();
  });

  it('hands the local-first queue factory the client it built', () => {
    const wire = countingTransport(() => ({ data: {} }));
    const queue = fakeQueue();
    const seen: Client[] = [];
    const layer = flammeLayer({
      transport: wire.fetch,
      local: (client) => {
        seen.push(client);
        return queue;
      },
    });

    const atoms = createFlammeAtoms(layer, { registry: AtomRegistry.make() });

    expect(seen).toHaveLength(1);
    expect(seen[0]).toBe(atoms.client);
    atoms.dispose();
  });

  it('throws when the layer cannot be built, rather than handing back a half-built app', () => {
    // a layer that cannot be built: the only way to reach `createFlammeAtoms`'s error path
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the failing layer is the test's point; `createFlammeAtoms` takes a layer with no error type
    const failing = Layer.effect(
      Flamme,
      Effect.fail(new Error('the transport could not be built')),
    ) as unknown as Layer.Layer<Flamme>;

    expect(() => createFlammeAtoms(failing, { registry: AtomRegistry.make() })).toThrow(
      /could not be built/,
    );
  });

  it('disposes the registry (and the client the layer owns) exactly once', () => {
    const wire = countingTransport(() => ({ data: {} }));
    const atoms = createFlammeAtoms(flammeLayer({ transport: wire.fetch }), {
      registry: AtomRegistry.make(),
    });

    atoms.dispose();
    expect(() => {
      atoms.dispose();
    }).not.toThrow();
  });

  it('creates its own registry when the app passes none', () => {
    const wire = countingTransport(() => ({ data: {} }));
    const atoms = createFlammeAtoms(clientLayer(createClient({ fetch: wire.fetch })));

    expect(atoms.registry).toBeDefined();
    atoms.dispose();
  });
});

describe('flammeAtomsPlugin', () => {
  it('provides the atom client and the registry under the keys the bindings read', () => {
    const wire = countingTransport(() => ({ data: {} }));
    const client = createClient({ fetch: wire.fetch });
    const atoms = createFlammeAtoms(clientLayer(client), { registry: AtomRegistry.make() });
    let seenAtoms: FlammeAtoms | null = null;
    let seenRegistry: AtomRegistry.AtomRegistry | null = null;
    const Root = defineComponent({
      setup() {
        seenAtoms = inject(flammeAtomsKey, null);
        seenRegistry = inject(registryKey, null);
        return () => h('div');
      },
    });
    const app = createApp(Root);
    app.use(flammeAtomsPlugin(atoms));
    app.mount(document.createElement('div'));

    expect(seenAtoms).toBe(atoms);
    expect(seenRegistry).toBe(atoms.registry);
    app.unmount();
    client.dispose();
  });
});

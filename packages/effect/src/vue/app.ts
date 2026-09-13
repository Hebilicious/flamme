/**
 * The client app's atom runtime: one Flamme layer, one registry, one client, and the atom factories
 * that use them.
 *
 * `createFlammeAtoms(flammeLayer({ url: '/graphql' }))` is the whole client-side wiring. The layer is
 * built once, eagerly, in the registry's own memo map: the runtime atom is kept alive for the
 * registry's whole life, so the client never goes away and never gets built twice, and
 * `registry.dispose()` (what the Vue plugin does on unmount) closes the layer's scope, which runs
 * `flammeLayer`'s release and disposes the client, aborting whatever is in flight.
 *
 * The client is exposed because the rest of an app needs it: `createFlammeRouter({ client })` binds
 * the generated route loaders to the same client the atoms use, which is what makes a page query
 * cost one request instead of two.
 */
import * as Atom from 'effect/unstable/reactivity/Atom';
import * as AtomRegistry from 'effect/unstable/reactivity/AtomRegistry';
import * as AsyncResult from 'effect/unstable/reactivity/AsyncResult';
import * as Cause from 'effect/Cause';
import * as Context from 'effect/Context';
import type * as Layer from 'effect/Layer';

import { registryKey } from '@effect/atom-vue';
import type { Artifact, Client } from '@flamme/runtime';
import { inject, type App, type InjectionKey } from 'vue';
import type { RouteLocationNormalizedLoaded } from 'vue-router';

import { Flamme } from '../service.js';
import { fragmentAtom } from './fragment.js';
import type { FragmentAtom } from './fragment.js';
import { asVariables } from './keys.js';
import { mutationAtom } from './mutation.js';
import type { MutationAtom } from './mutation.js';
import type { PageQuerySource } from './page.js';
import { sharedQueryAtom } from './query.js';
import type { QueryAtom, QueryAtomOptions } from './query.js';
import { subscriptionAtom } from './subscription.js';
import type { SubscriptionAtom } from './subscription.js';

/** What {@link createFlammeAtoms} accepts besides the layer. */
export interface FlammeAtomsOptions {
  /** The registry the app owns. Defaults to a fresh `AtomRegistry.make()`. */
  readonly registry?: AtomRegistry.AtomRegistry | undefined;
}

/**
 * One app's atom client: the runtime, the registry, the client, and the atom factories bound to
 * them. Every factory shares its atoms by `(artifact, variables)`, so two components asking for the
 * same document get the same atom and the same request.
 */
export interface FlammeAtoms {
  /** The atom runtime every atom of this app runs in (its layer is this app's Flamme layer). */
  readonly runtime: Atom.AtomRuntime<Flamme>;
  /** The registry the app provides to `@effect/atom-vue` and disposes at unmount. */
  readonly registry: AtomRegistry.AtomRegistry;
  /** The client the layer built; hand it to `createFlammeRouter` so loaders and atoms agree. */
  readonly client: Client;
  /** One query atom, shared by `(artifact, variables)` and seeded from the cache. */
  query<TData, TInput>(
    artifact: Artifact<'query', TData, TInput>,
    variables?: TInput,
    options?: QueryAtomOptions,
  ): QueryAtom<TData>;
  /** The query atom for a generated page loader: same request, the data the loader already fetched. */
  page<TData>(
    source: PageQuerySource<TData>,
    route: RouteLocationNormalizedLoaded,
  ): QueryAtom<TData>;
  /** One mutation atom: write it to run the mutation through Effect and watch `isWaiting`. */
  mutate<TData, TInput>(artifact: Artifact<'mutation', TData, TInput>): MutationAtom<TData, TInput>;
  /** One subscription atom: the current payload of the Effect `Stream` the subscription opens. */
  subscribe<TData, TInput>(
    artifact: Artifact<'subscription', TData, TInput>,
    variables?: TInput,
  ): SubscriptionAtom<TData>;
  /** One fragment atom: reads the ` $fragments` entry of the `parent` record it is given. */
  fragment<TData>(
    artifact: Artifact<'fragment', TData>,
    parent: Atom.Atom<unknown>,
  ): FragmentAtom<TData>;
  /** Re-sends one query atom's request with `NetworkOnly` (the atom's write, callable directly). */
  refetch<TData>(atom: QueryAtom<TData>): void;
  /** Disposes the registry: every atom finalizer runs and the client is disposed. Idempotent. */
  dispose(): void;
}

/** Builds the atom client for one Flamme layer. */
export function createFlammeAtoms(
  layer: Layer.Layer<Flamme>,
  settings: FlammeAtomsOptions = {},
): FlammeAtoms {
  const registry = settings.registry ?? AtomRegistry.make();
  // `keepAlive` is what makes the layer's lifetime the registry's: without it an idle runtime atom
  // would be disposed, closing the layer's scope and disposing the client mid-session
  const runtime = Atom.keepAlive(Atom.runtime(layer));
  const client = buildClientOf(registry, runtime);
  const queries = new Map<string, unknown>();
  const mutations = new Map<string, unknown>();

  return {
    runtime,
    registry,
    client,
    query<TData, TInput>(
      artifact: Artifact<'query', TData, TInput>,
      variables?: TInput,
      options: QueryAtomOptions = {},
    ): QueryAtom<TData> {
      return sharedQueryAtom(queries, client, artifact, asVariables(variables), options);
    },
    page<TData>(
      source: PageQuerySource<TData>,
      route: RouteLocationNormalizedLoaded,
    ): QueryAtom<TData> {
      const enabled = source.enabled?.(route);
      return sharedQueryAtom(
        queries,
        client,
        source.artifact,
        asVariables(source.variables(route)),
        {
          ...(source.policy === undefined ? {} : { policy: source.policy }),
          ...(enabled === undefined ? {} : { enabled }),
        },
      );
    },
    mutate<TData, TInput>(
      artifact: Artifact<'mutation', TData, TInput>,
    ): MutationAtom<TData, TInput> {
      const existing = mutations.get(artifact.hash);
      if (existing !== undefined && isMutationFor<TData, TInput>(existing)) {
        return existing;
      }
      const created = mutationAtom(runtime, artifact);
      mutations.set(artifact.hash, created);
      return created;
    },
    subscribe<TData, TInput>(
      artifact: Artifact<'subscription', TData, TInput>,
      variables?: TInput,
    ): SubscriptionAtom<TData> {
      return subscriptionAtom(runtime, artifact, asVariables(variables));
    },
    fragment<TData>(
      artifact: Artifact<'fragment', TData>,
      parent: Atom.Atom<unknown>,
    ): FragmentAtom<TData> {
      return fragmentAtom(client, artifact, parent);
    },
    refetch<TData>(atom: QueryAtom<TData>): void {
      registry.set(atom, undefined);
    },
    dispose(): void {
      registry.dispose();
    },
  };
}

/**
 * Builds the layer now and returns the client it provides.
 *
 * Reading the runtime atom is what builds the layer; `flammeLayer` is synchronous, so the client
 * exists before `createFlammeAtoms` returns and a router can be bound to it in the same `main.ts`.
 */
function buildClientOf(
  registry: AtomRegistry.AtomRegistry,
  runtime: Atom.AtomRuntime<Flamme>,
): Client {
  const boot = registry.get(runtime);
  if (!AsyncResult.isSuccess(boot)) {
    throw new Error('The Flamme layer could not be built, so no client exists for this app.', {
      cause: AsyncResult.isFailure(boot) ? Cause.squash(boot.cause) : boot,
    });
  }
  return Context.get(boot.value, Flamme).client;
}

/** The mutation family is keyed by the artifact's hash, so the check is that artifact's own atom. */
function isMutationFor<TData, TInput>(value: unknown): value is MutationAtom<TData, TInput> {
  return Atom.isAtom(value);
}

/** The injection key {@link useFlammeAtoms} reads; the plugin provides it. */
export const flammeAtomsKey: InjectionKey<FlammeAtoms> = Symbol('flamme-atoms');

/**
 * Installs the atom client on a Vue app: `app.use(flammeAtomsPlugin(atoms))`.
 *
 * The registry is provided under `@effect/atom-vue`'s own key, which is what makes `useAtom` in a
 * `<script setup>` block read this app's atoms instead of the package's module-scope default
 * registry, and the app's unmount disposes it: every atom's finalizers run, the layer's scope closes
 * and the client is disposed.
 */
export function flammeAtomsPlugin(atoms: FlammeAtoms): { install(app: App): void } {
  return {
    install(app: App): void {
      app.provide(registryKey, atoms.registry);
      app.provide(flammeAtomsKey, atoms);
      app.onUnmount(() => {
        atoms.dispose();
      });
    },
  };
}

/** The atom client an ancestor installed. Throws when nothing was provided. */
export function useFlammeAtoms(): FlammeAtoms {
  const atoms = inject(flammeAtomsKey, null);
  if (atoms === null) {
    throw new Error(
      'No Flamme atom client was provided (FLM4013). Call `app.use(flammeAtomsPlugin(atoms))` ' +
        'before the app mounts, where `atoms` is what `createFlammeAtoms()` returned.',
    );
  }
  return atoms;
}

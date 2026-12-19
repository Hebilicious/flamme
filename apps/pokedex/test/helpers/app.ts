/**
 * Mount helpers: the app's **generated** wiring, mounted for tests.
 *
 * `mountApp` mirrors `src/main.ts`: the real client, the generated route table through
 * `createFlammeRouter` (so the records `$flamme/routes` carries, their `meta.loaders` and
 * `usePageQuery()` are the ones under test), `DataLoaderPlugin` before the router, and the layout as
 * the root component. The local-first store comes with the client (`createAppClient`), and
 * `hydrate: true` mirrors `main.ts`'s `await local.restore()`, which is what makes a second mount on
 * the same adapter paint from the device.
 *
 * `mountApp` with `loaders: false` is the one place this helper diverges, and only to reproduce the
 * pending first paint (behaviour 6): it strips the generated loaders from the records before
 * mounting, so the page's own read is what triggers the request. That is a test-only state; in the
 * app every page that declares a query has a loader.
 */
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils';
import { h, nextTick, type App as VueApp } from 'vue';
import { RouterView, createMemoryHistory, createRouter, type Router } from 'vue-router';

import {
  memoryAdapter,
  type LocalAdapter,
  type LocalFirst,
  type OnlineSource,
} from '@flamme-graphql/local';
import { DataLoaderPlugin } from '@flamme-graphql/router';
import type { Client, TransportFn } from '@flamme-graphql/runtime';

import { createAppClient } from '../../src/client.js';
import { resetFavoriteState } from '../../src/favorite-machine.js';
import { resetLastSpecies } from '../../src/last-species.js';
import { createAppRouter, type FlammeRoute } from '../../src/routes.js';

/** The plugin list test-utils takes, named once so fragment mounts can reuse the app's list. */
export type MountPlugins = NonNullable<
  NonNullable<NonNullable<Parameters<typeof mount>[1]>['global']>['plugins']
>;

/** The loader refs one generated loader exposes. */
interface LoaderRefs {
  readonly isLoading: { readonly value: boolean };
  readonly error: { readonly value: unknown };
}

/** A mounted app and its teardown. */
export interface MountedApp {
  readonly wrapper: VueWrapper;
  readonly router: Router;
  /**
   * The composed flat route table the router was built from: the generated records with the app's
   * hand-written ones merged in (`createFlammeRouter`'s `handwritten` option).
   */
  readonly routes: readonly FlammeRoute[];
  readonly client: Client;
  /** The app's local-first store: the durable cache, the queue and the replay. */
  readonly local: LocalFirst;
  /** The client + router installs a fragment component mounted on its own needs. */
  readonly fragmentPlugins: MountPlugins;
  /**
   * The generated page loader's own refs, read inside the app's injection context (vue-router keeps
   * them per router). This is what a test uses to assert nothing was left loading.
   */
  loaderState(): { readonly isLoading: boolean; readonly error: unknown };
  /** Unmounts the component tree and disposes the client (and with it the local store). */
  dispose(): void;
}

/**
 * One generated page record's loader, by route name, or `undefined` when the table has no such
 * record. The species page is `[[id]]` and the list is `dex`.
 */
function pageLoaderOf(router: Router, name: string): (() => LoaderRefs) | undefined {
  const record = router.getRoutes().find((entry) => entry.name === name);
  const loaders: unknown = record === undefined ? undefined : Reflect.get(record.meta, 'loaders');
  const first = Array.isArray(loaders) ? loaders[0] : undefined;
  if (typeof first === 'function') {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the record's loader is the one `defineFlammeRoutes` built
    return first as () => LoaderRefs;
  }
  return undefined;
}

/**
 * Mounts the whole app at `path`, with `transport` as the client's only I/O.
 *
 * The wiring is `main.ts`'s: the client, `createFlammeRouter` over the generated `$flamme/routes`,
 * `DataLoaderPlugin` registered before the router and the layout mounted as the root. The app is
 * mounted before the first `push`, so the navigation runs the generated loaders exactly as it does
 * in the browser; `loaders: false` strips them to reproduce the page-owned read.
 */
export async function mountApp(options: {
  readonly transport: TransportFn;
  readonly path?: string;
  readonly loaders?: boolean;
  /** The local-first adapter. Default a fresh `memoryAdapter()`, so no test shares a snapshot. */
  readonly adapter?: LocalAdapter;
  /** Await `flamme.ready` (the snapshot's restore) before the router is built, exactly as `main.ts` does. */
  readonly restore?: boolean;
  /** The connectivity source; the store defaults to `navigator.onLine`. */
  readonly online?: OnlineSource;
  /** Optional clock override for testing `maxAge` persistence lifetimes. */
  readonly now?: () => number;
  /** Optional default `maxAge` override for persistence tests. */
  readonly maxAge?: number;
  /**
   * Keep the lid's remembered species (`src/last-species.ts`) instead of resetting it. A test that
   * mounts a **second page load on the same tab** passes this: the storage it wrote is exactly what
   * the reload has to read.
   */
  readonly keepLastSpecies?: boolean;
  /**
   * Attach the mounted tree to this element instead of a detached div.
   *
   * The app has two module-scope lookups that read the **document** rather than a template ref
   * (`src/sprite-slot.ts`: the row of a species, the hero on screen, the species the page is showing),
   * because the browser is where they run and the source screen is the element the reader pressed. A
   * test that exercises them has to attach, or `document.querySelector` finds nothing at all.
   */
  readonly attachTo?: Element;
}): Promise<MountedApp> {
  resetFavoriteState();
  if (options.keepLastSpecies !== true) {
    resetLastSpecies();
  }
  const flamme = createAppClient({
    fetch: options.transport,
    adapter: options.adapter ?? memoryAdapter(),
    ...(options.online === undefined ? {} : { online: options.online }),
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.maxAge === undefined ? {} : { maxAge: options.maxAge }),
  });
  if (options.restore === true) {
    await flamme.ready;
  }
  const { router, dataLoader, routes } = await createAppRouter({
    client: flamme.client,
    history: createMemoryHistory(),
    ...(options.loaders === undefined ? {} : { loaders: options.loaders }),
  });
  const wrapper = mount(
    { render: () => h(RouterView) },
    {
      ...(options.attachTo === undefined ? {} : { attachTo: options.attachTo }),
      global: {
        plugins: [flamme.plugin, [DataLoaderPlugin, dataLoader()], router],
      },
    },
  );
  await router.push(options.path ?? '/');
  await router.isReady();
  const vueApp: VueApp = wrapper.vm.$.appContext.app;
  const loader = pageLoaderOf(router, '[[id]]');
  return {
    wrapper,
    router,
    routes,
    client: flamme.client,
    local: flamme.local,
    fragmentPlugins: [flamme.plugin, router],
    loaderState(): { readonly isLoading: boolean; readonly error: unknown } {
      if (loader === undefined) {
        throw new Error('this mount has no generated page loader (loaders: false)');
      }
      const state = vueApp.runWithContext(() => loader());
      return { isLoading: state.isLoading.value, error: state.error.value };
    },
    dispose(): void {
      wrapper.unmount();
      flamme.dispose();
    },
  };
}

/** A router with the app's route, for a component that only needs `<RouterLink>` to resolve. */
export function testRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: '/:id?',
        name: 'species',
        component: { render: () => null },
      },
    ],
  });
}

/**
 * Mounts one component with a fresh client and a stub router.
 *
 * The app's fragments come from the client's cache, so a component that only renders a masked read
 * works without the router's data-loader plugin; a component whose read belongs to a route's loader
 * should be mounted through {@link mountApp} instead.
 */
export function mountWithClient(
  component: Parameters<typeof mount>[0],
  options: {
    readonly transport: TransportFn;
    readonly props?: Readonly<Record<string, unknown>>;
    readonly slots?: Readonly<Record<string, string>>;
  },
): { readonly wrapper: VueWrapper; readonly client: Client; dispose(): void } {
  resetFavoriteState();
  const flamme = createAppClient({ fetch: options.transport, adapter: memoryAdapter() });
  const router = testRouter();
  const wrapper = mount(component, {
    ...(options.props === undefined ? {} : { props: options.props }),
    ...(options.slots === undefined ? {} : { slots: options.slots }),
    global: { plugins: [flamme.plugin, router] },
  });
  return {
    wrapper,
    client: flamme.client,
    dispose(): void {
      wrapper.unmount();
      flamme.dispose();
    },
  };
}

/** The Vue app a plugin installed into, for `provide`-style assertions. */
export type MountedVueApp = VueApp;

/**
 * Runs the microtask queue and the cache's coalesced notifications until `predicate` holds.
 * Throws instead of hanging, so a broken store fails the test rather than the run.
 */
export async function waitFor(
  predicate: () => boolean,
  client: Client,
  message = 'the app did not reach the expected state',
  timeoutMs = 2000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  /** A predicate that reads a not-yet-rendered node throws; that is just "not yet". */
  const holds = (): boolean => {
    try {
      return predicate();
    } catch {
      return false;
    }
  };
  const attempt = async (): Promise<void> => {
    if (holds()) {
      return;
    }
    if (Date.now() > deadline) {
      throw new Error(message);
    }
    await flushPromises();
    client.flushNow();
    await nextTick();
    return attempt();
  };

  await attempt();
  await flushPromises();
  client.flushNow();
  await nextTick();
}

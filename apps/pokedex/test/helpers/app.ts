/**
 * Mount helpers: a real `FlammeApp` client plus a memory-history router, so every test drives the
 * same wiring `main.ts` uses (plugin install, route props, injected client).
 */
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils';
import { nextTick, type App as VueApp } from 'vue';
import { createMemoryHistory, createRouter, type Router } from 'vue-router';

import { DataLoaderPlugin } from '@flamme/router';
import type { Client, TransportFn } from '@flamme/runtime';

import App from '../../src/App.vue';
import { createAppClient } from '../../src/client.js';
import { LOADERS_KEY, createAppLoaders, type AppLoaders } from '../../src/loaders.js';
import { createAppRouter, dataLoaderOptions } from '../../src/router.js';

/** The plugin list test-utils takes, named once so fragment mounts can reuse the app's list. */
export type MountPlugins = NonNullable<
  NonNullable<NonNullable<Parameters<typeof mount>[1]>['global']>['plugins']
>;

/** A mounted app and its teardown. */
export interface MountedApp {
  readonly wrapper: VueWrapper;
  readonly router: Router;
  readonly client: Client;
  /** The app's loaders, as `main.ts` provides them. */
  readonly loaders: AppLoaders;
  /** The client + router installs a fragment component mounted on its own needs. */
  readonly fragmentPlugins: MountPlugins;
  /**
   * The route loader's own refs, read inside the app's injection context (vue-router keeps them per
   * router). This is what a test uses to assert nothing was left loading.
   */
  loaderState(): { readonly isLoading: boolean; readonly error: unknown };
  /** Unmounts the component tree and disposes the client. */
  dispose(): void;
}

/**
 * Mounts the whole app at `path`, with `transport` as the client's only I/O.
 *
 * The wiring is `main.ts`'s: the client, the router with the route's `Info` loader, the loader map
 * provided for `useRouteQuery`, and `DataLoaderPlugin` registered before the router. The app is
 * mounted before the first `push`, so the navigation runs the loader exactly as it does in the
 * browser; a suite that wants the page's own read to be the trigger can pass `loaders: false`, which
 * leaves the loader off the route's `meta.loaders` (the plugin stays installed, because the page's
 * handle is built on it).
 */
export async function mountApp(options: {
  readonly transport: TransportFn;
  readonly path?: string;
  readonly loaders?: boolean;
}): Promise<MountedApp> {
  const flamme = createAppClient({ fetch: options.transport });
  const withLoader = options.loaders ?? true;
  const { router, loaders } = createAppRouter({
    client: flamme.client,
    history: createMemoryHistory(),
    loaders: withLoader,
  });
  const provideLoaders: { install(app: VueApp): void } = {
    install(app: VueApp): void {
      app.provide(LOADERS_KEY, loaders);
    },
  };
  const wrapper = mount(App, {
    global: {
      plugins: [
        flamme.plugin,
        provideLoaders,
        [DataLoaderPlugin, dataLoaderOptions(router)],
        router,
      ],
    },
  });
  await router.push(options.path ?? '/');
  await router.isReady();
  // `$` is the internal instance test-utils reaches through `vm`; its app context is what the
  // loader composable needs to find the router's loader entry.
  const vueApp: VueApp = wrapper.vm.$.appContext.app;
  return {
    wrapper,
    router,
    client: flamme.client,
    loaders,
    fragmentPlugins: [flamme.plugin, router],
    loaderState(): { readonly isLoading: boolean; readonly error: unknown } {
      const state = vueApp.runWithContext(() => loaders.info());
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
 * The app's loaders are built for this client and provided exactly as `main.ts` provides them, so a
 * page that renders `useRouteQuery(useAppLoaders().info)` works without the router's data-loader
 * plugin; a page whose route carries state should be mounted through {@link mountApp} instead.
 */
export function mountWithClient(
  component: Parameters<typeof mount>[0],
  options: {
    readonly transport: TransportFn;
    readonly props?: Readonly<Record<string, unknown>>;
    readonly slots?: Readonly<Record<string, string>>;
  },
): { readonly wrapper: VueWrapper; readonly client: Client; dispose(): void } {
  const flamme = createAppClient({ fetch: options.transport });
  const router = testRouter();
  const loaders = createAppLoaders(flamme.client);
  const provideLoaders: { install(app: VueApp): void } = {
    install(app: VueApp): void {
      app.provide(LOADERS_KEY, loaders);
    },
  };
  const wrapper = mount(component, {
    ...(options.props === undefined ? {} : { props: options.props }),
    ...(options.slots === undefined ? {} : { slots: options.slots }),
    global: { plugins: [flamme.plugin, provideLoaders, router] },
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

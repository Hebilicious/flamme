/**
 * Mount helpers: a real `HoudiniApp` client plus a memory-history router, so every test drives the
 * same wiring `main.ts` uses (plugin install, route props, injected client).
 */
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils';
import { nextTick, type App as VueApp } from 'vue';
import { createMemoryHistory, createRouter, type Router } from 'vue-router';

import { DataLoaderPlugin } from '@houdini-vue/router';
import type { Client, TransportFn } from '@houdini-vue/runtime';

import App from '../../src/App.vue';
import { createAppClient } from '../../src/client.js';
import { createAppRouter, dataLoaderOptions } from '../../src/router.js';

/** A mounted app and its teardown. */
export interface MountedApp {
  readonly wrapper: VueWrapper;
  readonly router: Router;
  readonly client: Client;
  /** Unmounts the component tree and disposes the client. */
  dispose(): void;
}

/**
 * Mounts the whole app at `path`, with `transport` as the client's only I/O.
 *
 * The wiring is `main.ts`'s: the client, the router with the route's `Info` loader, and
 * `DataLoaderPlugin` registered before the router. The app is mounted before the first `push`, so the
 * navigation runs the loader exactly as it does in the browser; a suite that wants the raw
 * no-loader timing can pass `loaders: false`.
 */
export async function mountApp(options: {
  readonly transport: TransportFn;
  readonly path?: string;
  readonly loaders?: boolean;
}): Promise<MountedApp> {
  const houdini = createAppClient({ fetch: options.transport });
  const withLoader = options.loaders ?? true;
  const router = createAppRouter({
    client: houdini.client,
    history: createMemoryHistory(),
    loaders: withLoader,
  });
  const plugins: NonNullable<
    NonNullable<Parameters<typeof mount>[1]>['global']
  >['plugins'] = withLoader
    ? [houdini.plugin, [DataLoaderPlugin, dataLoaderOptions(router)], router]
    : [houdini.plugin, router];
  const wrapper = mount(App, { global: { plugins } });
  await router.push(options.path ?? '/');
  await router.isReady();
  return {
    wrapper,
    router,
    client: houdini.client,
    dispose(): void {
      wrapper.unmount();
      houdini.dispose();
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

/** Mounts one component with a fresh client and a stub router. */
export function mountWithClient(
  component: Parameters<typeof mount>[0],
  options: {
    readonly transport: TransportFn;
    readonly props?: Readonly<Record<string, unknown>>;
    readonly slots?: Readonly<Record<string, string>>;
  },
): { readonly wrapper: VueWrapper; readonly client: Client; dispose(): void } {
  const houdini = createAppClient({ fetch: options.transport });
  const router = testRouter();
  const wrapper = mount(component, {
    ...(options.props === undefined ? {} : { props: options.props }),
    ...(options.slots === undefined ? {} : { slots: options.slots }),
    global: { plugins: [houdini.plugin, router] },
  });
  return {
    wrapper,
    client: houdini.client,
    dispose(): void {
      wrapper.unmount();
      houdini.dispose();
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

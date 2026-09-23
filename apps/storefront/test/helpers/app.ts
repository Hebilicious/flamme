/**
 * Mount helpers: the app's generated wiring, mounted for tests.
 *
 * `mountStorefront` mirrors `src/main.ts`: the real container (`createStorefrontClient`), the real
 * route table through `createStorefrontRouter`, `DataLoaderPlugin` **before** the router, and a bare
 * `RouterView` as the root (the generated table already nests every page under the `+layout` record).
 *
 * One deliberate difference from `main.ts`: the navigation is pushed **before** the app mounts, and
 * the mount happens once it has settled. The generated loaders run on the navigation, so the plugin
 * and the router have to exist first; mounting afterwards means the screen's own reads (the layout's
 * `Chrome`, the page's `Product`) find the payloads the loaders just wrote, and no component read
 * races the navigation. A request count is therefore exactly the navigation's own, which is what the
 * request-count assertions are about.
 */
import { flushPromises } from '@vue/test-utils';
import { createApp, h, type App } from 'vue';
import { RouterView, createMemoryHistory, type Router } from 'vue-router';

import { DataLoaderPlugin } from '@flamme/router';
import type { Client, TransportFn } from '@flamme/runtime';
import type { FlammeApp } from '@flamme/vue';

import { createStorefrontClient } from '../../src/client.js';
import { createStorefrontRouter } from '../../src/routes.js';

/** A mounted app and its teardown. */
export interface MountedApp {
  readonly app: App;
  /** The element the app was mounted into; the DOM queries below read it. */
  readonly host: HTMLElement;
  readonly router: Router;
  readonly flamme: FlammeApp;
  /** The two clients, named: the container's own record is index-signature typed. */
  readonly clients: { readonly shop: Client; readonly cms: Client };
  /** The trimmed text of the element carrying `data-testid="<testId>"`, or `''`. */
  text(testId: string): string;
  dispose(): void;
}

/** Options for {@link mountStorefront}: where to land, and what answers each endpoint. */
export interface MountStorefrontOptions {
  readonly shop: TransportFn;
  readonly cms: TransportFn;
  /** The route to land on. Default `/`. */
  readonly path?: string;
}

/**
 * The two clients, typed as themselves. `FlammeApp.clients` is `Readonly<Record<string, Client>>`, so
 * a name that the build never generated would be `undefined` here rather than a compile error; this is
 * the one place that is checked, and it names both clients for every test.
 */
export function namedClients(flamme: FlammeApp): { readonly shop: Client; readonly cms: Client } {
  const shop = flamme.clients['shop'];
  const cms = flamme.clients['cms'];
  if (shop === undefined || cms === undefined) {
    throw new Error(
      `the container built ${Object.keys(flamme.clients).join(', ')} instead of the two clients`,
    );
  }
  return { shop, cms };
}

/** Mounts the whole app at `options.path`, with the recording transports as its only I/O. */
export async function mountStorefront(options: MountStorefrontOptions): Promise<MountedApp> {
  const flamme = createStorefrontClient({ shop: options.shop, cms: options.cms });
  // the documented order: the container is usable before the router exists
  await flamme.ready;
  const { router, dataLoader } = await createStorefrontRouter({
    clients: flamme.clients,
    history: createMemoryHistory(),
  });
  const app = createApp({ render: () => h(RouterView) });
  app.use(flamme.plugin);
  app.use(DataLoaderPlugin, dataLoader());
  app.use(router);
  await router.push(options.path ?? '/');
  await router.isReady();
  const host = document.createElement('div');
  document.body.append(host);
  app.mount(host);
  await flushPromises();
  return {
    app,
    host,
    router,
    flamme,
    clients: namedClients(flamme),
    text(testId: string): string {
      return host.querySelector(`[data-testid="${testId}"]`)?.textContent.trim() ?? '';
    },
    dispose(): void {
      app.unmount();
      flamme.dispose();
      host.remove();
    },
  };
}

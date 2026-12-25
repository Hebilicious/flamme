/**
 * Server-free Vue component testing helpers (`@flamme-graphql/vue/testing`).
 *
 * Ships as a separate subpath entry with `sideEffects: false`, contributing 0 bytes to production
 * application bundles. Built directly on Vue 3 (`createApp` + `h`) with no extra test dependencies.
 */
import { createApp, h, nextTick, type App, type Component, type Plugin } from 'vue';
import type { Client } from '@flamme-graphql/runtime';
import { LOCAL_KEY, localFirstKey } from '@flamme-graphql/local/vue';
import {
  createMockClient,
  mockFragment,
  type MockClient,
  type MockClientOptions,
  type MockFragmentOptions,
  type MockIncrementalPart,
  type MockResetOptions,
  type MockResponse,
  type MockResponseHandler,
  type MockSubscriptionSource,
} from '@flamme-graphql/runtime/testing';

import {
  FLAMME_CLIENTS_KEY,
  FLAMME_KEY,
  createFlamme,
  type FlammeApp,
  type FlammeClientOptions,
  type FlammeLocalOptions,
} from './client.js';

export { createMockClient, mockFragment };
export type {
  MockClient,
  MockClientOptions,
  MockFragmentOptions,
  MockIncrementalPart,
  MockResetOptions,
  MockResponse,
  MockResponseHandler,
  MockSubscriptionSource,
};

/** Options for {@link createFlammeTestingPlugin}. */
export interface FlammeTestingPluginOptions {
  /** Existing `Client` or `MockClient` to install. Creates a fresh `MockClient` when omitted. */
  readonly client?: Client | MockClient;
  /** Named clients for multi-client apps. */
  readonly clients?: Readonly<Record<string, Client | MockClient>>;
  /** Default client name when using `clients`. */
  readonly defaultClient?: string;
  /** Options forwarded to `createMockClient` when no `client` or `clients` is supplied. */
  readonly mock?: MockClientOptions;
  /** Local-first persistence configuration forwarded to `createFlamme`. */
  readonly local?: FlammeLocalOptions;
  /** Enable Vue DevTools in tests. Default `false`. */
  readonly devtools?: boolean;
  /** Dispose the client on app unmount. Defaults to `true` only when the harness created the client. */
  readonly disposeClient?: boolean;
}

/** Result of {@link createFlammeTestingPlugin}, ready to pass into Vue `app.use(...)` or test-utils `global.plugins`. */
export interface FlammeTestingPlugin {
  /** The Vue plugin (`app.use(plugin)` or `global: { plugins: [plugin] }`). */
  readonly plugin: Plugin;
  /** The underlying `FlammeApp` container. */
  readonly flamme: FlammeApp;
  /** The resolved default `Client`. */
  readonly client: Client;
  /** The `MockClient` when created automatically or passed in as a `MockClient`. */
  readonly mock: MockClient | undefined;
  /** Disposes the plugin and any automatically created `MockClient`. */
  dispose(): void;
}

/** Options for {@link mountWithFlamme}. */
export interface MountWithFlammeOptions<
  TProps extends Record<string, unknown> = Record<string, unknown>,
> extends FlammeTestingPluginOptions {
  /** Props passed to the mounted component (including branded `$key` props from `mockFragment`). */
  readonly props?: TProps;
  /** Slots passed to the mounted component. */
  readonly slots?: Readonly<Record<string, () => unknown>>;
  /** Additional Vue plugins to install alongside Flamme (such as Vue Router). */
  readonly plugins?: readonly Plugin[];
  /** Extra Vue `app.provide(key, value)` bindings. */
  readonly provide?: ReadonlyMap<string | symbol, unknown> | Readonly<Record<string, unknown>>;
  /** Optional host element to mount into; defaults to a fresh `<div>`. */
  readonly attachTo?: HTMLElement;
  /** Append the created container to `document.body` until `unmount()`. Default `false`. */
  readonly attachToDocument?: boolean;
}

/** Handle returned by {@link mountWithFlamme}. */
export interface MountedFlamme {
  /** The mounted Vue application instance. */
  readonly app: App;
  /** The DOM container hosting the mounted component. */
  readonly container: HTMLElement;
  /** The default `Client` provided to the component tree. */
  readonly client: Client;
  /** The `MockClient` when created automatically or passed in as a `MockClient`. */
  readonly mock: MockClient | undefined;
  /** Current `container.innerHTML`. */
  html(): string;
  /** Current `container.textContent ?? ''`. */
  text(): string;
  /** Flushes pending cache notifications, microtasks, and Vue DOM updates. */
  flush(): Promise<void>;
  /** Unmounts the Vue app, removes any attached container, and disposes owned clients. */
  unmount(): void;
}

/**
 * Builds a Flamme Vue plugin backed by a {@link MockClient} (or caller-supplied client) for use
 * with `@vue/test-utils` (`global: { plugins: [plugin] }`) or `createApp`.
 */
export function createFlammeTestingPlugin(
  options: FlammeTestingPluginOptions = {},
): FlammeTestingPlugin {
  const ownsClient = options.client === undefined && options.clients === undefined;
  const disposeOnUnmount = options.disposeClient ?? ownsClient;
  let ownedMock: MockClient | undefined;
  let mock: MockClient | undefined;
  let flamme: FlammeApp;

  if (options.clients !== undefined) {
    const resolvedClients: Record<string, FlammeClientOptions> = {};
    for (const [name, entry] of Object.entries(options.clients)) {
      resolvedClients[name] = { client: isMockClient(entry) ? entry.client : entry };
    }
    const defaultName = options.defaultClient ?? Object.keys(options.clients)[0];
    const defaultEntry = defaultName === undefined ? undefined : options.clients[defaultName];
    if (defaultEntry !== undefined && isMockClient(defaultEntry)) {
      mock = defaultEntry;
    }
    flamme = createFlamme({
      clients: resolvedClients,
      ...(options.defaultClient === undefined ? {} : { defaultClient: options.defaultClient }),
      ...(options.local === undefined ? {} : { local: options.local }),
      devtools: options.devtools ?? false,
    });
  } else {
    let client: Client;
    if (options.client === undefined) {
      ownedMock = createMockClient(options.mock);
      mock = ownedMock;
      client = ownedMock.client;
    } else if (isMockClient(options.client)) {
      mock = options.client;
      client = options.client.client;
    } else {
      client = options.client;
    }
    flamme = createFlamme({
      client,
      ...(options.local === undefined ? {} : { local: options.local }),
      devtools: options.devtools ?? false,
    });
  }

  const plugin: Plugin = disposeOnUnmount
    ? flamme.plugin
    : {
        install(app: App): void {
          app.provide(FLAMME_KEY, flamme.client);
          if (options.clients !== undefined) {
            app.provide(FLAMME_CLIENTS_KEY, flamme.resolver);
          }
          if (options.clients === undefined) {
            if (flamme.local !== null) {
              app.provide(LOCAL_KEY, flamme.local);
            }
          } else {
            for (const [name, local] of Object.entries(flamme.locals)) {
              if (local !== null) {
                app.provide(localFirstKey(name), local);
              }
            }
          }
        },
      };

  return {
    plugin,
    flamme,
    client: flamme.client,
    mock,
    dispose() {
      if (ownedMock !== undefined) {
        ownedMock.dispose();
        return;
      }
      flamme.dispose();
    },
  };
}

/**
 * Mounts a Vue component with Flamme installed and no network server required.
 *
 * Pass seeded `$key` props from {@link mockFragment} to render `useFragment` components with zero
 * network requests, or queue responses on the returned `mock` for `useQuery`/`useMutation`/`useSubscription`.
 */
export function mountWithFlamme<TProps extends Record<string, unknown> = Record<string, unknown>>(
  component: Component,
  options: MountWithFlammeOptions<TProps> = {},
): MountedFlamme {
  const ownsClient = options.client === undefined && options.clients === undefined;
  const testing = createFlammeTestingPlugin(options);
  const app = createApp({
    render: () => h(component, options.props ?? null, options.slots),
  });
  app.use(testing.plugin);
  if (options.plugins !== undefined) {
    for (const plugin of options.plugins) {
      app.use(plugin);
    }
  }
  if (options.provide !== undefined) {
    if (options.provide instanceof Map) {
      for (const [key, value] of options.provide) {
        app.provide(key, value);
      }
    } else {
      for (const [key, value] of Object.entries(options.provide)) {
        app.provide(key, value);
      }
    }
  }

  const createdContainer = options.attachTo === undefined;
  const container = options.attachTo ?? document.createElement('div');
  if (createdContainer && options.attachToDocument === true) {
    document.body.append(container);
  }
  app.mount(container);

  let unmounted = false;
  return {
    app,
    container,
    client: testing.client,
    mock: testing.mock,
    html: () => container.innerHTML,
    text: () => container.textContent ?? '',
    async flush() {
      await drainMicrotasks();
      testing.client.flushNow();
      await nextTick();
      await drainMicrotasks();
      testing.client.flushNow();
      await nextTick();
    },
    unmount() {
      if (unmounted) {
        return;
      }
      unmounted = true;
      app.unmount();
      if (createdContainer && container.parentNode !== null) {
        container.remove();
      }
      const shouldDispose = options.disposeClient ?? ownsClient;
      if (shouldDispose) {
        testing.dispose();
      }
    },
  };
}

async function drainMicrotasks(turns = 12): Promise<void> {
  if (turns <= 0) {
    return;
  }
  await Promise.resolve();
  return drainMicrotasks(turns - 1);
}

function isMockClient(value: Client | MockClient): value is MockClient {
  return 'client' in value && 'respond' in value;
}

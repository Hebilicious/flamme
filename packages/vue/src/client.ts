/**
 * The app plugin and the injection key (§8.1, §8.8).
 *
 * `createHoudini` owns one client per app (one per request on the server), creates it inside a
 * **detached** `effectScope` so nothing it registers can attach to a module-level parent, marks it
 * raw so a `reactive()` wrapper can never deep-proxy the cache, and disposes client and scope
 * together (D6, `[vue-reactivity-ssr.md D.2, D.4 pitfall 7]`).
 */
import {
  effectScope,
  hasInjectionContext,
  inject,
  markRaw,
  toRaw,
  type App,
  type EffectScope,
  type InjectionKey,
} from 'vue';
import { createClient } from '@houdini-vue/runtime';
import type {
  Cache,
  CachePolicy,
  Client,
  ClientConfig,
  ClientPlugin,
  SerializedCache,
  SubscribeFn,
  TransportFn,
} from '@houdini-vue/runtime';

import { warnOnce } from './dev.js';

/** Injection key for the per-app (per-request on the server) client. */
export const HOUDINI_KEY: InjectionKey<Client> = Symbol.for('houdini-vue');

/**
 * How many apps each client has been installed into, so a module-scope client reused across SSR
 * requests is reported. One client per app (per request on the server) is the whole lifecycle
 * contract (§8.1, D6); a shared one leaks the first request's records into the next request's
 * `serialize()` with no other symptom (`review-slice34-adversarial.md` M15).
 */
const installations = new WeakMap<Client, number>();

/**
 * The configuration `createHoudini` accepts: either a client that already exists, or the factory and
 * config that build one inside the detached scope.
 */
export interface HoudiniOptions {
  /** A client this app takes ownership of. Mutually exclusive with {@link HoudiniOptions.createClient}. */
  readonly client?: Client;
  /**
   * Builds the client inside the detached scope. Defaults to `createClient` from
   * `@houdini-vue/runtime`, so `createHoudini({ fetch })` is the whole §8.1 entry point; pass a
   * factory only to substitute a different client implementation.
   */
  readonly createClient?: (config: ClientConfig) => Client;
  /** Transport, forwarded to {@link HoudiniOptions.createClient}. */
  readonly fetch?: TransportFn;
  /** Subscription transport, forwarded to {@link HoudiniOptions.createClient}. */
  readonly subscribe?: SubscribeFn;
  /** A pre-built cache, forwarded to {@link HoudiniOptions.createClient}. */
  readonly cache?: Cache;
  /** Runtime plugins, forwarded to {@link HoudiniOptions.createClient}. */
  readonly plugins?: readonly ClientPlugin[];
  /** The policy an artifact without a baked policy falls back to. */
  readonly cachePolicy?: CachePolicy;
  /** Type name → key fields; pass the generated `cacheKeys` (§4.7). */
  readonly keys?: Readonly<Record<string, readonly string[]>>;
  /** The key fields used for a type with no entry. */
  readonly defaultKeys?: readonly string[];
  /** Custom scalar unmarshalling, forwarded to {@link HoudiniOptions.createClient}. */
  readonly scalars?: Readonly<Record<string, { readonly unmarshal?: (value: unknown) => unknown }>>;
  /** Hydrated synchronously, before the app mounts (§8.11). */
  readonly hydrate?: SerializedCache;
}

/** The handle the plugin installs and the app disposes. */
export interface HoudiniApp {
  /** The raw (never reactive) client every composable injects. */
  readonly client: Client;
  /** `app.use(houdini.plugin)`. */
  readonly plugin: { install(app: App): void };
  /** The detached scope the client was created in. */
  readonly scope: EffectScope;
  /** Aborts in-flight work, disposes the stack LIFO, stops the scope. Idempotent. */
  dispose(): void;
}

/** The `app.use(HoudiniVue, …)` options: an existing client, installed as-is. */
export interface HoudiniVueOptions {
  /** The client this app provides. */
  readonly client: Client;
}

/** Installs an existing client: `app.use(HoudiniVue, { client })`. */
export const HoudiniVue: { install(app: App, options: HoudiniVueOptions): void } = {
  install(app: App, options: HoudiniVueOptions): void {
    reportServerReuse(options.client);
    installClient(app, options.client);
  },
};

/**
 * Builds the plugin object a `Client` is installed through. Shared by {@link createHoudini} and
 * {@link HoudiniVue} so both surfaces provide the same key and global property.
 */
function installClient(
  app: App,
  client: Client,
  onUnmount?: () => void,
): void {
  app.provide(HOUDINI_KEY, client);
  // `$houdiniVue` is declared `readonly` (it is a template read surface, §8.1), so the install
  // writes it through `Object.assign`, which the declared type does not forbid.
  Object.assign(app.config.globalProperties, { $houdiniVue: client });
  if (onUnmount !== undefined) {
    app.onUnmount(onUnmount);
  }
}

/** Collects the `ClientConfig` fields an options object actually carries (exactOptionalPropertyTypes). */
function clientConfigOf(options: HoudiniOptions, fetch: TransportFn): ClientConfig {
  return {
    fetch,
    ...(options.subscribe === undefined ? {} : { subscribe: options.subscribe }),
    ...(options.cache === undefined ? {} : { cache: options.cache }),
    ...(options.plugins === undefined ? {} : { plugins: options.plugins }),
    ...(options.cachePolicy === undefined ? {} : { cachePolicy: options.cachePolicy }),
    ...(options.keys === undefined ? {} : { keys: options.keys }),
    ...(options.defaultKeys === undefined ? {} : { defaultKeys: options.defaultKeys }),
    ...(options.scalars === undefined ? {} : { scalars: options.scalars }),
  };
}

/**
 * Creates the per-app container: a detached scope, the client inside it, hydration before mount, and
 * one idempotent `dispose()`.
 */
/** Reports a client that a second app installed on the server, once per client. */
function reportServerReuse(client: Client): void {
  if (typeof window !== 'undefined') {
    return;
  }
  const count = (installations.get(client) ?? 0) + 1;
  installations.set(client, count);
  if (count > 1) {
    warnOnce(
      'shared-server-client',
      'The same houdini client was installed into a second app on the server. Create one client per ' +
        'SSR request (createHoudini({ fetch, … }) inside the request), or the previous request\'s ' +
        'records leak into this request\'s serialize() payload (HV4008, §8.11).',
    );
  }
}

export function createHoudini(options: HoudiniOptions): HoudiniApp {
  const scope = effectScope(true);
  const build = options.createClient ?? createClient;
  const fetch = options.fetch;
  let created = options.client;
  if (created === undefined) {
    if (fetch === undefined) {
      throw new Error(
        'createHoudini() needs { fetch } (or { client } / { createClient }) to build a client',
      );
    }
    created = scope.run(() => build(clientConfigOf(options, fetch)));
  }
  if (created === undefined) {
    throw new Error('createHoudini() could not create a client: the detached scope was stopped');
  }
  // `markRaw` keeps the client out of any reactive container the app installs it in; `toRaw`
  // unwraps a client that a caller already passed through `reactive()`, because marking a proxy
  // raw does not stop the proxy's invariant checks (`review-slice34-adversarial.md` M5).
  const raw = markRaw(toRaw(created));
  if (options.hydrate !== undefined) {
    raw.hydrate(options.hydrate);
  }

  let disposed = false;
  const houdini: HoudiniApp = {
    client: raw,
    scope,
    dispose: (): void => {
      if (disposed) {
        return;
      }
      disposed = true;
      raw.dispose();
      scope.stop();
    },
    plugin: {
      install(app: App): void {
        reportServerReuse(raw);
        installClient(app, raw, () => {
          houdini.dispose();
        });
      },
    },
  };
  return houdini;
}

/**
 * The injected client. Throws when called outside a setup/plugin context or when no client was
 * provided, because both are silent misconfigurations otherwise (§8.8).
 */
export function useHoudini(): Client {
  if (!hasInjectionContext()) {
    throw new Error('useHoudini() must be called inside setup() or a plugin install');
  }
  const client = inject(HOUDINI_KEY);
  if (client === undefined) {
    throw new Error('no houdini-vue client found; call app.use(createHoudini({ … }).plugin)');
  }
  return client;
}

declare module 'vue' {
  interface ComponentCustomProperties {
    readonly $houdiniVue: Client;
  }
}

/**
 * The app plugin and the injection key (§8.1, §8.8), and the client registry a multi-client app
 * uses (`spec/spec.md` §4.10).
 *
 * `createFlamme` owns one client per app (one per request on the server), creates it inside a
 * **detached** `effectScope` so nothing it registers can attach to a module-level parent, marks it
 * raw so a `reactive()` wrapper can never deep-proxy the cache, and disposes client and scope
 * together (D6, `[vue-reactivity-ssr.md D.2, D.4 pitfall 7]`).
 *
 * With `clients`, it builds one client per declared name, each with its own cache, its own durable
 * snapshot, its own offline queue and its own subscription transport, and provides a resolver the
 * composables read. A document compiled for a client resolves to that client through
 * `Artifact.client`, so `useQuery(Artifact)` needs no client argument at the call site.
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
import { createClient, createClientResolver } from '@flamme-graphql/runtime';
import { createLocalFirst, DEFAULT_KEY } from '@flamme-graphql/local';
import type {
  LocalAdapter,
  LocalChannelFactory,
  LocalEventTarget,
  LocalFirst,
  LocalLockManager,
  LocalQueryMaxAge,
  LocalRetryOptions,
  LocalScheduler,
  OnlineSource,
} from '@flamme-graphql/local';
import { LOCAL_KEY, localFirstKey } from '@flamme-graphql/local/vue';
import type {
  Cache,
  CacheGcConfig,
  CachePolicy,
  Client,
  ClientConfig,
  ClientPlugin,
  ClientResolver,
  FlammeClients,
  PersistedQueryConfig,
  ScalarCodecs,
  SerializedCache,
  SubscribeFn,
  TransportFn,
} from '@flamme-graphql/runtime';

import { warnOnce } from './dev.js';
import { setupFlammeDevtools, type DevtoolsHandle } from './devtools.js';

/** Injection key for the per-app (per-request on the server) client. */
export const FLAMME_KEY: InjectionKey<Client> = Symbol.for('flamme');

/**
 * Injection key for the client resolver of a multi-client app (`spec/spec.md` §4.10).
 *
 * `FLAMME_KEY` keeps providing the **default** client, so a plugin, a proof or a test that provides
 * a bare client keeps working; the resolver is what a composable reads when the document names a
 * client, and it is absent in exactly that single-client case.
 */
export const FLAMME_CLIENTS_KEY: InjectionKey<ClientResolver> = Symbol.for('flamme.clients');

/** Tracks how many apps each client is installed into to detect cross-request SSR sharing. */
const installations = new WeakMap<Client, number>();

/**
 * Local-first for the whole app: `createFlamme({ local: true })` for the browser defaults, or an
 * options object. Everything here is optional; the defaults are the ones `createLocalFirst()` uses.
 */
export interface FlammeLocalOptions {
  /** Where the snapshot lives. Default `browserAdapter()`: IndexedDB, then `localStorage`. */
  readonly adapter?: LocalAdapter;
  /** The adapter key of the snapshot. Default `'flamme.local.v1'`. */
  readonly key?: string;
  /**
   * Build or content version stored in the snapshot header; rotating it discards stale cached data
   * on restore while preserving pending mutations.
   */
  readonly scope?: string;
  /** Connectivity source; default reads `navigator.onLine` and is `true` outside a browser. */
  readonly online?: OnlineSource;
  /** The backoff of a retryable transport failure. */
  readonly retry?: LocalRetryOptions;
  /** Attempts before a retryable failure parks the entry. Default `Infinity`. */
  readonly maxAttempts?: number;
  /** The clock every timestamp comes from. Default `Date.now`. */
  readonly now?: () => number;
  /** The delayed-retry scheduler. Default `setTimeout`; tests inject a fake. */
  readonly schedule?: LocalScheduler;
  /** The event target for the browser wiring; `null` disables it. Default `globalThis.window`. */
  readonly events?: LocalEventTarget | null;
  /** The lock manager that delivers from one tab at a time. Default `navigator.locks`. */
  readonly locks?: LocalLockManager | null;
  /** Opens the channel the tabs keep each other in step on. Default `BroadcastChannel`. */
  readonly channel?: LocalChannelFactory | null;
  /**
   * The signed-in user's stable id, `null` when signed out. Each user's snapshot and queue live
   * under their own key, and `setUser()` switches without a reload.
   */
  readonly user?: string | null;
  /** Default time-to-live for persisted query data in milliseconds, measured from the fetch. */
  readonly maxAge?: number;
  /** Per-query `maxAge` overrides (milliseconds) by operation name or resolver callback. */
  readonly queryMaxAge?: LocalQueryMaxAge;
  /** Maximum persisted snapshot size in UTF-8 bytes; drops expired then LRU, never pending mutations. */
  readonly maxBytes?: number;
}

/** Everything one client of a multi-client app needs (`spec/spec.md` §4.10). */
export interface FlammeClientOptions {
  /** A client this app takes ownership of, instead of building one. */
  readonly client?: Client;
  /** Transport for every request of this client. */
  readonly fetch?: TransportFn;
  /** Subscription transport, when the client subscribes. */
  readonly subscribe?: SubscribeFn;
  /** A pre-built cache, forwarded to `createClient`. */
  readonly cache?: Cache;
  /** Runtime plugins, forwarded to `createClient`. */
  readonly plugins?: readonly ClientPlugin[];
  /** The policy an artifact without a baked policy falls back to. */
  readonly cachePolicy?: CachePolicy;
  /** Type name → key fields; pass this client's generated `cacheKeys`. */
  readonly keys?: Readonly<Record<string, readonly string[]>>;
  /** The key fields used for a type with no entry. */
  readonly defaultKeys?: readonly string[];
  /** Embedded value-object types opted into field-level merging (`cacheMerge` from `$flamme`). */
  readonly mergeTypes?: readonly string[] | ReadonlySet<string>;
  /** Custom scalar codecs (`marshal` / `unmarshal`), forwarded to `createClient`. */
  readonly scalars?: ScalarCodecs;
  /** Milliseconds after which a read is stale, forwarded to `createClient`. Default `'infinite'`. */
  readonly staleTime?: number | 'infinite';
  /** Cache garbage collection budget and eviction hook, forwarded to `createClient`. */
  readonly gc?: CacheGcConfig;
  /** Refetch active subscribed queries when the window regains focus, forwarded to `createClient`. */
  readonly refetchOnFocus?: boolean;
  /** Refetch active subscribed queries when the browser reconnects, forwarded to `createClient`. */
  readonly refetchOnReconnect?: boolean;
  /** Fetch missing fragment fields via refetch companions when reads are partial. */
  readonly fetchMissing?: boolean;
  /** Hash of the compiled GraphQL schema (`schemaHash` from `$flamme`), forwarded to `createClient`. */
  readonly schemaHash?: string;
  /** Snapshot compatibility scope override, forwarded to `createClient`. */
  readonly scope?: string;
  /** Persisted queries (APQ), forwarded to `createClient`. */
  readonly persistedQueries?: PersistedQueryConfig;
  /** Hydrated synchronously, before the app mounts (§8.11). */
  readonly hydrate?: SerializedCache;
  /** Local-first for this client, exactly as {@link FlammeOptions.local} is for a whole app. */
  readonly local?: boolean | FlammeLocalOptions;
}

/**
 * The configuration `createFlamme` accepts: either a client that already exists, or the factory and
 * config that build one inside the detached scope.
 */
export interface FlammeOptions<N extends string = string> {
  /** A client this app takes ownership of. Mutually exclusive with {@link FlammeOptions.createClient}. */
  readonly client?: Client;
  /**
   * Builds the client inside the detached scope. Defaults to `createClient` from
   * `@flamme-graphql/runtime`, so `createFlamme({ fetch })` is the whole §8.1 entry point; pass a
   * factory only to substitute a different client implementation.
   */
  readonly createClient?: (config: ClientConfig) => Client;
  /** Transport, forwarded to {@link FlammeOptions.createClient}. */
  readonly fetch?: TransportFn;
  /** Subscription transport, forwarded to {@link FlammeOptions.createClient}. */
  readonly subscribe?: SubscribeFn;
  /** A pre-built cache, forwarded to {@link FlammeOptions.createClient}. */
  readonly cache?: Cache;
  /** Runtime plugins, forwarded to {@link FlammeOptions.createClient}. */
  readonly plugins?: readonly ClientPlugin[];
  /** The policy an artifact without a baked policy falls back to. */
  readonly cachePolicy?: CachePolicy;
  /** Type name → key fields; pass the generated `cacheKeys` (§4.7). */
  readonly keys?: Readonly<Record<string, readonly string[]>>;
  /** The key fields used for a type with no entry. */
  readonly defaultKeys?: readonly string[];
  /** Embedded value-object types opted into field-level merging (`cacheMerge` from `$flamme`). */
  readonly mergeTypes?: readonly string[] | ReadonlySet<string>;
  /** Custom scalar codecs (`marshal` / `unmarshal`), forwarded to {@link FlammeOptions.createClient}. */
  readonly scalars?: ScalarCodecs;
  /** Milliseconds after which a read is stale, forwarded to {@link FlammeOptions.createClient}. Default `'infinite'`. */
  readonly staleTime?: number | 'infinite';
  /** Cache garbage collection budget and eviction hook, forwarded to {@link FlammeOptions.createClient}. */
  readonly gc?: CacheGcConfig;
  /** Refetch active subscribed queries when the window regains focus, forwarded to {@link FlammeOptions.createClient}. */
  readonly refetchOnFocus?: boolean;
  /** Refetch active subscribed queries when the browser reconnects, forwarded to {@link FlammeOptions.createClient}. */
  readonly refetchOnReconnect?: boolean;
  /** Fetch missing fragment fields via refetch companions when reads are partial. */
  readonly fetchMissing?: boolean;
  /** Hash of the compiled GraphQL schema (`schemaHash` from `$flamme`), forwarded to {@link FlammeOptions.createClient}. */
  readonly schemaHash?: string;
  /** Snapshot compatibility scope override, forwarded to {@link FlammeOptions.createClient}. */
  readonly scope?: string;
  /** Persisted queries (APQ), forwarded to {@link FlammeOptions.createClient}. */
  readonly persistedQueries?: PersistedQueryConfig;
  /** Hydrated synchronously, before the app mounts (§8.11). */
  readonly hydrate?: SerializedCache;
  /**
   * Local-first: the app gets a durable cache, an offline queue and a sync status, and
   * `useMutation` becomes local-first (§8.5). `true` takes the browser defaults; an object
   * configures the store exactly as `createLocalFirst()` would.
   *
   * This is the mode's whole entry point: the container builds the store, adds its pipeline plugin
   * to the client it builds, installs it with {@link FlammeApp.plugin}, and
   * {@link FlammeApp.ready} resolves once the snapshot is restored.
   */
  readonly local?: boolean | FlammeLocalOptions;
  /**
   * The clients of a multi-client app (`spec/spec.md` §4.10), keyed by the generated client names:
   * one cache, one durable snapshot, one offline queue, one subscription transport and one SSR
   * payload entry each. Mutually exclusive with the single-client members above, except `plugins`
   * and `createClient`, which are shared defaults.
   *
   * Type it with the generated `ClientName` union (`createFlamme<ClientName>({ … })`) so a client
   * the build declares and the runtime forgets is a type error: the record is exhaustive over `N`.
   */
  readonly clients?: Readonly<Record<N, FlammeClientOptions>>;
  /** The client a name-less lookup returns; the first declared one by default. */
  readonly defaultClient?: string;
  /**
   * Registers the Vue DevTools inspector and operations timeline in development builds.
   * Defaults to `true` in dev and is statically tree-shaken (0 bytes) in production builds.
   */
  readonly devtools?: boolean;
}

/** The handle the plugin installs and the app disposes. */
export interface FlammeApp {
  /** The raw (never reactive) client every composable injects. */
  readonly client: Client;
  /** Every client, by name. Empty for a single-schema app. */
  readonly clients: FlammeClients;
  /** Resolves a client by name; the composables read it for `Artifact.client`. */
  readonly resolver: ClientResolver;
  /** `app.use(flamme.plugin)`. Installs the client and, with `local`, the local-first store. */
  readonly plugin: { install(app: App): void };
  /** The detached scope the client was created in. */
  readonly scope: EffectScope;
  /** The local-first store `local` asked for, or `null` when the app has none. */
  readonly local: LocalFirst | null;
  /** Every client's local-first store, by client name. */
  readonly locals: Readonly<Record<string, LocalFirst>>;
  /**
   * Resolves when the container is usable: every client exists and, with `local`, every durable
   * snapshot is restored and the queued writes are back in their optimistic layers.
   *
   * Await it before the router is built and before the first render, which is what makes a warm
   * start paint from the device with no request at all. With `clients`, it waits for **every**
   * client a screen could paint from.
   */
  readonly ready: Promise<void>;
  /** Aborts in-flight work, disposes the stack LIFO, stops the scope. Idempotent. */
  dispose(): void;
}

/** The `app.use(FlammePlugin, …)` options: an existing client, installed as-is. */
export interface FlammePluginOptions {
  /** The client this app provides. */
  readonly client: Client;
  /** Registers Vue DevTools in development builds. Defaults to `true`; tree-shaken in production. */
  readonly devtools?: boolean;
}

/** Installs an existing client: `app.use(FlammePlugin, { client })`. */
export const FlammePlugin: { install(app: App, options: FlammePluginOptions): void } = {
  install(app: App, options: FlammePluginOptions): void {
    reportServerReuse(options.client);
    let devtools: DevtoolsHandle | undefined;
    if (
      (import.meta as ImportMeta & { readonly env?: { readonly DEV?: boolean } }).env?.DEV &&
      options.devtools !== false &&
      typeof window !== 'undefined'
    ) {
      devtools = setupFlammeDevtools(app, [
        { name: 'default', client: options.client, local: null },
      ]);
    }
    installClient(
      app,
      options.client,
      devtools === undefined ? undefined : () => devtools.dispose(),
    );
  },
};

/**
 * Builds the plugin object a `Client` is installed through. Shared by {@link createFlamme} and
 * {@link FlammePlugin} so both surfaces provide the same key and global property.
 */
function installClient(app: App, client: Client, onUnmount?: () => void): void {
  app.provide(FLAMME_KEY, client);
  Object.assign(app.config.globalProperties, { $flamme: client });
  if (onUnmount !== undefined) {
    app.onUnmount(onUnmount);
  }
}

/** Collects the `ClientConfig` fields an options object actually carries (exactOptionalPropertyTypes). */
function clientConfigOf(
  options: FlammeClientOptions,
  fetch: TransportFn,
  plugins: readonly ClientPlugin[] | undefined,
  name: string | undefined,
): ClientConfig {
  return {
    fetch,
    ...(name === undefined ? {} : { name }),
    ...(options.subscribe === undefined ? {} : { subscribe: options.subscribe }),
    ...(options.cache === undefined ? {} : { cache: options.cache }),
    ...(plugins === undefined ? {} : { plugins }),
    ...(options.cachePolicy === undefined ? {} : { cachePolicy: options.cachePolicy }),
    ...(options.keys === undefined ? {} : { keys: options.keys }),
    ...(options.defaultKeys === undefined ? {} : { defaultKeys: options.defaultKeys }),
    ...(options.mergeTypes === undefined ? {} : { mergeTypes: options.mergeTypes }),
    ...(options.scalars === undefined ? {} : { scalars: options.scalars }),
    ...(options.staleTime === undefined ? {} : { staleTime: options.staleTime }),
    ...(options.gc === undefined ? {} : { gc: options.gc }),
    ...(options.refetchOnFocus === undefined ? {} : { refetchOnFocus: options.refetchOnFocus }),
    ...(options.refetchOnReconnect === undefined
      ? {}
      : { refetchOnReconnect: options.refetchOnReconnect }),
    ...(options.fetchMissing === undefined ? {} : { fetchMissing: options.fetchMissing }),
    ...(options.schemaHash === undefined ? {} : { schemaHash: options.schemaHash }),
    ...(options.scope === undefined ? {} : { scope: options.scope }),
    ...(options.persistedQueries === undefined
      ? {}
      : { persistedQueries: options.persistedQueries }),
  };
}

/**
 * The store `createFlamme`'s `local` option asks for, or `null`.
 *
 * `local: true` is the browser default (`createLocalFirst({})`); an object is forwarded field by
 * field, so `exactOptionalPropertyTypes` never sees an explicit `undefined`. A named client's
 * snapshot is namespaced under the app's key (`.shop`), because two stores on one key would clobber
 * each other and replay one client's queue through the other client's transport.
 */
function localStoreOf(local: FlammeOptions['local'], name?: string): LocalFirst | null {
  if (local === undefined || local === false) {
    return null;
  }
  const configured: FlammeLocalOptions = local === true ? {} : local;
  const key = name === undefined ? configured.key : `${configured.key ?? DEFAULT_KEY}.${name}`;
  return createLocalFirst({
    ...(configured.adapter === undefined ? {} : { adapter: configured.adapter }),
    ...(key === undefined ? {} : { key }),
    ...(configured.scope === undefined ? {} : { scope: configured.scope }),
    ...(configured.online === undefined ? {} : { online: configured.online }),
    ...(configured.retry === undefined ? {} : { retry: configured.retry }),
    ...(configured.maxAttempts === undefined ? {} : { maxAttempts: configured.maxAttempts }),
    ...(configured.now === undefined ? {} : { now: configured.now }),
    ...(configured.schedule === undefined ? {} : { schedule: configured.schedule }),
    ...(configured.events === undefined ? {} : { events: configured.events }),
    ...(configured.locks === undefined ? {} : { locks: configured.locks }),
    ...(configured.channel === undefined ? {} : { channel: configured.channel }),
    ...(configured.user === undefined ? {} : { user: configured.user }),
    ...(configured.maxAge === undefined ? {} : { maxAge: configured.maxAge }),
    ...(configured.queryMaxAge === undefined ? {} : { queryMaxAge: configured.queryMaxAge }),
    ...(configured.maxBytes === undefined ? {} : { maxBytes: configured.maxBytes }),
  });
}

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
      'The same flamme client was installed into a second app on the server. Create one client per ' +
        "SSR request (createFlamme({ fetch, … }) inside the request), or the previous request's " +
        "records leak into this request's serialize() payload (FLM4008).",
    );
  }
}

/** One client of the container, with the store and the restore promise that belong to it. */
interface BuiltClient {
  readonly name: string | undefined;
  readonly client: Client;
  readonly local: LocalFirst | null;
  readonly ready: Promise<void>;
}

/** One client's options inside the container, with the app-level shared defaults applied. */
interface ClientEntry extends FlammeClientOptions {
  readonly name: string | undefined;
  /** The app-level plugin list, when the client declares none. */
  readonly sharedPlugins?: readonly ClientPlugin[];
}

/** The per-client options of one container, in declaration order. */
function clientOptionsOf<N extends string>(options: FlammeOptions<N>): readonly ClientEntry[] {
  if (options.clients === undefined) {
    return [{ ...options, name: undefined }];
  }
  const entries: ClientEntry[] = [];
  const declared: Readonly<Record<string, FlammeClientOptions>> = { ...options.clients };
  for (const [name, client] of Object.entries(declared)) {
    const entry: {
      -readonly [K in keyof ClientEntry]: ClientEntry[K];
    } = { ...client, name };
    if (entry.plugins === undefined && options.plugins !== undefined) {
      entry.plugins = options.plugins;
    }
    if (entry.local === undefined && options.local !== undefined) {
      entry.local = options.local;
    }
    if (entry.persistedQueries === undefined && options.persistedQueries !== undefined) {
      entry.persistedQueries = options.persistedQueries;
    }
    entries.push(entry);
  }
  return entries;
}

/** Builds one client inside the scope, with its local store and its restore promise. */
function buildClient(
  scope: EffectScope,
  build: (config: ClientConfig) => Client,
  options: ClientEntry,
): BuiltClient {
  const local = localStoreOf(options.local, options.name);
  const fetch = options.fetch;
  if (options.client === undefined && fetch === undefined) {
    throw new Error(
      options.name === undefined
        ? 'createFlamme() needs { fetch } (or { client } / { createClient }) to build a client'
        : `createFlamme({ clients }) needs a "fetch" (or a "client") for the "${options.name}" client`,
    );
  }
  let created = options.client;
  if (created === undefined && fetch !== undefined) {
    const plugins = local === null ? options.plugins : [...(options.plugins ?? []), local.plugin];
    created = scope.run(() => build(clientConfigOf(options, fetch, plugins, options.name)));
  }
  if (created === undefined) {
    throw new Error('createFlamme() could not create a client: the detached scope was stopped');
  }
  const raw = markRaw(toRaw(created));
  if (options.hydrate !== undefined) {
    raw.hydrate(options.hydrate);
  }
  if (local !== null) {
    if (options.client !== undefined) {
      warnOnce(
        'local-with-existing-client',
        "createFlamme({ client, local }) cannot add the local store's plugin to a client it did " +
          'not build, so query results persist on the page lifecycle events only. Build the ' +
          'client inside createFlamme({ fetch, local }) to persist after every request.',
      );
    }
    local.connect(raw);
  }
  return {
    name: options.name,
    client: raw,
    local,
    ready: local === null ? Promise.resolve() : local.restore(),
  };
}

/**
 * Creates the per-app container: a detached scope, every client inside it, hydration before mount,
 * and one idempotent `dispose()`.
 */
export function createFlamme<N extends string = string>(options: FlammeOptions<N>): FlammeApp {
  return createFlammeWithOwnership(options, true);
}

/**
 * Internal factory shared with `@flamme-graphql/vue/testing` so caller-owned clients keep full
 * plugin installation (`$flamme`, DevTools, local stores, scope teardown) without disposing the
 * caller's `Client` on app unmount.
 */
export function createFlammeWithOwnership<N extends string = string>(
  options: FlammeOptions<N>,
  disposeClients: boolean,
): FlammeApp {
  const scope = effectScope(true);
  const build = options.createClient ?? createClient;
  const built = clientOptionsOf(options).map((entry) => buildClient(scope, build, entry));
  const primary = built[0];
  if (primary === undefined) {
    throw new Error('createFlamme({ clients }) needs at least one client');
  }
  const clients: Record<string, Client> = {};
  const locals: Record<string, LocalFirst> = {};
  for (const entry of built) {
    if (entry.name === undefined) {
      continue;
    }
    clients[entry.name] = entry.client;
    if (entry.local !== null) {
      locals[entry.name] = entry.local;
    }
  }
  const named = built.length > 1 || primary.name !== undefined;
  const defaultName = options.defaultClient ?? primary.name;
  if (defaultName !== undefined && clients[defaultName] === undefined) {
    throw new Error(
      `createFlamme({ defaultClient: "${defaultName}" }) names a client the app does not declare ` +
        `(it has ${Object.keys(clients)
          .map((name) => `"${name}"`)
          .join(', ')}).`,
    );
  }
  const resolver = createClientResolver(clients, defaultName, primary.client);
  const defaultClient = named ? (resolver.default ?? primary.client) : primary.client;
  const ready = Promise.all(built.map((entry) => entry.ready)).then(() => undefined);

  let disposed = false;
  let devtoolsHandle: DevtoolsHandle | null = null;
  const flamme: FlammeApp = {
    client: defaultClient,
    clients,
    resolver,
    scope,
    local: primary.local,
    locals,
    ready,
    dispose: (): void => {
      if (disposed) {
        return;
      }
      disposed = true;
      if ((import.meta as ImportMeta & { readonly env?: { readonly DEV?: boolean } }).env?.DEV) {
        devtoolsHandle?.dispose();
        devtoolsHandle = null;
      }
      for (const entry of built) {
        entry.local?.dispose();
      }
      if (disposeClients) {
        for (const entry of built) {
          entry.client.dispose();
        }
      }
      scope.stop();
    },
    plugin: {
      install(app: App): void {
        for (const entry of built) {
          reportServerReuse(entry.client);
        }
        installClient(app, defaultClient, () => {
          flamme.dispose();
        });
        if (named) {
          app.provide(FLAMME_CLIENTS_KEY, resolver);
        }
        for (const entry of built) {
          if (entry.local === null) {
            continue;
          }
          if (entry.name === undefined) {
            app.provide(LOCAL_KEY, entry.local);
          } else {
            app.provide(localFirstKey(entry.name), entry.local);
          }
        }
        if (
          (import.meta as ImportMeta & { readonly env?: { readonly DEV?: boolean } }).env?.DEV &&
          options.devtools !== false &&
          typeof window !== 'undefined'
        ) {
          devtoolsHandle?.dispose();
          const targets = built.map((entry) => ({
            name: entry.name ?? 'default',
            client: entry.client,
            local: entry.local,
          }));
          devtoolsHandle = setupFlammeDevtools(app, targets);
        }
      },
    },
  };
  return flamme;
}

/**
 * The injected client. Throws when called outside a setup/plugin context or when no client was
 * provided, because both are silent misconfigurations otherwise (§8.8).
 *
 * With a name, it resolves that client of a multi-client app; without one, the default client, which
 * is what a single-client app has always had.
 */
export function useFlamme(name?: string): Client {
  if (!hasInjectionContext()) {
    throw new Error('useFlamme() must be called inside setup() or a plugin install');
  }
  if (name !== undefined) {
    const resolver = inject(FLAMME_CLIENTS_KEY, null);
    if (resolver === null) {
      throw new Error(
        `no flamme client named "${name}": this app has one client and no client registry; ` +
          'build it with createFlamme({ clients })',
      );
    }
    return resolver(name);
  }
  const client = inject(FLAMME_KEY);
  if (client === undefined) {
    throw new Error('no flamme client found; call app.use(createFlamme({ … }).plugin)');
  }
  return client;
}

/**
 * The client a document belongs to: its own `Artifact.client` when the compiler named one, and the
 * app's default client otherwise.
 *
 * This is what keeps a multi-client call site free of a client argument: the artifact and the client
 * it was validated against travel together, and a document compiled for a client the app does not
 * register fails loudly instead of reading the wrong cache.
 */
export function useClientFor(artifact?: { readonly client?: string }): Client {
  if (!hasInjectionContext()) {
    throw new Error('useClientFor() must be called inside setup() or a plugin install');
  }
  const resolver = inject(FLAMME_CLIENTS_KEY, null);
  if (resolver !== null) {
    return resolver(artifact?.client);
  }
  return useFlamme();
}

declare module 'vue' {
  interface ComponentCustomProperties {
    readonly $flamme: Client;
  }
}

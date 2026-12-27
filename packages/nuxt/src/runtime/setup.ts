/**
 * What the runtime plugin does with a Nuxt app, written against the few members it reads so it runs
 * under a test as it runs under Nuxt (`./plugin.ts` passes the real app, the real router and
 * `import.meta.server`).
 */
import type { App } from 'vue';
import type { Router } from 'vue-router';

import {
  hydrateRouteErrors,
  prefetchOnNavigate,
  prefetchRoute,
  serializeRouteErrors,
  type SerializedRouteErrors,
} from '@flamme-graphql/router';
import type {
  ClientPlugin,
  FetchHeaders,
  SerializedCache,
  SerializedDeferredOccurrence,
  SsrDeferredStream,
  SubscribeFn,
  TransportFn,
} from '@flamme-graphql/runtime';
import {
  createFlamme,
  type FlammeApp,
  type FlammeClientOptions,
  type FlammeLocalInput,
  type FlammeOptions,
} from '@flamme-graphql/vue';
import { attachDeferredStream } from '@flamme-graphql/vue/ssr';

import {
  attachNuxtDeferredStream,
  clearNuxtDeferredSlot,
  nonceOf,
  prepareNuxtDeferredSlot,
  requestSignalOf,
  type NuxtDeferredStreamHandle,
} from './streaming.js';
import { createNuxtTransport, type RawFetch } from './transport.js';

/** One client the build declares: its generated name (`undefined` for one schema), keys, and merge types. */
export interface BuildClient {
  readonly name: string | undefined;
  readonly keys: Readonly<Record<string, readonly string[]>>;
  readonly mergeTypes?: readonly string[];
  readonly defaultKeys: readonly string[];
  readonly schemaHash?: string;
}

/** Mutable per-client configuration exposed to the Nuxt `flamme:config` runtime hook. */
export interface FlammeClientConfigContext {
  /** Client name in a multi-client project, or `undefined` for a single-schema app. */
  readonly name: string | undefined;
  /** `true` during SSR, `false` in the browser. */
  readonly server: boolean;
  /** Resolved GraphQL endpoint URL (already accounting for `ssrEndpoint`/`ssrEndpoints` on the server). */
  endpoint: string;
  /** Static or dynamic per-request HTTP headers merged over forwarded SSR headers. */
  headers?: FetchHeaders;
  /** Optional subscription transport (`createWebSocketTransport`, `createSseTransport`, ...). */
  subscribe?: SubscribeFn;
  /** Additional `ClientPlugin` instances appended to this client's pipeline. */
  readonly plugins: ClientPlugin[];
  /** Optional full `TransportFn` override replacing the default Nuxt `$fetch` transport. */
  fetch?: TransportFn;
}

/** Synchronous per-client customizer applied before `createFlamme()` builds each client. */
export type FlammeClientConfigurator = (context: FlammeClientConfigContext) => void;

/** The part of a Nuxt app the setup reads and writes. */
export interface NuxtAppLike {
  readonly vueApp: App;
  readonly payload: Record<string, unknown>;
  hook(name: 'app:rendered' | 'app:mounted', listener: () => void): unknown;
  hook(name: 'link:prefetch', listener: (to: string) => Promise<void>): unknown;
  callHook?(name: 'flamme:config', context: FlammeClientConfigContext): Promise<void> | void;
}

/** Everything the setup needs besides the app. */
export interface FlammeSetupInput {
  /** `true` when the app renders a server request. */
  readonly server: boolean;
  /** The clients the build declares (`#build/flamme.mjs`). */
  readonly clients: readonly BuildClient[];
  /** The key the cache is written under in the payload. */
  readonly payloadKey: string;
  /** `runtimeConfig.public.flamme`, read defensively. */
  readonly config: unknown;
  /** Server-private `runtimeConfig.flamme` (carrying `ssrEndpoint`/`ssrEndpoints`), on the server. */
  readonly serverConfig?: unknown;
  /** Optional per-client customizer (populated from the Nuxt `flamme:config` runtime hook). */
  readonly configureClient?: FlammeClientConfigurator;
  /** The incoming request's forwarded headers, on the server. */
  readonly headers: Readonly<Record<string, string | undefined>>;
  /** The incoming request's origin (`https://app.example`), on the server. */
  readonly requestOrigin?: string | undefined;
  /**
   * Origins besides the app's own that also receive the forwarded headers (the module's
   * `forwardHeadersTo`). An endpoint on any other origin receives none.
   */
  readonly forwardHeadersTo?: readonly string[];
  /**
   * Registers a callback for the end of the server request, whatever ended it: a render, a
   * redirect, an error, a stream that finished or failed, a client that went away.
   */
  readonly onRequestEnd?: (end: () => void) => void;
  /** The incoming Nitro / H3 request event on the server (used for CSP nonce and streaming hooks). */
  readonly ssrEvent?: unknown;
  /** Nuxt's `$fetch.raw`. */
  readonly fetch: RawFetch;
  /** The app's router. */
  readonly router: Router;
  /** Whether `NuxtLink`'s prefetch warms the target page's reads. Default `true`. */
  readonly prefetchLinks?: boolean;
  /** Whether the Flamme Vue DevTools inspector is enabled in dev builds. Default `true`. */
  readonly devtools?: boolean;
  /**
   * Opt-in local-first persistence forwarded to `createFlamme({ local })` only in the browser
   * (`!server`). Ignored on SSR requests so server clients remain strictly request-scoped.
   */
  readonly local?: false | FlammeLocalInput;
}

/** The endpoints `runtimeConfig.public.flamme` carries. */
interface EndpointConfig {
  readonly endpoint: string;
  readonly endpoints: Readonly<Record<string, string>>;
}

/** Server-only SSR endpoint overrides from `runtimeConfig.flamme`. */
interface SsrEndpointConfig {
  readonly ssrEndpoint: string | undefined;
  readonly ssrEndpoints: Readonly<Record<string, string>>;
}

function stringMapOf(value: unknown): Readonly<Record<string, string>> {
  const named: Record<string, string> = {};
  if (typeof value === 'object' && value !== null) {
    for (const [name, entry] of Object.entries(value)) {
      if (typeof entry === 'string') {
        named[name] = entry;
      }
    }
  }
  return named;
}

/** The public runtime config the module wrote, with its defaults. */
export function endpointsOf(config: unknown): EndpointConfig {
  const record = typeof config === 'object' && config !== null ? config : {};
  const endpoint: unknown = Reflect.get(record, 'endpoint');
  const endpoints: unknown = Reflect.get(record, 'endpoints');
  return {
    endpoint: typeof endpoint === 'string' ? endpoint : '/graphql',
    endpoints: stringMapOf(endpoints),
  };
}

function ssrEndpointsOf(config: unknown, serverConfig: unknown): SsrEndpointConfig {
  const record = typeof config === 'object' && config !== null ? config : {};
  const serverRecord =
    typeof serverConfig === 'object' && serverConfig !== null ? serverConfig : {};
  const serverSsrEndpoint: unknown = Reflect.get(serverRecord, 'ssrEndpoint');
  const fallbackSsrEndpoint: unknown = Reflect.get(record, 'ssrEndpoint');
  const ssrEndpoint =
    typeof serverSsrEndpoint === 'string' && serverSsrEndpoint.length > 0
      ? serverSsrEndpoint
      : typeof fallbackSsrEndpoint === 'string' && fallbackSsrEndpoint.length > 0
        ? fallbackSsrEndpoint
        : undefined;
  return {
    ssrEndpoint,
    ssrEndpoints: {
      ...stringMapOf(Reflect.get(record, 'ssrEndpoints')),
      ...stringMapOf(Reflect.get(serverRecord, 'ssrEndpoints')),
    },
  };
}

function resolveEndpoint(
  config: EndpointConfig,
  ssr: SsrEndpointConfig,
  name: string | undefined,
  server: boolean,
): string {
  const clientEndpoint =
    name === undefined ? config.endpoint : (config.endpoints[name] ?? config.endpoint);
  if (!server) {
    return clientEndpoint;
  }
  if (name === undefined) {
    return ssr.ssrEndpoint ?? clientEndpoint;
  }
  return ssr.ssrEndpoints[name] ?? ssr.ssrEndpoint ?? clientEndpoint;
}

/**
 * Runs the async `flamme:config` runtime hook once per build client and returns a synchronous
 * {@link FlammeClientConfigurator} applying each resolved context inside {@link installFlamme}.
 */
export async function prepareFlammeClientConfigs(
  nuxtApp: Pick<NuxtAppLike, 'callHook'>,
  input: Pick<FlammeSetupInput, 'clients' | 'config' | 'server' | 'serverConfig'>,
): Promise<FlammeClientConfigurator> {
  const config = endpointsOf(input.config);
  const ssr = ssrEndpointsOf(input.config, input.server ? input.serverConfig : undefined);
  const resolved = new Map<string, FlammeClientConfigContext>();
  await Promise.all(
    input.clients.map(async (entry) => {
      const context: FlammeClientConfigContext = {
        name: entry.name,
        server: input.server,
        endpoint: resolveEndpoint(config, ssr, entry.name, input.server),
        plugins: [],
      };
      await nuxtApp.callHook?.('flamme:config', context);
      resolved.set(entry.name ?? '', context);
    }),
  );
  return (target) => {
    const saved = resolved.get(target.name ?? '');
    if (saved === undefined) {
      return;
    }
    target.endpoint = saved.endpoint;
    if (saved.headers !== undefined) {
      target.headers = saved.headers;
    }
    if (saved.subscribe !== undefined) {
      target.subscribe = saved.subscribe;
    }
    if (saved.fetch !== undefined) {
      target.fetch = saved.fetch;
    }
    target.plugins.push(...saved.plugins);
  };
}

/** The forwarded request headers that carry a value. */
function definedHeaders(
  headers: Readonly<Record<string, string | undefined>>,
): Readonly<Record<string, string>> {
  const defined: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value !== undefined) {
      defined[name] = value;
    }
  }
  return defined;
}

/** The snapshot the server wrote for one client (`''` for one schema), or `undefined`. */
function snapshotOf(payload: unknown, name: string | undefined): SerializedCache | undefined {
  if (typeof payload !== 'object' || payload === null) {
    return undefined;
  }
  const snapshot: unknown = Reflect.get(payload, name ?? '');
  if (typeof snapshot !== 'object' || snapshot === null) {
    return undefined;
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the server wrote this entry with `client.serialize()`, and `hydrate` validates it before it writes anything
  return snapshot as SerializedCache;
}

/** The origin a relative endpoint resolves against when the incoming request's is unknown. */
const UNKNOWN_ORIGIN = 'http://flamme.invalid';

/**
 * `true` when a request to `endpoint` may carry the incoming request's forwarded headers: an endpoint
 * on the incoming request's origin (a relative one included), or one on an origin the app named in
 * `forwardHeadersTo`. The rule is the one Nuxt's own `useFetch` follows for the headers it forwards:
 * credentials meant for the app never reach a third party by default.
 *
 * Every endpoint is resolved the way a WHATWG `fetch` would resolve it, against the incoming
 * request's origin, and only the resulting origin is compared: a path that merely starts with `/`
 * (`/\evil.com`, `/\t/evil.com`) resolves to another host and is treated as one.
 */
export function forwardsHeadersTo(
  endpoint: string,
  requestOrigin: string | undefined,
  trusted: readonly string[] = [],
): boolean {
  let own: string;
  let origin: string;
  try {
    own = new URL(requestOrigin ?? UNKNOWN_ORIGIN).origin;
    origin = new URL(endpoint, own).origin;
  } catch {
    return false;
  }
  if (origin === own) {
    return true;
  }
  return trusted.some((entry) => {
    try {
      return new URL(entry).origin === origin;
    } catch {
      return false;
    }
  });
}

/** A Node response's end events, the part of `node.res` the request end reads. */
interface NodeResponseLike {
  once(event: 'close' | 'finish', listener: () => void): unknown;
}

/** `true` for a Node `ServerResponse`, or anything that emits its end events the same way. */
function isNodeResponse(value: unknown): value is NodeResponseLike {
  return (
    typeof value === 'object' && value !== null && typeof Reflect.get(value, 'once') === 'function'
  );
}

/**
 * Calls `end` at most once when the server response of a Nitro request event finishes or its
 * connection closes: listens to both Node `event.node.res` (`finish` / `close`) and Web
 * `Request.signal` (`event.req.signal` / `event.web.request.signal` for Cloudflare Workers, Deno,
 * and Bun). An event with neither registers nothing.
 */
export function onResponseEnd(event: unknown, end: () => void): void {
  let called = false;
  const once = (): void => {
    if (!called) {
      called = true;
      end();
    }
  };
  const node: unknown =
    typeof event === 'object' && event !== null ? Reflect.get(event, 'node') : undefined;
  const response: unknown =
    typeof node === 'object' && node !== null ? Reflect.get(node, 'res') : undefined;
  if (isNodeResponse(response)) {
    response.once('finish', once);
    response.once('close', once);
  }
  const signal = requestSignalOf(event);
  if (signal !== undefined) {
    if (signal.aborted) {
      once();
    } else {
      signal.addEventListener('abort', once, { once: true });
    }
  }
}

/**
 * Creates the app's Flamme container and wires it into the Nuxt app.
 *
 * On the server the container belongs to one request. The cache is serialized into the payload on
 * `app:rendered`, which Nuxt also fires after it renders an error page, and the container is
 * disposed right after it, and at the end of the request whatever ended it (`onRequestEnd`): a
 * redirect or a streamed render that failed fires no `app:rendered`. Disposal is idempotent, and an
 * error is not a reason to dispose early, since Nuxt still renders the error page with the app. In the
 * container hydrates the payload the server wrote as it is created, which is before the router's
 * first navigation runs a loader. Both sides start a navigation's reads in `beforeEach`
 * (`prefetchOnNavigate`) and, unless `prefetchLinks` is `false`, warm a `NuxtLink`'s target page.
 */
export function installFlamme(nuxtApp: NuxtAppLike, input: FlammeSetupInput): FlammeApp {
  const config = endpointsOf(input.config);
  const ssr = ssrEndpointsOf(input.config, input.server ? input.serverConfig : undefined);
  const headers = input.server ? definedHeaders(input.headers) : {};
  const payload: unknown = input.server ? undefined : nuxtApp.payload[input.payloadKey];

  const optionsOf = (entry: BuildClient): FlammeClientOptions => {
    const snapshot = snapshotOf(payload, entry.name);
    const context: FlammeClientConfigContext = {
      name: entry.name,
      server: input.server,
      endpoint: resolveEndpoint(config, ssr, entry.name, input.server),
      plugins: [],
    };
    input.configureClient?.(context);
    const forwarded = forwardsHeadersTo(
      context.endpoint,
      input.requestOrigin,
      input.forwardHeadersTo,
    )
      ? headers
      : {};
    return {
      fetch:
        context.fetch ??
        createNuxtTransport(context.endpoint, forwarded, input.fetch, context.headers),
      ...(context.subscribe === undefined ? {} : { subscribe: context.subscribe }),
      ...(context.plugins.length === 0 ? {} : { plugins: context.plugins }),
      keys: entry.keys,
      ...(entry.mergeTypes === undefined ? {} : { mergeTypes: entry.mergeTypes }),
      defaultKeys: entry.defaultKeys,
      ...(entry.schemaHash === undefined ? {} : { schemaHash: entry.schemaHash }),
      ...(snapshot === undefined ? {} : { hydrate: snapshot }),
    };
  };
  const only = input.clients.length === 1 ? input.clients[0] : undefined;
  const single = only !== undefined && only.name === undefined;
  const devtools = !input.server && input.devtools !== false;
  const local =
    !input.server && input.local !== undefined && input.local !== false ? input.local : undefined;
  const options: FlammeOptions =
    single && only !== undefined
      ? { ...optionsOf(only), devtools, ...(local === undefined ? {} : { local }) }
      : {
          devtools,
          ...(local === undefined ? {} : { local }),
          clients: Object.fromEntries(
            input.clients.map((entry) => [entry.name ?? '', optionsOf(entry)]),
          ),
        };
  const flamme = createFlamme(options);
  nuxtApp.vueApp.use(flamme.plugin);

  const errorPayloadKey = `${input.payloadKey}:errors`;
  const deferredPayloadKey = `${input.payloadKey}:deferred`;
  if (!input.server) {
    const savedErrors: unknown = nuxtApp.payload[errorPayloadKey];
    if (typeof savedErrors === 'object' && savedErrors !== null) {
      if (single) {
        hydrateRouteErrors(flamme.client, Reflect.get(savedErrors, ''));
      } else {
        for (const [name, client] of Object.entries(flamme.clients)) {
          hydrateRouteErrors(client, Reflect.get(savedErrors, name));
        }
      }
    }
    const savedDeferred: unknown = nuxtApp.payload[deferredPayloadKey];
    if (typeof savedDeferred === 'object' && savedDeferred !== null) {
      if (single) {
        const entry: unknown = Reflect.get(savedDeferred, '');
        if (Array.isArray(entry)) {
          flamme.client.hydratePendingDeferred(entry);
        }
      } else {
        for (const [name, client] of Object.entries(flamme.clients)) {
          const entry: unknown = Reflect.get(savedDeferred, name);
          if (Array.isArray(entry)) {
            client.hydratePendingDeferred(entry);
          }
        }
      }
    }
    nuxtApp.hook('app:mounted', () => {
      const detach = attachDeferredStream(single ? flamme.client : flamme.clients);
      flamme.client.retain({ dispose: detach });
    });
  }

  if (input.server) {
    let lifecycle: 'active' | 'streaming' | 'disposed' = 'active';
    const activeStreams: SsrDeferredStream[] = [];
    prepareNuxtDeferredSlot(input.ssrEvent);
    const dispose = (): void => {
      if (lifecycle === 'disposed') {
        return;
      }
      lifecycle = 'disposed';
      clearNuxtDeferredSlot(input.ssrEvent);
      for (const stream of activeStreams) {
        stream.close();
      }
      activeStreams.length = 0;
      flamme.dispose();
    };
    const signal = requestSignalOf(input.ssrEvent);
    const streamOptions = {
      ...(signal === undefined ? {} : { signal }),
      onAbort: dispose,
    };
    const clientEntries = single
      ? ([['', flamme.client]] as const)
      : Object.entries(flamme.clients);
    const perClientStreams = new Map<string, SsrDeferredStream>();
    for (const [name, client] of clientEntries) {
      const stream = client.createSsrStream(streamOptions);
      perClientStreams.set(name, stream);
      activeStreams.push(stream);
    }

    nuxtApp.hook('app:rendered', () => {
      if (lifecycle !== 'active') {
        return;
      }
      const snapshots: Record<string, SerializedCache> = {};
      const routeErrors: Record<string, SerializedRouteErrors> = {};
      const pendingDeferred: Record<string, readonly SerializedDeferredOccurrence[]> = {};
      const streamingClients: Record<string, SsrDeferredStream> = {};
      for (const [name, client] of clientEntries) {
        const stream = perClientStreams.get(name)!;
        const initial = stream.captureInitial();
        snapshots[name] = initial.snapshot;
        const serialized = serializeRouteErrors(client);
        if (serialized !== undefined) {
          routeErrors[name] = serialized;
        }
        if (initial.pendingDeferred.length > 0) {
          pendingDeferred[name] = initial.pendingDeferred;
          streamingClients[name] = stream;
        }
      }
      nuxtApp.payload[input.payloadKey] = snapshots;
      if (Object.keys(routeErrors).length > 0) {
        nuxtApp.payload[errorPayloadKey] = routeErrors;
      }
      if (Object.keys(pendingDeferred).length > 0) {
        nuxtApp.payload[deferredPayloadKey] = pendingDeferred;
        lifecycle = 'streaming';
        const nonce = nonceOf(input.ssrEvent);
        const handle: NuxtDeferredStreamHandle = {
          streams: streamingClients,
          ...(nonce === undefined ? {} : { nonce }),
          dispose,
        };
        attachNuxtDeferredStream(input.ssrEvent, handle);
        return;
      }
      dispose();
    });
    input.onRequestEnd?.(dispose);
  }

  prefetchOnNavigate(input.router, flamme.resolver);
  if (input.prefetchLinks !== false) {
    nuxtApp.hook('link:prefetch', async (to) => {
      await prefetchRoute(flamme.resolver, input.router, to).catch(() => undefined);
    });
  }
  return flamme;
}

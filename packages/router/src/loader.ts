/**
 * `@flamme-graphql/router`'s vue-router data-loader adapter. **The only file in this package that
 * imports `vue-router/experimental`** (D9, §2.2 rule 5).
 *
 * Level 1 integration (`research/router-loaders-and-rstore.md` A.9): we wrap `defineBasicLoader`,
 * whose only contract is "return the data". The loader context is only `{ signal }`; there is no
 * `onDataLoaderError`, no `useDataLoader` and no `createDataLoader` factory in the published
 * surface, so errors ride on the loader's own `error` ref plus `router.onError`, and redirects use
 * `reroute` (§11.2).
 *
 * The cache is the single source of truth (D9): the loader's `data` is a stable Vue `reactive`
 * object kept in sync with a cache read (`./view.js`), not a one-shot snapshot, and every request
 * goes through `client.query` so the §5.6 in-flight table and the cache subscription do the work.
 */
import type { RouteLocation } from 'vue-router';
import { hasInjectionContext, reactive, shallowRef, type ShallowRef } from 'vue';
import {
  DataLoaderPlugin,
  defineBasicLoader,
  reroute,
  type UseDataLoaderBasic_LaxData,
} from 'vue-router/experimental';

import {
  ROOT_RECORD,
  isAbortError,
  isFragmentRef,
  marshalInputs,
  stableStringify,
} from '@flamme-graphql/runtime';
import type {
  Artifact,
  ArtifactData,
  ArtifactInput,
  ArtifactKey,
  CachePolicy,
  Client,
  FragmentReference,
  GraphQLResponseError,
  QueryOptions,
  QueryResult,
  RequestCause,
  Variables,
} from '@flamme-graphql/runtime';

import { useClientFor } from '@flamme-graphql/vue';

import { routeCauseDetail } from './dev.js';

declare const process: { readonly env?: { readonly NODE_ENV?: string } };

const DEV =
  (import.meta as ImportMeta & { readonly env?: { readonly DEV?: boolean } }).env?.DEV ??
  (typeof process === 'undefined' || !process.env || process.env.NODE_ENV !== 'production');

import {
  adoptPrefetchErrors,
  allocateErrorOccurrence,
  clearPrefetchErrors,
  dedupeErrors,
  isUsablePageData,
  realResponseErrors,
  recordSsrRouteErrors,
} from './error-handoff.js';
import { createCacheView, type CacheView } from './view.js';

/** The plugin that registers the loader guards, and the redirect helper a loader throws. */
export { DataLoaderPlugin, reroute };

/**
 * The basic loader `queryLoader` returns: `.data`, `.isLoading`, `.error` and `.reload()`.
 *
 * `TData` is `null` before the cache holds the document, mirroring `QueryResult.data` (§11.2).
 * `data` is `undefined` as well as `null` because the loader opts into `errors: true`: with an
 * expected-error list configured, a failed load commits no data at all, and vue-router types the
 * loader's result as the lax (`Data | undefined`) shape for exactly that reason.
 */
export type QueryLoader<TData> = UseDataLoaderBasic_LaxData<TData | null>;

/**
 * What a loader knows about the read it owns: the document, how the route maps to its variables, and
 * the two options that change whether and how the request runs.
 *
 * This is the half of a loader a component needs to render the same read through the cache, which is
 * what `useRouteQuery` (the composable) consumes: the page names the loader, never the query.
 */
export interface RouteQueryDefinition<TData> {
  /** The generated query artifact this loader runs. */
  readonly artifact: Artifact<'query', TData>;
  /** The variables for a resolved route, exactly as the loader resolves them. */
  readonly variables: (route: RouteLocation) => Variables;
  /** The policy this loader's request uses, or `undefined` for the artifact's own. */
  readonly policy: CachePolicy | undefined;
  /** The predicate that skips the request, or `undefined` when the loader always runs. */
  readonly enabled: ((route: RouteLocation) => boolean) | undefined;
  /**
   * `true` when this loader's read is **background**: the navigation it belongs to does not wait for
   * it, and the page renders its own pending state until the payload lands.
   *
   * A page's handle adds the loader's own `isLoading` to its `fetching` while this is set, because
   * the loader's read is then the only thing that knows a navigation-level request is still open
   * (see {@link QueryLoaderOptions.background}).
   */
  readonly background: boolean;
}

/**
 * The loader `queryLoader` returns: the vue-router data loader (call it in `setup` for its refs, list
 * it in `meta.loaders` for the navigation) plus the definition above.
 */
export type RouteQueryLoader<TData> = QueryLoader<TData> & RouteQueryDefinition<TData>;

/**
 * Resolves a client by name: the seam a multi-client app binds its generated loaders through
 * (`spec/spec.md` §4.10). Called with `undefined` for a single-schema project, and with the
 * document's own `Artifact.client` otherwise.
 */
export type ClientResolverFn = (name?: string) => Client;

/**
 * The client a loader reads from the app it runs in, resolved on every call instead of once.
 *
 * A loader exported from a page component is a module value, so on a server it is shared by every
 * request the process renders, while the client is one per request (`apps/docs/content/ssr.md`).
 * vue-router runs a loader inside `app.runWithContext()`, and calls it from a component's `setup`
 * otherwise, so the client the app installed is always injectable there: this marker tells the
 * loader to inject it (`FLAMME_CLIENTS_KEY` for a document of a named client, `FLAMME_KEY` for the
 * default one) and to keep its cache view per client, so two requests never share one.
 */
export const INJECTED_CLIENT: unique symbol = Symbol.for('flamme.injectedClient');

/** The type of {@link INJECTED_CLIENT}. */
export type InjectedClient = typeof INJECTED_CLIENT;

/** Every form a loader's client takes: a client, a resolver bound once, or the injected client. */
export type LoaderClient = Client | ClientResolverFn | InjectedClient;

/**
 * The client a loader reads through.
 *
 * A resolver answers for the artifact's own client, so one generated loader factory serves every
 * client without naming one: the artifact and the client it was validated against travel together.
 * A `Client` passes through unchanged, which is what a hand-written loader and a single-schema app
 * pass.
 */
export function clientForLoader(
  client: Client | ClientResolverFn,
  artifact: { readonly client?: string },
): Client {
  return typeof client === 'function' ? client(artifact.client) : client;
}

/**
 * The client an injected loader reads through, from the injection context it runs in.
 *
 * `FLM4021` is a loader called outside any app context: no navigation guard, no component `setup`
 * and no `app.runWithContext()` around it, so there is no app whose client it could read.
 */
export function injectedClientFor(artifact: { readonly client?: string }): Client {
  if (!hasInjectionContext()) {
    throw new Error(
      'A page loader that reads the injected client ran outside an injection context (FLM4021). ' +
        'vue-router runs loaders inside `app.runWithContext()`; call the loader from a navigation, ' +
        "a component's setup, or wrap the call in `app.runWithContext(() => ...)`.",
    );
  }
  return useClientFor(artifact);
}

/** The options object `queryLoader` takes (a loader has no injection context, so the client is explicit). */
export interface QueryLoaderOptions<A extends Artifact<'query'>> {
  /**
   * The client every request and cache read goes through, the resolver that answers for the
   * artifact's own client (`spec/spec.md` §4.10), or {@link INJECTED_CLIENT} for a loader that reads
   * the client of the app it runs in.
   */
  readonly client: LoaderClient;
  /** The generated query artifact. */
  readonly artifact: A;
  /** Static variables, or a function of the resolved route. */
  readonly variables?: ArtifactInput<A> | ((route: RouteLocation) => ArtifactInput<A>);
  /** Overrides the artifact's and the client's cache policy for this loader's request. */
  readonly policy?: CachePolicy;
  /** Skip the request for routes that cannot satisfy a precondition. */
  readonly enabled?: (route: RouteLocation) => boolean;
  /**
   * Decides whether this loader issues the request, after the cache subscription is attached and
   * before anything is sent. Returning `false` makes the loader resolve with its own cache view and
   * send nothing.
   *
   * A composed route loader uses it for the longest-chain arbitration
   * (`research/route-composition-design.md` §3.2): vue-router unions the loader sets of every matched
   * record, so without it a layout and a page would each issue their own composed request. The
   * second argument is the client this call reads through.
   */
  readonly claim?: (route: RouteLocation, client: Client) => boolean | Promise<boolean>;
  /**
   * Internal seam for composed loaders (`./define.js`): evaluates per-participant usability and
   * attributes response/streaming errors across matched participants.
   */
  readonly evaluateComposed?: (
    route: RouteLocation,
    client: Client,
    rawClient: Client,
    result: QueryResult<ArtifactData<A>>,
    errors: readonly GraphQLResponseError[],
    occurrence: number,
  ) => QueryLoaderError | null;
  /** Internal seam for composed loaders (`./define.js`): delivers post-first-payload stream errors. */
  readonly onStreamErrors?: (
    route: RouteLocation,
    errors: readonly GraphQLResponseError[],
    occurrence: number,
  ) => void;
  /**
   * `true` makes this loader's read **background**: the navigation guard commits the navigation
   * without waiting for the response, the page renders its own pending state, and the payload lands
   * in the cache when it arrives, updating the page.
   *
   * The read itself is unchanged: the same one request, deduplicated and joinable through the
   * client's in-flight table (§5.6), started by the guard exactly as an awaited loader's is. What
   * changes is who waits. The page's handle (`usePageQuery()`/`useRouteQuery()`) reports `fetching`
   * while the response is outstanding and `data` stays `null`, which is precisely the read that has
   * not answered yet, and a failure arrives on `errors` once the request settles instead of
   * cancelling the navigation that already completed.
   *
   * **SSR still awaits.** A server render cannot paint a pending state, so on the server this option
   * has no effect: vue-router's loader guard awaits a lazy loader on the server whatever its `lazy`
   * value, and the loader's own read settles before the navigation does, which is what the SSR
   * payload is rendered from.
   *
   * A route whose loader must answer before the page can render anything (an authorization check, a
   * redirect keyed on the response) keeps the default and stays awaited.
   */
  readonly background?: boolean;
}

/** The typed error a failed query surfaces through the loader's `error` ref and `router.onError`. */
export class QueryLoaderError extends Error {
  /** The GraphQL or transport errors that failed the query, in arrival order. */
  readonly errors: readonly GraphQLResponseError[];

  constructor(errors: readonly GraphQLResponseError[], options?: ErrorOptions) {
    super(errors[0]?.message ?? 'The query failed.', options);
    this.name = 'QueryLoaderError';
    this.errors = Object.freeze([...errors]);
  }
}

/**
 * The loaders whose next call must not send: the one-call pause a read handle installs.
 *
 * `useRouteQuery()`'s `enabled` option pauses the handle's own request, but `loader()` is what
 * **starts** a loader that no navigation guard runs (the `meta.pageLoaders` shape), and the handle
 * still has to read that loader's refs: they are where a failed navigation guard read lives. The
 * set is the pause itself, and {@link pauseLoaderFor} keeps it to the one synchronous call the
 * handle makes.
 */
const pausedLoaders = new WeakSet<object>();

/**
 * Runs `read` with `loader`'s own request paused, and restores the loader afterwards.
 *
 * Internal to `@flamme-graphql/router`: only `useRouteQuery()` calls it, for the single `loader()` read it
 * makes while the handle is disabled. The pause covers the synchronous body run that read starts,
 * which is where `client.query` would be called; a call that finds vue-router's entry already in
 * place runs no body at all, so the pause is a no-op there.
 */
export function pauseLoaderFor<TData, TResult>(
  loader: RouteQueryLoader<TData>,
  read: () => TResult,
): TResult {
  pausedLoaders.add(loader);
  try {
    return read();
  } finally {
    pausedLoaders.delete(loader);
  }
}

/**
 * The background loaders whose navigation-level request is still open, and the predicate the page's
 * handle reads through.
 *
 * A background loader is the only thing that knows its navigation-level read is outstanding: the
 * guard has already committed, so vue-router reports the navigation as done, and the page's own read
 * of the same document may legitimately never have started (a composed record's own document read is
 * paused while the composed request is open, `research/route-composition-design.md` §3.3). `fetching`
 * on the handle therefore unions the loader's own `isLoading` in while the entry is marked here,
 * which is what makes "the page renders its own pending state" true rather than nearly true.
 *
 * The set is `reactive` rather than a `WeakSet`, so the handle's `computed` re-evaluates when it
 * changes. It is keyed by the loader, and a loader can be shared by several apps: a page loader
 * exported from a page component is one module value for every request a server renders. A mark
 * therefore says only that *some* app's navigation is waiting for this loader, which is why the
 * handle reads it together with its own app's `isLoading` (vue-router keeps that per router) and
 * never during a server render, where the read has already settled.
 */
const pendingBackgroundLoaders = reactive(new Set<object>());

/** Marks a background loader's navigation-level request as open, and returns the undo. */
function markBackgroundPending(loader: object): () => void {
  pendingBackgroundLoaders.add(loader);
  return () => {
    pendingBackgroundLoaders.delete(loader);
  };
}

/**
 * `true` while a **background** loader's navigation-level request is still open.
 *
 * `useRouteQuery()` reads it to include the loader's own `isLoading` in the handle's `fetching`: for
 * an awaited loader the navigation has always settled before a page mounts, so its `isLoading` is
 * already `false` and the union changes nothing.
 */
export function isBackgroundLoaderPending(loader: object): boolean {
  return pendingBackgroundLoaders.has(loader);
}

/**
 * Builds a vue-router basic data loader that seeds and follows the client's cache for one query.
 *
 * During navigation the loader resolves its variables from the route, subscribes to the document's
 * cache read, calls `client.query({ variables, policy, signal, onFirstPayload })` and returns the
 * stable reactive data object; a cancelled navigation's `signal` aborts the request and its rejection
 * is rethrown unchanged so the loader machinery swallows it (§11.2).
 *
 * ## The loader resolves at the first payload
 *
 * A `@defer`/`@stream` response is several payloads on one request, and the navigation does not wait
 * for the last one: the loader settles once **its own** response's first payload has reached the
 * cache and returns, while the client keeps merging the remaining patches into the cache. That is
 * what makes the deferral visible in an app: the page renders the boundary's fallback at first paint
 * and fills in as the patches land, from the same one request.
 *
 * The signal is the runtime's own per-request first-payload channel (`QueryOptions.onFirstPayload`,
 * §7.13), which fires for the request this loader **leads** and for one it **joins**. Joining is the
 * default for an identical read (§5.6: same `(hash, variables)`, `@dedupe` defaults to sharing), so a
 * navigation whose document is already being warmed settles on that warm's first payload rather than
 * issuing, or waiting for, a second request. The channel is anchored to the request, not to the
 * cache: another document writing the records this selection reads raises cache notifications but
 * never this loader's payload.
 *
 * Two consequences are deliberate. A failure that arrives **after** the first payload cannot fail
 * the loader any more (the navigation is complete); it rides on the page's own read, which joined
 * the same in-flight request and receives its errors. And the read itself still settles with the
 * whole response, so the request keeps streaming into the cache and every other reader of it, the
 * page's own document read above all, keeps finding the fields as they were deferred.
 *
 * The returned object is the loader itself, with the read's definition attached
 * ({@link RouteQueryDefinition}), so a component can render the same read through
 * `useRouteQuery(loader)` instead of declaring the query a second time.
 */
export function queryLoader<A extends Artifact<'query'>>(
  options: QueryLoaderOptions<A>,
): RouteQueryLoader<ArtifactData<A>> {
  return buildQueryLoader(options);
}

/**
 * What one loader keeps for one client: the cache view it hands to vue-router, the variables and the
 * subscription the view follows, and the current navigation's first-payload channel.
 *
 * A loader bound to one client has exactly one of these. An injected loader
 * ({@link INJECTED_CLIENT}) has one per client it ran with, so a server rendering two requests at
 * once never writes one request's data into the other's view.
 */
/** Nonfatal response errors handed off from a settled loader to `useRouteQuery`. */
export interface NonfatalErrorState {
  readonly errors: readonly GraphQLResponseError[];
  readonly occurrence: number;
}

const loaderErrorRefs = new WeakMap<
  RouteQueryLoader<unknown>,
  () => {
    readonly nonfatal: ShallowRef<NonfatalErrorState | null>;
    readonly clear: () => void;
    readonly adoptPrefetch: (route: RouteLocation) => void;
  }
>();

/** Reads the reactive nonfatal error handoff state of `loader` for the active client. */
export function nonfatalErrorsOf<TData>(loader: RouteQueryLoader<TData>): {
  readonly nonfatal: ShallowRef<NonfatalErrorState | null>;
  readonly clear: () => void;
  readonly adoptPrefetch: (route: RouteLocation) => void;
} | null {
  const getter = loaderErrorRefs.get(loader);
  return getter === undefined ? null : getter();
}

interface ClientRead<TData> {
  /** The underlying unwrapped client used to key prefetch/SSR error handoff tables. */
  readonly rawClient: Client;
  /** The client every request and read of this state goes through, after `adapt`. */
  readonly client: Client;
  readonly view: CacheView<TData>;
  readonly nonfatal: ShallowRef<NonfatalErrorState | null>;
  resolved: Variables;
  attached: string | null;
  stop: (() => void) | null;
  reloadOnClear: (() => void) | null;
  /** The current navigation's first-payload resolver, armed by `nextPayload`. */
  settleFirstPayload: (() => void) | null;
  /** The request's first-payload result, once it has one (the leader's, when this read joined). */
  firstPayload: QueryResult<TData> | null;
  /** Abort controller for an open background `@defer` patch stream so a newer navigation cancels it. */
  streamingController: AbortController | null;
}

/** Resolves when the current request's first payload has reached the cache. */
function nextPayload<TData>(read: ClientRead<TData>): Promise<void> {
  read.firstPayload = null;
  return new Promise<void>((resolve) => {
    read.settleFirstPayload = resolve;
  });
}

/**
 * {@link queryLoader}, plus the one internal seam the generated loaders need: `adapt` wraps the
 * resolved client once per client (the request dedupe, the composed request's claim tracking)
 * before the loader reads through it.
 */
export function buildQueryLoader<A extends Artifact<'query'>>(
  options: QueryLoaderOptions<A>,
  adapt: (client: Client) => Client = (client) => client,
): RouteQueryLoader<ArtifactData<A>> {
  const { client: configured, artifact } = options;
  const query = asQueryArtifact(artifact);
  const reads = new WeakMap<Client, ClientRead<ArtifactData<A>>>();
  const bound = configured === INJECTED_CLIENT ? undefined : clientForLoader(configured, artifact);

  /** The state of the client this call reads through, created on its first call. */
  function readFor(): ClientRead<ArtifactData<A>> {
    const raw = bound ?? injectedClientFor(artifact);
    const existing = reads.get(raw);
    if (existing !== undefined) {
      return existing;
    }
    const created: ClientRead<ArtifactData<A>> = {
      rawClient: raw,
      client: adapt(raw),
      view: createCacheView<ArtifactData<A>>(),
      nonfatal: shallowRef<NonfatalErrorState | null>(null),
      resolved: {},
      attached: null,
      stop: null,
      reloadOnClear: null,
      settleFirstPayload: null,
      firstPayload: null,
      streamingController: null,
    };
    reads.set(raw, created);
    return created;
  }

  /**
   * The runtime's first-payload channel for the request one read uses: the response announces more
   * payloads (`hasNext: true`), the cache has the first of them, and the navigation is answerable.
   */
  function firstPayloadListener(read: ClientRead<ArtifactData<A>>): (result: QueryResult) => void {
    return (result) => {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the read is this loader's own artifact, so the result is this loader's data
      read.firstPayload = result as QueryResult<ArtifactData<A>>;
      const settle = read.settleFirstPayload;
      read.settleFirstPayload = null;
      settle?.();
    };
  }

  /** Re-reads the cache into the view with the variables the current navigation resolved. */
  function sync(read: ClientRead<ArtifactData<A>>): void {
    read.view.sync(read.client.readQuery<ArtifactData<A>>(query, read.resolved).data);
  }

  /** Points the subscription at this navigation's variables (re-subscribing only when they change). */
  function attach(read: ClientRead<ArtifactData<A>>, route: RouteLocation): Variables {
    read.resolved = marshalInputs(artifact, resolveVariables(options.variables, route));
    const key = stableStringify(read.resolved);
    if (key !== read.attached) {
      read.stop?.();
      read.stop = read.client.cache.subscribe({
        key: `${ROOT_RECORD}::${artifact.hash}::${key}`,
        rootType: artifact.rootType,
        selection: artifact.selection,
        parentID: ROOT_RECORD,
        variables: () => read.resolved,
        onMessage: () => {
          sync(read);
        },
      });
      read.attached = key;
    }
    read.reloadOnClear ??= read.client.cache.onDataCleared(() => {
      read.nonfatal.value = null;
      void read.client.query(query, { variables: read.resolved }).then(
        () => sync(read),
        () => undefined,
      );
    });
    sync(read);
    return read.resolved;
  }

  function resolveErrorsForResult(
    read: ClientRead<ArtifactData<A>>,
    variables: Variables,
    result: QueryResult<ArtifactData<A>>,
  ): { readonly errors: readonly GraphQLResponseError[]; readonly occurrence: number } {
    const direct = realResponseErrors(result.errors);
    if (result.source === 'network') {
      clearPrefetchErrors(read.rawClient, query.hash, variables);
      return { errors: direct, occurrence: allocateErrorOccurrence() };
    }
    if (direct.length > 0) {
      return { errors: direct, occurrence: allocateErrorOccurrence() };
    }
    const adopted = adoptPrefetchErrors(read.rawClient, query.hash, variables);
    if (adopted !== null) {
      return adopted;
    }
    return { errors: [], occurrence: allocateErrorOccurrence() };
  }

  function evaluateOutcome(
    route: RouteLocation,
    read: ClientRead<ArtifactData<A>>,
    variables: Variables,
    result: QueryResult<ArtifactData<A>>,
  ): void {
    const { errors, occurrence } = resolveErrorsForResult(read, variables, result);
    if (options.evaluateComposed !== undefined) {
      const composedFailure = options.evaluateComposed(
        route,
        read.client,
        read.rawClient,
        result,
        errors,
        occurrence,
      );
      if (composedFailure !== null) {
        read.nonfatal.value = null;
        throw composedFailure;
      }
      read.nonfatal.value = errors.length === 0 ? null : { errors, occurrence };
      return;
    }
    const usable = isUsablePageData(result, query.partial === true);
    const cacheOnlyMiss =
      (options.policy ?? query.policy) === 'CacheOnly' &&
      result.source === 'cache' &&
      errors.length === 0;
    if (!usable && !cacheOnlyMiss && (errors.length > 0 || result.source === 'network')) {
      read.nonfatal.value = null;
      throw new QueryLoaderError(
        errors.length > 0
          ? errors
          : [{ message: `Query "${query.name}" settled with incomplete or empty data.` }],
      );
    }
    read.nonfatal.value = errors.length === 0 ? null : { errors, occurrence };
    recordSsrRouteErrors(read.rawClient, query.hash, variables, errors);
  }

  const loader = defineBasicLoader<ArtifactData<A> | null>(
    async (route, context) => {
      const read = readFor();
      const variables = attach(read, route);
      if (options.enabled !== undefined && !options.enabled(route)) {
        return read.view.value;
      }
      if (pausedLoaders.has(loader)) {
        return read.view.value;
      }
      if (options.claim !== undefined && !(await options.claim(route, read.client))) {
        return read.view.value;
      }
      const signal = context.signal;
      read.streamingController?.abort(new DOMException('Superseded by navigation', 'AbortError'));
      read.streamingController = null;
      const controller = new AbortController();
      const forwardAbort = (): void => {
        controller.abort(signal?.reason);
      };
      if (signal?.aborted === true) {
        forwardAbort();
      } else {
        signal?.addEventListener('abort', forwardAbort, { once: true });
      }
      const pending = nextPayload(read);
      const unmark = options.background === true ? markBackgroundPending(loader) : null;
      try {
        let requestSettled = false;
        const routeDetail = DEV ? routeCauseDetail(route) : undefined;
        const request = read.client
          .query<ArtifactData<A>>(
            query,
            requestOptions(
              variables,
              options.policy,
              controller.signal,
              firstPayloadListener(read),
              DEV
                ? {
                    reason: 'route-load',
                    ...(routeDetail === undefined ? {} : { detail: routeDetail }),
                  }
                : undefined,
            ),
          )
          .finally(() => {
            requestSettled = true;
            signal?.removeEventListener('abort', forwardAbort);
            if (read.streamingController === controller) {
              read.streamingController = null;
            }
          });
        const settled: QueryResult<ArtifactData<A>> | null = await Promise.race([
          pending.then(() => null),
          request,
        ]);
        if (settled === null) {
          if (!requestSettled) {
            read.streamingController = controller;
          }
          const first = read.firstPayload;
          if (first !== null) {
            evaluateOutcome(route, read, variables, first);
            if (first.data !== null) {
              read.view.sync(first.data);
            }
          }
          void request.then(
            (finalResult) => {
              if (controller.signal.aborted) {
                return undefined;
              }
              const trailing = realResponseErrors(finalResult.errors);
              if (trailing.length === 0) {
                return undefined;
              }
              const occurrence = read.nonfatal.value?.occurrence ?? allocateErrorOccurrence();
              const combined = dedupeErrors([
                { occurrence, errors: read.nonfatal.value?.errors },
                { occurrence, errors: trailing },
              ]);
              read.nonfatal.value = combined === null ? null : { errors: combined, occurrence };
              options.onStreamErrors?.(route, trailing, occurrence);
              return undefined;
            },
            (reason: unknown) => {
              if (controller.signal.aborted || isAbortError(reason, controller.signal)) {
                return;
              }
              const trailing = errorList(reason);
              const occurrence = read.nonfatal.value?.occurrence ?? allocateErrorOccurrence();
              const combined = dedupeErrors([
                { occurrence, errors: read.nonfatal.value?.errors },
                { occurrence, errors: trailing },
              ]);
              read.nonfatal.value = combined === null ? null : { errors: combined, occurrence };
              options.onStreamErrors?.(route, trailing, occurrence);
            },
          );
          return read.view.value;
        }
        evaluateOutcome(route, read, variables, settled);
        if (settled.data !== null) {
          read.view.sync(settled.data);
        }
        return read.view.value;
      } catch (error) {
        if (signal?.aborted === true) {
          throw signal.reason;
        }
        if (isAbortError(error, NEVER_ABORTED)) {
          throw error;
        }
        if (error instanceof QueryLoaderError) {
          throw error;
        }
        read.nonfatal.value = null;
        throw new QueryLoaderError(errorList(error), { cause: error });
      } finally {
        unmark?.();
      }
    },
    { errors: true, lazy: options.background === true },
  );
  const built = Object.assign(loader, definitionOf(options));
  loaderErrorRefs.set(built, () => {
    const read = readFor();
    return {
      nonfatal: read.nonfatal,
      clear: () => {
        read.nonfatal.value = null;
      },
      adoptPrefetch: (route: RouteLocation) => {
        const variables = marshalInputs(artifact, resolveVariables(options.variables, route));
        const adopted = adoptPrefetchErrors(read.rawClient, query.hash, variables);
        if (adopted !== null) {
          read.nonfatal.value = adopted;
        }
      },
    };
  });
  return built;
}

/** The definition half of a built loader; `Object.assign` keeps the callable loader's identity. */
function definitionOf<A extends Artifact<'query'>>(
  options: QueryLoaderOptions<A>,
): RouteQueryDefinition<ArtifactData<A>> {
  return {
    artifact: asQueryArtifact(options.artifact),
    variables: (route) => resolveVariables(options.variables, route),
    policy: options.policy,
    enabled: options.enabled,
    background: options.background === true,
  };
}

/** A signal that can never abort, so `isAbortError` only inspects the error's own name. */
const NEVER_ABORTED: AbortSignal = new AbortController().signal;

/** The options {@link prefetch} takes. */
export interface PrefetchOptions {
  /** Overrides the artifact's and the client's cache policy for this request. */
  readonly policy?: CachePolicy;
  /** Cancels the request (a hover that ended, an aborted guard). */
  readonly signal?: AbortSignal;
}

/**
 * Imperatively fetches a query into the cache with no loader and no route involved (hover, idle, a
 * navigation guard).
 *
 * Deduplication is the client's own §5.6 in-flight table (`packages/runtime/src/requests.ts`), so
 * two prefetches of the same `(hash, variables)` share one wire request and a prefetch that races a
 * component `useQuery` joins it; this adapter keeps no second table.
 */
export function prefetch<A extends Artifact<'query'>>(
  client: Client,
  artifact: A,
  variables: ArtifactInput<A>,
  options: PrefetchOptions = {},
): Promise<QueryResult<ArtifactData<A>>> {
  return client.query<ArtifactData<A>>(
    asQueryArtifact(artifact),
    requestOptions(
      asVariables(variables),
      options.policy,
      options.signal,
      undefined,
      DEV ? { reason: 'route-prefetch', detail: artifact.name } : undefined,
    ),
  );
}

/**
 * The options {@link prefetchFragment} takes: the parent document that spreads the fragment, and the
 * variables that document is fetched with.
 *
 * A fragment has no request of its own (§3.2, D3): its data reaches the cache through a parent
 * document's selection. Warming a fragment therefore means running that parent's query, which is why
 * the parent is part of the call.
 */
export interface PrefetchFragmentOptions<P extends Artifact<'query'>> {
  /** The document whose selection spreads the fragment on the way to the reference's record. */
  readonly parent: P;
  /** The variables the parent document is requested with. */
  readonly variables: ArtifactInput<P>;
  /** Overrides the artifact's and the client's cache policy for the parent request. */
  readonly policy?: CachePolicy;
  /** Cancels the request (a hover that ended, an aborted modal). */
  readonly signal?: AbortSignal;
}

/**
 * Warms one fragment's data for a known parent reference (hover, a modal, a sidebar): the imperative
 * case where a component is about to call `useFragment` with a reference the current route's
 * documents did not produce.
 *
 * Already-warm data is returned without a request, so a prefetch of something the cache holds is a
 * cache read. Otherwise the parent document is fetched and the fragment is re-read from the cache;
 * that request is the client's own §5.6 entry for `(parent hash, variables)`, so a
 * `prefetchFragment` that races an identical in-flight read (a second prefetch, a component's
 * `useQuery`, the route's loader) joins it instead of issuing a second wire request. A failed parent
 * request still resolves when the fragment read produced data, so a partially warm fragment is
 * usable; it rethrows only when the read has nothing.
 */
export async function prefetchFragment<F extends Artifact<'fragment'>, P extends Artifact<'query'>>(
  client: Client,
  fragment: F,
  reference: FragmentReference | null | undefined,
  options: PrefetchFragmentOptions<P>,
): Promise<QueryResult<ArtifactData<F>>> {
  const document = asFragmentArtifact(fragment);
  const cached = readFragment(client, document, reference);
  if (!isFragmentRef(reference) || isWarm(cached)) {
    return cached;
  }
  try {
    await client.query<ArtifactData<P>>(
      asQueryArtifact(options.parent),
      requestOptions(
        asVariables(options.variables),
        options.policy,
        options.signal,
        undefined,
        DEV ? { reason: 'route-prefetch', detail: fragment.name } : undefined,
      ),
    );
  } catch (error) {
    const partial = readFragment(client, document, reference);
    if (partial.data === null) {
      throw error;
    }
    return partial;
  }
  return readFragment(client, document, reference);
}

/** `true` when a fragment read is complete and fresh, so no request could improve it. */
function isWarm(result: QueryResult): boolean {
  return result.data !== null && !result.partial && !result.stale;
}

/** The masked fragment read `prefetchFragment` resolves with. */
function readFragment<F extends Artifact<'fragment'>>(
  client: Client,
  document: Artifact<'fragment', ArtifactData<F>, unknown, ArtifactKey<F>>,
  reference: FragmentReference | null | undefined,
): QueryResult<ArtifactData<F>> {
  return client.readFragment<ArtifactData<F>, ArtifactKey<F>>(document, reference);
}

/** The variable option of this artifact as a plain `Variables` record. */
function resolveVariables<A extends Artifact<'query'>>(
  option: QueryLoaderOptions<A>['variables'],
  route: RouteLocation,
): Variables {
  if (option === undefined) {
    return {};
  }
  if (isVariablesGetter<A>(option)) {
    return asVariables(option(route));
  }
  return asVariables(option);
}

/** `true` when the variable option is a function of the route. */
function isVariablesGetter<A extends Artifact<'query'>>(
  option: unknown,
): option is (route: RouteLocation) => ArtifactInput<A> {
  return typeof option === 'function';
}

/** Narrows an arbitrary resolved variable value to the `Variables` record the client takes. */
function asVariables(value: unknown): Variables {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return {};
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a non-null, non-array object is a Variables record at runtime
  return value as Variables;
}

/** The errors a rejection carries: the §5.2 error list, an `Error`, or any other thrown value. */
function errorList(error: unknown): readonly GraphQLResponseError[] {
  if (isResponseErrorList(error)) {
    return error;
  }
  if (error instanceof Error) {
    return [{ message: error.message }];
  }
  return [{ message: String(error) }];
}

/** `true` when a rejection value is the error list `throwOnError` produces for a GraphQL payload. */
function isResponseErrorList(value: unknown): value is readonly GraphQLResponseError[] {
  if (!Array.isArray(value) || value.length === 0) {
    return false;
  }
  return value.every((item: unknown) => isResponseError(item));
}

/** `true` for a `GraphQLResponseError`-shaped object. */
function isResponseError(value: unknown): value is GraphQLResponseError {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  return typeof (value as { readonly message?: unknown }).message === 'string';
}

/** The `QueryOptions` one navigation builds; absent options are not sent (exactOptionalPropertyTypes). */
function requestOptions(
  variables: Variables,
  policy: CachePolicy | undefined,
  signal: AbortSignal | undefined,
  onFirstPayload?: (result: QueryResult) => void,
  cause?: RequestCause,
): QueryOptions {
  return {
    variables,
    ...(onFirstPayload === undefined ? {} : { onFirstPayload }),
    ...(policy === undefined ? {} : { policy }),
    ...(signal === undefined ? {} : { signal }),
    ...(DEV && cause !== undefined ? { cause } : {}),
  };
}

/** The artifact as the result-parameterised type `client.query`/`readQuery` take. */
function asQueryArtifact<A extends Artifact<'query'>>(
  artifact: A,
): Artifact<'query', ArtifactData<A>> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the phantom `__data` carrier is what makes the result type unnameable without this
  return artifact as Artifact<'query', ArtifactData<A>>;
}

/** The fragment as the reference-parameterised type `client.readFragment` takes. */
function asFragmentArtifact<F extends Artifact<'fragment'>>(
  artifact: F,
): Artifact<'fragment', ArtifactData<F>, unknown, ArtifactKey<F>> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the phantom `__data`/`__key` carriers are what make the result and reference types unnameable without this
  return artifact as Artifact<'fragment', ArtifactData<F>, unknown, ArtifactKey<F>>;
}

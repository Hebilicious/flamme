/**
 * The runtime half of filesystem routing (REQ-1, REQ-3): what the generated `$flamme/routes` module
 * and `@flamme-graphql/router/auto` call.
 *
 * The generated module is a **flat** list of {@link FlammeRoute} records with a `parent` name, so it
 * stays a pure data table. `defineFlammeRoutes` nests that list for vue-router and materialises each
 * record's loaders against the app's client, which is the step that fills `meta.loaders` and turns
 * the generator's `{ artifact, params }` plan into a real {@link RouteQueryLoader}.
 */

import {
  defineAsyncComponent,
  defineComponent,
  h,
  markRaw,
  ref,
  shallowRef,
  type Ref,
  type ShallowRef,
} from 'vue';

import { marshalInputs, stableStringify } from '@flamme-graphql/runtime';
import type {
  Artifact,
  ArtifactData,
  ArtifactInput,
  Client,
  GraphQLResponseError,
  QueryOptions,
  QueryResult,
} from '@flamme-graphql/runtime';
import type { RouteLocation, RouteRecordRaw } from 'vue-router';

import {
  attributeErrorsForSelection,
  dedupeErrors,
  isUsablePageData,
  recordSsrRouteErrors,
} from './error-handoff.js';
import {
  INJECTED_CLIENT,
  QueryLoaderError,
  buildQueryLoader,
  clientForLoader,
  type queryLoader,
  type ClientResolverFn,
  type LoaderClient,
  type RouteQueryDefinition,
  type RouteQueryLoader,
} from './loader.js';
import { pageOfRecord } from './page-exports.js';
import { resolveRouteVariables, type RouteParamSource } from './variables.js';

/** The `meta.loaders` payload a generated route carries: one factory per document. */
export interface FlammeLoaderDefinition {
  /**
   * Builds the loader(s) for one client. Called once per route, at router-creation time.
   *
   * A record that composes returns one loader per client it touches (`spec/spec.md` §4.10): a
   * navigation across two schemas is one composed request per client, in parallel, so the factory
   * answers with an array then and a single loader otherwise.
   */
  load(resolve: LoaderClient): RouteQueryLoader<unknown> | readonly RouteQueryLoader<unknown>[];
}

/** The `meta` a generated record carries: its kind and its materialised loaders. */
export interface FlammeRouteMeta {
  /** `'page'` or `'layout'`; `usePageQuery` only ever returns a page's loader. */
  readonly flamme: 'page' | 'layout';
  /** The loaders the navigation guard runs, filled in by {@link defineFlammeRoutes}. */
  readonly loaders: readonly RouteQueryLoader<unknown>[];
  /**
   * `true` when `meta.loaders` holds a composed loader: the record's own document loader was moved
   * to `pageLoaders` and the composed one is what the navigation runs. Observability only.
   */
  readonly composed?: boolean;
}

/**
 * One generated route record: a vue-router `RouteRecordRaw` plus the two generator conventions,
 * `parent` and `loaders`. Both are consumed by {@link defineFlammeRoutes} and neither reaches
 * vue-router.
 */
export interface FlammeRoute {
  /** Unique name; also the key of the generated `pages` map. */
  readonly name: string;
  /** Absolute path (`/:id`, `/teams/:teamId`), or `''` for a hand-written pathless child. */
  readonly path: string;
  /**
   * The path **relative to `parent`**, for a nested record: `''` when the record renders the
   * parent's own URL (a route group's layout, a page on its layout's path, a catch-all that owns its
   * directory's URL), and the tail otherwise (`settings`, `:pathMatch(.*)*`,
   * `admin/:pathMatch(.*)*` for a catch-all whose directory has no record).
   *
   * vue-router always reads a child's `path` against its parent's, so this is the field
   * {@link defineFlammeRoutes} nests by; {@link path} stays the absolute URL for every consumer
   * that only wants to know where a record lives. Hand-written records may leave it out and declare
   * the child spelling in `path` itself, as they always have.
   */
  readonly segment?: string | undefined;
  /**
   * The component to render.
   *
   * A generated record always carries one. A hand-written **redirect** record carries none, because
   * vue-router resolves the redirect before anything renders; vue-router's own record type has the
   * same two shapes.
   */
  readonly component?: NonNullable<RouteRecordRaw['component']> | undefined;
  /** The name of the record this one nests under; `undefined` at the top level. */
  readonly parent?: string | undefined;
  /** The route's param names, for the generated `pages` map and for tests. */
  readonly params?: readonly string[] | undefined;
  /** The record's kind and its loader factories. */
  readonly meta: {
    readonly flamme: 'page' | 'layout';
  };
  /**
   * A pathless layout's redirect to its own index page, or a hand-written record's redirect to the
   * route it stands in for. Any vue-router redirect value: a path string, a location object, or a
   * function of the target location.
   */
  readonly redirect?: RouteRecordRaw['redirect'] | undefined;
  /**
   * The layout the record renders itself, for a page whose nearest ancestor layout has no record of
   * its own (a pathless `+layout.vue` with no page it owns). `defineFlammeRoutes` composes it around
   * the component with `h(layout, null, { default: () => h(component) })`.
   */
  readonly layout?: NonNullable<RouteRecordRaw['component']> | undefined;
  /** The loader factories, in declaration order. */
  readonly loaders?: readonly FlammeLoaderDefinition[] | undefined;
  /**
   * The participant document names of this record's composed document, in chain order;
   * `undefined` when the record does not compose (`research/route-composition-design.md` §4.3).
   *
   * The generated `load:` closure already closes over the chain, so this is what
   * {@link defineFlammeRoutes} reads to set `meta.composed`.
   */
  readonly composedChain?: readonly string[] | undefined;
  /**
   * The loader factories the record keeps but the navigation guard must not run. The generator never
   * emits this; a test uses it to mount a page on a cold cache and watch the page's own read fill in
   * (`research/routing-report.md`, behaviour 6). `defineFlammeRoutes` materialises it into
   * `meta.pageLoaders`, which `usePageQuery()` reads before `meta.loaders`.
   */
  readonly unattachedLoaders?: readonly FlammeLoaderDefinition[] | undefined;
}

/** A page's query as a route loader: the loader itself, bound to one client. */
export type PageLoader = RouteQueryLoader<unknown>;

/**
 * Materialises one generated loader definition: a `queryLoader` whose variables come from the
 * route's params, coerced by the document's own variable types.
 *
 * ```ts
 * // what the generated module writes, once per document a page declares
 * createPageLoader(client, Info, [{ variable: 'id', param: 'id', coercion: 'int' }])
 * // `routing.loaders: 'background'`: the page renders its own pending state while the read is on
 * // the wire (the policy slot is unused here, so `undefined` holds its place)
 * createPageLoader(client, Info, [{ variable: 'id', param: 'id', coercion: 'int' }], undefined, true)
 * ```
 *
 * The loader carries {@link RouteQueryDefinition}, so a page renders exactly the same read through
 * `usePageQuery()` without naming the document (REQ-1).
 */
export function createPageLoader<A extends Artifact<'query'>>(
  client: LoaderClient,
  artifact: A,
  params: readonly RouteParamSource[],
  policy?: Parameters<typeof queryLoader<A>>[0]['policy'],
  background?: boolean,
): RouteQueryLoader<ArtifactData<A>> {
  return buildQueryLoader<A>(
    {
      client: client === INJECTED_CLIENT ? client : clientForLoader(client, artifact),
      artifact,
      variables: (route: RouteLocation) => routeVariables<A>(params, route),
      ...(policy === undefined ? {} : { policy }),
      ...(background === undefined ? {} : { background }),
    },
    deduped,
  );
}

/**
 * A route's **composed** loader: one request for the record's whole chain
 * (`research/route-composition-design.md` §3.1).
 *
 * It is {@link createPageLoader} plus two things: the composed artifact it runs (one query over the
 * record's own document and every ancestor record's), and the longest-chain arbitration below.
 * Everything else - the cache subscription, the first-payload settle for `@defer`, the error
 * mapping - is inherited from `queryLoader`, so the guard, `useRouteQuery` and `usePageQuery` treat
 * it as an ordinary loader.
 *
 * ```ts
 * // what the generated module writes for a composed record
 * createComposedPageLoader(client, RouteSpecies_id_1a2b3c, [...], ['Chrome', 'Species'])
 * // a background route: the guard commits the navigation and the page renders its pending state
 * createComposedPageLoader(client, RouteSpecies_id_1a2b3c, [...], ['Chrome', 'Species'], true)
 * ```
 */
export function createComposedPageLoader<A extends Artifact<'query'>>(
  client: LoaderClient,
  artifact: A,
  params: readonly RouteParamSource[],
  chain: readonly string[],
  background?: boolean,
): RouteQueryLoader<ArtifactData<A>> {
  const slot = artifact.client ?? '';
  const claimed = new WeakMap<Client, RouteLocation>();
  const track = (target: Client): Client => {
    const tracked: Client = new Proxy(target, {
      get(proxied, property, receiver): unknown {
        if (property !== 'query') {
          return Reflect.get(proxied, property, receiver);
        }
        return (
          requestArtifact: Artifact<'query'>,
          options: QueryOptions = {},
        ): Promise<QueryResult> => {
          const meta = claimed.get(tracked)?.meta;
          markComposed(meta, slot, chain, 1);
          return proxied.query(requestArtifact, options).then(
            (result) => {
              markComposed(meta, slot, chain, -1, result.data === null);
              return result;
            },
            (error: unknown) => {
              markComposed(meta, slot, chain, -1, true);
              throw error;
            },
          );
        };
      },
    });
    return tracked;
  };
  return buildQueryLoader<A>(
    {
      client: client === INJECTED_CLIENT ? client : clientForLoader(client, artifact),
      artifact,
      variables: (route: RouteLocation) => routeVariables<A>(params, route),
      ...(background === undefined ? {} : { background }),
      claim: (route: RouteLocation, reader: Client) => {
        claimed.set(reader, route);
        return claimLongest(route, chain, slot);
      },
      evaluateComposed: (route, reader, rawClient, result, errors, occurrence) => {
        const claim = claimOf(route.meta, slot);
        if (claim !== undefined && claim.chain === chain) {
          claim.errors.value = errors.length === 0 ? null : errors;
          claim.occurrence.value = occurrence;
        }
        const cacheOnlyMiss =
          artifact.policy === 'CacheOnly' && result.source === 'cache' && errors.length === 0;
        const fromNetwork = result.source === 'network';
        const participants = matchedParticipants(route, slot);
        if (participants.length === 0) {
          const usable = isUsablePageData(result, artifact.partial === true);
          if (!usable && !cacheOnlyMiss && (errors.length > 0 || fromNetwork)) {
            return new QueryLoaderError(
              errors.length > 0
                ? errors
                : [{ message: `Query "${artifact.name}" settled with incomplete or empty data.` }],
            );
          }
          return null;
        }
        const fatalByHash = new Map<string, QueryLoaderError>();
        const allFatal: GraphQLResponseError[] = [];
        for (const participant of participants) {
          const participantVars = marshalInputs(participant.artifact, participant.variables(route));
          const read = reader.readQuery(participant.artifact, participantVars);
          const attributed = attributeErrorsForSelection(participant.artifact.selection, errors);
          const usable = isUsablePageData(read, participant.artifact.partial === true);
          if (!usable && !cacheOnlyMiss && (attributed.length > 0 || fromNetwork)) {
            const participantErrors =
              attributed.length > 0
                ? attributed
                : [
                    {
                      message: `Participant "${participant.artifact.name}" settled with incomplete or empty data.`,
                    },
                  ];
            fatalByHash.set(participant.artifact.hash, new QueryLoaderError(participantErrors));
            allFatal.push(...participantErrors);
          } else if (attributed.length > 0) {
            recordSsrRouteErrors(rawClient, participant.artifact.hash, participantVars, attributed);
          }
        }
        if (claim !== undefined && claim.chain === chain) {
          claim.participantFatal.value = fatalByHash;
        }
        if (fatalByHash.size > 0) {
          const dedupedFatal = dedupeErrors([{ occurrence, errors: allFatal }]);
          return new QueryLoaderError(dedupedFatal ?? allFatal);
        }
        return null;
      },
      onStreamErrors: (route, trailing, occurrence) => {
        const claim = claimOf(route.meta, slot);
        if (claim === undefined || claim.chain !== chain) {
          return;
        }
        const merged = dedupeErrors([
          { occurrence: claim.occurrence.value, errors: claim.errors.value },
          { occurrence, errors: trailing },
        ]);
        claim.errors.value = merged;
        claim.occurrence.value = occurrence;
      },
    },
    (resolved) => track(deduped(resolved)),
  );
}

/**
 * The key the longest-chain arbitration writes on the navigation's merged `meta`.
 *
 * A symbol, so it can never collide with a record's own meta; `route.meta` is a fresh merged object
 * per navigation, which is exactly why the loader plugin itself keeps its loader set there.
 */
const COMPOSED_CLAIM: unique symbol = Symbol.for('flamme.composedClaim');

/** What one navigation's arbitration holds for one client: the winning chain and its open requests. */
interface ComposedClaim {
  readonly chain: readonly string[];
  /** `true` while longest-chain arbitration is settling, before the winning query begins. */
  readonly arbitrating: Ref<boolean>;
  /** `ref`, so a reader that suppresses its own request re-evaluates when the request settles. */
  readonly pending: Ref<number>;
  /** `true` once the composed request ended by error or abort with no data, so participant reads do not duplicate it. */
  readonly failed: Ref<boolean>;
  /** Response and streaming errors from the composed request, before per-participant path attribution. */
  readonly errors: ShallowRef<readonly GraphQLResponseError[] | null>;
  /** Monotonic occurrence counter for deduplicating composed errors. */
  readonly occurrence: Ref<number>;
  /** Per-participant fatal `QueryLoaderError` keyed by participant artifact hash. */
  readonly participantFatal: ShallowRef<ReadonlyMap<string, QueryLoaderError>>;
}

/** Every client's claim on one navigation. The key is the generated client name, `''` for one schema. */
type ComposedClaims = Map<string, ComposedClaim>;

/** The claims on one `meta`, or `undefined` when no composed loader registered on it. */
function claimsOf(meta: unknown): ComposedClaims | undefined {
  if (typeof meta !== 'object' || meta === null) {
    return undefined;
  }
  const value: unknown = Reflect.get(meta, COMPOSED_CLAIM);
  return value instanceof Map ? (value as ComposedClaims) : undefined;
}

/** The claim one client registered on one `meta`, or `undefined`. */
function claimOf(meta: unknown, slot: string): ComposedClaim | undefined {
  return claimsOf(meta)?.get(slot);
}

/** `true` while a claim is either settling arbitration or streaming its composed request. */
function isClaimActive(claim: ComposedClaim | undefined): boolean {
  return claim !== undefined && (claim.arbitrating.value || claim.pending.value > 0);
}

/**
 * `true` while a navigation's composed request for `slot` is still open.
 *
 * `usePageQuery()` reads it to keep a record's own document read from issuing its own request while
 * the composed one is streaming: the composed write is a superset of that read, so there is nothing
 * for a second request to fetch, and once the composed request settles the mark drops and the read
 * fetches only if the cache really cannot answer it.
 *
 * A caller with no slot asks about **any** client, which is what a hand-written loader and the
 * pre-client API mean.
 */
export function composedRequestInFlight(route: RouteLocation, slot?: string): boolean {
  const claims = claimsOf(route.meta);
  if (claims === undefined) {
    return false;
  }
  if (slot !== undefined) {
    return isClaimActive(claims.get(slot));
  }
  for (const claim of claims.values()) {
    if (isClaimActive(claim)) {
      return true;
    }
  }
  return false;
}

/**
 * `true` while a participant read should not issue its own request for `route`: either the
 * composed request is still in flight or it ended by cancellation/error.
 */
export function composedRequestBlocksParticipant(route: RouteLocation, slot?: string): boolean {
  const claims = claimsOf(route.meta);
  if (claims === undefined) {
    return false;
  }
  if (slot !== undefined) {
    const claim = claims.get(slot);
    return isClaimActive(claim) || claim?.failed.value === true;
  }
  for (const claim of claims.values()) {
    if (isClaimActive(claim) || claim.failed.value) {
      return true;
    }
  }
  return false;
}

/** Reads the composed request's reactive error and per-participant failure state for `slot`. */
export function composedClaimState(
  route: RouteLocation,
  slot?: string,
): {
  readonly errors: ShallowRef<readonly GraphQLResponseError[] | null>;
  readonly occurrence: Ref<number>;
  readonly participantFatal: ShallowRef<ReadonlyMap<string, QueryLoaderError>>;
} | null {
  const claim = claimOf(route.meta, slot ?? '');
  if (claim === undefined) {
    return null;
  }
  return {
    errors: claim.errors,
    occurrence: claim.occurrence,
    participantFatal: claim.participantFatal,
  };
}

/** Collects every participant loader on `route.matched` belonging to `slot`. */
function matchedParticipants(
  route: RouteLocation,
  slot: string,
): readonly RouteQueryDefinition<unknown>[] {
  const out: RouteQueryDefinition<unknown>[] = [];
  const seen = new Set<string>();
  for (const record of route.matched) {
    const pageLoaders = Reflect.get(record.meta, 'pageLoaders');
    if (Array.isArray(pageLoaders)) {
      for (const candidate of pageLoaders) {
        if (isParticipantDefinition(candidate, slot) && !seen.has(candidate.artifact.hash)) {
          seen.add(candidate.artifact.hash);
          out.push(candidate);
        }
      }
    }
    const page = pageOfRecord(record);
    if (
      page?.read !== undefined &&
      isParticipantDefinition(page.read, slot) &&
      !seen.has(page.read.artifact.hash)
    ) {
      seen.add(page.read.artifact.hash);
      out.push(page.read);
    }
  }
  return out;
}

function isParticipantDefinition(
  value: unknown,
  slot: string,
): value is RouteQueryDefinition<unknown> {
  if (typeof value !== 'function') {
    return false;
  }
  const artifact: unknown = Reflect.get(value, 'artifact');
  const variables: unknown = Reflect.get(value, 'variables');
  if (typeof artifact !== 'object' || artifact === null || typeof variables !== 'function') {
    return false;
  }
  const clientName = Reflect.get(artifact, 'client');
  return (typeof clientName === 'string' ? clientName : '') === slot;
}

/** Adds `delta` to the open-request count of one client's claim on one navigation. */
function markComposed(
  meta: unknown,
  slot: string,
  chain: readonly string[],
  delta: number,
  failed?: boolean,
): void {
  const claim = claimOf(meta, slot);
  if (claim === undefined || claim.chain !== chain) {
    return;
  }
  if (delta > 0) {
    claim.arbitrating.value = false;
    claim.failed.value = false;
  } else if (failed === true) {
    claim.failed.value = true;
  }
  claim.pending.value = Math.max(0, claim.pending.value + delta);
}

/**
 * Registers this loader's chain on the navigation and reports whether it owns the request.
 *
 * vue-router unions the loader sets of **every** matched record into one navigation set and starts
 * them all, so a two-level navigation would otherwise run the layout's composed loader and the
 * page's: two composed requests whose chains are nested. The register is a synchronous write, and
 * the single microtask yield is what lets every sibling register in the same tick before anyone
 * decides: `Promise.all(loaders.map(...))` invokes every loader body synchronously in matched
 * order, so after the yield the deepest chain is the one the meta holds.
 *
 * The claims are marked raw: a framework may make the navigation's `meta` reactive (Nuxt's router
 * plugin does, `to.meta = reactive(to.meta)`), and a reactive Map hands back proxies of the claims it
 * holds, whose `chain` is then never the loader's own array.
 *
 * The owner is the longest chain because a record's chain is its ancestors' plus its own documents,
 * so the deepest matched record's composition is a superset of every other matched record's: one
 * request carries every matched record's fields. A tie (two records that resolve to the same
 * participant documents) is won by the later registration, which is the deeper record, and the
 * loser sends nothing and returns its own cache view.
 */
function claimLongest(
  route: RouteLocation,
  chain: readonly string[],
  slot: string,
): Promise<boolean> {
  const meta: unknown = route.meta;
  if (typeof meta === 'object' && meta !== null) {
    const claims = claimsOf(meta) ?? markRaw(new Map<string, ComposedClaim>());
    if (claimsOf(meta) === undefined) {
      Reflect.set(meta, COMPOSED_CLAIM, claims);
    }
    const existing = claims.get(slot);
    if (existing === undefined || chain.length >= existing.chain.length) {
      claims.set(slot, {
        chain,
        arbitrating: ref(true),
        pending: ref(0),
        failed: ref(false),
        errors: shallowRef<readonly GraphQLResponseError[] | null>(null),
        occurrence: ref(0),
        participantFatal: shallowRef<ReadonlyMap<string, QueryLoaderError>>(new Map()),
      } satisfies ComposedClaim);
    }
  }
  return Promise.resolve().then(() => {
    const current = claimOf(meta, slot);
    if (current === undefined || current.chain !== chain) {
      return false;
    }
    queueMicrotask(() => {
      queueMicrotask(() => {
        if (claimOf(meta, slot)?.chain === chain && current.arbitrating.value) {
          current.arbitrating.value = false;
        }
      });
    });
    return true;
  });
}

/**
 * The variables of one navigation, re-typed as the artifact's own input.
 *
 * The resolver works in `Variables` (the runtime's `Readonly<Record<string, unknown>>`) because the
 * param names and the document's variables are only known at generation time; the phantom
 * `ArtifactInput<A>` is what `queryLoader` wants back, and the generator guarantees the keys are the
 * document's own.
 */
function routeVariables<A extends Artifact<'query'>>(
  params: readonly RouteParamSource[],
  route: RouteLocation,
): ArtifactInput<A> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a generated param list names the document's own variables, which the phantom type carries
  return resolveRouteVariables(params, route.params) as ArtifactInput<A>;
}

/** One deduped view per real client, shared by every loader generated for that client. */
const dedupedClients = new WeakMap<Client, Client>();

/**
 * A client whose `query` shares an in-flight call with an identical one.
 *
 * `Client.query` is a one-shot: it opens a lifecycle, waits for the result and disposes it, so two
 * overlapping calls for the same `(document, variables)` are two wire requests. vue-router's
 * navigation guard can ask the same loader twice for one navigation (`setupLoaderGuard` unions each
 * matched record's loader set into the target's set, and `record.meta[LOADER_SET_KEY]` keeps what a
 * previous navigation put there, `dist/navigation-guard-*.js`), so the second call would be a second
 * request for data the first is already fetching. This wrapper keys by the artifact hash and the
 * resolved variables, so the duplicate joins the first call.
 *
 * The table is per client and an entry is dropped as soon as its call settles: a later navigation
 * with the same variables is the cache's decision, which is what keeps back and forward free while
 * `CacheAndNetwork` can still refetch.
 */
function deduped(client: Client): Client {
  const existing = dedupedClients.get(client);
  if (existing !== undefined) {
    return existing;
  }
  const pending = new Map<string, Promise<QueryResult>>();
  const view = new Proxy(client, {
    get(target, property, receiver): unknown {
      if (property !== 'query') {
        return Reflect.get(target, property, receiver);
      }
      return (artifact: Artifact<'query'>, options: QueryOptions = {}): Promise<QueryResult> => {
        const key = `${artifact.hash}::${stableStringify(options.variables ?? {})}`;
        const shared = pending.get(key);
        if (shared !== undefined) {
          return shared;
        }
        const call = target.query(artifact, options).finally(() => {
          pending.delete(key);
        });
        pending.set(key, call);
        return call;
      };
    },
  });
  dedupedClients.set(client, view);
  return view;
}

/**
 * One own-document loader, paused while its record's composed request is still open.
 *
 * The pause is the loader's own `enabled` predicate, so it applies to every path that runs the
 * loader (a component reading it through `usePageQuery()`, a `useRouteQuery(loader)` handle), and it
 * clears as soon as the composed request settles: the read then fetches only if the cache still
 * cannot answer it.
 */
export function pauseWhileComposed(
  client: LoaderClient,
  loader: RouteQueryLoader<unknown>,
): RouteQueryLoader<unknown> {
  return buildQueryLoader(
    {
      client,
      artifact: loader.artifact,
      variables: (route: RouteLocation) => loader.variables(route),
      enabled: (route: RouteLocation) => !composedRequestInFlight(route, loader.artifact.client),
      ...(loader.background ? { background: true } : {}),
    },
    deduped,
  );
}

/** One route record and the records nested under it, as {@link defineFlammeRoutes} builds them. */
interface Nested {
  readonly record: RouteRecordRaw;
  readonly children: Nested[];
}

/**
 * Nests a flat generated route table for vue-router and binds every loader to `client`.
 *
 * A `parent` that names no record is a generator bug, not a user error, so it throws: silently
 * dropping the record would ship a route the app cannot reach. A `parent` chain that closes on
 * itself is reported for the same reason: no record in the cycle is a root, so nesting it would
 * install none of them (`FLM4019`).
 *
 * ```ts
 * const routes = defineFlammeRoutes(generated, client) // -> RouteRecordRaw[]
 * ```
 */
export function defineFlammeRoutes(
  routes: readonly FlammeRoute[],
  client?: Client | ClientResolverFn,
): RouteRecordRaw[] {
  const resolve: ClientResolverFn | undefined =
    client === undefined ? undefined : typeof client === 'function' ? client : () => client;
  const byName = new Map<string, FlammeRoute>();
  for (const route of routes) {
    byName.set(route.name, route);
  }
  for (const route of routes) {
    if (route.parent !== undefined && !byName.has(route.parent)) {
      throw new Error(
        `The generated route "${route.name}" nests under "${route.parent}", which does not exist ` +
          '(FLM4012). Re-run `flamme generate`; the generated tree is stale or hand-edited.',
      );
    }
  }
  rejectParentCycles(routes, byName);

  const childrenOf = new Map<string | undefined, FlammeRoute[]>();
  for (const route of routes) {
    const list = childrenOf.get(route.parent) ?? [];
    list.push(route);
    childrenOf.set(route.parent, list);
  }

  const build = (route: FlammeRoute, isNested: boolean): Nested => {
    const childRecords = (childrenOf.get(route.name) ?? []).map((child) => build(child, true));
    const materialise = (
      definitions: readonly FlammeLoaderDefinition[] | undefined,
    ): RouteQueryLoader<unknown>[] => {
      const loaders: RouteQueryLoader<unknown>[] = [];
      if (resolve === undefined) {
        return loaders;
      }
      for (const definition of definitions ?? []) {
        const built = definition.load(resolve);
        if (typeof built === 'function') {
          loaders.push(built);
          continue;
        }
        for (const loader of built) {
          loaders.push(loader);
        }
      }
      return loaders;
    };
    const loaders = materialise(route.loaders);
    const component =
      route.component === undefined || route.layout === undefined
        ? route.component
        : composeLayout(route.component, route.layout);
    const unattached = materialise(route.unattachedLoaders).map((loader) =>
      resolve === undefined || route.composedChain === undefined
        ? loader
        : pauseWhileComposed(resolve(loader.artifact.client), loader),
    );
    const meta = {
      flamme: route.meta.flamme,
      loaders,
      ...(resolve === undefined || route.unattachedLoaders === undefined
        ? {}
        : { pageLoaders: unattached }),
      ...(route.composedChain === undefined ? {} : { composed: true }),
    };
    const children = childRecords.map((child) => child.record);
    const record = routeRecord(route, component, meta, children, isNested);
    return { record, children: childRecords };
  };

  return (childrenOf.get(undefined) ?? []).map((route) => build(route, false).record);
}

/**
 * Rejects a `parent` chain that closes on itself (`FLM4019`).
 *
 * Every record in a cycle nests under another record in it, so the cycle has no root and the
 * nesting pass installs none of its members: without this check the router comes up missing those
 * routes and says nothing. Each walk follows `parent` links until it reaches a root or repeats a
 * name; the repeated segment is the cycle the message names.
 *
 * The walk runs after the missing-`parent` pass, so a link always resolves to a record or ends the
 * chain, and the only way a walk does not end at a root is a cycle.
 */
function rejectParentCycles(
  routes: readonly FlammeRoute[],
  byName: ReadonlyMap<string, FlammeRoute>,
): void {
  for (const route of routes) {
    const chain: string[] = [];
    const at = new Map<string, number>();
    let current: string | undefined = route.name;
    while (current !== undefined) {
      const seen = at.get(current);
      if (seen !== undefined) {
        const cycle = [...chain.slice(seen), current];
        throw new Error(
          `The route parent chain ${cycle.map((name) => `"${name}"`).join(' -> ')} is a cycle ` +
            '(FLM4019). A record in the cycle nests under another record in it, so the cycle has ' +
            'no root record and vue-router would install none of them: every route in the cycle ' +
            'would be unreachable. Drop or change one of their `parent` fields.',
        );
      }
      at.set(current, chain.length);
      chain.push(current);
      current = byName.get(current)?.parent;
    }
  }
}

/**
 * One vue-router record from one {@link FlammeRoute}.
 *
 * vue-router's record union is checked per variant, and a record that carries both a `component` and
 * a `redirect` only fits its "single view with children" variant, so the shapes are built in their
 * own branch rather than by spreading possibly-undefined fields into one literal. A record with no
 * component and no redirect is a grouping record: vue-router renders its children through the
 * nearest `<router-view>` without a view of its own.
 */
function routeRecord(
  route: FlammeRoute,
  component: FlammeRoute['component'],
  meta: NonNullable<RouteRecordRaw['meta']>,
  children: readonly RouteRecordRaw[],
  isNested: boolean,
): RouteRecordRaw {
  const base = {
    name: route.name,
    path: isNested && route.segment !== undefined ? route.segment : route.path,
    meta,
  };
  const nested = children.length === 0 ? {} : { children: [...children] };
  if (component === undefined) {
    return route.redirect === undefined
      ? { ...base, children: [...children] }
      : { ...base, redirect: route.redirect, ...nested };
  }
  return route.redirect === undefined
    ? { ...base, component, ...nested }
    : { ...base, component, redirect: route.redirect, children: [...children] };
}

/**
 * A route component as something `h()` can render.
 *
 * The generated table hands every record a **lazy** component (`() => import('...')`), which
 * vue-router resolves itself but `h()` does not: it would call the loader as a functional component
 * and render the promise. `defineAsyncComponent` is what turns the loader back into a component, and
 * it is applied only to a raw loader — a function of no arguments that is not already an async
 * component (`__asyncLoader`). An eagerly imported SFC is an object and passes through untouched.
 */
function renderable(
  component: NonNullable<RouteRecordRaw['component']>,
): NonNullable<RouteRecordRaw['component']> {
  if (typeof component !== 'function' || '__asyncLoader' in component || component.length > 0) {
    return component;
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a zero-argument function that is not an async component is the generated `() => import(...)` loader
  const loader = component as unknown as () => Promise<{
    readonly default: NonNullable<RouteRecordRaw['component']>;
  }>;
  return defineAsyncComponent(loader);
}

/**
 * The one component a page renders when it carries its own layout: the layout with the page in its
 * default slot, both resolved from whatever the generated table imported.
 */
function composeLayout(
  page: NonNullable<RouteRecordRaw['component']>,
  layout: NonNullable<RouteRecordRaw['component']>,
): NonNullable<RouteRecordRaw['component']> {
  const resolvedLayout = renderable(layout);
  const resolvedPage = renderable(page);
  return defineComponent({
    name: 'FlammeComposedLayout',
    setup() {
      return () => h(resolvedLayout, null, { default: () => h(resolvedPage) });
    },
  });
}

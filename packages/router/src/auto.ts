/**
 * `@flamme-graphql/router/auto` — the invisible call site (REQ-3).
 *
 * This is the entry point the generated `$flamme/routes` shim and the app's `main.ts` import, so
 * neither of them names a document, a loader, a client or a variables getter:
 *
 * ```ts
 * // main.ts — the client is named once, and that is all
 * import { createFlammeRouter } from '@flamme-graphql/router/auto'
 * const { router, dataLoader } = createFlammeRouter({ client, history: createWebHistory() })
 * ```
 * ```vue
 * <!-- src/pages/[[id]].vue — no loader import, no client, no variables getter -->
 * <script setup lang="ts">
 * const { data, fetching, errors, loadNextPage, pageInfo } = usePageQuery()
 * </script>
 * ```
 *
 * The generated route module carries `meta.loaders` (so the navigation guard runs the loaders) and
 * `meta.flamme` (`'page'` or `'layout'`). {@link usePageQuery} reads the record that renders **the
 * component it is called from** (vue-router's `<RouterView>` provides it at each nesting level), so
 * a page and a page nested inside a route group each read their own document and neither can read
 * the other's. A selection a component *renders* is a fragment (`useFragment`), and a query a
 * component *owns* is a standalone document read with `useQuery` (`@flamme-graphql/vue`) - neither goes
 * through `usePageQuery()`. The explicit API in the package's main entry
 * (`createRouteLoaders`, `queryLoader`, `useRouteQuery`, `prefetchFragment`) is unchanged and stays
 * the escape hatch for routes that do not follow the convention.
 *
 * The route *generator* is deliberately **not** part of this entry: it is Node-side code (it reads
 * the page tree and imports `@flamme-graphql/core`), and a browser bundle that pulled it in would drag the
 * compiler and its parser into the app. `@flamme-graphql/router/codegen` is where `@flamme-graphql/vite` imports it
 * from.
 */

import { computed, inject, type ComputedRef } from 'vue';

import { createClientResolver } from '@flamme-graphql/runtime';
import type { Artifact, ArtifactData, Client, GraphQLResponseError } from '@flamme-graphql/runtime';
import type { RouteLocation, RouteRecordNormalized, Router, RouterHistory } from 'vue-router';

import {
  composedClaimState,
  composedRequestBlocksParticipant,
  defineFlammeRoutes,
  type FlammeRoute,
} from './define.js';
import { attributeErrorsForSelection, dedupeErrors } from './error-handoff.js';

import { composeFlammeRoutes } from './compose.js';
import { pageOfRecord, type FlammePage } from './page-exports.js';
import { GENERATED_SHIM_ID, importGeneratedShim } from './auto-shim.js';
import { QueryLoaderError, type ClientResolverFn, type RouteQueryLoader } from './loader.js';
import { installFlammeNavigation } from './navigation.js';
import {
  isServerRender,
  readLoaderState,
  useRouteQuery,
  type RouteQueryHandle,
  type UseRouteQueryOptions,
} from './query.js';
import {
  createMemoryHistory,
  createRouter,
  createWebHistory,
  matchedRouteKey,
  useRoute,
} from './vue-router.js';

export { DataLoaderPlugin, QueryLoaderError, reroute } from './loader.js';
export type { RouteQueryDefinition, RouteQueryLoader } from './loader.js';
export { installFlammeNavigation, usePendingNavigation } from './navigation.js';
export { prefetchOnNavigate, prefetchRoute } from './prefetch-route.js';
export type { PrefetchRouteOptions } from './prefetch-route.js';
export { createComposedPageLoader, createPageLoader, defineFlammeRoutes } from './define.js';
export type { FlammeLoaderDefinition, FlammeRoute, FlammeRouteMeta, PageLoader } from './define.js';
export { composeFlammeRoutes } from './compose.js';
export {
  PAGE_META_KEY,
  defineFlammePage,
  flammePageOf,
  pageOfRecord,
  registerFlammePages,
} from './page-exports.js';
export type { FlammePage, FlammePageDefinition } from './page-exports.js';
export type { RouteQueryHandle, UseRouteQueryOptions } from './query.js';

/**
 * The build-time registry of the page records a **specific app** declares, which is what makes
 * `usePageQuery()` typed without an argument.
 *
 * The generated `$flamme/routes` module augments this interface, one entry per **page** record that
 * declares a query (a page inside a route group included), with the data that record's loader
 * produces:
 *
 * ```ts
 * declare module '@flamme-graphql/router/auto' {
 *   interface FlammeGeneratedRoutes {
 *     readonly '[id]': PageData<typeof DocInfo>
 *     readonly '[id].(types).panel': PageData<typeof DocPanel>
 *   }
 * }
 * ```
 *
 * The registry is empty until the generated module augments it, so an app that never runs the
 * generator has no page query to type (`never`) - and `usePageQuery()` would report `FLM4010` at
 * runtime.
 *
 * ## Why the call site may name its own data type
 *
 * Which record renders a component is a **runtime** fact (vue-router's `<RouterView>` nesting), so
 * TypeScript cannot resolve it from a call site: the default is therefore
 * `FlammeGeneratedRoutes[keyof FlammeGeneratedRoutes]`, the union of every record's data in the app.
 * One record makes the union exact; several records (two pages, or a page and a page nested inside a
 * route group) make it a union, and a component that wants **its own** record's fields names them:
 *
 * ```ts
 * const { data } = usePageQuery<SpeciesTypes$result>() // this record's document
 * ```
 *
 * The type argument is constrained to that union, so it names one of the app's own records and an
 * invented type is a compile error rather than a `data.value` no loader can produce.
 *
 * The runtime is unchanged by the type argument: the loader is still the one the record that renders
 * the component carries.
 */
export interface FlammeGeneratedRoutes {}

/**
 * The data type one page's query produces. The generated module types each entry of its page
 * registry with this:
 *
 * ```ts
 * export const pageQueries = { '[id]': null as unknown as PageData<typeof Species> } as const
 * ```
 */
export type PageData<A extends Artifact<'query'>> = ArtifactData<A>;

/**
 * Reads the current page's own query using the colocated page document (`+page.gql`).
 *
 * ```vue
 * <script setup vapor lang="ts">
 * import { usePageQuery } from '@flamme-graphql/router/auto';
 * import Page from './+page.gql';
 *
 * const { data, fetching, errors, loadNextPage, pageInfo } = usePageQuery(Page);
 * </script>
 * ```
 *
 * The loader comes from the **record that renders the calling component**: vue-router's
 * `<RouterView>` provides that record to every component it renders, so a page and a page nested
 * inside a route group each read their own document. A component outside a `<RouterView>` falls back to
 * the deepest matched record whose `meta.flamme` is `'page'`; layout records are skipped
 * deliberately, so a page and its layout may each declare a query cleanly. Passing a document that
 * does not match the active page loader throws `FLM4010`.
 *
 * A record reads its **own** document: a second selection is a fragment (`useFragment`), and a
 * region that owns its request is a standalone document the component reads with
 * `useQuery(Document, variables)` from `@flamme-graphql/vue`.
 */
export function usePageQuery<A extends Artifact<'query'>>(
  artifact: A,
  options?: UseRouteQueryOptions,
): RouteQueryHandle<ArtifactData<A>> {
  if (!isQueryArtifact(artifact)) {
    throw new Error(
      'usePageQuery(Doc) requires the colocated page query artifact (FLM4010). ' +
        "Import your route's `.gql` file (e.g. `import Page from './+page.gql'`) and pass it to `usePageQuery(Page)`.",
    );
  }
  const resolved = pageLoader(options);
  if (
    resolved.loader.artifact.name !== artifact.name ||
    resolved.loader.artifact.hash !== artifact.hash
  ) {
    throw new Error(
      `usePageQuery(${artifact.name}) does not match the active page loader ` +
        `"${resolved.loader.artifact.name}" (FLM4010). Pass the colocated page document for ` +
        'this route, or use `useQuery(Document, variables)` for a standalone component query.',
    );
  }
  const route = useRoute();
  const handle = useRouteQuery(
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- artifact name and hash verified against the active loader above
    resolved.loader as RouteQueryLoader<ArtifactData<A>>,
    resolved.composed === undefined
      ? (options ?? {})
      : {
          ...options,
          enabled: () =>
            (options?.enabled?.() ?? true) &&
            !composedRequestBlocksParticipant(route, resolved.loader.artifact.client),
        },
  );
  return withComposedFailure(handle, route, resolved.loader.artifact);
}

/** `true` when the first `usePageQuery` argument is a compiled query artifact handle. */
function isQueryArtifact(value: unknown): value is Artifact<'query'> {
  return (
    typeof value === 'object' &&
    value !== null &&
    Reflect.get(value, 'kind') === 'query' &&
    typeof Reflect.get(value, 'name') === 'string' &&
    typeof Reflect.get(value, 'hash') === 'string'
  );
}

/**
 * The record's own read with the navigation's composed failure merged into `errors`.
 *
 * A composed record runs the composed loader in the navigation guard and keeps its own document
 * loader for reads (masking). When the composed request fails, the failure lives on the **guard's**
 * loader, which no component reads: without this merge a page would render an empty read and no
 * error at all, where before composition the guard's loader was the very loader the page read.
 *
 * The failure is looked up on every composed loader the navigation ran, not only on the record's
 * own: the request belongs to the longest chain, so on a nested route (a layout record and the page
 * below it) it is the **layout's** loader that fails while the page's own composed loader lost the
 * arbitration and holds no error. Every matched record's composed loader is *called* for its refs,
 * which vue-router answers from the navigation's own entry, so reading the failure costs no request.
 */
function withComposedFailure<TData>(
  handle: RouteQueryHandle<TData>,
  route: RouteLocation,
  artifact: Artifact<'query'>,
): RouteQueryHandle<TData> {
  const composed: {
    readonly loader: RouteQueryLoader<unknown>;
    readonly state: ReturnType<RouteQueryLoader<unknown>>;
  }[] = [];
  for (const record of route.matched) {
    for (const loader of composedLoadersOf(record)) {
      composed.push({ loader, state: readLoaderState(loader) });
    }
  }
  const claim = composedClaimState(route, artifact.client);
  if (composed.length === 0 && claim === null) {
    return handle;
  }
  const loaderError = computed<QueryLoaderError | null>(() => {
    if (handle.loaderError.value !== null) {
      return handle.loaderError.value;
    }
    const perParticipant = claim?.participantFatal.value.get(artifact.hash);
    if (perParticipant !== undefined) {
      return perParticipant;
    }
    if (claim !== null && claim.participantFatal.value.size > 0) {
      return null;
    }
    for (const { state } of composed) {
      const error: unknown = state.error.value;
      if (error instanceof QueryLoaderError) {
        const attributed = attributeErrorsForSelection(artifact.selection, error.errors);
        if (attributed.length > 0) {
          return new QueryLoaderError(attributed, { cause: error });
        }
      }
    }
    return null;
  });
  const errors = computed<readonly GraphQLResponseError[] | null>(() => {
    const groups: {
      readonly occurrence?: number;
      readonly errors: readonly GraphQLResponseError[] | null | undefined;
    }[] = [{ occurrence: 0, errors: handle.errors.value }];
    if (claim !== null && claim.errors.value !== null) {
      groups.push({
        occurrence: claim.occurrence.value,
        errors: attributeErrorsForSelection(artifact.selection, claim.errors.value),
      });
    }
    for (const { state } of composed) {
      const error: unknown = state.error.value;
      if (!(error instanceof QueryLoaderError)) {
        continue;
      }
      groups.push({
        occurrence: claim?.occurrence.value ?? 0,
        errors: attributeErrorsForSelection(artifact.selection, error.errors),
      });
    }
    return dedupeErrors(groups);
  });
  const background = isServerRender() ? [] : composed.filter(({ loader }) => loader.background);
  if (background.length === 0) {
    return { ...handle, errors, loaderError };
  }
  const fetching = computed(
    () => handle.fetching.value || background.some(({ state }) => state.isLoading.value),
  );
  return { ...handle, errors, loaderError, fetching };
}

/**
 * The page loader of the record that renders the calling component.
 *
 * A component rendered through vue-router's `<RouterView>` injects {@link matchedRouteKey}, the
 * record that view rendered, and that record's loader is the one this component owns. That is what
 * makes a page and a page nested inside a route group independent: both call `usePageQuery()` with
 * no argument and each reads its own document, because each is rendered by its own record.
 *
 * A component outside a `<RouterView>` (an app root, a component mounted directly in a test) has no
 * injected record, and falls back to the deepest matched record whose `meta.flamme` is `'page'`:
 * the page currently rendering. Layout records are skipped deliberately, so a page and its layout
 * may each declare a query and neither call site has to say which one it means.
 */
function pageLoader(options?: UseRouteQueryOptions): ResolvedPageLoader {
  rejectDocumentOption(options);
  const route = useRoute();
  const own = ownRecord();
  if (own !== undefined) {
    const resolved = loaderOfRecord(own.meta) ?? loaderOfPage(pageOfRecord(own));
    if (resolved !== undefined) {
      return resolved;
    }
  }
  for (const record of [...route.matched].toReversed()) {
    const page = Reflect.get(record.meta, 'flamme') === 'page' ? undefined : pageOfRecord(record);
    if (page !== undefined) {
      const resolved = loaderOfPage(page);
      if (resolved !== undefined) {
        return resolved;
      }
      throw new Error(
        `The page "${page.key}" has no document of its own (FLM4010): its loader composes only ` +
          "its parent pages' documents, which those pages read themselves.",
      );
    }
    if (Reflect.get(record.meta, 'flamme') !== 'page') {
      continue;
    }
    const resolved = loaderOfRecord(record.meta);
    if (resolved !== undefined) {
      return resolved;
    }
    throw new Error(
      `The route "${record.path}" is a page but carries no loader (FLM4010). A page ` +
        'declares its query with a colocated document (or a +page.ts "Page" export); a page ' +
        'with no query renders without usePageQuery().',
    );
  }
  throw new Error(
    `usePageQuery() found no page record for "${route.path}" (FLM4010). Call it from a ` +
      'component rendered by a generated route: install the router with `createFlammeRouter()` ' +
      'from `@flamme-graphql/router/auto`, or render a page whose component exports its generated loader ' +
      '(`@flamme-graphql/nuxt`).',
  );
}

/** The record's read handle, and the composed loader the navigation ran for it when it composes. */
interface ResolvedPageLoader {
  /** The component-level read handle: the record's own document, or the composed loader. */
  readonly loader: RouteQueryLoader<unknown>;
  /** The composed loader, when the record composes. `undefined` for a per-document record. */
  readonly composed: RouteQueryLoader<unknown> | undefined;
}

/**
 * The route record that renders the calling component, or `undefined` outside a `<RouterView>`.
 *
 * The injected ref is a `RouteRecordNormalized` for the current navigation; reading `.value` once in
 * `setup()` is enough because a record never changes identity for a mounted component (a navigation
 * that reuses the record reuses the component).
 */
function ownRecord(): RouteRecordNormalized | undefined {
  const record = inject(matchedRouteKey, null);
  return record?.value;
}

/**
 * The record's own loader: `pageLoaders` first (the record's own document, which is what masking
 * needs), then `loaders` (the guard's list) when the record has no composed request.
 *
 * On a composed record `meta.loaders[0]` is the composed loader and `pageLoaders[0]` is the
 * record's own document, so the read handle is the document and the composed loader rides along as
 * the record's failure surface. A **carrier** - a page record with no document of its own, whose
 * composed chain is its ancestors' - has no `pageLoaders` and only the composed loader in
 * `meta.loaders`; returning that would hand the page every ancestor field, which is exactly what
 * masking forbids. Its read is `FLM4010`, as it was before composition.
 */
function loaderOfRecord(meta: unknown): ResolvedPageLoader | undefined {
  if (typeof meta !== 'object' || meta === null || Reflect.get(meta, 'flamme') !== 'page') {
    return undefined;
  }
  const own = firstLoader(meta, 'pageLoaders');
  const guard = firstLoader(meta, 'loaders');
  if (own !== undefined) {
    const composed = Reflect.get(meta, 'composed') === true && guard !== own ? guard : undefined;
    return { loader: own, composed };
  }
  if (Reflect.get(meta, 'composed') === true) {
    return undefined;
  }
  return guard === undefined ? undefined : { loader: guard, composed: undefined };
}

/**
 * The read handle of a page whose loaders are exported from its component (`./page-exports.js`):
 * the page's own document, with the composed loader as its failure surface when the page composes.
 * A carrier page (no document of its own) has no read, exactly like a carrier record.
 */
function loaderOfPage(page: FlammePage | undefined): ResolvedPageLoader | undefined {
  if (page?.read === undefined) {
    return undefined;
  }
  return { loader: page.read, composed: page.composed ? page.guards[0] : undefined };
}

/**
 * The composed loaders a navigation ran for one matched record: the record's own `meta` for a
 * generated record, and the exported page's guards for a page whose component exports them.
 */
function composedLoadersOf(record: RouteRecordNormalized): readonly RouteQueryLoader<unknown>[] {
  if (Reflect.get(record.meta, 'composed') === true) {
    return composedLoaders(record.meta);
  }
  const page = pageOfRecord(record);
  return page?.composed === true ? page.guards : [];
}

/**
 * Every composed loader of one record: one per client a navigation across schemas touches
 * (`spec/spec.md` §4.10), so a failure report covers each client's request, not only the first.
 *
 * The function is only reached for a record whose `meta.composed` is `true`, and such a record's
 * `meta.loaders` holds composed loaders alone: `emitRoutesModule` moves a composing record's own
 * document loaders to `meta.pageLoaders`.
 */
function composedLoaders(meta: object): readonly RouteQueryLoader<unknown>[] {
  const value: unknown = Reflect.get(meta, 'loaders');
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter(isRouteLoader);
}

/** The first loader of one `meta` member, or `undefined` when it holds none. */
function firstLoader(meta: object, member: string): RouteQueryLoader<unknown> | undefined {
  const value: unknown = Reflect.get(meta, member);
  const first = Array.isArray(value) ? value[0] : undefined;
  return isRouteLoader(first) ? first : undefined;
}

/**
 * Fails loudly on the retired `usePageQuery({ document })` option.
 *
 * A record reads its **own** document and nothing else: a selection another component renders is a
 * fragment (`useFragment`), and a query a component owns is a standalone document it reads with
 * `useQuery(Document, variables)`. Renaming the option to something that quietly reads nothing would
 * hide a page that fetches nothing after the upgrade. JavaScript call sites reach this too: the
 * option is gone from the type, not merely deprecated.
 */
function rejectDocumentOption(options: UseRouteQueryOptions | undefined): void {
  const document: unknown = options === undefined ? undefined : Reflect.get(options, 'document');
  if (document === undefined) {
    return;
  }
  const from = typeof document === 'string' ? `+page.${document}.gql` : 'the second document';
  throw new Error(
    `usePageQuery({ document: ${JSON.stringify(document)} }) was removed (FLM4015): a record reads ` +
      `its own document. If ${from} selects data a component renders, declare a fragment beside ` +
      'that component and read it with `useFragment`; if the component owns the query, move it to a ' +
      'standalone document and read it with `useQuery(Document, variables)`.',
  );
}

/** `true` for a value that is a route query loader (a callable carrying its artifact). */
function isRouteLoader(value: unknown): value is RouteQueryLoader<unknown> {
  if (typeof value !== 'function') {
    return false;
  }
  const artifact: unknown = Reflect.get(value, 'artifact');
  return typeof artifact === 'object' && artifact !== null;
}

/** The options {@link createFlammeRouter} takes. */
export interface FlammeRouterOptions {
  /**
   * The app's single client; every generated loader is bound to it here, once.
   *
   * Mutually exclusive with {@link FlammeRouterOptions.clients}: a multi-client app passes its
   * registry, and each generated loader resolves the client its own document was compiled for.
   */
  readonly client?: Client;
  /**
   * The app's clients, by generated name (`spec/spec.md` §4.10). A generated loader resolves
   * `Artifact.client` through this registry, so a navigation touching two clients runs one request
   * per client, in parallel.
   */
  readonly clients?: Readonly<Record<string, Client>>;
  /** The client a name-less lookup returns; the first declared one by default. */
  readonly defaultClient?: string;
  /** Defaults to `createWebHistory()`; tests pass a memory history. */
  readonly history?: RouterHistory;
  /**
   * The generated route table, the **base** the hand-written records compose with. Defaults to
   * `$flamme/routes`, which the Flamme Vite plugin (or the CLI) generates and the `$flamme` alias
   * resolves. Pass it explicitly in a test or in a bundle that has no `$flamme` alias.
   */
  readonly routes?: readonly FlammeRoute[] | undefined;
  /**
   * Hand-written route records, composed with the base table by {@link composeFlammeRoutes}: a
   * `name` that matches a generated record replaces it, a `parent` nests under a generated record,
   * and `path: ''` marks a pathless child (a record that renders at its parent's URL).
   *
   * ```ts
   * const { router } = await createFlammeRouter({
   *   client,
   *   routes: records, // the generated table
   *   handwritten: [legacySpecies], // one route the file tree cannot express
   * })
   * ```
   *
   * A project with no `src/pages` passes hand-written records alone: with no generated table to
   * import, the base is empty rather than the `FLM4011` failure. Collisions and unknown parents are
   * diagnostics (`FLM4016`, `FLM4017`, `FLM4018`), not silently unreachable routes.
   */
  readonly handwritten?: readonly FlammeRoute[] | undefined;
}

/** What {@link createFlammeRouter} returns. */
export interface FlammeRouter {
  /** The vue-router instance, with every generated loader in its records' `meta.loaders`. */
  readonly router: Router;
  /** Reactive accessor for the router's currently in-flight navigation target, or `null` when idle. */
  readonly pendingNavigation: ComputedRef<RouteLocation | null>;
  /**
   * The composed flat table the router was built from: the generated records with the hand-written
   * ones merged in. Exported for tools and tests (a route listing, a diagnostic), never read by
   * vue-router, which holds the nested result.
   */
  readonly routes: readonly FlammeRoute[];
  /**
   * Builds the `DataLoaderPlugin` options for this router. The plugin has to be installed on the app
   * **before** the router and it takes the router as an argument, which is why this is a function:
   *
   * ```ts
   * app.use(DataLoaderPlugin, dataLoader())
   * app.use(router)
   * ```
   *
   * `QueryLoaderError` is listed as an expected error, so a failed page read renders the page's own
   * error state instead of cancelling the navigation (the Pokédex's out-of-range id).
   */
  readonly dataLoader: () => {
    readonly router: Router;
    readonly errors: (typeof QueryLoaderError)[];
  };
}

/**
 * Builds the app's router from the generated route table: the one call `main.ts` makes.
 *
 * ```ts
 * const { router, dataLoader } = await createFlammeRouter({ client, history: createWebHistory() })
 * ```
 *
 * Asynchronous because reading the generated route table is a module import. A factory rather than a
 * module singleton, because a router belongs to one app and one client (one client per page load,
 * spec §8.11).
 *
 * Hand-written records compose with the generated table here, before `defineFlammeRoutes` nests it
 * (see {@link FlammeRouterOptions.handwritten}).
 */
export async function createFlammeRouter(options: FlammeRouterOptions): Promise<FlammeRouter> {
  const handwritten = options.handwritten ?? [];
  const generated = options.routes ?? (await generatedRoutes(handwritten.length === 0));
  const routes = composeFlammeRoutes(generated, handwritten);
  const resolve = resolveOption(options);
  const router = createRouter({
    history: options.history ?? createWebHistory(),
    routes: defineFlammeRoutes(routes, resolve),
  });
  const pendingNavigation = installFlammeNavigation(router);
  const dataLoader = (): {
    readonly router: Router;
    readonly errors: (typeof QueryLoaderError)[];
  } => ({ router, errors: [QueryLoaderError] });
  return { router, pendingNavigation, dataLoader, routes };
}

/**
 * The resolver a router binds its generated loaders through.
 *
 * A single-client app keeps exactly the shape it had: one client, and every loader resolves to it.
 * A multi-client app passes its registry and, with it, the generated names: a document compiled for
 * a client the app does not register fails loudly rather than reading the wrong cache.
 */
function resolveOption(options: FlammeRouterOptions): Client | ClientResolverFn {
  if (options.client !== undefined) {
    return options.client;
  }
  if (options.clients === undefined) {
    throw new Error(
      'createFlammeRouter() needs { client } (one schema) or { clients } (one entry per generated client)',
    );
  }
  if (options.defaultClient !== undefined && options.clients[options.defaultClient] === undefined) {
    throw new Error(
      `createFlammeRouter({ defaultClient: "${options.defaultClient}" }) names a client the app ` +
        `does not declare (it has ${Object.keys(options.clients).join(', ')})`,
    );
  }
  const resolver = createClientResolver(options.clients, options.defaultClient);
  return (name?: string): Client => resolver(name);
}

/**
 * The generated route table, installed by the `$flamme/auto-routes` shim.
 *
 * `@flamme-graphql/router` cannot statically import a file that does not exist when the package is
 * compiled, so {@link createFlammeRouter} imports the shim on demand (through
 * `importGeneratedShim`) and the shim calls this once at import time. The specifier is a literal, so
 * the Flamme Vite plugin's `resolveId`/`load` hooks answer it while the app is built and the
 * generated tree is part of the bundle; outside such a build the import rejects and one of the
 * errors below is what the app sees.
 */
let generated: readonly FlammeRoute[] | undefined;

/**
 * Installs the generated route table, the flat form `composeFlammeRoutes` reads. Called by the
 * generated `$flamme/auto-routes` shim:
 *
 * ```ts
 * import { setGeneratedRoutes } from '@flamme-graphql/router/auto'
 * import { records } from '$flamme/routes'
 * setGeneratedRoutes(records)
 * ```
 */
export function setGeneratedRoutes(routes: readonly FlammeRoute[]): void {
  generated = routes;
}

/** The error codes a bundler or Node raises when the specifier resolves to no module at all. */
const MISSING_MODULE_CODES: ReadonlySet<unknown> = new Set([
  'ERR_MODULE_NOT_FOUND',
  'MODULE_NOT_FOUND',
  'UNRESOLVED_IMPORT',
]);

/** The resolution-failure spellings a bundler or a dev server puts in the message. */
const RESOLUTION_FAILURE_PHRASE =
  /does not exist|failed to resolve import|failed to load url|cannot find module/iu;

/**
 * The phrases a browser's module loader rejects a bare specifier with.
 *
 * A page whose chunk still carries `import('$flamme/auto-routes')` (a dev server with no plugin, a
 * bundler that left the specifier alone) hands its module loader a bare specifier, which is not a
 * URL it can fetch. Chromium ("Failed to resolve module specifier …") and WebKit ("… is not a valid
 * absolute URL") both name the specifier; Firefox ("invalid module specifier") names neither it nor
 * a file to fix, which is why {@link FIREFOX_SPECIFIER_PHRASE} exists separately.
 */
const BROWSER_SPECIFIER_PHRASE =
  /failed to resolve module specifier|invalid module specifier|not a valid absolute url/iu;

/**
 * Firefox's bare-specifier rejection, anchored because it carries no specifier to match against.
 *
 * The anchor is what keeps it narrow: only the bare phrase counts, so a `TypeError` thrown while the
 * generated tree evaluates that merely mentions module specifiers stays the broken-shim case.
 */
const FIREFOX_SPECIFIER_PHRASE = /^(?:typeerror: )?invalid module specifier\.?$/iu;

/**
 * `true` when the shim import failed because there is no `$flamme/auto-routes` module, `false` for
 * any other reason.
 *
 * The distinction is the whole opt-out. A project with no `src/pages` has no shim, and with
 * hand-written records of its own that is not an error: the base is empty and those records are the
 * whole table. A shim that resolves and then throws while it evaluates is the opposite case: the
 * app has a generated tree, and treating that failure as "no generated routes" would install a
 * router with every generated route silently missing.
 *
 * A resolution failure names itself four ways: Node sets `code`; the dev server and Rollup throw a
 * message about the specifier ("Failed to load url … Does the file exist?" and "Failed to resolve
 * import …"); a browser handed the un-resolved bare specifier rejects with Chromium's, WebKit's or
 * Firefox's wording; and every one of them but Firefox's carries the specifier. A message from the
 * shim's own evaluation is not matched: only a resolution failure says the module could not be
 * found.
 */
function isMissingShimError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  if (MISSING_MODULE_CODES.has(Reflect.get(error, 'code'))) {
    return true;
  }
  const message = error.message;
  if (message.includes(GENERATED_SHIM_ID)) {
    return RESOLUTION_FAILURE_PHRASE.test(message) || BROWSER_SPECIFIER_PHRASE.test(message);
  }
  return error instanceof TypeError && FIREFOX_SPECIFIER_PHRASE.test(message.trim());
}

/** The `FLM4011` message for an app that has no `$flamme/auto-routes` module to import. */
function noGeneratedRoutes(): string {
  return (
    'No generated routes were found (FLM4011). `createFlammeRouter()` without an explicit ' +
    '`routes` option reads the `$flamme/auto-routes` shim, which exists only after ' +
    '`flamme generate` ran with the Flamme Vite plugin (or the CLI) and only resolves inside ' +
    'a bundle that carries the `$flamme` alias. Pass `routes` explicitly outside that setup.'
  );
}

/**
 * The `FLM4011` message for a shim that resolved and then threw while it evaluated: the app has a
 * generated tree, and swallowing that failure would install a router with every generated route
 * missing.
 */
function shimFailed(): string {
  return (
    'The generated `$flamme/auto-routes` shim failed to evaluate (FLM4011). It resolved, so the ' +
    'app has a generated tree, but importing it threw before it could install the route table; ' +
    'the router would otherwise ship without a single generated route. Fix the failure in the ' +
    'generated tree (this error is the cause of that one), or pass `routes` explicitly to bypass ' +
    'the shim.'
  );
}

/**
 * The generated routes the alias serves, or `undefined` when no shim ran.
 *
 * `required` is false when the app brought hand-written records of its own: a project with no
 * `src/pages` has no `$flamme/auto-routes` shim at all, and its hand-written table is the whole
 * route table rather than a composition with nothing. That exemption covers a **missing** shim
 * only. A shim that resolves and throws is a broken generated tree, and reporting it is what keeps
 * a project with `src/pages` from silently losing every generated route; a shim that loads without
 * installing a table is the same failure with a different cause.
 */
async function generatedRoutes(required = true): Promise<readonly FlammeRoute[]> {
  if (generated === undefined) {
    try {
      await importGeneratedShim();
    } catch (error) {
      const missing = isMissingShimError(error);
      if (!required && missing) {
        return [];
      }
      throw new Error(missing ? noGeneratedRoutes() : shimFailed(), { cause: error });
    }
  }
  if (generated === undefined) {
    throw new Error(
      'The generated `$flamme/auto-routes` shim loaded without a route table (FLM4011). Re-run ' +
        '`flamme generate`; the generated tree is stale or hand-edited.',
    );
  }
  return generated;
}

export { createMemoryHistory, createRouter, createWebHistory };

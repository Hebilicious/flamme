---
slug: "router"
package: "@flamme-graphql/router"
subpaths: "@flamme-graphql/router/auto, @flamme-graphql/router/codegen"
exports: 88
summary: "The vue-router data-loader adapter and the loader-backed query handle."
---

## `@flamme-graphql/router`

The vue-router data-loader adapter and the loader-backed query handle.

### `DataLoaderPlugin`

`external` · `vue-router/experimental`

```ts
export { DataLoaderPlugin } from "vue-router/experimental";
```

### `QueryLoaderError`

`class` · `src/loader.ts`

```ts
class QueryLoaderError extends Error {
  readonly errors: readonly GraphQLResponseError[];
  constructor(errors: readonly GraphQLResponseError[], options?: ErrorOptions);
}
```

### `prefetch (@flamme-graphql/router)`

`function` · `src/loader.ts`

```ts
function prefetch<A extends Artifact<"query">>(
  client: Client,
  artifact: A,
  variables: ArtifactInput<A>,
  options?: PrefetchOptions,
): Promise<QueryResult<ArtifactData<A>>>;
```

### `prefetchFragment`

`function` · `src/loader.ts`

```ts
async function prefetchFragment<F extends Artifact<"fragment">, P extends Artifact<"query">>(
  client: Client,
  fragment: F,
  reference: FragmentReference | null | undefined,
  options: PrefetchFragmentOptions<P>,
): Promise<QueryResult<ArtifactData<F>>>;
```

### `queryLoader`

`function` · `src/loader.ts`

```ts
function queryLoader<A extends Artifact<"query">>(
  options: QueryLoaderOptions<A>,
): RouteQueryLoader<ArtifactData<A>>;
```

### `reroute`

`external` · `vue-router/experimental`

```ts
export { reroute } from "vue-router/experimental";
```

### `PrefetchFragmentOptions`

`interface` · `src/loader.ts`

```ts
interface PrefetchFragmentOptions<P extends Artifact<"query">> {
  readonly parent: P;
  readonly variables: ArtifactInput<P>;
  readonly policy?: CachePolicy;
  readonly signal?: AbortSignal;
}
```

### `PrefetchOptions`

`interface` · `src/loader.ts`

```ts
interface PrefetchOptions {
  readonly policy?: CachePolicy;
  readonly signal?: AbortSignal;
}
```

### `QueryLoader`

`type` · `src/loader.ts`

```ts
type QueryLoader<TData> = UseDataLoaderBasic_LaxData<TData | null>;
```

### `QueryLoaderOptions`

`interface` · `src/loader.ts`

```ts
interface QueryLoaderOptions<A extends Artifact<"query">> {
  readonly client: LoaderClient;
  readonly artifact: A;
  readonly variables?: ArtifactInput<A> | ((route: RouteLocation) => ArtifactInput<A>);
  readonly policy?: CachePolicy;
  readonly enabled?: (route: RouteLocation) => boolean;
  readonly claim?: (route: RouteLocation, client: Client) => boolean | Promise<boolean>;
  readonly evaluateComposed?: (
    route: RouteLocation,
    client: Client,
    rawClient: Client,
    result: QueryResult<ArtifactData<A>>,
    errors: readonly GraphQLResponseError[],
    occurrence: number,
  ) => QueryLoaderError | null;
  readonly onStreamErrors?: (
    route: RouteLocation,
    errors: readonly GraphQLResponseError[],
    occurrence: number,
  ) => void;
  readonly background?: boolean;
}
```

### `RouteQueryDefinition`

`interface` · `src/loader.ts`

```ts
interface RouteQueryDefinition<TData> {
  readonly artifact: Artifact<"query", TData>;
  readonly variables: (route: RouteLocation) => Variables;
  readonly policy: CachePolicy | undefined;
  readonly enabled: ((route: RouteLocation) => boolean) | undefined;
  readonly background: boolean;
}
```

### `RouteQueryLoader`

`type` · `src/loader.ts`

```ts
type RouteQueryLoader<TData> = QueryLoader<TData> & RouteQueryDefinition<TData>;
```

### `prefetchOnNavigate`

`function` · `src/prefetch-route.ts`

```ts
function prefetchOnNavigate(router: Router, client: Client | ClientResolverFn): () => void;
```

### `prefetchRoute`

`function` · `src/prefetch-route.ts`

```ts
function prefetchRoute(
  client: Client | ClientResolverFn,
  router: Router,
  to: RouteLocationRaw,
  options?: PrefetchRouteOptions,
): Promise<readonly QueryResult[]>;
```

### `PrefetchRouteOptions`

`interface` · `src/prefetch-route.ts`

```ts
interface PrefetchRouteOptions {
  readonly signal?: AbortSignal;
}
```

### `createRouteLoaders`

`function` · `src/loaders.ts`

```ts
function createRouteLoaders(client: Client): RouteLoaders;
```

### `routeLoadersKey`

`function` · `src/loaders.ts`

```ts
function routeLoadersKey<TMap extends object>(): InjectionKey<TMap>;
```

### `useRouteLoaders`

`function` · `src/loaders.ts`

```ts
function useRouteLoaders<TMap extends object>(key: InjectionKey<TMap>): TMap;
```

### `QueryDefinitionOptions`

`type` · `src/loaders.ts`

```ts
type QueryDefinitionOptions<A extends Artifact<"query">> = Omit<QueryLoaderOptions<A>, "client">;
```

### `RouteLoaders`

`interface` · `src/loaders.ts`

```ts
interface RouteLoaders {
  readonly client: Client;
  query<A extends Artifact<"query">>(
    options: QueryDefinitionOptions<A>,
  ): RouteQueryLoader<ArtifactData<A>>;
  prefetch<A extends Artifact<"query">>(
    artifact: A,
    variables: ArtifactInput<A>,
    options?: PrefetchOptions,
  ): Promise<QueryResult<ArtifactData<A>>>;
  prefetchFragment<F extends Artifact<"fragment">, P extends Artifact<"query">>(
    fragment: F,
    reference: FragmentReference | null | undefined,
    options: PrefetchFragmentOptions<P>,
  ): Promise<QueryResult<ArtifactData<F>>>;
}
```

### `useRouteQuery`

`function` · `src/query.ts`

```ts
function useRouteQuery<TData>(
  loader: RouteQueryLoader<TData>,
  options?: UseRouteQueryOptions,
): RouteQueryHandle<TData>;
```

### `RouteQueryHandle`

`interface` · `src/query.ts`

```ts
interface RouteQueryHandle<TData> extends Omit<QueryHandle<TData>, "errors"> {
  readonly errors: ComputedRef<readonly GraphQLResponseError[] | null>;
  readonly loaderError: ComputedRef<QueryLoaderError | null>;
}
```

### `UseRouteQueryOptions`

`interface` · `src/query.ts`

```ts
interface UseRouteQueryOptions {
  readonly fetchOnMount?: boolean;
  readonly keepPreviousData?: boolean;
  readonly enabled?: () => boolean;
}
```

### `installFlammeNavigation`

`function` · `src/navigation.ts`

```ts
function installFlammeNavigation(router: Router): ComputedRef<RouteLocation | null>;
```

### `usePendingNavigation`

`function` · `src/navigation.ts`

```ts
function usePendingNavigation(router?: Router): ComputedRef<RouteLocation | null>;
```

### `hydrateRouteErrors`

`function` · `src/error-handoff.ts`

```ts
function hydrateRouteErrors(client: Client, serialized: unknown): void;
```

### `serializeRouteErrors`

`function` · `src/error-handoff.ts`

```ts
function serializeRouteErrors(client: Client): SerializedRouteErrors | undefined;
```

### `SerializedRouteErrors`

`type` · `src/error-handoff.ts`

```ts
type SerializedRouteErrors = Readonly<Record<string, readonly GraphQLResponseError[]>>;
```

## `@flamme-graphql/router/auto`

**The entry an app imports.** Filesystem routing with automatic loaders: `createFlammeRouter`, `usePageQuery`, the route table types, and the generator's runtime contract.

### `FlammeGeneratedRoutes`

`interface` · `src/auto.ts`

```ts
interface FlammeGeneratedRoutes {}
```

### `PageData`

`type` · `src/auto.ts`

```ts
type PageData<A extends Artifact<"query">> = ArtifactData<A>;
```

### `usePageQuery`

`function` · `src/auto.ts`

```ts
function usePageQuery<A extends Artifact<"query">>(
  artifact: A,
  options?: UseRouteQueryOptions,
): RouteQueryHandle<ArtifactData<A>>;
```

### `FlammeRouterOptions`

`interface` · `src/auto.ts`

```ts
interface FlammeRouterOptions {
  readonly client?: Client;
  readonly clients?: Readonly<Record<string, Client>>;
  readonly defaultClient?: string;
  readonly history?: RouterHistory;
  readonly routes?: readonly FlammeRoute[] | undefined;
  readonly handwritten?: readonly FlammeRoute[] | undefined;
}
```

### `FlammeRouter`

`interface` · `src/auto.ts`

```ts
interface FlammeRouter {
  readonly router: Router;
  readonly pendingNavigation: ComputedRef<RouteLocation | null>;
  readonly routes: readonly FlammeRoute[];
  readonly dataLoader: () => {
    readonly router: Router;
    readonly errors: (typeof QueryLoaderError)[];
  };
}
```

### `createFlammeRouter`

`function` · `src/auto.ts`

```ts
async function createFlammeRouter(options: FlammeRouterOptions): Promise<FlammeRouter>;
```

### `setGeneratedRoutes`

`function` · `src/auto.ts`

```ts
function setGeneratedRoutes(routes: readonly FlammeRoute[]): void;
```

### `createComposedPageLoader`

`function` · `src/define.ts`

```ts
function createComposedPageLoader<A extends Artifact<"query">>(
  client: LoaderClient,
  artifact: A,
  params: readonly RouteParamSource[],
  chain: readonly string[],
  background?: boolean,
): RouteQueryLoader<ArtifactData<A>>;
```

### `createPageLoader`

`function` · `src/define.ts`

```ts
function createPageLoader<A extends Artifact<"query">>(
  client: LoaderClient,
  artifact: A,
  params: readonly RouteParamSource[],
  policy?: Parameters<typeof queryLoader<A>>[0]["policy"],
  background?: boolean,
): RouteQueryLoader<ArtifactData<A>>;
```

### `defineFlammeRoutes`

`function` · `src/define.ts`

```ts
function defineFlammeRoutes(
  routes: readonly FlammeRoute[],
  client?: Client | ClientResolverFn,
): RouteRecordRaw[];
```

### `FlammeLoaderDefinition`

`interface` · `src/define.ts`

```ts
interface FlammeLoaderDefinition {
  load(resolve: LoaderClient): RouteQueryLoader<unknown> | readonly RouteQueryLoader<unknown>[];
}
```

### `FlammeRoute`

`interface` · `src/define.ts`

```ts
interface FlammeRoute {
  readonly name: string;
  readonly path: string;
  readonly segment?: string | undefined;
  readonly component?: NonNullable<RouteRecordRaw["component"]> | undefined;
  readonly parent?: string | undefined;
  readonly params?: readonly string[] | undefined;
  readonly meta: {
    readonly flamme: "page" | "layout";
  };
  readonly redirect?: RouteRecordRaw["redirect"] | undefined;
  readonly layout?: NonNullable<RouteRecordRaw["component"]> | undefined;
  readonly loaders?: readonly FlammeLoaderDefinition[] | undefined;
  readonly composedChain?: readonly string[] | undefined;
  readonly unattachedLoaders?: readonly FlammeLoaderDefinition[] | undefined;
}
```

### `FlammeRouteMeta`

`interface` · `src/define.ts`

```ts
interface FlammeRouteMeta {
  readonly flamme: "page" | "layout";
  readonly loaders: readonly RouteQueryLoader<unknown>[];
  readonly composed?: boolean;
}
```

### `PageLoader`

`type` · `src/define.ts`

```ts
type PageLoader = RouteQueryLoader<unknown>;
```

### `composeFlammeRoutes`

`function` · `src/compose.ts`

```ts
function composeFlammeRoutes(
  generated: readonly FlammeRoute[],
  handwritten: readonly FlammeRoute[],
): readonly FlammeRoute[];
```

### `defineFlammePage`

`function` · `src/page-exports.ts`

```ts
function defineFlammePage(definition: FlammePageDefinition): FlammePage;
```

### `flammePageOf`

`function` · `src/page-exports.ts`

```ts
function flammePageOf(value: unknown): FlammePage | undefined;
```

### `pageOfRecord`

`function` · `src/page-exports.ts`

```ts
function pageOfRecord(record: PageRecord): FlammePage | undefined;
```

### `registerFlammePages`

`function` · `src/page-exports.ts`

```ts
function registerFlammePages(pages: readonly FlammePage[]): void;
```

### `FlammePage`

`interface` · `src/page-exports.ts`

```ts
interface FlammePage {
  readonly key: string;
  readonly guards: readonly RouteQueryLoader<unknown>[];
  readonly read: RouteQueryLoader<unknown> | undefined;
  readonly composed: boolean;
}
```

### `FlammePageDefinition`

`interface` · `src/page-exports.ts`

```ts
interface FlammePageDefinition {
  readonly key: string;
  readonly loaders: readonly FlammeLoaderDefinition[];
  readonly unattachedLoaders?: readonly FlammeLoaderDefinition[] | undefined;
  readonly composedChain?: readonly string[] | undefined;
}
```

### `createMemoryHistory`

`external` · `vue-router`

```ts
export { createMemoryHistory } from "vue-router";
```

### `createRouter`

`external` · `vue-router`

```ts
export { createRouter } from "vue-router";
```

### `createWebHistory`

`external` · `vue-router`

```ts
export { createWebHistory } from "vue-router";
```

Also exported from `@flamme-graphql/router`: [`DataLoaderPlugin`](/api-reference/router#dataloaderplugin), [`QueryLoaderError`](/api-reference/router#queryloadererror), [`reroute`](/api-reference/router#reroute), [`RouteQueryDefinition`](/api-reference/router#routequerydefinition), [`RouteQueryLoader`](/api-reference/router#routequeryloader), [`installFlammeNavigation`](/api-reference/router#installflammenavigation), [`usePendingNavigation`](/api-reference/router#usependingnavigation), [`prefetchOnNavigate`](/api-reference/router#prefetchonnavigate), [`prefetchRoute`](/api-reference/router#prefetchroute), [`PrefetchRouteOptions`](/api-reference/router#prefetchrouteoptions), [`RouteQueryHandle`](/api-reference/router#routequeryhandle), [`UseRouteQueryOptions`](/api-reference/router#useroutequeryoptions).

Also exported from `@flamme-graphql/router/codegen`: [`PAGE_META_KEY`](/api-reference/router#page-meta-key).

## `@flamme-graphql/router/codegen`

**Node only.** The filesystem route generator: the planner, the document composition planner, and the emitters `@flamme-graphql/vite` calls.

### `emitPlanModules`

`function` · `src/codegen.ts`

```ts
function emitPlanModules(plan: RoutePlan, composition?: RouteComposition): EmittedRoutes;
```

### `planRoutes`

`function` · `src/routes-plan.ts`

```ts
function planRoutes(input: PlanRoutesInput): RoutePlan;
```

### `resolveRoutingConfig`

`function` · `src/routes-plan.ts`

```ts
function resolveRoutingConfig(config: ResolvedConfig): ResolvedRoutingConfig;
```

### `PlannedLoader`

`interface` · `src/routes-plan.ts`

```ts
interface PlannedLoader {
  readonly document: string;
  readonly variables: readonly RouteVariable[];
  readonly params: readonly RouteParamSource[];
  readonly surface: string;
  readonly source: string;
  readonly client?: string;
}
```

### `PlannedRoute`

`interface` · `src/routes-plan.ts`

```ts
interface PlannedRoute {
  readonly name: string;
  readonly path: string;
  readonly segment: string;
  readonly parent: string | undefined;
  readonly kind: "page" | "layout";
  readonly component: string;
  readonly params: readonly RouteSegment[];
  readonly loaders: readonly PlannedLoader[];
  readonly children: readonly string[];
  readonly layout?: string | undefined;
  readonly indexRedirect: string | undefined;
}
```

### `PlanRoutesInput`

`interface` · `src/routes-plan.ts`

```ts
interface PlanRoutesInput {
  readonly config: ResolvedConfig;
  readonly projectDir: string;
  readonly runtimeDir: string;
  readonly files: Readonly<Record<string, string>>;
  readonly documents: readonly RawDocument[];
  readonly artifacts?: readonly string[];
}
```

### `ResolvedRoutingConfig`

`interface` · `src/routes-plan.ts`

```ts
interface ResolvedRoutingConfig {
  readonly pagesDir: string;
  readonly layoutsDir?: string;
  readonly documentFile: string;
  readonly layoutDocumentFile: string;
  readonly documentFiles: readonly string[];
  readonly layoutDocumentFiles: readonly string[];
  readonly documentExtensions: readonly string[];
  readonly compose: "route" | "document";
  readonly loaders: "await" | "background";
  readonly convention: "flamme" | "nuxt";
  readonly params: RouteParamOverrides;
}
```

### `RoutePlan`

`interface` · `src/routes-plan.ts`

```ts
interface RoutePlan {
  readonly routes: readonly PlannedRoute[];
  readonly roots: readonly string[];
  readonly pagesDir: string;
  readonly projectDir: string;
  readonly runtimeDir: string;
  readonly documentFile: string;
  readonly layoutDocumentFile: string;
  readonly documentFiles: readonly string[];
  readonly layoutDocumentFiles: readonly string[];
  readonly loaders: "await" | "background";
  readonly convention?: "nuxt";
  readonly warnings: readonly RouteWarning[];
}
```

### `RouteWarning`

`interface` · `src/routes-plan.ts`

```ts
interface RouteWarning {
  readonly code:
    | "FLM3007"
    | "FLM3010"
    | "FLM3016"
    | "FLM3017"
    | "FLM3019"
    | "FLM3020"
    | "FLM3021"
    | "FLM3022"
    | "FLM3023";
  readonly file: string;
  readonly message: string;
}
```

### `RECORDS_DIRECTORY`

`const` · `src/routes-module.ts`

```ts
const RECORDS_DIRECTORY = "records";
```

### `emitRoutesModule`

`function` · `src/routes-module.ts`

```ts
function emitRoutesModule(plan: RoutePlan, composition?: RouteComposition): EmittedRoutes;
```

### `PAGES_DIRECTORY`

`const` · `src/nuxt-module.ts`

```ts
const PAGES_DIRECTORY = "pages";
```

### `PAGE_META_KEY`

`const` · `src/page-key.ts`

```ts
const PAGE_META_KEY = "flammePage";
```

### `EmittedRoutes`

`interface` · `src/routes-module.ts`

```ts
interface EmittedRoutes {
  readonly code: string;
  readonly artifacts: ReadonlyMap<string, string>;
  readonly components: ReadonlyMap<string, string>;
  readonly files: ReadonlyMap<string, string>;
  readonly records: ReadonlyMap<string, RecordModule>;
}
```

### `RecordModule`

`interface` · `src/routes-module.ts`

```ts
interface RecordModule {
  readonly specifier: string;
  readonly file: string;
  readonly document: string;
  readonly exports?: readonly string[];
}
```

### `RouteImport`

`interface` · `src/routes-module.ts`

```ts
interface RouteImport {
  readonly specifier: string;
  readonly local: string;
}
```

### `planComposition`

`function` · `src/compose-documents.ts`

```ts
function planComposition(input: PlanCompositionInput): RouteComposition;
```

### `ComposedDocumentSource`

`interface` · `src/compose-documents.ts`

```ts
interface ComposedDocumentSource {
  readonly name: string;
  readonly raw: string;
  readonly relativePath: string;
  readonly absolute: string;
  readonly participants: readonly string[];
  readonly record: string;
  readonly file: string;
  readonly client?: string;
}
```

### `ComposedRecord`

`interface` · `src/compose-documents.ts`

```ts
interface ComposedRecord {
  readonly record: string;
  readonly name: string;
  readonly chain: readonly string[];
  readonly params: readonly RouteParamSource[];
  readonly client?: string;
}
```

### `PlanCompositionInput`

`interface` · `src/compose-documents.ts`

```ts
interface PlanCompositionInput {
  readonly plan: RoutePlan;
  readonly documents: readonly RawDocument[];
  readonly config: ResolvedConfig;
  readonly clients?: readonly {
    readonly name: string;
    readonly documents: readonly RawDocument[];
  }[];
}
```

### `RouteComposition`

`interface` · `src/compose-documents.ts`

```ts
interface RouteComposition {
  readonly documents: readonly ComposedDocumentSource[];
  readonly byRecord: ReadonlyMap<string, readonly ComposedRecord[]>;
  readonly warnings: readonly Diagnostic[];
  readonly errors: readonly Diagnostic[];
}
```

### `emitNuxtRoutesShim`

`function` · `src/routes-shim.ts`

```ts
function emitNuxtRoutesShim(): string;
```

### `emitRoutesShim`

`function` · `src/routes-shim.ts`

```ts
function emitRoutesShim(): string;
```

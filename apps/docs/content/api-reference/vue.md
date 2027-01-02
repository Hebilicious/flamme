---
slug: "vue"
package: "@flamme-graphql/vue"
subpaths: "@flamme-graphql/vue/devtools, @flamme-graphql/vue/document, @flamme-graphql/vue/ssr, @flamme-graphql/vue/testing, @flamme-graphql/vue/volar"
exports: 190
summary: "The app plugin and the composables, plus the runtime bindings a template needs."
---

## `@flamme-graphql/vue`

The app plugin and the composables, plus the runtime bindings a template needs.

### `FLAMME_CLIENTS_KEY`

`const` · `src/client.ts`

```ts
const FLAMME_CLIENTS_KEY: InjectionKey<ClientResolver>;
```

### `FLAMME_KEY`

`const` · `src/client.ts`

```ts
const FLAMME_KEY: InjectionKey<Client>;
```

### `FlammePlugin (@flamme-graphql/vue)`

`const` · `src/client.ts`

```ts
const FlammePlugin: {
    install(app: App, options: FlammePluginOptions): void;
};
```

### `createFlamme (@flamme-graphql/vue)`

`function` · `src/client.ts`

```ts
function createFlamme<N extends string = string>(options: FlammeOptions<N>): FlammeApp;
```

### `useClientFor`

`function` · `src/client.ts`

```ts
function useClientFor(
  artifact?: {
    readonly client?: string;
  },
  explicitClient?: Client,
): Client;
```

### `useFlamme (@flamme-graphql/vue)`

`function` · `src/client.ts`

```ts
function useFlamme(name?: string): Client;
```

### `FlammeApp`

`interface` · `src/client.ts`

```ts
interface FlammeApp {
  readonly client: Client;
  readonly clients: FlammeClients;
  readonly resolver: ClientResolver;
  readonly plugin: {
    install(app: App): void;
  };
  readonly scope: EffectScope;
  readonly local: LocalFirst | null;
  readonly locals: Readonly<Record<string, LocalFirst>>;
  readonly ready: Promise<void>;
  dispose(): void;
}
```

### `FlammeClientOptions`

`interface` · `src/client.ts`

```ts
interface FlammeClientOptions {
  readonly client?: Client;
  readonly fetch?: TransportFn;
  readonly subscribe?: SubscribeFn;
  readonly cache?: Cache;
  readonly plugins?: readonly ClientPlugin[];
  readonly cachePolicy?: CachePolicy;
  readonly keys?: Readonly<Record<string, readonly string[]>>;
  readonly defaultKeys?: readonly string[];
  readonly mergeTypes?: readonly string[] | ReadonlySet<string>;
  readonly scalars?: ScalarCodecs;
  readonly staleTime?: number | "infinite";
  readonly gc?: CacheGcConfig;
  readonly refetchOnFocus?: boolean;
  readonly refetchOnReconnect?: boolean;
  readonly fetchMissing?: boolean;
  readonly schemaHash?: string;
  readonly scope?: string;
  readonly persistedQueries?: PersistedQueryConfig;
  readonly hydrate?: SerializedCache;
  readonly local?: false | FlammeLocalInput;
}
```

### `FlammeLocalInput`

`type` · `src/client.ts`

```ts
type FlammeLocalInput = LocalFirst | LocalFirstFactory;
```

### `FlammeOptions`

`interface` · `src/client.ts`

```ts
interface FlammeOptions<N extends string = string> {
  readonly client?: Client;
  readonly createClient?: (config: ClientConfig) => Client;
  readonly fetch?: TransportFn;
  readonly subscribe?: SubscribeFn;
  readonly cache?: Cache;
  readonly plugins?: readonly ClientPlugin[];
  readonly cachePolicy?: CachePolicy;
  readonly keys?: Readonly<Record<string, readonly string[]>>;
  readonly defaultKeys?: readonly string[];
  readonly mergeTypes?: readonly string[] | ReadonlySet<string>;
  readonly scalars?: ScalarCodecs;
  readonly staleTime?: number | "infinite";
  readonly gc?: CacheGcConfig;
  readonly refetchOnFocus?: boolean;
  readonly refetchOnReconnect?: boolean;
  readonly fetchMissing?: boolean;
  readonly schemaHash?: string;
  readonly scope?: string;
  readonly persistedQueries?: PersistedQueryConfig;
  readonly hydrate?: SerializedCache;
  readonly local?: false | FlammeLocalInput;
  readonly clients?: Readonly<Record<N, FlammeClientOptions>>;
  readonly defaultClient?: string;
  readonly devtools?: boolean;
}
```

### `FlammePluginOptions (@flamme-graphql/vue)`

`interface` · `src/client.ts`

```ts
interface FlammePluginOptions {
  readonly client: Client;
  readonly devtools?: boolean;
}
```

### `LocalFirstFactory`

`type` · `src/client.ts`

```ts
type LocalFirstFactory = (clientName?: string) => LocalFirst;
```

### `bindClient`

`function` · `src/bind.ts`

```ts
function bindClient(name: string): BoundFlammeComposables;
```

### `BoundFlammeComposables`

`interface` · `src/bind.ts`

```ts
interface BoundFlammeComposables {
  readonly useQuery: typeof useQuery;
  readonly useFragment: typeof useFragment;
  readonly useFragments: typeof useFragments;
  readonly useRefetchableFragment: typeof useRefetchableFragment;
  readonly usePaginatedFragment: typeof usePaginatedFragment;
  readonly useMutation: typeof useMutation;
  readonly useSubscription: typeof useSubscription;
}
```

### `useSyncStatus`

`function` · `src/sync.ts`

```ts
function useSyncStatus(): SyncStatusHandle;
```

### `SyncStatusHandle`

`interface` · `src/sync.ts`

```ts
interface SyncStatusHandle {
  readonly status: ShallowRef<LocalStatus>;
  readonly online: ComputedRef<boolean>;
  readonly pending: ComputedRef<number>;
  readonly syncing: ComputedRef<boolean>;
  readonly lastSyncedAt: ComputedRef<number | null>;
  readonly error: ComputedRef<LocalError | null>;
  readonly awaitingCredentials: ComputedRef<boolean>;
  readonly durable: ComputedRef<boolean>;
  readonly user: ComputedRef<string | null | undefined>;
  readonly queue: ShallowRef<readonly StoredMutation[]>;
  flush(): Promise<void>;
  retry(): Promise<void>;
  resume(): Promise<void>;
  setUser(user: string | null): Promise<void>;
  discard(id: string): Promise<void>;
}
```

### `useQuery (@flamme-graphql/vue)`

`function` · `src/query.ts`

```ts
function useQuery<A extends Artifact<"query">>(
  artifact: A,
  variables?: MaybeRefOrGetter<ArtifactInput<A>>,
  options?: UseQueryOptions,
): QueryHandle<ArtifactData<A>>;
```

### `QueryHandle`

`interface` · `src/query.ts`

```ts
interface QueryHandle<TData> {
  readonly data: ShallowRef<TData | null>;
  readonly errors: ShallowRef<readonly GraphQLResponseError[] | null>;
  readonly fetching: ComputedRef<boolean>;
  readonly partial: ComputedRef<boolean>;
  readonly stale: ComputedRef<boolean>;
  readonly hasNext: ComputedRef<boolean>;
  readonly deferred: ComputedRef<DeferredState>;
  readonly source: ComputedRef<DataSource | null>;
  readonly variables: ShallowRef<Variables | null>;
  readonly pageInfo?: ComputedRef<PageInfo | null>;
  readonly connection?: ComputedRef<ConnectionSnapshot | null>;
  readonly hasNextPage?: ComputedRef<boolean>;
  readonly hasPreviousPage?: ComputedRef<boolean>;
  readonly loadingNextPage: ComputedRef<boolean>;
  readonly loadingPreviousPage?: ComputedRef<boolean>;
  loadNextPage(): Promise<void>;
  loadPreviousPage?(): Promise<void>;
  refetch(): Promise<void>;
  readonly store: DocumentStore<TData>;
  settled?(): Promise<void>;
}
```

### `UseQueryOptions`

`interface` · `src/query.ts`

```ts
interface UseQueryOptions {
  readonly client?: Client;
  readonly policy?: CachePolicy;
  readonly enabled?: MaybeRefOrGetter<boolean>;
  readonly fetchOnMount?: boolean;
  readonly keepPreviousData?: boolean;
  readonly pollInterval?: MaybeRefOrGetter<number | null | undefined>;
  readonly refetchOnFocus?: MaybeRefOrGetter<boolean | undefined>;
  readonly refetchOnReconnect?: MaybeRefOrGetter<boolean | undefined>;
  readonly persistMaxAge?: number;
  readonly context?: Readonly<Record<string, unknown>>;
  readonly headers?: Readonly<Record<string, string>>;
}
```

### `fragmentProp`

`function` · `src/fragment-prop.ts`

```ts
function fragmentProp<A extends Artifact<"fragment">>(
  artifact: A,
  options?: {
    readonly nullable?: false;
    readonly required?: true;
  },
): FragmentPropDescriptor<ArtifactKey<A>, true>;
function fragmentProp<A extends Artifact<"fragment">>(
  artifact: A,
  options: {
    readonly nullable: true;
    readonly required?: true;
  },
): FragmentPropDescriptor<ArtifactKey<A> | null, true>;
function fragmentProp<A extends Artifact<"fragment">>(
  artifact: A,
  options: {
    readonly nullable?: false;
    readonly required: false;
  },
): FragmentPropDescriptor<ArtifactKey<A> | undefined, false>;
function fragmentProp<A extends Artifact<"fragment">>(
  artifact: A,
  options: {
    readonly nullable: true;
    readonly required: false;
  },
): FragmentPropDescriptor<ArtifactKey<A> | null | undefined, false>;
```

### `FragmentPropDescriptor`

`interface` · `src/fragment-prop.ts`

```ts
interface FragmentPropDescriptor<TProp, TRequired extends boolean> {
  readonly type: PropType<TProp>;
  readonly required: TRequired;
  readonly validator: (value: unknown) => boolean;
}
```

### `FragmentPropOptions`

`interface` · `src/fragment-prop.ts`

```ts
interface FragmentPropOptions {
  readonly nullable?: boolean;
  readonly required?: boolean;
}
```

### `useFragment`

`function` · `src/fragment.ts`

```ts
function useFragment<A extends Artifact<"fragment">>(
  reference: MaybeRefOrGetter<ArtifactKey<A> | null | undefined>,
  artifact: A,
  options?: UseFragmentOptions,
): ThenableFragmentHandle<ArtifactData<A>>;
```

### `useFragments`

`function` · `src/fragment.ts`

```ts
function useFragments<A extends Artifact<"fragment">>(
  references: MaybeRefOrGetter<readonly (ArtifactKey<A> | null | undefined)[] | null | undefined>,
  artifact: A,
  options?: UseFragmentOptions,
): FragmentsHandle<ArtifactData<A>>;
```

### `FragmentHandle`

`interface` · `src/fragment-shared.ts`

```ts
interface FragmentHandle<TData> {
  readonly data: ComputedRef<TData | null>;
  readonly pending: ComputedRef<boolean>;
  readonly partial: ComputedRef<boolean>;
  readonly errors: ComputedRef<readonly GraphQLResponseError[] | null>;
  readonly deferred: ComputedRef<DeferredState>;
  readonly hasNext: ComputedRef<boolean>;
  refetch(): Promise<void>;
}
```

### `FragmentsHandle`

`interface` · `src/fragment.ts`

```ts
interface FragmentsHandle<TData> {
  readonly data: ComputedRef<readonly (TData | null)[]>;
  readonly pending: ComputedRef<boolean>;
  readonly partial: ComputedRef<boolean>;
  readonly errors: ComputedRef<readonly GraphQLResponseError[] | null>;
  refetch(): Promise<void>;
}
```

### `ThenableFragmentHandle`

`type` · `src/fragment-shared.ts`

```ts
type ThenableFragmentHandle<TData> = FragmentHandle<TData> & PromiseLike<FragmentHandle<TData>>;
```

### `UseFragmentOptions`

`interface` · `src/fragment-shared.ts`

```ts
interface UseFragmentOptions {
  readonly client?: Client;
  readonly fetchMissing?: boolean;
}
```

### `usePaginatedFragment`

`function` · `src/fragment-paginated.ts`

```ts
function usePaginatedFragment<A extends Artifact<"fragment">>(
  reference: MaybeRefOrGetter<ArtifactKey<A> | null | undefined>,
  artifact: A,
  options?: PaginatedFragmentOptions,
): PaginatedFragmentHandle<ArtifactData<A>>;
```

### `PaginatedFragmentHandle`

`interface` · `src/fragment-paginated.ts`

```ts
interface PaginatedFragmentHandle<TData> extends FragmentHandle<TData> {
  readonly pageInfo: ComputedRef<PageInfo | null>;
  readonly hasNextPage: ComputedRef<boolean>;
  readonly hasPreviousPage?: ComputedRef<boolean>;
  readonly loadingNextPage: ComputedRef<boolean>;
  readonly loadingPreviousPage?: ComputedRef<boolean>;
  loadNextPage(): Promise<void>;
  loadPreviousPage?(): Promise<void>;
}
```

### `PaginatedFragmentOptions`

`interface` · `src/fragment-paginated.ts`

```ts
interface PaginatedFragmentOptions {
  readonly client?: Client;
  readonly enabled?: MaybeRefOrGetter<boolean>;
}
```

### `useRefetchableFragment`

`function` · `src/fragment-refetchable.ts`

```ts
function useRefetchableFragment<A extends Artifact<"fragment">>(
  reference: MaybeRefOrGetter<ArtifactKey<A> | null | undefined>,
  artifact: A,
  options?: UseFragmentOptions,
): RefetchableFragmentHandle<ArtifactData<A>, RefetchFragmentVariables<A>>;
```

### `RefetchFragmentOptions`

`interface` · `src/fragment-refetchable.ts`

```ts
interface RefetchFragmentOptions {
  readonly policy?: CachePolicy;
}
```

### `RefetchFragmentVariables`

`type` · `src/fragment-refetchable.ts`

```ts
type RefetchFragmentVariables<A extends Artifact<"fragment">> = [ArtifactInput<A>] extends [never]
  ? Variables
  : Partial<ArtifactInput<A>>;
```

### `RefetchableFragmentHandle`

`interface` · `src/fragment-refetchable.ts`

```ts
interface RefetchableFragmentHandle<TData, TVariables = Variables> extends FragmentHandle<TData> {
  readonly refetching: ComputedRef<boolean>;
  readonly errors: ComputedRef<readonly GraphQLResponseError[] | null>;
  refetch(variables?: TVariables, options?: RefetchFragmentOptions): Promise<void>;
}
```

### `Deferred`

`const` · `src/deferred.ts`

```ts
const Deferred: DefineComponent;
```

### `useDeferred`

`function` · `src/deferred.ts`

```ts
function useDeferred(input: DeferredInput | null | undefined, label: string): DeferredBoundary;
```

### `DeferredBoundary`

`interface` · `src/deferred.ts`

```ts
interface DeferredBoundary {
  readonly status: ComputedRef<DeferredStatus>;
  readonly pending: ComputedRef<boolean>;
  readonly ready: ComputedRef<boolean>;
  readonly failed: ComputedRef<boolean>;
  readonly canRetry: ComputedRef<boolean>;
  readonly retry: () => Promise<void>;
}
```

### `DeferredInput`

`type` · `src/deferred.ts`

```ts
type DeferredInput = DeferredSource | (() => QueryResult | DeferredSource);
```

### `DeferredSource`

`interface` · `src/deferred.ts`

```ts
interface DeferredSource {
  readonly deferred: MaybeRefOrGetter<DeferredState>;
  readonly hasNext: MaybeRefOrGetter<boolean>;
}
```

### `useMutation (@flamme-graphql/vue)`

`function` · `src/mutation.ts`

```ts
function useMutation<A extends Artifact<"mutation">>(
  artifact: A,
  mutationOptions?: UseMutationOptions,
): MutationHandle<ArtifactData<A>, ArtifactInput<A>>;
```

### `DeepPartial`

`type` · `src/mutation.ts`

```ts
type DeepPartial<T> = T extends readonly (infer U)[]
  ? readonly DeepPartial<U>[]
  : T extends object
    ? {
        readonly [K in keyof T]?: DeepPartial<T[K]>;
      }
    : T;
```

### `MutateArgs`

`type` · `src/mutation.ts`

```ts
type MutateArgs<TData, TInput> =
  Record<string, never> extends TInput
    ? [options?: MutateOptions<TData, TInput>]
    : [options: MutateOptions<TData, TInput>];
```

### `MutateOptions`

`type` · `src/mutation.ts`

```ts
type MutateOptions<TData, TInput> = {
  readonly optimistic?: DeepPartial<TData>;
  readonly throwOnError?: boolean;
  readonly context?: Readonly<Record<string, unknown>>;
  readonly headers?: Readonly<Record<string, string>>;
} & (Record<string, never> extends TInput
  ? {
      readonly variables?: TInput;
    }
  : {
      readonly variables: TInput;
    });
```

### `MutationHandle`

`interface` · `src/mutation.ts`

```ts
interface MutationHandle<TData, TInput> {
  mutate(...args: MutateArgs<TData, TInput>): Promise<TData | null>;
  mutateOutcome(...args: MutateArgs<TData, TInput>): Promise<MutationOutcome<TData>>;
  discard(entryId: string): Promise<void>;
  readonly pending: ComputedRef<boolean>;
  readonly fetching: ComputedRef<boolean>;
  readonly errors: ShallowRef<readonly GraphQLResponseError[] | null>;
  readonly data: ShallowRef<TData | null>;
  readonly outcome: ShallowRef<MutationOutcome<TData> | null>;
}
```

### `MutationOutcome`

`type` · `src/mutation.ts`

```ts
type MutationOutcome<TData> =
  | {
      readonly status: "confirmed";
      readonly data: TData | null;
    }
  | {
      readonly status: "queued";
      readonly id: string;
    }
  | {
      readonly status: "parked";
      readonly id: string;
      readonly error: LocalError;
    }
  | {
      readonly status: "failed";
      readonly errors: readonly GraphQLResponseError[];
    };
```

### `UseMutationOptions`

`interface` · `src/mutation.ts`

```ts
interface UseMutationOptions {
  readonly client?: Client;
  readonly local?: boolean;
  readonly context?: Readonly<Record<string, unknown>>;
  readonly headers?: Readonly<Record<string, string>>;
}
```

### `useSubscription`

`function` · `src/subscription.ts`

```ts
function useSubscription<A extends Artifact<"subscription">>(
  artifact: A,
  variables?: MaybeRefOrGetter<ArtifactInput<A>>,
  options?: UseSubscriptionOptions<ArtifactData<A>>,
): SubscriptionHandle<ArtifactData<A>>;
```

### `SubscriptionHandle`

`interface` · `src/subscription.ts`

```ts
interface SubscriptionHandle<TData> {
  readonly data: ShallowRef<TData | null>;
  readonly errors: ShallowRef<readonly GraphQLResponseError[] | null>;
  readonly connected: ShallowRef<boolean>;
  start(): void;
  restart(): void;
  close(): void;
}
```

### `UseSubscriptionOptions`

`interface` · `src/subscription.ts`

```ts
interface UseSubscriptionOptions<TData = unknown> {
  readonly client?: Client;
  readonly enabled?: MaybeRefOrGetter<boolean>;
  readonly onData?: (data: TData) => void;
  readonly context?: Readonly<Record<string, unknown>>;
  readonly headers?: Readonly<Record<string, string>>;
}
```

Also exported from `@flamme-graphql/vue/ssr`: [`useAwaitedQuery`](/api-reference/vue#useawaitedquery).

Re-exported from [`@flamme-graphql/runtime`](/api-reference/runtime): [`Pending`](/api-reference/runtime#pending), [`PendingValue`](/api-reference/runtime#pendingvalue), [`createFragmentRef`](/api-reference/runtime#createfragmentref), [`isComplete`](/api-reference/runtime#iscomplete), [`isLoaded`](/api-reference/runtime#isloaded), [`isPending`](/api-reference/runtime#ispending), [`fragmentKey`](/api-reference/runtime#fragmentkey), [`isFragmentRef`](/api-reference/runtime#isfragmentref), [`Artifact`](/api-reference/runtime#artifact), [`ArtifactData`](/api-reference/runtime#artifactdata), [`ArtifactInput`](/api-reference/runtime#artifactinput), [`ArtifactKey`](/api-reference/runtime#artifactkey), [`CachePolicy`](/api-reference/runtime#cachepolicy), [`Client`](/api-reference/runtime#client), [`CompleteResultOf`](/api-reference/runtime#completeresultof), [`DataSource`](/api-reference/runtime#datasource), [`DeferredOccurrenceId`](/api-reference/runtime#deferredoccurrenceid), [`DeferredState`](/api-reference/runtime#deferredstate), [`DeferredStatus`](/api-reference/runtime#deferredstatus), [`FragmentDeferredSnapshot`](/api-reference/runtime#fragmentdeferredsnapshot), [`FragmentRef`](/api-reference/runtime#fragmentref), [`FragmentReference`](/api-reference/runtime#fragmentreference), [`GraphQLResponseError`](/api-reference/runtime#graphqlresponseerror), [`LoadedBranchOf`](/api-reference/runtime#loadedbranchof), [`LoadingType`](/api-reference/runtime#loadingtype), [`PageInfo`](/api-reference/runtime#pageinfo), [`PartialResult`](/api-reference/runtime#partialresult), [`QueryResult`](/api-reference/runtime#queryresult), [`SerializedCache`](/api-reference/runtime#serializedcache), [`Variables`](/api-reference/runtime#variables).

## `@flamme-graphql/vue/devtools`

Vue DevTools and Nuxt DevTools inspector and operations timeline plugin. Tree-shaken to 0 bytes in production builds.

### `FLAMME_DEVTOOLS_PLUGIN_ID`

`const` · `src/devtools.ts`

```ts
const FLAMME_DEVTOOLS_PLUGIN_ID = "flamme-graphql";
```

### `FLAMME_DEVTOOLS_INSPECTOR_ID`

`const` · `src/devtools.ts`

```ts
const FLAMME_DEVTOOLS_INSPECTOR_ID = "flamme-graphql";
```

### `FLAMME_DEVTOOLS_TIMELINE_ID`

`const` · `src/devtools.ts`

```ts
const FLAMME_DEVTOOLS_TIMELINE_ID = "flamme-graphql:operations";
```

### `DevtoolsLayerKind`

`type` · `src/devtools.ts`

```ts
type DevtoolsLayerKind = "Base" | "Optimistic" | "Local";
```

### `DevtoolsRecordSnapshot`

`interface` · `src/devtools.ts`

```ts
interface DevtoolsRecordSnapshot {
  readonly id: RecordId;
  readonly type: string;
  readonly key: string;
  readonly fields: Readonly<Record<string, unknown>>;
  readonly links: Readonly<Record<string, string | readonly (string | null)[] | null>>;
  readonly stale: boolean;
  readonly layers: readonly number[];
}
```

### `DevtoolsLayerSnapshot`

`interface` · `src/devtools.ts`

```ts
interface DevtoolsLayerSnapshot {
  readonly id: number;
  readonly kind: DevtoolsLayerKind;
  readonly optimistic: boolean;
  readonly mutationId?: string;
  readonly operationName?: string;
  readonly recordCount: number;
  readonly deletedRecords: readonly RecordId[];
  readonly listOperations: number;
  readonly fields: Readonly<Record<RecordId, Readonly<Record<string, unknown>>>>;
  readonly links: Readonly<
    Record<RecordId, Readonly<Record<string, string | readonly (string | null)[] | null>>>
  >;
}
```

### `DevtoolsActiveQuerySnapshot`

`interface` · `src/devtools.ts`

```ts
interface DevtoolsActiveQuerySnapshot {
  readonly key: string;
  readonly name: string;
  readonly kind: ArtifactKind;
  readonly refs: number;
  readonly fetching: boolean;
  readonly partial: boolean;
  readonly stale: boolean;
  readonly hasNext: boolean;
  readonly source: DataSource | null;
  readonly variables: Variables | null;
  readonly errorCount: number;
}
```

### `DevtoolsCacheSubscriptionSnapshot`

`interface` · `src/devtools.ts`

```ts
interface DevtoolsCacheSubscriptionSnapshot {
  readonly key: FragmentKey;
  readonly kind: "query" | "fragment";
  readonly rootType: string;
  readonly parentID: RecordId;
  readonly listeners: number;
  readonly fields: readonly string[];
}
```

### `DevtoolsLiveSubscriptionSnapshot`

`interface` · `src/devtools.ts`

```ts
interface DevtoolsLiveSubscriptionSnapshot {
  readonly id: number;
  readonly name: string;
  readonly variables: Variables;
  readonly connected: boolean;
  readonly hasData: boolean;
  readonly errorCount: number;
}
```

### `DevtoolsOperationSnapshot`

`interface` · `src/devtools.ts`

```ts
interface DevtoolsOperationSnapshot {
  readonly id: number;
  readonly correlationId?: number;
  readonly name: string;
  readonly kind: ArtifactKind;
  readonly hash: string;
  readonly policy: CachePolicy;
  readonly variables: Variables;
  readonly status: "pending" | "complete" | "error" | "aborted";
  readonly source: DataSource | null;
  readonly cause?: RequestCause;
  readonly causes?: readonly RequestCause[];
  readonly outcome?: RequestOutcomeKind;
  readonly after?: number;
  readonly startedAt: number;
  readonly endedAt: number | null;
  readonly durationMs: number | null;
  readonly errors: readonly string[];
}
```

### `DevtoolsOutboxEntrySnapshot`

`interface` · `src/devtools.ts`

```ts
interface DevtoolsOutboxEntrySnapshot {
  readonly id: string;
  readonly operationName: string;
  readonly variables: Variables;
  readonly createdAt: number;
  readonly attempts: number;
  readonly sent: boolean;
  readonly user?: string;
  readonly parked?: LocalError;
  readonly hasOptimistic: boolean;
}
```

### `DevtoolsOutboxSnapshot`

`interface` · `src/devtools.ts`

```ts
interface DevtoolsOutboxSnapshot {
  readonly status: LocalStatus;
  readonly entries: readonly DevtoolsOutboxEntrySnapshot[];
}
```

### `DevtoolsClientSnapshot`

`interface` · `src/devtools.ts`

```ts
interface DevtoolsClientSnapshot {
  readonly name: string;
  readonly epoch: number;
  readonly records: readonly DevtoolsRecordSnapshot[];
  readonly recordsByType: Readonly<Record<string, readonly DevtoolsRecordSnapshot[]>>;
  readonly layers: readonly DevtoolsLayerSnapshot[];
  readonly activeQueries: readonly DevtoolsActiveQuerySnapshot[];
  readonly activeFragments: readonly DevtoolsCacheSubscriptionSnapshot[];
  readonly liveSubscriptions: readonly DevtoolsLiveSubscriptionSnapshot[];
  readonly recentOperations: readonly DevtoolsOperationSnapshot[];
  readonly outbox: DevtoolsOutboxSnapshot | null;
}
```

### `DevtoolsSnapshot`

`interface` · `src/devtools.ts`

```ts
interface DevtoolsSnapshot {
  readonly clients: readonly DevtoolsClientSnapshot[];
}
```

### `DevtoolsClientTarget`

`interface` · `src/devtools.ts`

```ts
interface DevtoolsClientTarget {
  readonly name: string;
  readonly client: Client;
  readonly local: LocalFirst | null;
  readonly tracker?: DevtoolsTracker;
}
```

### `DevtoolsTracker`

`interface` · `src/devtools.ts`

```ts
interface DevtoolsTracker {
  readonly plugin: ClientPlugin;
  operations(): readonly DevtoolsOperationSnapshot[];
  subscribe(listener: (operation?: DevtoolsOperationSnapshot) => void): () => void;
  recordSubscription(event: SubscriptionActivityEvent): void;
  recordTrace(event: RequestTraceEvent): void;
  clear(): void;
}
```

### `DevtoolsNodeTag`

`interface` · `src/devtools.ts`

```ts
interface DevtoolsNodeTag {
  readonly label: string;
  readonly textColor: number;
  readonly backgroundColor: number;
}
```

### `DevtoolsTreeNode`

`interface` · `src/devtools.ts`

```ts
interface DevtoolsTreeNode {
  readonly id: string;
  readonly label: string;
  readonly tags?: readonly DevtoolsNodeTag[];
  readonly children?: readonly DevtoolsTreeNode[];
}
```

### `DevtoolsStateField`

`interface` · `src/devtools.ts`

```ts
interface DevtoolsStateField {
  readonly key: string;
  readonly value: unknown;
}
```

### `DevtoolsInspectorState`

`type` · `src/devtools.ts`

```ts
type DevtoolsInspectorState = Readonly<Record<string, readonly DevtoolsStateField[]>>;
```

### `DevtoolsPluginDescriptor`

`interface` · `src/devtools.ts`

```ts
interface DevtoolsPluginDescriptor {
  readonly id: string;
  readonly label: string;
  readonly packageName: string;
  readonly homepage: string;
  readonly logo: string;
  readonly app: App;
}
```

### `DevtoolsPluginApiLike`

`interface` · `src/devtools.ts`

```ts
interface DevtoolsPluginApiLike {
  addInspector(options: {
    readonly id: string;
    readonly label: string;
    readonly icon?: string;
    readonly treeFilterPlaceholder?: string;
    readonly actions?: readonly {
      readonly icon: string;
      readonly tooltip: string;
      readonly action: () => void;
    }[];
  }): void;
  addTimelineLayer?(options: {
    readonly id: string;
    readonly label: string;
    readonly color: number;
  }): void;
  addTimelineEvent?(options: {
    readonly layerId: string;
    readonly event: {
      readonly time: number;
      readonly title: string;
      readonly subtitle?: string;
      readonly logType?: "default" | "warning" | "error";
      readonly data: Readonly<Record<string, unknown>>;
    };
  }): void;
  sendInspectorTree(inspectorId: string): void;
  sendInspectorState(inspectorId: string): void;
  readonly on: {
    getInspectorTree(
      handler: (payload: {
        readonly app: unknown;
        readonly inspectorId: string;
        readonly filter: string;
        rootNodes: DevtoolsTreeNode[];
      }) => void,
    ): void;
    getInspectorState(
      handler: (payload: {
        readonly app: unknown;
        readonly inspectorId: string;
        readonly nodeId: string;
        state: DevtoolsInspectorState;
      }) => void,
    ): void;
  };
}
```

### `DevtoolsHookLike`

`interface` · `src/devtools.ts`

```ts
interface DevtoolsHookLike {
  emit(
    event: string,
    descriptor: DevtoolsPluginDescriptor,
    setupFn: (api: DevtoolsPluginApiLike) => void,
  ): void;
}
```

### `DevtoolsSetupOptions`

`interface` · `src/devtools.ts`

```ts
interface DevtoolsSetupOptions {
  readonly hook?: DevtoolsHookLike;
}
```

### `DevtoolsHandle`

`interface` · `src/devtools.ts`

```ts
interface DevtoolsHandle {
  dispose(): void;
}
```

### `createDevtoolsTracker`

`function` · `src/devtools.ts`

```ts
function createDevtoolsTracker(maxOperations?: number): DevtoolsTracker;
```

### `extractDevtoolsSnapshot`

`function` · `src/devtools.ts`

```ts
function extractDevtoolsSnapshot(targets: readonly DevtoolsClientTarget[]): DevtoolsSnapshot;
```

### `buildInspectorTree`

`function` · `src/devtools.ts`

```ts
function buildInspectorTree(
  snapshot: DevtoolsSnapshot,
  filter?: string,
): readonly DevtoolsTreeNode[];
```

### `buildInspectorState`

`function` · `src/devtools.ts`

```ts
function buildInspectorState(snapshot: DevtoolsSnapshot, nodeId: string): DevtoolsInspectorState;
```

### `setupFlammeDevtools`

`function` · `src/devtools.ts`

```ts
function setupFlammeDevtools(
  app: App,
  targets: readonly DevtoolsClientTarget[],
  options?: DevtoolsSetupOptions,
): DevtoolsHandle;
```

## `@flamme-graphql/vue/document`

Thin document-cache Vue 3 engine wired automatically into `$flamme/vue` when `cacheMode: 'document'` is set in `flamme.config.ts` (`<= 15 kB gz`, zero normalized-cache bytes).

### `FLAMME_DOCUMENT_KEY`

`const` · `src/document/client.ts`

```ts
const FLAMME_DOCUMENT_KEY: InjectionKey<DocumentClient>;
```

### `FlammePlugin (@flamme-graphql/vue/document)`

`const` · `src/document/client.ts`

```ts
const FlammePlugin: {
    install(app: App, options: DocumentPluginOptions): void;
};
```

### `createDocumentClient`

`function` · `src/document/client.ts`

```ts
function createDocumentClient(options: DocumentClientOptions): DocumentClient;
```

### `createFlamme (@flamme-graphql/vue/document)`

`function` · `src/document/client.ts`

```ts
function createFlamme(options: DocumentFlammeOptions): DocumentFlammeApp;
```

### `useFlamme (@flamme-graphql/vue/document)`

`function` · `src/document/client.ts`

```ts
function useFlamme(): DocumentClient;
```

### `DocumentClient`

`interface` · `src/document/client.ts`

```ts
interface DocumentClient {
  readonly config: {
    readonly cachePolicy: CachePolicy;
    readonly staleTime: number | "infinite";
  };
  readQuery<TData>(
    artifact: Artifact<"query", TData>,
    variables?: Variables,
    options?: DocumentRequestOptions,
  ): DocumentQueryResult<TData>;
  query<TData>(
    artifact: Artifact<"query", TData>,
    options?: DocumentClientQueryOptions,
  ): Promise<DocumentQueryResult<TData>>;
  mutate<TData>(
    artifact: Artifact<"mutation", TData>,
    options?: DocumentClientMutationOptions,
  ): Promise<DocumentQueryResult<TData>>;
  subscribe(key: string, listener: () => void): () => void;
  cacheKey(artifact: Artifact, variables?: Variables, options?: DocumentRequestOptions): string;
  invalidate(artifact?: Artifact<"query">): void;
  clearCache(): void;
  retain(handle: { dispose(): void }): () => void;
  dispose(): void;
}
```

### `DocumentClientMutationOptions`

`interface` · `src/document/client.ts`

```ts
interface DocumentClientMutationOptions extends DocumentRequestOptions {
  readonly variables?: Variables;
  readonly signal?: AbortSignal;
}
```

### `DocumentClientOptions`

`interface` · `src/document/client.ts`

```ts
interface DocumentClientOptions {
  readonly fetch: TransportFn;
  readonly cachePolicy?: CachePolicy;
  readonly staleTime?: number | "infinite";
  readonly scalars?: ScalarCodecs;
}
```

### `DocumentClientQueryOptions`

`interface` · `src/document/client.ts`

```ts
interface DocumentClientQueryOptions extends DocumentRequestOptions {
  readonly variables?: Variables;
  readonly policy?: CachePolicy;
  readonly signal?: AbortSignal;
}
```

### `DocumentFlammeApp`

`interface` · `src/document/client.ts`

```ts
interface DocumentFlammeApp {
  readonly client: DocumentClient;
  readonly plugin: {
    install(app: App): void;
  };
  readonly scope: EffectScope;
  readonly ready: Promise<void>;
  dispose(): void;
}
```

### `DocumentFlammeOptions`

`interface` · `src/document/client.ts`

```ts
interface DocumentFlammeOptions {
  readonly client?: DocumentClient;
  readonly fetch?: TransportFn;
  readonly cachePolicy?: CachePolicy;
  readonly staleTime?: number | "infinite";
  readonly scalars?: ScalarCodecs;
  readonly keys?: Readonly<Record<string, readonly string[]>>;
  readonly defaultKeys?: readonly string[];
  readonly mergeTypes?: readonly string[] | ReadonlySet<string>;
  readonly schemaHash?: string;
  readonly scope?: string;
}
```

### `DocumentPluginOptions`

`interface` · `src/document/client.ts`

```ts
interface DocumentPluginOptions {
  readonly client: DocumentClient;
}
```

### `DocumentQueryResult`

`interface` · `src/document/client.ts`

```ts
interface DocumentQueryResult<TData = unknown> {
  readonly data: TData | null;
  readonly errors: readonly GraphQLResponseError[] | null;
  readonly stale: boolean;
  readonly source: DataSource | null;
}
```

### `DocumentRequestOptions`

`interface` · `src/document/client.ts`

```ts
interface DocumentRequestOptions {
  readonly context?: Readonly<Record<string, unknown>>;
  readonly headers?: Readonly<Record<string, string>>;
}
```

### `useQuery (@flamme-graphql/vue/document)`

`function` · `src/document/query.ts`

```ts
function useQuery<A extends Artifact<"query">>(
  artifact: A,
  variables?: MaybeRefOrGetter<ArtifactInput<A>>,
  options?: DocumentUseQueryOptions,
): DocumentQueryHandle<ArtifactData<A>>;
```

### `DocumentQueryHandle`

`interface` · `src/document/query.ts`

```ts
interface DocumentQueryHandle<TData> {
  readonly data: ComputedRef<TData | null>;
  readonly errors: ComputedRef<readonly GraphQLResponseError[] | null>;
  readonly fetching: ComputedRef<boolean>;
  readonly stale: ComputedRef<boolean>;
  readonly source: ComputedRef<DataSource | null>;
  readonly variables: ShallowRef<Variables | null>;
  refetch(): Promise<void>;
  settled(): Promise<void>;
}
```

### `DocumentUseQueryOptions`

`interface` · `src/document/query.ts`

```ts
interface DocumentUseQueryOptions extends DocumentRequestOptions {
  readonly client?: DocumentClient;
  readonly policy?: CachePolicy;
  readonly enabled?: MaybeRefOrGetter<boolean>;
  readonly fetchOnMount?: boolean;
  readonly keepPreviousData?: boolean;
}
```

### `useMutation (@flamme-graphql/vue/document)`

`function` · `src/document/mutation.ts`

```ts
function useMutation<A extends Artifact<"mutation">>(
  artifact: A,
  mutationOptions?: DocumentUseMutationOptions,
): DocumentMutationHandle<ArtifactData<A>, ArtifactInput<A>>;
```

### `DocumentMutateArgs`

`type` · `src/document/mutation.ts`

```ts
type DocumentMutateArgs<TInput> =
  Record<string, never> extends TInput
    ? [options?: DocumentMutateOptions<TInput>]
    : [options: DocumentMutateOptions<TInput>];
```

### `DocumentMutateOptions`

`type` · `src/document/mutation.ts`

```ts
type DocumentMutateOptions<TInput> = DocumentRequestOptions & {
  readonly throwOnError?: boolean;
} & (Record<string, never> extends TInput
    ? {
        readonly variables?: TInput;
      }
    : {
        readonly variables: TInput;
      });
```

### `DocumentMutationHandle`

`interface` · `src/document/mutation.ts`

```ts
interface DocumentMutationHandle<TData, TInput> {
  mutate(...args: DocumentMutateArgs<TInput>): Promise<TData | null>;
  mutateOutcome(...args: DocumentMutateArgs<TInput>): Promise<DocumentMutationOutcome<TData>>;
  readonly pending: ComputedRef<boolean>;
  readonly fetching: ComputedRef<boolean>;
  readonly errors: ShallowRef<readonly GraphQLResponseError[] | null>;
  readonly data: ShallowRef<TData | null>;
  readonly outcome: ShallowRef<DocumentMutationOutcome<TData> | null>;
}
```

### `DocumentMutationOutcome`

`type` · `src/document/mutation.ts`

```ts
type DocumentMutationOutcome<TData> =
  | {
      readonly status: "confirmed";
      readonly data: TData | null;
    }
  | {
      readonly status: "failed";
      readonly errors: readonly GraphQLResponseError[];
    };
```

### `DocumentUseMutationOptions`

`interface` · `src/document/mutation.ts`

```ts
interface DocumentUseMutationOptions extends DocumentRequestOptions {
  readonly client?: DocumentClient;
}
```

Re-exported from [`@flamme-graphql/runtime`](/api-reference/runtime): [`Artifact`](/api-reference/runtime#artifact), [`ArtifactData`](/api-reference/runtime#artifactdata), [`ArtifactInput`](/api-reference/runtime#artifactinput), [`CachePolicy`](/api-reference/runtime#cachepolicy), [`DataSource`](/api-reference/runtime#datasource), [`GraphQLResponseError`](/api-reference/runtime#graphqlresponseerror), [`ScalarCodecs`](/api-reference/runtime#scalarcodecs), [`TransportFn`](/api-reference/runtime#transportfn), [`TransportRequest`](/api-reference/runtime#transportrequest), [`TransportResponse`](/api-reference/runtime#transportresponse), [`Variables`](/api-reference/runtime#variables).

## `@flamme-graphql/vue/ssr`

Streaming SSR `@defer` HTML chunk transforms, CSP nonce-aware script serialization, and post-hydration client patch buffer helpers.

### `useAwaitedQuery`

`function` · `src/ssr.ts`

```ts
async function useAwaitedQuery<A extends Artifact<"query">>(
  artifact: A,
  variables?: MaybeRefOrGetter<ArtifactInput<A>>,
  options?: UseQueryOptions,
): Promise<QueryHandle<ArtifactData<A>>>;
```

### `attachDeferredStream`

`function` · `src/ssr-stream.ts`

```ts
function attachDeferredStream(
  clients: Client | Readonly<Record<string, Client>>,
  options?: AttachDeferredStreamOptions,
): () => void;
```

### `DEFAULT_STREAM_GLOBAL_KEY`

`const` · `src/ssr-stream.ts`

```ts
const DEFAULT_STREAM_GLOBAL_KEY = "__FLAMME_STREAM__";
```

### `escapeJsonForScript`

`function` · `src/ssr-stream.ts`

```ts
function escapeJsonForScript(value: unknown): string;
```

### `iterateHtmlShell`

`function` · `src/ssr-stream.ts`

```ts
function iterateHtmlShell(
  shell: HtmlShellStream,
  signal: AbortSignal | undefined,
): AsyncIterable<string>;
```

### `mergeDeferredStreams`

`function` · `src/ssr-stream.ts`

```ts
function mergeDeferredStreams(
  streams: Readonly<Record<string, SsrDeferredStream>> | SsrDeferredStream,
  signal?: AbortSignal,
): AsyncIterable<SerializedStreamPatch>;
```

### `readDeferredBootstrap`

`function` · `src/ssr-stream.ts`

```ts
function readDeferredBootstrap(
  options?: ReadDeferredBootstrapOptions,
): SerializedSsrBootstrap | MultiClientSsrBootstrap | undefined;
```

### `renderBootstrapScript`

`function` · `src/ssr-stream.ts`

```ts
function renderBootstrapScript(
  bootstrap: SerializedSsrBootstrap | MultiClientSsrBootstrap,
  options?: StreamScriptOptions,
): string;
```

### `renderPatchScriptChunk`

`function` · `src/ssr-stream.ts`

```ts
function renderPatchScriptChunk(
  patch: SerializedStreamPatch,
  options?: StreamScriptOptions,
): string;
```

### `streamDeferredChunks`

`function` · `src/ssr-stream.ts`

```ts
async function* streamDeferredChunks(options: StreamDeferredHtmlOptions): AsyncGenerator<string>;
```

### `streamDeferredHtml`

`function` · `src/ssr-stream.ts`

```ts
function streamDeferredHtml(options: StreamDeferredHtmlOptions): ReadableStream<Uint8Array>;
```

### `AttachDeferredStreamOptions`

`interface` · `src/ssr-stream.ts`

```ts
interface AttachDeferredStreamOptions extends ReadDeferredBootstrapOptions {
  readonly hydrateOptions?: Omit<HydrateOptions, "merge">;
}
```

### `ClientDeferredStreamQueue`

`interface` · `src/ssr-stream.ts`

```ts
interface ClientDeferredStreamQueue {
  bootstrap: SerializedSsrBootstrap | MultiClientSsrBootstrap | null;
  readonly queue: SerializedStreamPatch[];
  sink: ((patch: SerializedStreamPatch) => void) | null;
  push(patch: SerializedStreamPatch): void;
}
```

### `HtmlShellStream`

`type` · `src/ssr-stream.ts`

```ts
type HtmlShellStream = ReadableStream<Uint8Array> | AsyncIterable<string | Uint8Array>;
```

### `MultiClientSsrBootstrap`

`type` · `src/ssr-stream.ts`

```ts
type MultiClientSsrBootstrap = Readonly<Record<string, SerializedSsrBootstrap>>;
```

### `ReadDeferredBootstrapOptions`

`interface` · `src/ssr-stream.ts`

```ts
interface ReadDeferredBootstrapOptions {
  readonly globalKey?: string;
  readonly target?: Record<string, unknown>;
}
```

### `StreamDeferredHtmlOptions`

`interface` · `src/ssr-stream.ts`

```ts
interface StreamDeferredHtmlOptions extends StreamScriptOptions {
  readonly shell: HtmlShellStream;
  readonly stream?: SsrDeferredStream;
  readonly streams?: Readonly<Record<string, SsrDeferredStream>>;
  readonly prefix?: string;
  readonly shellClose?: string;
  readonly suffix?: string;
  readonly signal?: AbortSignal;
  readonly onCancel?: () => void;
  readonly onFinally?: () => void;
}
```

### `StreamScriptOptions`

`interface` · `src/ssr-stream.ts`

```ts
interface StreamScriptOptions {
  readonly nonce?: string;
  readonly globalKey?: string;
}
```

## `@flamme-graphql/vue/testing`

Thin Vue component testing helpers (`mountWithFlamme`, `createFlammeTestingPlugin`) backed by `@flamme-graphql/runtime/testing`. Zero bytes in production bundles.

### `FlammeTestingPluginOptions`

`interface` · `src/testing.ts`

```ts
interface FlammeTestingPluginOptions {
  readonly client?: Client | MockClient;
  readonly clients?: Readonly<Record<string, Client | MockClient>>;
  readonly defaultClient?: string;
  readonly mock?: MockClientOptions;
  readonly devtools?: boolean;
  readonly disposeClient?: boolean;
}
```

### `FlammeTestingPlugin`

`interface` · `src/testing.ts`

```ts
interface FlammeTestingPlugin {
  readonly plugin: Plugin;
  readonly flamme: FlammeApp;
  readonly client: Client;
  readonly mock: MockClient | undefined;
  dispose(): void;
}
```

### `MountWithFlammeOptions`

`interface` · `src/testing.ts`

```ts
interface MountWithFlammeOptions<
  TProps extends Record<string, unknown> = Record<string, unknown>,
> extends FlammeTestingPluginOptions {
  readonly props?: TProps;
  readonly slots?: Readonly<Record<string, () => unknown>>;
  readonly plugins?: readonly Plugin[];
  readonly provide?: ReadonlyMap<string | symbol, unknown> | Readonly<Record<string, unknown>>;
  readonly attachTo?: HTMLElement;
  readonly attachToDocument?: boolean;
}
```

### `MountedFlamme`

`interface` · `src/testing.ts`

```ts
interface MountedFlamme {
  readonly app: App;
  readonly container: HTMLElement;
  readonly client: Client;
  readonly mock: MockClient | undefined;
  html(): string;
  text(): string;
  flush(): Promise<void>;
  waitFor(
    predicate: () => boolean,
    options?: {
      readonly turns?: number;
    },
  ): Promise<void>;
  unmount(): void;
}
```

### `createFlammeTestingPlugin`

`function` · `src/testing.ts`

```ts
function createFlammeTestingPlugin(options?: FlammeTestingPluginOptions): FlammeTestingPlugin;
```

### `mountWithFlamme`

`function` · `src/testing.ts`

```ts
function mountWithFlamme<TProps extends Record<string, unknown> = Record<string, unknown>>(
  component: Component,
  options?: MountWithFlammeOptions<TProps>,
): MountedFlamme;
```

Re-exported from [`@flamme-graphql/runtime/testing`](/api-reference/runtime): [`createMockClient`](/api-reference/runtime#createmockclient), [`mockFragment`](/api-reference/runtime#mockfragment), [`requestLog`](/api-reference/runtime#requestlog), [`MockClient`](/api-reference/runtime#mockclient), [`MockClientOptions`](/api-reference/runtime#mockclientoptions), [`MockFragmentOptions`](/api-reference/runtime#mockfragmentoptions), [`MockIncrementalPart`](/api-reference/runtime#mockincrementalpart), [`MockResetOptions`](/api-reference/runtime#mockresetoptions), [`MockResponse`](/api-reference/runtime#mockresponse), [`MockResponseHandler`](/api-reference/runtime#mockresponsehandler), [`MockSubscriptionSource`](/api-reference/runtime#mocksubscriptionsource), [`RequestLog`](/api-reference/runtime#requestlog).

## `@flamme-graphql/vue/volar`

Zero-extra-dependency Volar `version: 2.1` `VueLanguagePlugin` for `<fragment>`, `<fragment lang="graphql">`, and `<fragment lang="gql">` SFC blocks under `vue-tsc` (v2 & v3) on TypeScript 5.x/6.x.

### `VolarCodeInformation`

`interface` · `src/volar.ts`

```ts
interface VolarCodeInformation {
  readonly navigation?:
    | boolean
    | {
        readonly shouldRename?: () => boolean;
      };
  readonly semantic?: boolean;
  readonly verification?: boolean;
}
```

### `VolarCodeSegment`

`type` · `src/volar.ts`

```ts
type VolarCodeSegment = string | [string, string | undefined, number, VolarCodeInformation];
```

### `VolarCustomBlockLike`

`interface` · `src/volar.ts`

```ts
interface VolarCustomBlockLike {
  readonly name: string;
  readonly type: string;
  readonly lang: string;
  readonly content: string;
  readonly attrs?: Readonly<Record<string, string | true>>;
}
```

### `VolarSfcLike`

`interface` · `src/volar.ts`

```ts
interface VolarSfcLike {
  readonly customBlocks: readonly VolarCustomBlockLike[];
}
```

### `VolarEmbeddedFileLike`

`interface` · `src/volar.ts`

```ts
interface VolarEmbeddedFileLike {
  readonly id: string;
  content: VolarCodeSegment[];
}
```

### `VolarLanguagePluginInstance`

`interface` · `src/volar.ts`

```ts
interface VolarLanguagePluginInstance {
  readonly version: 2.1;
  readonly name: string;
  readonly order: number;
  requiredCompilerOptions: string[];
  resolveEmbeddedCode(
    fileName: string,
    sfc: VolarSfcLike,
    embeddedFile: VolarEmbeddedFileLike,
  ): void;
}
```

### `FlammeVolarPlugin`

`type` · `src/volar.ts`

```ts
type FlammeVolarPlugin = (ctx?: unknown) => VolarLanguagePluginInstance;
```

### `flammeVolarPlugin`

`const` · `src/volar.ts`

```ts
const flammeVolarPlugin: FlammeVolarPlugin;
```

### `default (@flamme-graphql/vue/volar)`

`default` · `src/volar.ts`

```ts
export default flammeVolarPlugin;
```

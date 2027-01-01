---
slug: "runtime"
package: "@flamme-graphql/runtime"
subpaths: "@flamme-graphql/runtime/core, @flamme-graphql/runtime/testing"
exports: 262
summary: "The client, document store, plugin pipeline, and normalized cache. Framework-agnostic and free of workspace dependencies."
---

## `@flamme-graphql/runtime`

The client, document store, plugin pipeline, and normalized cache. Framework-agnostic and free of workspace dependencies.

### `isLoaded`

`function` · `src/loading.ts`

```ts
function isLoaded<T>(value: T): value is LoadedBranchOf<T>;
```

### `isPending`

`function` · `src/loading.ts`

```ts
function isPending<T>(value: T): value is T & LoadingType;
```

### `Pending`

`class` · `src/loading.ts`

```ts
class Pending {
  private constructor();
}
```

### `PendingValue`

`const` · `src/loading.ts`

```ts
const PendingValue: Pending;
```

### `isComplete`

`function` · `src/complete.ts`

```ts
function isComplete<T>(data: T): data is CompleteResultOf<T>;
```

### `CompleteResultOf`

`type` · `src/complete.ts`

```ts
type CompleteResultOf<T> =
  NonNullable<T> extends PartialResult<unknown, infer TComplete>
    ? Extract<TComplete, NonNullable<T>>
    : NonNullable<T>;
```

### `PartialResult`

`type` · `src/complete.ts`

```ts
type PartialResult<TPartial, TComplete> = TPartial & {
  readonly " $complete"?: TComplete;
};
```

### `IncrementalPatch`

`interface` · `src/incremental.ts`

```ts
interface IncrementalPatch {
  readonly path: readonly (string | number)[];
  readonly data?: Readonly<Record<string, unknown>> | null;
  readonly items?: readonly unknown[] | null;
  readonly label?: string;
  readonly errors?: readonly GraphQLResponseError[];
  readonly completed?: boolean;
  readonly failed?: boolean;
  readonly unscopedError?: boolean;
  readonly terminal?: boolean;
  readonly hasNext: boolean;
}
```

### `INCREMENTAL_ACCEPT`

`const` · `src/network/accept.ts`

```ts
const INCREMENTAL_ACCEPT = "multipart/mixed; deferSpec=20220824, application/json";
```

### `isMultipart`

`function` · `src/network/accept.ts`

```ts
function isMultipart(response: Response): boolean;
```

### `readMultipartResponse`

`function` · `src/network/incremental.ts`

```ts
async function readMultipartResponse(response: Response): Promise<TransportResponse>;
```

### `createFragmentRef`

`function` · `src/mask.ts`

```ts
function createFragmentRef<A extends Artifact<"fragment">>(
  artifact: A,
  key: string | number | readonly (string | number)[],
  variables?: Variables,
): ArtifactKey<A>;
```

### `fragmentKey`

`const` · `src/mask.ts`

```ts
const fragmentKey = " $fragments";
```

### `hasFragment`

`function` · `src/mask.ts`

```ts
function hasFragment(value: unknown, name: string): boolean;
```

### `isFragmentRef`

`function` · `src/mask.ts`

```ts
function isFragmentRef(value: unknown): value is FragmentRef;
```

### `resolveRefetchArtifact`

`function` · `src/artifact.ts`

```ts
function resolveRefetchArtifact(artifact: Artifact): Promise<Artifact<"query"> | undefined>;
```

### `isClientDeferredReference`

`function` · `src/deferred-lite.ts`

```ts
function isClientDeferredReference(reference: FragmentReference): boolean;
```

### `REQUIRED_MISSING_TYPENAME`

`const` · `src/required.ts`

```ts
const REQUIRED_MISSING_TYPENAME = "@required field missing; don't match this";
```

### `ClientDisposedError`

`class` · `src/errors.ts`

```ts
class ClientDisposedError extends FlammeRuntimeError {
  readonly code: "FLM4006";
  constructor(message: string, options?: FlammeRuntimeErrorOptions);
}
```

### `GraphQLHttpError`

`class` · `src/errors.ts`

```ts
class GraphQLHttpError extends FlammeRuntimeError {
  readonly code: "FLM3003";
  readonly status: number;
  readonly body: string;
  constructor(message: string, status: number, body: string, options?: FlammeRuntimeErrorOptions);
}
```

### `FlammeRuntimeError`

`class` · `src/errors.ts`

```ts
abstract class FlammeRuntimeError extends Error {
  readonly code: `FLM${number}`;
  readonly hint?: string;
}
```

### `HttpError`

`class` · `src/errors.ts`

```ts
class HttpError extends FlammeRuntimeError {
  readonly code: "FLM3002";
  readonly status: number;
  readonly body: string;
  constructor(message: string, status: number, body: string, options?: FlammeRuntimeErrorOptions);
}
```

### `MissingFragmentSpreadError`

`class` · `src/errors.ts`

```ts
class MissingFragmentSpreadError extends FlammeRuntimeError {
  readonly code: "FLM4002";
  readonly fragment: string;
  readonly parent: RecordId;
  constructor(
    message: string,
    fragment: string,
    parent: RecordId,
    options?: FlammeRuntimeErrorOptions,
  );
}
```

### `MissingRecordError`

`class` · `src/errors.ts`

```ts
class MissingRecordError extends FlammeRuntimeError {
  readonly code: "FLM4001";
  readonly type: string;
  constructor(message: string, type: string, options?: FlammeRuntimeErrorOptions);
}
```

### `NetworkError`

`class` · `src/errors.ts`

```ts
class NetworkError extends FlammeRuntimeError {
  readonly code: "FLM3001";
  readonly cause?: unknown;
  constructor(message: string, options?: FlammeRuntimeErrorOptions);
}
```

### `SnapshotLimitExceededError`

`class` · `src/errors.ts`

```ts
class SnapshotLimitExceededError extends FlammeRuntimeError {
  readonly code: "FLM4023";
  readonly limit: SnapshotLimitKey;
  readonly actual: number;
  readonly max: number;
  constructor(
    message: string,
    limit: SnapshotLimitKey,
    actual: number,
    max: number,
    options?: FlammeRuntimeErrorOptions,
  );
}
```

### `SnapshotScopeMismatchError`

`class` · `src/errors.ts`

```ts
class SnapshotScopeMismatchError extends FlammeRuntimeError {
  readonly code: "FLM4022";
  readonly found: string | null;
  readonly expected: string;
  constructor(
    message: string,
    found: string | null,
    expected: string,
    options?: FlammeRuntimeErrorOptions,
  );
}
```

### `SnapshotVersionMismatchError`

`class` · `src/errors.ts`

```ts
class SnapshotVersionMismatchError extends FlammeRuntimeError {
  readonly code: "FLM4005";
  readonly found: number;
  readonly expected: 2;
  constructor(message: string, found: number, options?: FlammeRuntimeErrorOptions);
}
```

### `SubscriptionTransportError`

`class` · `src/errors.ts`

```ts
class SubscriptionTransportError extends FlammeRuntimeError {
  readonly code: "FLM3004";
  constructor(message: string, options?: FlammeRuntimeErrorOptions);
}
```

### `UnknownListError`

`class` · `src/errors.ts`

```ts
class UnknownListError extends FlammeRuntimeError {
  readonly code: "FLM4003";
  readonly list: string;
  constructor(message: string, list: string, options?: FlammeRuntimeErrorOptions);
}
```

### `UnknownPaginationError`

`class` · `src/errors.ts`

```ts
class UnknownPaginationError extends FlammeRuntimeError {
  readonly code: "FLM4004";
  readonly artifact: string;
  constructor(message: string, artifact: string, options?: FlammeRuntimeErrorOptions);
}
```

### `SnapshotLimitKey`

`type` · `src/errors.ts`

```ts
type SnapshotLimitKey =
  | "maxBytes"
  | "maxRecords"
  | "maxFieldsPerRecord"
  | "maxLists"
  | "maxPages"
  | "maxCollectionLength"
  | "maxStringLength"
  | "maxDepth";
```

### `Artifact`

`interface` · `src/artifact.ts`

```ts
interface Artifact<
  out K extends ArtifactKind = ArtifactKind,
  out TData = unknown,
  out TInput = unknown,
  out TKey = unknown,
> {
  readonly name: string;
  readonly kind: K;
  readonly client?: string;
  readonly hash: string;
  readonly raw: string;
  readonly rootType: string;
  readonly selection: SubscriptionSelection;
  readonly input?: InputObject;
  readonly stripVariables: readonly string[];
  readonly refetch?: RefetchSpec;
  readonly paginationArtifact?: Artifact<"query">;
  readonly refetchArtifact?: Artifact<"query">;
  readonly loadRefetchArtifact?: () => Promise<Artifact<"query">>;
  readonly refetchTarget?: RefetchTargetSpec;
  readonly clientDeferredArtifacts?: Readonly<Record<string, Artifact<"query">>>;
  readonly operations?: readonly ListOperation[];
  readonly pluginData: Readonly<Record<string, unknown>>;
  readonly policy?: CachePolicy;
  readonly partial?: boolean;
  readonly enableLoadingState?: "local" | "global";
  readonly optimisticKeys?: boolean;
  readonly deferred?: readonly DeferredSpec[];
  readonly scalars?: ScalarCodecs;
  readonly __data?: TData;
  readonly __input?: TInput;
  readonly __key?: TKey;
}
```

### `ArtifactData`

`type` · `src/artifact.ts`

```ts
type ArtifactData<A> = A extends {
  readonly __data?: infer D;
}
  ? D
  : never;
```

### `ArtifactInput`

`type` · `src/artifact.ts`

```ts
type ArtifactInput<A> = A extends {
  readonly __input?: infer I;
}
  ? I
  : never;
```

### `ArtifactKey`

`type` · `src/artifact.ts`

```ts
type ArtifactKey<A> = A extends {
  readonly __key?: infer K;
}
  ? K
  : never;
```

### `ArtifactKind`

`type` · `src/artifact.ts`

```ts
type ArtifactKind = "query" | "fragment" | "mutation" | "subscription";
```

### `CachePolicy`

`type` · `src/artifact.ts`

```ts
type CachePolicy = "CacheOrNetwork" | "NetworkOnly" | "CacheAndNetwork" | "CacheOnly";
```

### `DataSource`

`type` · `src/artifact.ts`

```ts
type DataSource = "cache" | "network" | "partial" | "optimistic";
```

### `DeferredOccurrenceId`

`interface` · `src/artifact.ts`

```ts
interface DeferredOccurrenceId {
  readonly requestId: number;
  readonly path: readonly (string | number)[];
}
```

### `DeferredSpec`

`interface` · `src/artifact.ts`

```ts
interface DeferredSpec {
  readonly label: string;
  readonly sourceLabel?: string;
  readonly ownerFragment?: string;
  readonly path: readonly string[];
  readonly kind: "fragment" | "list";
  readonly if?: GraphQLValue;
  readonly fragment?: string;
  readonly initialCount?: number;
  readonly client?: boolean;
}
```

### `DeferredState`

`type` · `src/artifact.ts`

```ts
type DeferredState = Readonly<Record<string, DeferredStatus>>;
```

### `DeferredStatus`

`type` · `src/artifact.ts`

```ts
type DeferredStatus = "pending" | "ready" | "failed";
```

### `DirectiveSpec`

`interface` · `src/artifact.ts`

```ts
interface DirectiveSpec {
  readonly name: string;
  readonly arguments: Readonly<Record<string, GraphQLValue>>;
}
```

### `FieldSpec`

`interface` · `src/artifact.ts`

```ts
interface FieldSpec {
  readonly type: string;
  readonly modifiers: string;
  readonly keyRaw: string;
  readonly selection?: SubscriptionSelection;
  readonly abstractFields?: Readonly<Record<string, SubscriptionSelection>>;
  readonly nullable?: boolean;
  readonly required?: boolean;
  readonly visible?: boolean;
  readonly abstract?: boolean;
  readonly abstractHasRequired?: boolean;
  readonly directives?: readonly DirectiveSpec[];
  readonly loading?: LoadingSpec;
  readonly list?: ListSpec;
  readonly filters?: Readonly<Record<string, GraphQLValue>>;
  readonly pagination?: PaginationSpec;
  readonly updates?: readonly ("append" | "prepend")[];
  readonly operations?: readonly ListOperation[];
  readonly optimisticKey?: boolean;
  readonly defer?: DeferredSpec;
}
```

### `FragmentAliasSpec`

`interface` · `src/artifact.ts`

```ts
interface FragmentAliasSpec {
  readonly fragment: string;
  readonly arguments: Readonly<Record<string, GraphQLValue>>;
  readonly loading?: boolean;
  readonly directives?: readonly DirectiveSpec[];
  readonly unbound?: readonly string[];
  readonly defaults?: Readonly<Record<string, GraphQLValue>>;
  readonly fragments?: Readonly<Record<string, FragmentSpec>>;
}
```

### `FragmentKey`

`type` · `src/artifact.ts`

```ts
type FragmentKey = string;
```

### `FragmentMarker`

`type` · `src/artifact.ts`

```ts
type FragmentMarker = Readonly<Record<string, FragmentReference | undefined>>;
```

### `FragmentRef`

`type` · `src/artifact.ts`

```ts
type FragmentRef = FragmentReference;
```

### `FragmentReference`

`interface` · `src/artifact.ts`

```ts
interface FragmentReference {
  readonly parent: RecordId;
  readonly variables: Variables;
  readonly deferredOccurrence?: DeferredOccurrenceId;
}
```

### `FragmentSpec`

`interface` · `src/artifact.ts`

```ts
interface FragmentSpec {
  readonly arguments: Readonly<Record<string, GraphQLValue>>;
  readonly loading?: boolean;
  readonly when?: readonly WhenCondition[];
  readonly defer?: DeferredSpec;
  readonly directives?: readonly DirectiveSpec[];
  readonly unbound?: readonly string[];
  readonly defaults?: Readonly<Record<string, GraphQLValue>>;
}
```

### `FrameKey`

`interface` · `src/artifact.ts`

```ts
interface FrameKey {
  readonly " $loadingFrame"?: undefined;
}
```

### `GraphQLValue`

`type` · `src/artifact.ts`

```ts
type GraphQLValue =
  | {
      readonly kind: "Variable";
      readonly name: string;
    }
  | {
      readonly kind: "IntValue" | "FloatValue";
      readonly value: string;
    }
  | {
      readonly kind: "StringValue" | "EnumValue";
      readonly value: string;
    }
  | {
      readonly kind: "BooleanValue";
      readonly value: boolean;
    }
  | {
      readonly kind: "NullValue";
    }
  | {
      readonly kind: "ListValue";
      readonly values: readonly GraphQLValue[];
    }
  | {
      readonly kind: "ObjectValue";
      readonly fields: Readonly<Record<string, GraphQLValue>>;
    };
```

### `Incremental`

`type` · `src/artifact.ts`

```ts
type Incremental<T> =
  | T
  | {
      [P in keyof T]?: P extends " $fragments" | "__typename" ? T[P] : never;
    };
```

### `InputObject`

`interface` · `src/artifact.ts`

```ts
interface InputObject {
  readonly fields: Readonly<Record<string, string>>;
  readonly types: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly defaults: Readonly<Record<string, unknown>>;
  readonly runtimeScalars: Readonly<Record<string, string>>;
  readonly derived?: Readonly<Record<string, string>>;
}
```

### `ListInsertMode`

`type` · `src/artifact.ts`

```ts
type ListInsertMode = "boundary" | "visible";
```

### `ListOperation`

`interface` · `src/artifact.ts`

```ts
interface ListOperation {
  readonly action: "insert" | "remove" | "delete" | "toggle" | "modify" | "upsert";
  readonly list: string;
  readonly position?: "first" | "last";
  readonly target?: "all" | "single";
  readonly path?: readonly string[];
  readonly when?: ListWhen;
  readonly listID?: GraphQLValue;
  readonly insert?: ListInsertMode;
}
```

### `ListSpec`

`interface` · `src/artifact.ts`

```ts
interface ListSpec {
  readonly name: string;
  readonly connection: boolean;
  readonly type: string;
  readonly includeListID?: boolean;
  readonly insert?: ListInsertMode;
}
```

### `ListWhen`

`interface` · `src/artifact.ts`

```ts
interface ListWhen {
  readonly must?: Readonly<Record<string, GraphQLValue>>;
  readonly mustNot?: Readonly<Record<string, GraphQLValue>>;
}
```

### `LoadingSpec`

`interface` · `src/artifact.ts`

```ts
interface LoadingSpec {
  readonly kind: "value" | "continue";
  readonly list?: {
    readonly depth: number;
    readonly count: number;
  };
}
```

### `PaginationSpec`

`interface` · `src/artifact.ts`

```ts
interface PaginationSpec {
  readonly path: readonly string[];
  readonly method: "cursor" | "offset";
  readonly mode: "SinglePage" | "Infinite";
  readonly pageSize: number;
  readonly embedded: boolean;
  readonly targetType: string;
  readonly paginated: boolean;
  readonly direction: "forward" | "backward" | "both";
  readonly supportsForward: boolean;
  readonly supportsBackward: boolean;
  readonly cursorType?: string;
}
```

### `RecordId`

`type` · `src/artifact.ts`

```ts
type RecordId = string;
```

### `RefetchSpec`

`interface` · `src/artifact.ts`

```ts
interface RefetchSpec {
  readonly path: readonly string[];
  readonly method: "cursor" | "offset";
  readonly mode: "SinglePage" | "Infinite";
  readonly pageSize: number;
  readonly embedded: boolean;
  readonly targetType: string;
  readonly paginated: boolean;
  readonly direction: "forward" | "backward" | "both";
}
```

### `RefetchTargetSpec`

`interface` · `src/artifact.ts`

```ts
interface RefetchTargetSpec {
  readonly field: string;
  readonly keyField: string;
  readonly argName: string;
  readonly argType: string;
  readonly targetType: string;
  readonly inlineFragment: boolean;
  readonly batchField?: string;
  readonly batchArg?: string;
  readonly batchArgType?: string;
}
```

### `SubscriptionSelection`

`interface` · `src/artifact.ts`

```ts
interface SubscriptionSelection {
  readonly scalarKeys?: readonly string[];
  readonly fields?: Readonly<Record<string, FieldSpec>>;
  readonly fragments?: Readonly<Record<string, FragmentSpec>>;
  readonly abstractFields?: Readonly<Record<string, SubscriptionSelection>>;
  readonly fragmentAliases?: Readonly<Record<string, FragmentAliasSpec>>;
}
```

### `Variables`

`type` · `src/artifact.ts`

```ts
type Variables = Readonly<Record<string, unknown>>;
```

### `WhenCondition`

`interface` · `src/artifact.ts`

```ts
interface WhenCondition {
  readonly variable: string;
  readonly polarity: boolean;
}
```

### `LoadedBranchOf`

`type` · `src/loading.ts`

```ts
type LoadedBranchOf<T> = Exclude<
  T,
  {
    readonly " $loadingFrame": true;
  }
>;
```

### `LoadingType`

`type` · `src/loading.ts`

```ts
type LoadingType = Pending;
```

### `Client`

`class` · `src/client-full.ts`

```ts
class Client {
  constructor(config: ClientConfig);
  readonly cache: Cache;
  readonly config: ResolvedClientConfig;
  get epoch(): number;
  observe<TData>(options: ObserveOptions<TData>): DocumentStore<TData>;
  query<TData, TInput = unknown>(
    artifact: Artifact<"query", TData, TInput>,
    ...args: OptionalArtifactInput<TInput> extends true
      ? [options?: QueryOptions<ResolvedArtifactInput<TInput>>]
      : [options: TypedQueryOptions<TInput>]
  ): Promise<QueryResult<TData>>;
  query<TData, TInput extends Variables>(
    artifact: Artifact<"query", TData, TInput>,
    options: Omit<QueryOptions<TInput>, "variables"> & {
      readonly variables: TInput;
    },
  ): Promise<QueryResult<TData>>;
  mutate<TData, TInput = unknown>(
    artifact: Artifact<"mutation", TData, TInput>,
    ...args: OptionalArtifactInput<TInput> extends true
      ? [
          options?: Omit<MutationOptions<ResolvedArtifactInput<TInput>>, "variables"> & {
            readonly variables?: ResolvedArtifactInput<TInput>;
          },
        ]
      : [options: MutationOptions<ResolvedArtifactInput<TInput>>]
  ): Promise<QueryResult<TData>>;
  mutate<TData, TInput extends Variables>(
    artifact: Artifact<"mutation", TData, TInput>,
    options: MutationOptions<TInput>,
  ): Promise<QueryResult<TData>>;
  subscribe: {
    <TData, TInput = unknown>(
      artifact: Artifact<"subscription", TData, TInput>,
      options: TypedQueryOptions<TInput>,
      handlers: SubscriptionHandlers<TData>,
    ): () => void;
    <TData, TInput extends Variables>(
      artifact: Artifact<"subscription", TData, TInput>,
      options: Omit<QueryOptions<TInput>, "variables"> & {
        readonly variables: TInput;
      },
      handlers: SubscriptionHandlers<TData>,
    ): () => void;
    <TData, TInput = unknown>(
      artifact: Artifact<"subscription", TData, TInput>,
      ...args: OptionalArtifactInput<TInput> extends true
        ? [options?: QueryOptions<ResolvedArtifactInput<TInput>>]
        : [options: TypedQueryOptions<TInput>]
    ): () => void;
    <TData, TInput extends Variables>(
      artifact: Artifact<"subscription", TData, TInput>,
      options: Omit<QueryOptions<TInput>, "variables"> & {
        readonly variables: TInput;
      },
    ): () => void;
  };
  readFragment<TData, TKey>(
    artifact: Artifact<"fragment", TData, unknown, TKey>,
    reference: FragmentReference | TKey | null | undefined,
  ): QueryResult<TData>;
  writeFragment<TData, TKey>(
    artifact: Artifact<"fragment", TData, unknown, TKey>,
    reference: FragmentReference | TKey | RecordId | null | undefined,
    data: Partial<TData> | Readonly<Record<string, unknown>>,
  ): void;
  subscribeFragment<TData, TKey>(
    artifact: Artifact<"fragment", TData, unknown, TKey>,
    reference: FragmentReference | TKey | null | undefined,
    listener: (result: QueryResult<TData>) => void,
  ): () => void;
  fragmentStatus(
    fragmentName: string,
    reference: FragmentReference | null | undefined,
  ): FragmentStatus;
  subscribeFragmentStatus(
    fragmentName: string,
    reference: FragmentReference,
    listener: (status: FragmentStatus) => void,
  ): () => void;
  fragmentDeferredState(
    artifact: Artifact<"fragment">,
    reference: FragmentReference | null | undefined,
  ): FragmentDeferredSnapshot;
  subscribeFragmentDeferred(
    artifact: Artifact<"fragment">,
    reference: FragmentReference,
    listener: (snapshot: FragmentDeferredSnapshot) => void,
  ): () => void;
  fetchFragmentDeferred(
    artifact: Artifact<"fragment">,
    reference: FragmentReference,
  ): Promise<void>;
  canRetryFragmentDeferred(
    artifact: Artifact<"fragment">,
    reference: FragmentReference | null | undefined,
    label: string,
  ): boolean;
  retryFragmentDeferred(
    artifact: Artifact<"fragment">,
    reference: FragmentReference,
    label: string,
    options?: {
      readonly signal?: AbortSignal;
    },
  ): Promise<void>;
  canRetryQueryDeferred(artifact: Artifact<"query">, variables: Variables, label: string): boolean;
  retryQueryDeferred<TData>(
    store: DocumentStore<TData>,
    artifact: Artifact<"query", TData>,
    variables: Variables,
    label: string,
    options?: {
      readonly signal?: AbortSignal;
    },
  ): Promise<void>;
  serializePendingDeferred(): readonly SerializedDeferredOccurrence[];
  hydratePendingDeferred(entries: readonly SerializedDeferredOccurrence[] | undefined): void;
  createSsrStream(options?: SsrStreamOptions): SsrDeferredStream;
  applyStreamPatch(patch: SerializedStreamPatch, options?: Omit<HydrateOptions, "merge">): void;
  readQuery<TData>(artifact: Artifact<"query", TData>, variables: Variables): QueryResult<TData>;
  readConnection<TData>(
    artifact: Artifact<"query", TData>,
    variables: Variables,
  ): ConnectionSnapshot;
  fetchNextPage(artifact: Artifact, variables: Variables): Promise<void>;
  fetchPreviousPage(artifact: Artifact, variables: Variables): Promise<void>;
  fetchFragmentPage(
    companion: Artifact,
    reference: FragmentReference,
    direction: "forward" | "backward",
    pageVariables: Variables,
  ): Promise<void>;
  fetchMissingFields<TKey = unknown>(
    artifact: Artifact<ArtifactKind, unknown, unknown, TKey>,
    reference: FragmentReference | TKey,
    options?: {
      readonly signal?: AbortSignal;
      readonly force?: boolean;
      readonly cause?: RequestCause;
    },
  ): Promise<readonly GraphQLResponseError[]>;
  refetchFragment(
    companion: Artifact<"query">,
    reference: FragmentReference,
    variables?: Variables,
    options?: {
      readonly policy?: CachePolicy;
      readonly signal?: AbortSignal;
    },
  ): Promise<QueryResult>;
  serialize(): SerializedCache;
  serializeChanges(): SerializedChanges;
  hasSerializedChanges(): boolean;
  hydrate(snapshot: SerializedCache, options?: HydrateOptions): void;
  hydrateMissing(snapshot: SerializedCache, options?: Omit<HydrateOptions, "merge">): void;
  flushNow(): void;
  retain(disposable: { dispose(): void }): void;
  dispose(): void;
}
```

### `createClient (@flamme-graphql/runtime)`

`function` · `src/client-full.ts`

```ts
function createClient(config: ClientConfig): Client;
```

### `attachObserverPlugin`

`function` · `src/client.ts`

```ts
function attachObserverPlugin(client: CoreClient, plugin: ClientPlugin): () => void;
```

### `createClientResolver`

`function` · `src/client.ts`

```ts
function createClientResolver<N extends string>(
  clients: FlammeClients<N>,
  defaultName?: string,
  single?: CoreClient,
): ClientResolver;
```

### `createModularClient`

`function` · `src/client.ts`

```ts
function createModularClient(config: ClientConfig): CoreClient;
```

### `isClientDisposed`

`function` · `src/client.ts`

```ts
function isClientDisposed(client: CoreClient): boolean;
```

### `pluginsFor`

`function` · `src/client.ts`

```ts
function pluginsFor(client: CoreClient, kind: ArtifactKind): readonly ClientPlugin[];
```

### `CacheCapabilities`

`interface` · `src/capabilities.ts`

```ts
interface CacheCapabilities {
  readonly snapshot?: SnapshotCapability | false | null;
  readonly loading?: LoadingCapability | false | null;
  readonly defer?: DeferReadCapability | false | null;
  readonly required?: RequiredReadCapability | false | null;
  readonly lists?: ListsCapability | false | null;
  readonly pages?: PagesCapability | false | null;
  readonly optimistic?: OptimisticCapability | false | null;
  readonly scalars?: ScalarsCapability | false | null;
  readonly embeddedMerge?: EmbeddedMergeCapability | false | null;
}
```

### `ClientDeferCapability`

`interface` · `src/capabilities.ts`

```ts
interface ClientDeferCapability {
  readonly trackerIfActive: (client: Client) => DeferredOccurrenceTracker | null;
  readonly subscribeStreamed: (client: Client, listener: () => void) => () => void;
  readonly initialState: (
    artifact: Artifact,
    variables: Variables,
    hasNext: boolean,
  ) => QueryResult["deferred"];
  readonly cacheInitialState: (
    client: Client,
    artifact: Artifact,
    variables: Variables,
  ) => QueryResult["deferred"];
  readonly activeClientSpecs: (artifact: Artifact) => readonly DeferredSpec[];
  readonly fragmentDeferredState: (
    client: Client,
    artifact: Artifact<"fragment">,
    reference: FragmentReference | null | undefined,
  ) => FragmentDeferredSnapshot;
  readonly subscribeFragmentDeferred: (
    client: Client,
    artifact: Artifact<"fragment">,
    reference: FragmentReference,
    listener: (snapshot: FragmentDeferredSnapshot) => void,
  ) => () => void;
  readonly fetchFragmentDeferred: (
    client: Client,
    artifact: Artifact<"fragment">,
    reference: FragmentReference,
  ) => Promise<void>;
  readonly canRetryFragmentDeferred: (
    client: Client,
    artifact: Artifact<"fragment">,
    reference: FragmentReference | null | undefined,
    label: string,
  ) => boolean;
  readonly retryFragmentDeferred: (
    client: Client,
    artifact: Artifact<"fragment">,
    reference: FragmentReference,
    label: string,
    options?: {
      readonly signal?: AbortSignal;
    },
  ) => Promise<void>;
  readonly canRetryQueryDeferred: (
    client: Client,
    artifact: Artifact<"query">,
    variables: Variables,
    label: string,
  ) => boolean;
  readonly retryQueryDeferred: <TData>(
    client: Client,
    store: DocumentStore<TData>,
    artifact: Artifact<"query", TData>,
    variables: Variables,
    label: string,
    options?: {
      readonly signal?: AbortSignal;
    },
  ) => Promise<void>;
  readonly serializePendingDeferred: (client: Client) => readonly SerializedDeferredOccurrence[];
  readonly hydratePendingDeferred: (
    client: Client,
    entries: readonly SerializedDeferredOccurrence[] | undefined,
  ) => void;
  readonly createSsrStream: (client: Client, options?: SsrStreamOptions) => SsrDeferredStream;
  readonly applyStreamPatch: (
    client: Client,
    patch: SerializedStreamPatch,
    options?: Omit<HydrateOptions, "merge">,
  ) => void;
  readonly runIncremental: (params: {
    readonly ctx: RequestContext;
    readonly response: TransportResponse;
    readonly clientDeferred: readonly DeferredSpec[];
    readonly queryKey: string;
    readonly effectiveErrors: readonly GraphQLResponseError[] | null;
    readonly commitInitial: (deferredRequestId: number | undefined) => void;
    readonly finishFragment: (outcome: {
      readonly aborted: boolean;
      readonly errors: readonly GraphQLResponseError[] | null;
      readonly hasData: boolean;
    }) => void;
  }) => Promise<void>;
  readonly clear: (client: Client) => void;
  readonly dispose: (client: Client) => void;
}
```

### `ClientPagesCapability`

`interface` · `src/capabilities.ts`

```ts
interface ClientPagesCapability {
  readonly readConnection: <TData>(
    client: Client,
    artifact: Artifact<"query", TData>,
    variables: Variables,
  ) => ConnectionSnapshot;
  readonly fetchPage: (
    client: Client,
    artifact: Artifact,
    variables: Variables,
    direction: "forward" | "backward",
  ) => Promise<void>;
  readonly fetchFragmentPage: (
    client: Client,
    companion: Artifact,
    reference: FragmentReference,
    direction: "forward" | "backward",
    pageVariables: Variables,
  ) => Promise<void>;
}
```

### `ClientRefetchCapability`

`interface` · `src/capabilities.ts`

```ts
interface ClientRefetchCapability {
  readonly fetchMissingFields: <TKey = unknown>(
    client: Client,
    artifact: Artifact<ArtifactKind, unknown, unknown, TKey>,
    reference: FragmentReference | TKey,
    options?: {
      readonly signal?: AbortSignal;
      readonly force?: boolean;
      readonly cause?: RequestCause;
    },
  ) => Promise<readonly GraphQLResponseError[]>;
  readonly refetchFragment: (
    client: Client,
    companion: Artifact<"query">,
    reference: FragmentReference,
    variables?: Variables,
    options?: {
      readonly policy?: CachePolicy;
      readonly signal?: AbortSignal;
    },
  ) => Promise<QueryResult>;
  readonly reset: (client: Client) => void;
  readonly dispose: (client: Client) => void;
}
```

### `ClientSubscriptionsCapability`

`interface` · `src/capabilities.ts`

```ts
interface ClientSubscriptionsCapability {
  readonly plugin: () => ClientPlugin;
}
```

### `DeferReadCapability`

`interface` · `src/capabilities.ts`

```ts
interface DeferReadCapability {
  readonly isDeferActive: (spec: DeferredSpec, variables: Variables) => boolean;
  readonly markClientDeferred: (reference: FragmentReference) => FragmentReference;
  readonly isClientDeferred: (reference: FragmentReference) => boolean;
  readonly sameOccurrence: (
    left: FragmentReference["deferredOccurrence"],
    right: FragmentReference["deferredOccurrence"],
  ) => boolean;
}
```

### `EmbeddedMergeCapability`

`interface` · `src/capabilities.ts`

```ts
interface EmbeddedMergeCapability {
  readonly mergeSingle: (
    helpers: EmbeddedMergeHelpers,
    selection: SubscriptionSelection,
    before: ResolvedField,
    incoming: Readonly<Record<string, unknown>>,
    type: string,
    recordId: RecordId,
    fieldKey: string,
  ) => Readonly<Record<string, unknown>>;
  readonly mergeArray: (
    helpers: EmbeddedMergeHelpers,
    spec: FieldSpec,
    previous: readonly unknown[],
    incoming: readonly unknown[],
    recordId: RecordId,
    fieldKey: string,
  ) => readonly unknown[];
}
```

### `ListsCapability`

`interface` · `src/capabilities.ts`

```ts
interface ListsCapability {
  readonly mergeListLinks: MergeListLinksHook;
  readonly getManager: (host: CacheCapabilityHost) => ListManager;
  readonly getManagerIfLoaded: (host: CacheCapabilityHost) => ListManager | null;
  readonly listHandle: (host: CacheCapabilityHost, name: string) => ListHandle;
  readonly ensureLoaded: (cache: Cache, artifact?: Artifact) => Promise<void>;
  readonly artifactHasLists: (artifact: Artifact) => boolean;
  readonly applyOperations: (
    cache: Cache,
    artifact: Artifact,
    data: unknown,
    variables: Variables,
    layer: CacheLayer,
  ) => void;
  readonly listRecordId: (name: string) => RecordId;
  readonly listIdsField: string;
  readonly listNameOf: (recordId: RecordId) => string | null;
  readonly readKnownListIds: (
    context: Pick<ReadContext, "storage" | "listsIfLoaded"> & {
      readonly lists?: ListManager;
    },
    name: string,
    top?: CacheLayer,
  ) => readonly RecordId[] | null;
  readonly readListField: (
    helpers: ListsReadHelpers,
    spec: FieldSpec,
    recordId: RecordId,
    previous: unknown,
  ) => {
    readonly missing: boolean;
    readonly value: unknown;
    readonly cascaded?: boolean;
    readonly requiredNullPath?: readonly (string | number)[];
  };
  readonly readInlineListField: (
    helpers: ListsReadHelpers,
    spec: FieldSpec,
    value: unknown,
    ownerRecordId: RecordId,
    previous: unknown,
  ) => {
    readonly missing: boolean;
    readonly value: unknown;
    readonly cascaded?: boolean;
    readonly requiredNullPath?: readonly (string | number)[];
  };
  readonly listIDOf: (spec: FieldSpec, parentId: RecordId) => string | undefined;
  readonly recordConnectionList: (
    helpers: ListsWriteHelpers,
    spec: FieldSpec,
    parentId: RecordId,
    fieldKey: string,
    connectionId: RecordId,
    single: Readonly<Record<string, unknown>>,
  ) => void;
  readonly seedMembership: (
    helpers: ListsWriteHelpers,
    spec: FieldSpec,
    ids: readonly RecordId[],
    direction: "append" | "prepend" | null,
    parentId?: RecordId,
  ) => void;
  readonly reconcileOffsetPage: (
    helpers: ListsWriteHelpers,
    spec: FieldSpec,
    targetIds: readonly RecordId[],
    direction: "append" | "prepend" | null,
  ) => void;
  readonly forgetSite: (
    helpers: ListsWriteHelpers,
    name: string,
    recordId: RecordId,
    fieldKey: string,
  ) => void;
  readonly forgetEmbeddedLists: (
    helpers: ListsWriteHelpers,
    selection: SubscriptionSelection,
    ownerRecordId: RecordId,
    rootPath: string,
  ) => void;
  readonly mergeDirection: (
    helpers: ListsWriteHelpers,
    spec: FieldSpec,
  ) => "append" | "prepend" | null;
  readonly mergeScalar: (
    helpers: ListsWriteHelpers,
    spec: FieldSpec,
    before: ResolvedField,
    value: unknown,
  ) => unknown;
  readonly mergeLinkArray: (
    helpers: ListsWriteHelpers,
    spec: FieldSpec,
    before: ResolvedField,
    targets: readonly (RecordId | null)[],
  ) => (RecordId | null)[];
  readonly removeRecord: (host: CacheCapabilityHost, recordId: RecordId, layer: CacheLayer) => void;
  readonly forgetParent: (host: CacheCapabilityHost, recordId: RecordId) => void;
  readonly pinnedRecords: (host: CacheCapabilityHost, into: Set<RecordId>) => void;
  readonly serializeLists: (
    host: CacheCapabilityHost,
    base: CacheLayer,
  ) => Record<string, SerializedList>;
  readonly serializeList: (
    host: CacheCapabilityHost,
    name: string,
    base: CacheLayer,
  ) => SerializedList | null;
  readonly drainDirtyListNames: (host: CacheCapabilityHost) => readonly string[];
  readonly hasDirtyLists: (host: CacheCapabilityHost) => boolean;
  readonly restoreLists: (
    host: CacheCapabilityHost,
    mode: "replace" | "preserve",
    entries: Readonly<Record<string, SerializedList>>,
    touched?: Set<RecordId>,
  ) => void;
  readonly clear: (host: CacheCapabilityHost) => void;
}
```

### `LoadingCapability`

`interface` · `src/capabilities.ts`

```ts
interface LoadingCapability {
  readonly buildFrame: (params: {
    readonly context: ReadContext;
    readonly selection: SubscriptionSelection;
    readonly recordId: RecordId | null;
    readonly variables: Variables;
    readonly mask: boolean;
    readonly top: CacheLayer | undefined;
    readonly track: (record: RecordId, field: string) => void;
    readonly readField: LoadingFieldReader;
    readonly markPartial: () => void;
  }) => Record<string, unknown> | null;
  readonly mergeLoadingView: (stored: unknown, frame: unknown) => unknown;
  readonly isLoadingFrame: (value: unknown) => value is Record<string, unknown>;
}
```

### `OptimisticCapability`

`interface` · `src/capabilities.ts`

```ts
interface OptimisticCapability {
  readonly remapOptimistic: (
    host: CacheCapabilityHost,
    from: RecordId,
    to: RecordId,
    layer: CacheLayer,
  ) => boolean;
  readonly prepareAndStamp: (
    artifact: Artifact,
    optimistic: Readonly<Record<string, unknown>>,
    apply: (stamped: {
      readonly data: unknown;
      readonly sites: readonly OptimisticKeySite[];
    }) => void,
    waitBeforeApply?: Promise<void>,
  ) => void | Promise<void>;
  readonly remapKeys: (ctx: RequestContext, layer: CacheLayer) => void;
}
```

### `PagesCapability`

`interface` · `src/capabilities.ts`

```ts
interface PagesCapability {
  readonly ensureLoaded: (cache: Cache) => Promise<void>;
  readonly pageKey: (
    host: CacheCapabilityHost,
    artifact: Artifact,
    variables: Variables,
  ) => PageKey | null;
  readonly page: (host: CacheCapabilityHost, key: PageKey) => ConnectionSnapshot | null;
  readonly pageMode: (host: CacheCapabilityHost, key: PageKey) => "SinglePage" | "Infinite" | null;
  readonly knownPages: (host: CacheCapabilityHost, key: PageKey) => readonly ConnectionSnapshot[];
  readonly setPage: (
    host: CacheCapabilityHost,
    key: PageKey,
    page: ConnectionSnapshot,
    mode: "SinglePage" | "Infinite",
    pageVariables?: Variables,
  ) => void;
  readonly connection: (
    host: CacheCapabilityHost,
    artifact: Artifact,
    variables: Variables,
  ) => ConnectionSnapshot | null;
  readonly capturePage: (
    host: CacheCapabilityHost,
    artifact: Artifact,
    variables: Variables,
    pageVariables?: Variables,
  ) => ConnectionSnapshot | null;
  readonly adoptPage: (
    host: CacheCapabilityHost,
    artifact: Artifact,
    variables: Variables,
    options: {
      readonly direction: "forward" | "backward";
      readonly pageVariables?: Variables;
    },
  ) => boolean;
  readonly pinnedRecords: (host: CacheCapabilityHost, into: Set<RecordId>) => void;
  readonly serializePages: (
    host: CacheCapabilityHost,
    base: CacheLayer,
  ) => Record<PageKey, SerializedPage>;
  readonly drainDirtyPages: (
    host: CacheCapabilityHost,
    base: CacheLayer,
    existence: ReadonlySet<RecordId>,
  ) => Map<PageKey, SerializedPage | null>;
  readonly hasDirtyPages: (host: CacheCapabilityHost) => boolean;
  readonly restorePages: (
    host: CacheCapabilityHost,
    mode: "replace" | "preserve",
    entries: Readonly<Record<PageKey, SerializedPage>>,
  ) => void;
  readonly clear: (host: CacheCapabilityHost) => void;
}
```

### `RequiredReadCapability`

`interface` · `src/capabilities.ts`

```ts
interface RequiredReadCapability {
  readonly poison: () => Record<string, unknown>;
  readonly warnMissing: (owner: string, field: string) => void;
  readonly nullError: (path: readonly (string | number)[]) => GraphQLResponseError;
}
```

### `RuntimeCapabilities`

`interface` · `src/capabilities.ts`

```ts
interface RuntimeCapabilities extends CacheCapabilities {
  readonly clientDefer?: ClientDeferCapability | false | null;
  readonly clientPages?: ClientPagesCapability | false | null;
  readonly refetch?: ClientRefetchCapability | false | null;
  readonly subscriptions?: ClientSubscriptionsCapability | false | null;
  readonly windowRefetch?: WindowRefetchCapability | false | null;
}
```

### `ScalarsCapability`

`interface` · `src/capabilities.ts`

```ts
interface ScalarsCapability {
  readonly merge: (primary?: ScalarCodecs, fallback?: ScalarCodecs) => ScalarCodecs | undefined;
  readonly marshal: (
    value: unknown,
    type: string,
    modifiers: string,
    codecs: ScalarCodecs,
  ) => unknown;
  readonly unmarshal: (
    value: unknown,
    type: string,
    modifiers: string,
    codecs: ScalarCodecs,
    previous?: unknown,
  ) => unknown;
  readonly marshalVariable: (
    value: unknown,
    typeStr: string,
    inputTypes: Readonly<Record<string, Readonly<Record<string, string>>>>,
    codecs: ScalarCodecs,
  ) => unknown;
  readonly copyLeaf: (value: unknown, previous: unknown) => unknown;
}
```

### `SnapshotCapability`

`interface` · `src/capabilities.ts`

```ts
interface SnapshotCapability {
  readonly createStorage: (mergeListLinks?: MergeListLinksHook) => CoreStorage;
  readonly computeScope: (config: CacheConfig) => string;
  readonly serialize: (host: CacheCapabilityHost) => SerializedCache;
  readonly serializeJSON: (host: CacheCapabilityHost) => string;
  readonly hydrate: (
    host: CacheCapabilityHost,
    snapshot: SerializedCache,
    options?: HydrateOptions,
  ) => void;
  readonly hydrateJSON: (host: CacheCapabilityHost, text: string, options?: HydrateOptions) => void;
  readonly hydrateMissing: (
    host: CacheCapabilityHost,
    snapshot: SerializedCache,
    options?: Omit<HydrateOptions, "merge">,
  ) => void;
  readonly serializeChanges: (host: CacheCapabilityHost) => SerializedChanges;
  readonly hasSerializedChanges: (host: CacheCapabilityHost) => boolean;
  readonly trackSsrStreamList: (
    host: CacheCapabilityHost,
    recordId: RecordId,
    fieldKey: string,
    options?: {
      readonly browserOwned?: boolean;
    },
  ) => void;
  readonly releaseSsrStreamList: (
    host: CacheCapabilityHost,
    recordId: RecordId,
    fieldKey: string,
  ) => void;
  readonly clearSsrStreamLists: (host: CacheCapabilityHost) => void;
  readonly syncSsrStreamOwnership: (host: CacheCapabilityHost) => void;
  readonly applyStreamDelta: (
    host: CacheCapabilityHost,
    delta: SsrStreamDeltaInput,
    options?: Omit<HydrateOptions, "merge">,
  ) => void;
  readonly clear: (host: CacheCapabilityHost) => void;
}
```

### `WindowRefetchCapability`

`interface` · `src/capabilities.ts`

```ts
interface WindowRefetchCapability {
  readonly create: (options: {
    readonly client: Client;
    readonly stores: ReadonlySet<DocumentStore>;
    readonly storePolicies: WeakMap<
      DocumentStore,
      {
        readonly refetchOnFocus?: boolean;
        readonly refetchOnReconnect?: boolean;
      }
    >;
  }) => WindowRefetchCoordinator;
}
```

### `snapshotCapability`

`const` · `src/cache/snapshot.ts`

```ts
const snapshotCapability: SnapshotCapability;
```

### `loadingCapability`

`const` · `src/cache/read-loading.ts`

```ts
const loadingCapability: LoadingCapability;
```

### `deferReadCapability`

`const` · `src/cache/read-defer.ts`

```ts
const deferReadCapability: DeferReadCapability;
```

### `requiredReadCapability`

`const` · `src/cache/read-required.ts`

```ts
const requiredReadCapability: RequiredReadCapability;
```

### `listsCapability`

`const` · `src/cache/lists-capability.ts`

```ts
const listsCapability: ListsCapability;
```

### `pagesCapability`

`const` · `src/cache/page-store.ts`

```ts
const pagesCapability: PagesCapability;
```

### `optimisticCapability`

`const` · `src/cache/optimistic-capability.ts`

```ts
const optimisticCapability: OptimisticCapability;
```

### `scalarsCapability`

`const` · `src/cache/scalars-capability.ts`

```ts
const scalarsCapability: ScalarsCapability;
```

### `embeddedMergeCapability`

`const` · `src/cache/write-merge.ts`

```ts
const embeddedMergeCapability: EmbeddedMergeCapability;
```

### `clientDeferCapability`

`const` · `src/client-defer.ts`

```ts
const clientDeferCapability: ClientDeferCapability;
```

### `clientPagesCapability`

`const` · `src/client-pagination.ts`

```ts
const clientPagesCapability: ClientPagesCapability;
```

### `clientRefetchCapability`

`const` · `src/client-refetch.ts`

```ts
const clientRefetchCapability: ClientRefetchCapability;
```

### `clientSubscriptionsCapability`

`const` · `src/client-subscriptions.ts`

```ts
const clientSubscriptionsCapability: ClientSubscriptionsCapability;
```

### `windowRefetchCapability`

`const` · `src/client-window-refetch.ts`

```ts
const windowRefetchCapability: WindowRefetchCapability;
```

### `ClientConfig (@flamme-graphql/runtime)`

`interface` · `src/client.ts`

```ts
interface ClientConfig {
  readonly fetch: TransportFn;
  readonly name?: string;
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
  readonly schemaHash?: string;
  readonly scope?: string;
  readonly enabled?: boolean;
  readonly lifecycle?: <TData>(options: QueryLifecycleOptions<TData>) => QueryLifecycle<TData>;
  readonly throwOnError?: boolean;
  readonly refetchOnFocus?: boolean;
  readonly refetchOnReconnect?: boolean;
  readonly fetchMissing?: boolean;
  readonly persistedQueries?: PersistedQueryConfig;
  readonly capabilities?: RuntimeCapabilities;
}
```

### `ClientResolver`

`interface` · `src/client.ts`

```ts
interface ClientResolver {
  (name?: string): CoreClient;
  readonly clients: FlammeClients;
  readonly names: readonly string[];
  readonly default: CoreClient | undefined;
}
```

### `FlammeClients`

`type` · `src/client.ts`

```ts
type FlammeClients<N extends string = string> = Readonly<Record<N, CoreClient>>;
```

### `GraphQLResponseError`

`interface` · `src/client.ts`

```ts
interface GraphQLResponseError {
  readonly message: string;
  readonly path?: readonly (string | number)[];
  readonly locations?: readonly {
    readonly line: number;
    readonly column: number;
  }[];
  readonly extensions?: Readonly<Record<string, unknown>>;
}
```

### `MutationOptions`

`interface` · `src/client.ts`

```ts
interface MutationOptions<TInput = Variables> {
  readonly variables: TInput;
  readonly optimistic?: Readonly<Record<string, unknown>>;
  readonly signal?: AbortSignal;
  readonly context?: Readonly<Record<string, unknown>>;
  readonly headers?: Readonly<Record<string, string>>;
  readonly cause?: RequestCause;
}
```

### `ObserveOptions`

`interface` · `src/client.ts`

```ts
interface ObserveOptions<TData> {
  readonly artifact: Artifact<ArtifactKind, TData>;
  readonly variables?: Variables;
  readonly initialValue?: TData | null;
  readonly fetching?: boolean;
  readonly enabled?: boolean | (() => boolean);
  readonly policy?: CachePolicy;
  readonly reference?: FragmentReference;
  readonly refetchOnFocus?: boolean;
  readonly refetchOnReconnect?: boolean;
}
```

### `PersistedQueryConfig`

`type` · `src/client.ts`

```ts
type PersistedQueryConfig = boolean | PersistedQueryOptions;
```

### `PersistedQueryOptions`

`interface` · `src/client.ts`

```ts
interface PersistedQueryOptions {
  readonly retryOnNotFound?: boolean;
}
```

### `PersistedQuerySpec`

`interface` · `src/client.ts`

```ts
interface PersistedQuerySpec {
  readonly mode: "apq";
  readonly hash: string;
  readonly sendDocument: boolean;
  readonly retryOnNotFound: boolean;
}
```

### `QueryOptions`

`interface` · `src/client.ts`

```ts
interface QueryOptions<TInput = Variables> {
  readonly variables?: TInput;
  readonly policy?: CachePolicy;
  readonly setup?: boolean;
  readonly signal?: AbortSignal;
  readonly fetch?: TransportFn;
  readonly context?: Readonly<Record<string, unknown>>;
  readonly headers?: Readonly<Record<string, string>>;
  readonly cause?: RequestCause;
  readonly onFirstPayload?: (result: QueryResult) => void;
  readonly sendOptions?: {
    readonly silenceEcho?: boolean;
    readonly cacheParams?: {
      readonly disableSubscriptions?: boolean;
      readonly applyUpdates?: readonly ("append" | "prepend")[];
    };
    readonly optimistic?: Readonly<Record<string, unknown>>;
    readonly persistMaxAge?: number;
  };
}
```

### `ResolvedClientConfig (@flamme-graphql/runtime)`

`interface` · `src/client.ts`

```ts
interface ResolvedClientConfig extends ClientConfig {
  readonly cache: Cache;
  readonly plugins: readonly ClientPlugin[];
  readonly cachePolicy: CachePolicy;
  readonly keys: Readonly<Record<string, readonly string[]>>;
  readonly defaultKeys: readonly string[];
  readonly scalars: ScalarCodecs;
  readonly enabled: boolean;
  readonly lifecycle: <TData>(options: QueryLifecycleOptions<TData>) => QueryLifecycle<TData>;
  readonly fetchMissing: boolean;
  readonly persistedQueries?: ResolvedPersistedQueryConfig;
}
```

### `ResolvedPersistedQueryConfig`

`interface` · `src/client.ts`

```ts
interface ResolvedPersistedQueryConfig {
  readonly mode: "apq";
  readonly retryOnNotFound: boolean;
}
```

### `SubscribeFn`

`type` · `src/client.ts`

```ts
type SubscribeFn = (
  request: TransportRequest,
  handlers: {
    readonly next: (value: TransportResponse) => void;
    readonly error: (error: unknown) => void;
    readonly complete: () => void;
  },
) => () => void;
```

### `SubscriptionHandlers`

`interface` · `src/client.ts`

```ts
interface SubscriptionHandlers<TData = unknown> {
  next(result: QueryResult<TData>): void;
  payload?(result: QueryResult<TData>): void;
  open?(): void;
  close?(): void;
}
```

### `TransportFn`

`type` · `src/client.ts`

```ts
type TransportFn = (request: TransportRequest, signal: AbortSignal) => Promise<TransportResponse>;
```

### `TransportRequest`

`interface` · `src/client.ts`

```ts
interface TransportRequest {
  readonly query: string;
  readonly operationName: string;
  readonly hash: string;
  readonly variables: Readonly<Record<string, unknown>>;
  readonly artifact: Artifact;
  readonly persistedQuery?: PersistedQuerySpec;
  readonly extensions?: Readonly<Record<string, unknown>>;
  readonly context?: Readonly<Record<string, unknown>>;
  readonly headers?: Readonly<Record<string, string>>;
}
```

### `TransportResponse`

`interface` · `src/client.ts`

```ts
interface TransportResponse {
  readonly data?: Readonly<Record<string, unknown>> | null;
  readonly errors?: readonly GraphQLResponseError[] | null;
  readonly extensions?: Readonly<Record<string, unknown>> | null;
  readonly hasNext?: boolean;
  readonly patches?: AsyncIterable<IncrementalPatch>;
}
```

### `requestStateOf`

`function` · `src/pipeline.ts`

```ts
function requestStateOf<TData>(ctx: RequestContext<TData>): RequestState<TData>;
```

### `ClientPlugin`

`interface` · `src/pipeline.ts`

```ts
interface ClientPlugin {
  readonly name: string;
  start?(ctx: RequestContext): void | Promise<void>;
  beforeNetwork?(ctx: RequestContext): void | Promise<void>;
  network?(ctx: RequestContext): void | Promise<void>;
  afterNetwork?(ctx: RequestContext): void | Promise<void>;
  end?(ctx: RequestContext): void | Promise<void>;
  cleanup?(ctx: RequestContext): void;
}
```

### `PipelineStage`

`type` · `src/pipeline.ts`

```ts
type PipelineStage = "start" | "beforeNetwork" | "network" | "afterNetwork" | "end";
```

### `RequestContext`

`interface` · `src/pipeline.ts`

```ts
interface RequestContext<TData = unknown> {
  readonly client: Client;
  readonly cache: Cache;
  readonly artifact: Artifact<ArtifactKind, TData>;
  readonly variables: Variables;
  readonly policy: CachePolicy;
  readonly signal: AbortSignal;
  readonly context?: Readonly<Record<string, unknown>>;
  readonly headers?: Readonly<Record<string, string>>;
  readonly requestId: number;
  readonly correlationId?: number;
  readonly cause?: RequestCause;
  readonly causes?: readonly RequestCause[];
  readonly setup: boolean;
  readonly silenceEcho: boolean;
  readonly layer: CacheLayer | null;
  readonly result: QueryResult<TData>;
  commit(patch: Partial<QueryResult<TData>>): void;
  fetchNetwork(): Promise<TransportResponse>;
}
```

### `allocateCorrelationId`

`function` · `src/causality.ts`

```ts
function allocateCorrelationId(client: Client): number;
```

### `emitRequestTrace`

`function` · `src/causality.ts`

```ts
function emitRequestTrace(client: Client, event: RequestTraceEvent): void;
```

### `formatRequestCause`

`function` · `src/causality.ts`

```ts
function formatRequestCause(cause: RequestCause): string;
```

### `observeRequestTrace`

`function` · `src/causality.ts`

```ts
function observeRequestTrace(client: Client, listener: RequestTraceListener): () => void;
```

### `RequestCause`

`interface` · `src/causality.ts`

```ts
interface RequestCause {
  readonly reason: RequestCauseReason;
  readonly changedVariables?: readonly string[];
  readonly after?: number;
  readonly detail?: string;
}
```

### `RequestCauseReason`

`type` · `src/causality.ts`

```ts
type RequestCauseReason =
  | "mount"
  | "route-load"
  | "route-prefetch"
  | "variables"
  | "enabled"
  | "refetch"
  | "poll"
  | "focus"
  | "reconnect"
  | "page"
  | "missing-fields"
  | "client-defer"
  | "offline-replay"
  | "manual";
```

### `RequestOutcomeKind`

`type` · `src/causality.ts`

```ts
type RequestOutcomeKind = "cache-hit" | "deduped" | "network" | "aborted" | "failed";
```

### `RequestTraceEvent`

`interface` · `src/causality.ts`

```ts
interface RequestTraceEvent {
  readonly correlationId: number;
  readonly operationName: string;
  readonly kind: ArtifactKind;
  readonly hash: string;
  readonly policy: CachePolicy;
  readonly cause: RequestCause;
  readonly causes: readonly RequestCause[];
  readonly outcome: RequestOutcomeKind;
  readonly after?: number;
  readonly startedAt: number;
  readonly endedAt: number;
  readonly durationMs: number;
  readonly errors: readonly string[];
}
```

### `RequestTraceListener`

`type` · `src/causality.ts`

```ts
type RequestTraceListener = (event: RequestTraceEvent) => void;
```

### `createQueryLifecycle`

`function` · `src/lifecycle.ts`

```ts
function createQueryLifecycle<TData>(options: QueryLifecycleOptions<TData>): QueryLifecycle<TData>;
```

### `DefaultQueryLifecycle`

`interface` · `src/lifecycle.ts`

```ts
interface DefaultQueryLifecycle<TData = unknown> extends QueryLifecycle<TData> {}
```

### `QueryLifecycle`

`interface` · `src/lifecycle.ts`

```ts
interface QueryLifecycle<TData = unknown> {
  readonly result: QueryResult<TData>;
  readonly snapshot: unknown;
  subscribe(listener: (result: QueryResult<TData>) => void): () => void;
  fetch(variables: Variables, options?: QueryOptions): Promise<QueryResult<TData>>;
  invalidate(): void;
  dispose(): void;
}
```

### `QueryLifecycleOptions`

`interface` · `src/lifecycle.ts`

```ts
interface QueryLifecycleOptions<TData> {
  readonly client: Client;
  readonly artifact: Artifact<ArtifactKind, TData>;
  readonly variables?: Variables;
  readonly initialValue?: TData | null;
  readonly fetching?: boolean;
  readonly enabled?: boolean | (() => boolean);
  readonly plugins: readonly ClientPlugin[];
  readonly requests?: RequestRegistry;
  readonly reference?: FragmentReference;
  readonly onSubscriptionOpen?: () => void;
  readonly onSubscriptionClose?: () => void;
  readonly onSubscriptionPayload?: (result: QueryResult<TData>) => void;
  readonly awaitNetwork?: boolean;
}
```

### `RequestOutcome`

`interface` · `src/lifecycle.ts`

```ts
interface RequestOutcome<TData> {
  readonly result: QueryResult<TData>;
  readonly failure: unknown;
  readonly aborted: boolean;
  readonly abortReason: unknown;
}
```

### `StoreLifecycle`

`interface` · `src/lifecycle.ts`

```ts
interface StoreLifecycle<TData = unknown> extends QueryLifecycle<TData> {
  setResult(value: QueryResult<TData>): void;
  clearData?: () => void;
}
```

### `DocumentStore`

`class` · `src/store.ts`

```ts
class DocumentStore<TData = unknown> {
  constructor(options: DocumentStoreOptions<TData>);
  get state(): QueryResult<TData>;
  get snapshot(): unknown;
  subscribe(run: (value: QueryResult<TData>) => void): () => void;
  send(options?: SendOptions): Promise<QueryResult<TData>>;
  set(value: QueryResult<TData>): void;
  cleanup(): void;
  get subscriberCount(): number;
  get kind(): ArtifactKind;
  get enabled(): boolean;
  clearRetainedData(): void;
}
```

### `DocumentStoreOptions`

`interface` · `src/store.ts`

```ts
interface DocumentStoreOptions<TData> {
  readonly client: Client;
  readonly artifact: Artifact<ArtifactKind, TData>;
  readonly variables?: Variables;
  readonly initialValue?: TData | null;
  readonly fetching?: boolean;
  readonly enabled?: boolean | (() => boolean);
  readonly plugins: readonly ClientPlugin[];
  readonly lifecycle?: QueryLifecycle<TData>;
  readonly policy?: CachePolicy;
  readonly reference?: FragmentReference;
}
```

### `SendOptions`

`interface` · `src/store.ts`

```ts
interface SendOptions {
  readonly variables?: Variables;
  readonly policy?: CachePolicy;
  readonly setup?: boolean;
  readonly silenceEcho?: boolean;
  readonly cacheParams?: {
    readonly disableSubscriptions?: boolean;
    readonly applyUpdates?: readonly ("append" | "prepend")[];
  };
  readonly optimistic?: Readonly<Record<string, unknown>>;
  readonly persistMaxAge?: number;
  readonly context?: Readonly<Record<string, unknown>>;
  readonly headers?: Readonly<Record<string, string>>;
  readonly cause?: RequestCause;
}
```

### `QueryResult`

`interface` · `src/result.ts`

```ts
interface QueryResult<TData = unknown> {
  readonly data: TData | null;
  readonly errors: readonly GraphQLResponseError[] | null;
  readonly fetching: boolean;
  readonly partial: boolean;
  readonly stale: boolean;
  readonly source: DataSource | null;
  readonly variables: Variables | null;
  readonly extensions: Readonly<Record<string, unknown>> | null;
  readonly hasNext: boolean;
  readonly deferred: DeferredState;
}
```

### `stableStringify`

`function` · `src/requests.ts`

```ts
function stableStringify(value: unknown): string;
```

### `CACHE_MISS`

`const` · `src/plugins/cache.ts`

```ts
const CACHE_MISS: GraphQLResponseError;
```

### `applyOperations`

`function` · `src/plugins/mutation.ts`

```ts
function applyOperations(
  cache: Cache,
  artifact: Artifact,
  data: unknown,
  variables: Variables,
  layer: CacheLayer,
): void;
```

### `cachePlugin`

`function` · `src/plugins/cache.ts`

```ts
function cachePlugin(): ClientPlugin;
```

### `defaultPlugins`

`function` · `src/plugins/index.ts`

```ts
function defaultPlugins(
  kind: ArtifactKind,
  options?: DefaultPluginsOptions,
): readonly ClientPlugin[];
```

### `fetchPlugin`

`function` · `src/plugins/fetch.ts`

```ts
function fetchPlugin(): ClientPlugin;
```

### `fragmentPlugin`

`function` · `src/plugins/fragment.ts`

```ts
function fragmentPlugin(): ClientPlugin;
```

### `isAbortError`

`function` · `src/plugins/fetch.ts`

```ts
function isAbortError(error: unknown, signal: AbortSignal): boolean;
```

### `isCacheMiss`

`function` · `src/plugins/cache.ts`

```ts
function isCacheMiss(error: GraphQLResponseError): boolean;
```

### `kindPlugin`

`function` · `src/plugins/index.ts`

```ts
function kindPlugin(kind: ArtifactKind): ClientPlugin;
```

### `mutationPlugin`

`function` · `src/plugins/mutation.ts`

```ts
function mutationPlugin(): ClientPlugin;
```

### `queryPlugin`

`function` · `src/plugins/query.ts`

```ts
function queryPlugin(): ClientPlugin;
```

### `subscriptionPlugin`

`function` · `src/plugins/subscription.ts`

```ts
function subscriptionPlugin(): ClientPlugin;
```

### `throwOnError`

`function` · `src/plugins/throwOnError.ts`

```ts
function throwOnError(options?: ThrowOnErrorOptions): ClientPlugin;
```

### `DefaultPluginsOptions`

`interface` · `src/plugins/index.ts`

```ts
interface DefaultPluginsOptions {
  readonly userPlugins?: readonly ClientPlugin[];
  readonly throwOnError?: boolean;
}
```

### `ThrowOnErrorOptions`

`interface` · `src/plugins/throwOnError.ts`

```ts
interface ThrowOnErrorOptions {
  readonly enabled?: boolean;
}
```

### `createFetchTransport`

`function` · `src/network/transport.ts`

```ts
function createFetchTransport(options: FetchTransportOptions): TransportFn;
```

### `isPersistedQueryMiss`

`function` · `src/network/transport.ts`

```ts
function isPersistedQueryMiss(payload: unknown): boolean;
```

### `FetchHeaders`

`type` · `src/network/transport.ts`

```ts
type FetchHeaders =
  | Readonly<Record<string, string>>
  | ((
      request: TransportRequest,
      signal: AbortSignal,
    ) => Readonly<Record<string, string>> | Promise<Readonly<Record<string, string>>>);
```

### `FetchLike`

`type` · `src/network/transport.ts`

```ts
type FetchLike = (input: string, init: RequestInit) => Promise<Response>;
```

### `FetchTransportOptions`

`interface` · `src/network/transport.ts`

```ts
interface FetchTransportOptions {
  readonly url: string | ((request: TransportRequest) => string);
  readonly fetch?: FetchLike;
  readonly headers?: FetchHeaders;
  readonly onResponse?: (response: Response, request: TransportRequest) => void | Promise<void>;
  readonly credentials?: RequestCredentials;
  readonly body?: Readonly<Record<string, unknown>>;
  readonly bodyLimit?: number;
  readonly preferGetForQueries?: boolean | "apq";
}
```

### `createWebSocketTransport`

`function` · `src/network/websocket.ts`

```ts
function createWebSocketTransport(options: WebSocketTransportOptions): SubscriptionTransport;
```

### `SubscriptionTransport`

`interface` · `src/network/websocket.ts`

```ts
interface SubscriptionTransport extends SubscribeFn {
  dispose(): void;
  readonly disposed: boolean;
  readonly connected: boolean;
  readonly active: number;
}
```

### `WebSocketEventLike`

`interface` · `src/network/websocket.ts`

```ts
interface WebSocketEventLike {
  readonly data?: unknown;
  readonly code?: number;
  readonly reason?: string;
  readonly wasClean?: boolean;
  readonly error?: unknown;
}
```

### `WebSocketFactory`

`type` · `src/network/websocket.ts`

```ts
type WebSocketFactory = (url: string, protocols: readonly string[]) => WebSocketLike;
```

### `WebSocketLike`

`interface` · `src/network/websocket.ts`

```ts
interface WebSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: string, listener: (event: WebSocketEventLike) => void): void;
}
```

### `WebSocketTransportOptions`

`interface` · `src/network/websocket.ts`

```ts
interface WebSocketTransportOptions {
  readonly url: string | ((request: TransportRequest) => string);
  readonly createSocket?: WebSocketFactory;
  readonly protocols?: readonly string[];
  readonly connectionInit?:
    | Readonly<Record<string, unknown>>
    | (() => Readonly<Record<string, unknown>>);
  readonly reconnect?: boolean;
  readonly maxRetries?: number;
  readonly initialDelayMs?: number;
  readonly maxDelayMs?: number;
  readonly jitter?: boolean;
  readonly onError?: (error: unknown) => void;
}
```

### `createSseTransport`

`function` · `src/network/sse.ts`

```ts
function createSseTransport(options: SseTransportOptions): SubscriptionTransport;
```

### `SseMode`

`type` · `src/network/sse.ts`

```ts
type SseMode = "distinct" | "single";
```

### `SseTransportOptions`

`interface` · `src/network/sse.ts`

```ts
interface SseTransportOptions {
  readonly url: string | ((request: TransportRequest) => string);
  readonly fetch?: FetchLike;
  readonly mode?: SseMode;
  readonly headers?: Readonly<Record<string, string>> | (() => Readonly<Record<string, string>>);
  readonly credentials?: RequestCredentials;
  readonly body?: Readonly<Record<string, unknown>>;
  readonly reserve?: boolean;
  readonly reconnect?: boolean;
  readonly maxRetries?: number;
  readonly initialDelayMs?: number;
  readonly maxDelayMs?: number;
  readonly jitter?: boolean;
  readonly onError?: (error: unknown) => void;
}
```

### `createSubscriptionRouter`

`function` · `src/network/router.ts`

```ts
function createSubscriptionRouter(options: SubscriptionRouterOptions): SubscriptionTransport;
```

### `SubscriptionRouterOptions`

`interface` · `src/network/router.ts`

```ts
interface SubscriptionRouterOptions {
  readonly routes: Readonly<Record<string, SubscribeFn | SubscriptionTransport>>;
  readonly fallback?: SubscribeFn | SubscriptionTransport;
}
```

### `isOptimisticId`

`function` · `src/optimistic.ts`

```ts
function isOptimisticId(value: unknown): boolean;
```

### `OPTIMISTIC_ID_PREFIX`

`const` · `src/optimistic.ts`

```ts
const OPTIMISTIC_ID_PREFIX = "@@optimistic:";
```

### `OptimisticKeySite`

`interface` · `src/optimistic.ts`

```ts
interface OptimisticKeySite {
  readonly path: readonly (string | number)[];
  readonly type: string;
  readonly value: string;
}
```

### `marshalInputs`

`function` · `src/variables.ts`

```ts
function marshalInputs<TData>(
  artifact: Artifact<ArtifactKind, TData>,
  variables?: Variables,
  scalars?: ScalarCodecs,
  options?: {
    readonly keepStripped?: boolean;
  },
): Variables;
```

### `ScalarCodec`

`interface` · `src/scalars.ts`

```ts
interface ScalarCodec {
  readonly marshal?: ScalarCodecFn;
  readonly unmarshal?: ScalarCodecFn;
}
```

### `ScalarCodecFn (@flamme-graphql/runtime)`

`type` · `src/scalars.ts`

```ts
type ScalarCodecFn = {
  bivarianceHack(value: unknown): unknown;
}["bivarianceHack"];
```

### `ScalarCodecs`

`type` · `src/scalars.ts`

```ts
type ScalarCodecs = Readonly<Record<string, ScalarCodec>>;
```

### `readDocument`

`function` · `src/reader.ts`

```ts
function readDocument<TData>(
  cache: Cache,
  artifact: Artifact<ArtifactKind, TData>,
  variables: Variables,
  options?: ReadDocumentOptions,
): DocumentRead<TData>;
```

### `writeDocument`

`function` · `src/reader.ts`

```ts
function writeDocument(
  cache: Cache,
  artifact: Artifact,
  data: unknown,
  variables: Variables,
  options?: WriteDocumentOptions,
): void;
```

### `ROOT_RECORD`

`const` · `src/reader.ts`

```ts
const ROOT_RECORD: RecordId;
```

### `DocumentRead`

`interface` · `src/reader.ts`

```ts
interface DocumentRead<TData> {
  readonly data: TData | null;
  readonly partial: boolean;
  readonly fetchPartial: boolean;
  readonly stale: boolean;
  readonly hasData: boolean;
  readonly requiredNullPath?: readonly (string | number)[];
  readonly missingField?: string;
  readonly unannotatedMissing?: boolean;
  readonly optimisticTouched?: boolean;
}
```

### `ReadDocumentOptions`

`interface` · `src/reader.ts`

```ts
interface ReadDocumentOptions {
  readonly parent?: RecordId;
  readonly loading?: boolean;
  readonly previous?: unknown;
  readonly layer?: CacheLayer;
  readonly deferredRequestId?: number;
  readonly deferredBasePath?: readonly (string | number)[];
}
```

### `WriteDocumentOptions`

`interface` · `src/reader.ts`

```ts
interface WriteDocumentOptions {
  readonly parent?: RecordId;
  readonly layer?: CacheLayer;
  readonly applyUpdates?: readonly ("append" | "prepend")[];
  readonly optimistic?: boolean;
}
```

### `FragmentStatus`

`interface` · `src/fragment-status.ts`

```ts
interface FragmentStatus {
  readonly pending: boolean;
  readonly errors: readonly GraphQLResponseError[] | null;
}
```

### `Cache`

`class` · `src/cache/full.ts`

```ts
class Cache {
  constructor(config?: CacheConfig, clock?: () => number);
  readonly config: CacheConfig;
  readonly storage: CoreStorage;
  readonly subscriptions: CacheSubscriptions;
  readonly stale: StaleManager;
  readonly gc: GarbageCollector;
  get scope(): string;
  readonly lists: ListManager;
  get onListenerError(): ((error: unknown, key: FragmentKey) => void) | undefined;
  set onListenerError(hook: ((error: unknown, key: FragmentKey) => void) | undefined);
  get epoch(): number;
  read<TData>(options: ReadOptions): ReadResult<TData>;
  detectPayloadOmissions(
    selection: SubscriptionSelection,
    data: unknown,
    variables: Variables,
    existingErrors?: readonly GraphQLResponseError[] | null,
    options?: DetectPayloadOmissionsOptions,
  ): readonly GraphQLResponseError[];
  fieldRefs(options: {
    readonly selection: SubscriptionSelection;
    readonly parent?: RecordId;
    readonly variables?: Variables;
  }): readonly (readonly [RecordId, string])[];
  write(options: WriteOptions): WriteResult;
  subscribe(spec: SubscriptionSpec): () => void;
  list(name: string): ListHandle;
  refresh(recordId: RecordId | readonly RecordId[], options?: InvalidateOptions): void;
  markRecordStale(recordId: RecordId): void;
  markTypeStale(type: string, options?: InvalidateOptions): void;
  modify(
    recordId: RecordId,
    fields: Readonly<Record<string, CacheFieldModifier>>,
    options?: {
      readonly layer?: CacheLayer;
    },
  ): void;
  evictField(
    recordId: RecordId,
    fieldName: string,
    predicate?: (fieldKey: string) => boolean,
    options?: {
      readonly layer?: CacheLayer;
    },
  ): boolean;
  getFieldTime(recordId: RecordId, field: string): number | null;
  delete(
    recordId: RecordId,
    options?: {
      layer?: CacheLayer;
    },
  ): void;
  createLayer(optimistic: boolean): CacheLayer;
  clearLayer(
    layer: CacheLayer,
    options?: {
      resolve?: boolean;
    },
  ): void;
  remapOptimistic(from: RecordId, to: RecordId, layer: CacheLayer): boolean;
  serialize(): SerializedCache;
  serializeJSON(): string;
  hydrateJSON(text: string, options?: HydrateOptions): void;
  serializeChanges(): SerializedChanges;
  hasSerializedChanges(): boolean;
  hydrate(snapshot: SerializedCache, options?: HydrateOptions): void;
  hydrateMissing(snapshot: SerializedCache, options?: Omit<HydrateOptions, "merge">): void;
  trackSsrStreamList(
    recordId: RecordId,
    fieldKey: string,
    options?: {
      readonly browserOwned?: boolean;
    },
  ): void;
  releaseSsrStreamList(recordId: RecordId, fieldKey: string): void;
  clearSsrStreamLists(): void;
  applyStreamDelta(delta: SsrStreamDeltaInput, options?: Omit<HydrateOptions, "merge">): void;
  flush(): void;
  registerFragment(name: string, selection: SubscriptionSelection): void;
  fragmentSelection(name: string): SubscriptionSelection | undefined;
  pageKey(artifact: Artifact, variables: Variables): PageKey | null;
  page(key: PageKey): ConnectionSnapshot | null;
  pageMode(key: PageKey): "SinglePage" | "Infinite" | null;
  knownPages(key: PageKey): readonly ConnectionSnapshot[];
  setPage(
    key: PageKey,
    page: ConnectionSnapshot,
    mode: "SinglePage" | "Infinite",
    pageVariables?: Variables,
  ): void;
  connection(artifact: Artifact, variables: Variables): ConnectionSnapshot | null;
  capturePage(
    artifact: Artifact,
    variables: Variables,
    pageVariables?: Variables,
  ): ConnectionSnapshot | null;
  adoptPage(
    artifact: Artifact,
    variables: Variables,
    options: {
      readonly direction: "forward" | "backward";
      readonly pageVariables?: Variables;
    },
  ): boolean;
  reset(): void;
  clearData(): void;
  get dataEpoch(): number;
  onDataCleared(listener: () => void): () => void;
  dispose(): void;
}
```

### `GarbageCollector`

`class` · `src/cache/gc.ts`

```ts
class GarbageCollector {
  constructor(options?: GarbageCollectorOptions);
  touch(recordId: RecordId): void;
  get recordCount(): number;
  get maxRecords(): number;
  collect(): readonly RecordId[];
  pin(recordId: RecordId): void;
  unpin(recordId: RecordId): void;
  forget(recordId: RecordId): void;
  clear(): void;
}
```

### `countPage`

`function` · `src/cache/pages.ts`

```ts
function countPage(cache: PageCache, artifact: Artifact, variables: Variables): number;
```

### `createModularCache`

`function` · `src/cache/index.ts`

```ts
function createModularCache(config?: CacheConfig, clock?: () => number): CoreCache;
```

### `extractPageInfo`

`function` · `src/cache/pages.ts`

```ts
function extractPageInfo(data: unknown, path: readonly string[]): PageInfo;
```

### `subscriptionEntriesOf`

`function` · `src/cache/subscriptions.ts`

```ts
function subscriptionEntriesOf(
  subscriptions: CacheSubscriptions,
): readonly SubscriptionEntrySnapshot[];
```

### `cursorHandlers`

`function` · `src/cache/page-handlers.ts`

```ts
function cursorHandlers(
  artifact: Artifact,
  client: Client,
): {
  loadNextPage(variables: Variables): Promise<void>;
  loadPreviousPage(variables: Variables): Promise<void>;
  nextCursor(variables: Variables): string | null;
  previousCursor(variables: Variables): string | null;
};
```

### `offsetHandlers`

`function` · `src/cache/page-handlers.ts`

```ts
function offsetHandlers(artifact: Artifact, client: Client): OffsetHandlers;
```

### `CacheConfig`

`interface` · `src/cache.ts`

```ts
interface CacheConfig {
  readonly keys?: Readonly<Record<string, readonly string[]>>;
  readonly defaultKeys?: readonly string[];
  readonly mergeTypes?: readonly string[] | ReadonlySet<string>;
  readonly scalars?: ScalarCodecs;
  readonly staleTime?: number | "infinite";
  readonly gc?: CacheGcConfig;
  readonly schemaHash?: string;
  readonly scope?: string;
  readonly capabilities?: CacheCapabilities;
}
```

### `CacheFieldModifier`

`type` · `src/cache.ts`

```ts
type CacheFieldModifier =
  | ((current: unknown) => unknown)
  | string
  | number
  | boolean
  | null
  | undefined
  | readonly unknown[]
  | Readonly<Record<string, unknown>>;
```

### `CacheGcConfig`

`interface` · `src/cache.ts`

```ts
interface CacheGcConfig {
  readonly maxRecords?: number;
  readonly onEvict?: (recordIds: readonly RecordId[]) => void;
}
```

### `CacheLayer`

`interface` · `src/cache.ts`

```ts
interface CacheLayer {
  readonly id: number;
  readonly optimistic: boolean;
  readonly fields: Map<string, Map<string, unknown>>;
  readonly links: Map<string, Map<string, string | (string | null)[] | null>>;
  readonly deleted: Set<RecordId>;
  readonly operations: ListOperation[];
}
```

### `CacheMessage`

`type` · `src/cache.ts`

```ts
type CacheMessage =
  | {
      readonly kind: "update";
      readonly data: unknown;
    }
  | {
      readonly kind: "refetch";
      readonly session?: unknown;
    };
```

### `ConnectionSnapshot`

`interface` · `src/cache.ts`

```ts
interface ConnectionSnapshot {
  readonly path: readonly string[];
  readonly ids: readonly RecordId[];
  readonly edges: readonly {
    readonly cursor: string | null;
    readonly id: RecordId;
  }[];
  readonly pageInfo: PageInfo;
  readonly complete: boolean;
}
```

### `GarbageCollectorOptions`

`interface` · `src/cache/gc.ts`

```ts
interface GarbageCollectorOptions {
  readonly maxRecords?: number;
  readonly records?: () => Iterable<RecordId>;
  readonly pins?: () => Iterable<RecordId>;
  readonly onEvict?: (recordIds: readonly RecordId[]) => void;
}
```

### `InvalidateOptions`

`interface` · `src/cache.ts`

```ts
interface InvalidateOptions {
  readonly refetch?: boolean;
}
```

### `ListHandle`

`interface` · `src/cache.ts`

```ts
interface ListHandle {
  readonly name: string;
  readonly type: string;
  readonly connection: boolean;
  insert(recordId: RecordId, position: "first" | "last", options?: ListMutationOptions): void;
  remove(
    recordId: RecordId,
    options?: {
      layer?: CacheLayer;
    },
  ): void;
  toggle(recordId: RecordId, options?: ListMutationOptions): void;
  upsert(recordId: RecordId, position: "first" | "last", options?: ListMutationOptions): void;
  delete(
    recordId: RecordId,
    options?: {
      layer?: CacheLayer;
    },
  ): void;
  modify(
    recordId: RecordId,
    fields: Readonly<Record<string, unknown>>,
    options?: {
      layer?: CacheLayer;
    },
  ): void;
  ids(): readonly RecordId[];
}
```

### `ListMutationOptions`

`interface` · `src/cache.ts`

```ts
interface ListMutationOptions {
  readonly layer?: CacheLayer;
  readonly insert?: ListInsertMode;
}
```

### `ListSnapshot`

`interface` · `src/cache.ts`

```ts
interface ListSnapshot {
  readonly name: string;
  readonly type: string;
  readonly connection: boolean;
  readonly ids: readonly RecordId[];
}
```

### `OffsetHandlers`

`interface` · `src/cache/pages.ts`

```ts
interface OffsetHandlers {
  offset(variables: Variables): number;
  loadNextPage(variables: Variables): Promise<void>;
}
```

### `PageInfo`

`interface` · `src/cache.ts`

```ts
interface PageInfo {
  readonly startCursor: string | null;
  readonly endCursor: string | null;
  readonly hasNextPage: boolean;
  readonly hasPreviousPage: boolean;
}
```

### `ReadOptions`

`interface` · `src/cache.ts`

```ts
interface ReadOptions {
  readonly selection: SubscriptionSelection;
  readonly parent?: RecordId;
  readonly variables?: Variables;
  readonly mask?: boolean;
  readonly loading?: boolean;
  readonly checkFetch?: boolean;
  readonly partialDocument?: boolean;
  readonly deferredRequestId?: number;
  readonly deferredBasePath?: readonly (string | number)[];
  readonly previous?: unknown;
  readonly layer?: CacheLayer;
  readonly scalars?: ScalarCodecs;
}
```

### `ReadResult`

`interface` · `src/cache.ts`

```ts
interface ReadResult<TData> {
  readonly data: TData | null;
  readonly partial: boolean;
  readonly fetchPartial?: boolean;
  readonly stale: boolean;
  readonly hasData: boolean;
  readonly readFields: readonly string[];
  readonly requiredNullPath?: readonly (string | number)[];
  readonly missingField?: string;
  readonly unannotatedMissing?: boolean;
  readonly optimisticTouched?: boolean;
}
```

### `StorageSnapshot`

`interface` · `src/cache.ts`

```ts
interface StorageSnapshot {
  readonly records: Readonly<Record<RecordId, Readonly<Record<string, unknown>>>>;
  readonly links: Readonly<
    Record<RecordId, Readonly<Record<string, string | readonly (string | null)[] | null>>>
  >;
}
```

### `SubscriptionEntrySnapshot`

`interface` · `src/cache/subscriptions.ts`

```ts
interface SubscriptionEntrySnapshot {
  readonly key: FragmentKey;
  readonly rootType: string;
  readonly parentID: RecordId;
  readonly listeners: number;
  readonly fields: readonly (readonly [RecordId, string])[];
}
```

### `SubscriptionSpec`

`interface` · `src/cache.ts`

```ts
interface SubscriptionSpec {
  readonly key: FragmentKey;
  readonly rootType: string;
  readonly selection: SubscriptionSelection;
  readonly parentID: RecordId;
  readonly variables: () => Variables;
  readonly onMessage: (message: CacheMessage) => void;
  readonly scalars?: ScalarCodecs;
}
```

### `WriteOptions`

`interface` · `src/cache.ts`

```ts
interface WriteOptions {
  readonly selection: SubscriptionSelection;
  readonly data: unknown;
  readonly parent?: RecordId;
  readonly variables?: Variables;
  readonly layer?: CacheLayer;
  readonly applyUpdates?: readonly ("append" | "prepend")[];
  readonly optimistic?: boolean;
  readonly scalars?: ScalarCodecs;
}
```

### `WriteResult`

`interface` · `src/cache.ts`

```ts
interface WriteResult {
  readonly records: readonly RecordId[];
  readonly fields: readonly string[];
  readonly dirty: readonly FragmentKey[];
}
```

### `checkSnapshotScope`

`function` · `src/serialize.ts`

```ts
function checkSnapshotScope(
  scope: string | undefined,
  expectedScope: string,
  requireScope?: boolean,
): SnapshotScopeMismatchError | null;
```

### `computeSnapshotScope`

`function` · `src/serialize.ts`

```ts
function computeSnapshotScope(input?: SnapshotScopeInput): string;
```

### `DEFAULT_SNAPSHOT_LIMITS`

`const` · `src/serialize.ts`

```ts
const DEFAULT_SNAPSHOT_LIMITS: Readonly<Required<SnapshotLimits>>;
```

### `HydrateMergeMode`

`type` · `src/serialize.ts`

```ts
type HydrateMergeMode = "preserve" | "replace";
```

### `HydrateOptions`

`interface` · `src/serialize.ts`

```ts
interface HydrateOptions {
  readonly merge?: HydrateMergeMode;
  readonly limits?: SnapshotLimits;
}
```

### `PageKey`

`type` · `src/serialize.ts`

```ts
type PageKey = string;
```

### `SerializedCache`

`interface` · `src/serialize.ts`

```ts
interface SerializedCache {
  readonly v: 2;
  readonly compiler: string;
  readonly scope?: string;
  readonly records: Readonly<Record<RecordId, SerializedRecordFields>>;
  readonly links: Readonly<Record<RecordId, SerializedRecordLinks>>;
  readonly lists: Readonly<Record<string, SerializedList>>;
  readonly pages: Readonly<Record<PageKey, SerializedPage>>;
  readonly fetchedAt: number;
}
```

### `SerializedChanges`

`type` · `src/serialize.ts`

```ts
type SerializedChanges =
  | {
      readonly full: true;
      readonly snapshot: SerializedCache;
    }
  | {
      readonly full: false;
      readonly v: 2;
      readonly compiler: string;
      readonly scope?: string;
      readonly fetchedAt: number;
      readonly records: ReadonlyMap<RecordId, SerializedRecordFields | null>;
      readonly links: ReadonlyMap<RecordId, SerializedRecordLinks | null>;
      readonly lists: ReadonlyMap<string, SerializedList | null>;
      readonly pages: ReadonlyMap<PageKey, SerializedPage | null>;
    };
```

### `SerializedList`

`interface` · `src/serialize.ts`

```ts
interface SerializedList {
  readonly type: string;
  readonly connection: boolean;
  readonly ids: readonly RecordId[];
  readonly parents?: readonly RecordId[];
}
```

### `SerializedPage`

`interface` · `src/serialize.ts`

```ts
interface SerializedPage {
  readonly path: readonly string[];
  readonly ids: readonly RecordId[];
  readonly edges: readonly {
    readonly cursor: string | null;
    readonly id: RecordId;
  }[];
  readonly pageInfo: PageInfo;
  readonly complete: boolean;
  readonly mode: "SinglePage" | "Infinite";
}
```

### `SerializedRecordFields`

`type` · `src/serialize.ts`

```ts
type SerializedRecordFields = Readonly<Record<string, unknown>>;
```

### `SerializedRecordLinks`

`type` · `src/serialize.ts`

```ts
type SerializedRecordLinks = Readonly<Record<string, string | readonly (string | null)[] | null>>;
```

### `SnapshotLimits`

`interface` · `src/serialize.ts`

```ts
interface SnapshotLimits {
  readonly maxBytes?: number;
  readonly maxRecords?: number;
  readonly maxFieldsPerRecord?: number;
  readonly maxLists?: number;
  readonly maxPages?: number;
  readonly maxCollectionLength?: number;
  readonly maxStringLength?: number;
  readonly maxDepth?: number;
}
```

### `SnapshotScopeInput`

`interface` · `src/serialize.ts`

```ts
interface SnapshotScopeInput {
  readonly keys?: Readonly<Record<string, readonly string[]>>;
  readonly defaultKeys?: readonly string[];
  readonly schemaHash?: string;
  readonly version?: number;
}
```

### `FlammeRuntimeErrorOptions`

`interface` · `src/errors.ts`

```ts
interface FlammeRuntimeErrorOptions {
  readonly hint?: string;
  readonly cause?: unknown;
}
```

### `FragmentDeferredSnapshot`

`interface` · `src/deferred-tracker.ts`

```ts
interface FragmentDeferredSnapshot {
  readonly deferred: DeferredState;
  readonly hasNext: boolean;
  readonly errors: readonly GraphQLResponseError[] | null;
}
```

### `SerializedDeferredOccurrence`

`interface` · `src/deferred-tracker.ts`

```ts
interface SerializedDeferredOccurrence {
  readonly recordId: RecordId;
  readonly label: string;
  readonly wireLabel?: string;
  readonly ownerFragment?: string;
  readonly path: readonly (string | number)[];
  readonly kind?: "fragment" | "list";
  readonly fieldKey?: string;
  readonly initialCount?: number;
}
```

### `SerializedDeferredSettlement`

`interface` · `src/ssr-stream.ts`

```ts
interface SerializedDeferredSettlement {
  readonly recordId: RecordId;
  readonly label: string;
  readonly wireLabel?: string;
  readonly ownerFragment?: string;
  readonly path: readonly (string | number)[];
  readonly fieldKey?: string;
  readonly status: "ready" | "failed";
  readonly errors?: readonly GraphQLResponseError[];
}
```

### `SerializedSsrBootstrap`

`interface` · `src/ssr-stream.ts`

```ts
interface SerializedSsrBootstrap {
  readonly snapshot: SerializedCache;
  readonly pendingDeferred: readonly SerializedDeferredOccurrence[];
}
```

### `SerializedStreamListPatch`

`interface` · `src/ssr-stream.ts`

```ts
interface SerializedStreamListPatch {
  readonly recordId: RecordId;
  readonly fieldKey: string;
  readonly path: readonly (string | number)[];
  readonly label: string;
  readonly wireLabel?: string;
  readonly ownerFragment?: string;
  readonly index: number;
  readonly storage: "links" | "values";
  readonly items: readonly unknown[];
  readonly done: boolean;
  readonly errors?: readonly GraphQLResponseError[];
}
```

### `SerializedStreamPatch`

`interface` · `src/ssr-stream.ts`

```ts
interface SerializedStreamPatch {
  readonly v: 2;
  readonly client?: string;
  readonly records?: Readonly<Record<RecordId, SerializedRecordFields>>;
  readonly links?: Readonly<Record<RecordId, SerializedRecordLinks>>;
  readonly lists?: Readonly<Record<string, SerializedList>>;
  readonly pages?: Readonly<Record<PageKey, SerializedPage>>;
  readonly fetchedAt?: number;
  readonly deferred: readonly SerializedDeferredSettlement[];
  readonly pendingDeferred?: readonly SerializedDeferredOccurrence[];
  readonly streamItems?: readonly SerializedStreamListPatch[];
  readonly hasNext: boolean;
}
```

### `SsrDeferredStream`

`interface` · `src/ssr-stream.ts`

```ts
interface SsrDeferredStream {
  readonly state: SsrDeferredStreamState;
  captureInitial(): SerializedSsrBootstrap;
  readonly patches: AsyncIterable<SerializedStreamPatch>;
  close(): void;
}
```

### `SsrDeferredStreamState`

`type` · `src/ssr-stream.ts`

```ts
type SsrDeferredStreamState = "buffering" | "streaming" | "closed";
```

### `SsrStreamOptions`

`interface` · `src/ssr-stream.ts`

```ts
interface SsrStreamOptions {
  readonly signal?: AbortSignal;
  readonly onAbort?: () => void;
}
```

## `@flamme-graphql/runtime/core`

One-shot queries and mutations with masked fragment reads, cache subscriptions and optional SSR snapshots.

### `CoreConfig`

`interface` · `src/core.ts`

```ts
interface CoreConfig extends Omit<CacheConfig, "gc"> {
  readonly fetch: TransportFn;
}
```

### `CoreResult`

`interface` · `src/core.ts`

```ts
interface CoreResult<T> {
  readonly data: T | null;
  readonly partial: boolean;
  readonly stale: boolean;
  readonly errors: readonly GraphQLResponseError[] | null;
}
```

### `CoreClient`

`interface` · `src/core.ts`

```ts
interface CoreClient {
  query<T>(
    artifact: Artifact<"query", T>,
    options?: {
      variables?: Variables;
      policy?: "CacheOrNetwork" | "NetworkOnly" | "CacheOnly";
    },
  ): Promise<CoreResult<T>>;
  mutate<T>(
    artifact: Artifact<"mutation", T>,
    options: {
      variables: Variables;
      optimistic?: Readonly<Record<string, unknown>>;
    },
  ): Promise<CoreResult<T>>;
  readFragment<T>(
    artifact: Artifact<"fragment", T>,
    reference: FragmentReference | null | undefined,
  ): CoreResult<T>;
  subscribeFragment(
    artifact: Artifact<"fragment">,
    reference: FragmentReference,
    listener: (message: CacheMessage) => void,
  ): () => void;
}
```

### `SSRClient`

`interface` · `src/core.ts`

```ts
interface SSRClient extends CoreClient {
  serialize(): SerializedCache;
  serializeJSON(): string;
}
```

### `createClient (@flamme-graphql/runtime/core)`

`function` · `src/core.ts`

```ts
function createClient(config: CoreConfig): CoreClient;
```

### `createSSRClient`

`function` · `src/core.ts`

```ts
function createSSRClient(config: CoreConfig, snapshot?: string): SSRClient;
```

## `@flamme-graphql/runtime/testing`

Server-free deterministic mock client (`createMockClient`), strict fragment seeder (`mockFragment`), and causal request logger (`requestLog`). Zero bytes in production bundles.

### `MockClientOptions`

`interface` · `src/testing.ts`

```ts
interface MockClientOptions extends Omit<ClientConfig, "fetch" | "subscribe"> {
  readonly unmatched?: "throw" | "park";
}
```

### `MockIncrementalPart`

`interface` · `src/testing.ts`

```ts
interface MockIncrementalPart extends Omit<IncrementalPatch, "hasNext"> {
  readonly hasNext?: boolean;
  readonly delayMs?: number;
}
```

### `MockResponse`

`interface` · `src/testing.ts`

```ts
interface MockResponse {
  readonly data?: Readonly<Record<string, unknown>> | null;
  readonly errors?: readonly GraphQLResponseError[] | null;
  readonly extensions?: Readonly<Record<string, unknown>> | null;
  readonly delayMs?: number;
  readonly fail?:
    | "network"
    | {
        readonly status: number;
        readonly statusText?: string;
      }
    | Error;
  readonly incremental?: readonly MockIncrementalPart[] | AsyncIterable<IncrementalPatch>;
}
```

### `MockResponseHandler`

`type` · `src/testing.ts`

```ts
type MockResponseHandler = (
  request: TransportRequest,
  signal: AbortSignal,
) => MockResponse | Promise<MockResponse>;
```

### `MockSubscriptionSource`

`type` · `src/testing.ts`

```ts
type MockSubscriptionSource =
  | Iterable<TransportResponse>
  | AsyncIterable<TransportResponse>
  | ((
      request: TransportRequest,
      signal: AbortSignal,
    ) => Iterable<TransportResponse> | AsyncIterable<TransportResponse>);
```

### `MockResetOptions`

`interface` · `src/testing.ts`

```ts
interface MockResetOptions {
  readonly clearCache?: boolean;
}
```

### `MockClient`

`interface` · `src/testing.ts`

```ts
interface MockClient {
  readonly client: Client;
  readonly fetch: TransportFn;
  readonly subscribe: SubscribeFn;
  readonly requests: readonly TransportRequest[];
  readonly subscriptionRequests: readonly TransportRequest[];
  readonly inFlight: number;
  readonly aborted: number;
  requestsFor(operation: string | Artifact): readonly TransportRequest[];
  respond(operation: string | Artifact, response: MockResponse | MockResponseHandler): void;
  respondSubscription(operation: string | Artifact, source: MockSubscriptionSource): void;
  reset(options?: MockResetOptions): void;
  dispose(): void;
}
```

### `MockFragmentOptions`

`interface` · `src/testing.ts`

```ts
interface MockFragmentOptions {
  readonly variables?: Variables;
  readonly key?: string | number | readonly (string | number)[];
  readonly fragments?: readonly Artifact<"fragment">[];
}
```

### `createMockClient`

`function` · `src/testing.ts`

```ts
function createMockClient(options?: MockClientOptions): MockClient;
```

### `RequestLog`

`interface` · `src/testing.ts`

```ts
interface RequestLog {
  readonly entries: readonly RequestTraceEvent[];
  readonly sent: readonly string[];
  clear(): void;
  stop(): void;
}
```

### `requestLog`

`function` · `src/testing.ts`

```ts
function requestLog(target: Client | MockClient): RequestLog;
```

### `mockFragment`

`function` · `src/testing.ts`

```ts
function mockFragment<A extends Artifact<"fragment">>(
  target: Client | MockClient,
  artifact: A,
  data: Readonly<Record<string, unknown>>,
  options?: MockFragmentOptions,
): ArtifactKey<A>;
```

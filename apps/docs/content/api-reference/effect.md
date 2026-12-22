---
slug: "effect"
package: "@flamme-graphql/effect"
subpaths: "@flamme-graphql/effect/vue"
exports: 64
summary: "The Effect-native client: a `Context.Service` over a Flamme client, the layers that build it, and queries, mutations, and subscriptions as `Effect`s and `Stream`s. `effect` is a peer dependency."
---

## `@flamme-graphql/effect`

The Effect-native client: a `Context.Service` over a Flamme client, the layers that build it, and queries, mutations, and subscriptions as `Effect`s and `Stream`s. `effect` is a peer dependency.

### `Flamme`

`class` · `src/service.ts`

```ts
class Flamme extends Context.Service<Flamme, FlammeService>()("@flamme-graphql/effect/Flamme") {}
```

### `makeFlammeService`

`function` · `src/service.ts`

```ts
function makeFlammeService(client: Client, queue?: FlammeQueue | null): FlammeService;
```

### `FlammeService`

`interface` · `src/service.ts`

```ts
interface FlammeService {
  readonly client: Client;
  readonly queue: FlammeQueue | null;
  query<TData>(
    artifact: Artifact<"query", TData>,
    options?: FlammeQueryOptions,
  ): Effect.Effect<QueryResult<TData>, FlammeError>;
  mutate<TData>(
    artifact: Artifact<"mutation", TData>,
    options: FlammeMutationOptions,
  ): Effect.Effect<FlammeMutationResult<TData>, FlammeError>;
  prefetch<TData>(
    artifact: Artifact<"query", TData>,
    options?: FlammeQueryOptions,
  ): Effect.Effect<void, FlammeError>;
  subscribe<TData>(
    artifact: Artifact<"subscription", TData>,
    options?: FlammeQueryOptions,
  ): Stream.Stream<TData, FlammeError>;
  incremental<TData>(
    artifact: Artifact<"query", TData>,
    options?: FlammeQueryOptions,
  ): Stream.Stream<TData, FlammeError>;
  patchRecord(
    patch: RecordPatch | readonly RecordPatch[],
    options?: PatchRecordOptions,
  ): Effect.Effect<WriteResult, FlammeError>;
  patchStream<E, R>(
    stream: Stream.Stream<RecordPatch | readonly RecordPatch[], E, R>,
    options?: PatchStreamOptions,
  ): Effect.Effect<void, E | FlammeError, R>;
}
```

### `buildClient`

`function` · `src/layer.ts`

```ts
function buildClient(config: FlammeConfig): Client;
```

### `clientLayer`

`function` · `src/layer.ts`

```ts
function clientLayer(client: Client, options?: ClientLayerOptions): Layer.Layer<Flamme>;
```

### `flammeLayer`

`function` · `src/layer.ts`

```ts
function flammeLayer(config: FlammeConfig): Layer.Layer<Flamme>;
```

### `ClientLayerOptions`

`interface` · `src/layer.ts`

```ts
interface ClientLayerOptions {
  readonly local?: FlammeQueueInput;
  readonly dispose?: boolean;
}
```

### `FlammeConfig (@flamme-graphql/effect)`

`type` · `src/layer.ts`

```ts
type FlammeConfig = FlammeEndpointConfig | FlammeTransportConfig;
```

### `FlammeEndpointConfig`

`interface` · `src/layer.ts`

```ts
interface FlammeEndpointConfig extends FlammeConfigBase {
  readonly url: string;
  readonly headers?: FetchHeaders;
  readonly fetch?: FetchLike;
  readonly credentials?: RequestCredentials;
}
```

### `FlammeQueueInput`

`type` · `src/layer.ts`

```ts
type FlammeQueueInput = FlammeQueue | ((client: Client) => FlammeQueue);
```

### `FlammeTransportConfig`

`interface` · `src/layer.ts`

```ts
interface FlammeTransportConfig extends FlammeConfigBase {
  readonly transport: TransportFn;
}
```

### `FlammeQueue`

`interface` · `src/queue.ts`

```ts
interface FlammeQueue {
  mutate<TData>(
    artifact: Artifact<"mutation", TData>,
    options: FlammeQueueMutation,
  ): Promise<FlammeQueueOutcome<TData>>;
  readonly dispose?: () => void;
}
```

### `FlammeQueueFailure`

`interface` · `src/queue.ts`

```ts
interface FlammeQueueFailure {
  readonly message: string;
}
```

### `FlammeQueueMutation`

`interface` · `src/queue.ts`

```ts
interface FlammeQueueMutation {
  readonly variables: Variables;
  readonly optimistic?: Variables;
}
```

### `FlammeQueueOutcome`

`type` · `src/queue.ts`

```ts
type FlammeQueueOutcome<TData> =
  | {
      readonly status: "confirmed";
      readonly id: string;
      readonly data: TData;
    }
  | {
      readonly status: "queued";
      readonly id: string;
    }
  | {
      readonly status: "parked";
      readonly id: string;
      readonly error: FlammeQueueFailure;
    };
```

### `incremental`

`function` · `src/fns.ts`

```ts
function incremental<TData>(
  artifact: Artifact<"query", TData>,
  options?: FlammeQueryOptions,
): Stream.Stream<TData, FlammeError, Flamme>;
```

### `mutate`

`function` · `src/fns.ts`

```ts
function mutate<TData>(
  artifact: Artifact<"mutation", TData>,
  options: FlammeMutationOptions,
): Effect.Effect<FlammeMutationResult<TData>, FlammeError, Flamme>;
```

### `patchRecord`

`function` · `src/fns.ts`

```ts
function patchRecord(
  patch: RecordPatch | readonly RecordPatch[],
  options?: PatchRecordOptions,
): Effect.Effect<WriteResult, FlammeError, Flamme>;
```

### `patchStream`

`function` · `src/fns.ts`

```ts
function patchStream<E, R>(
  stream: Stream.Stream<RecordPatch | readonly RecordPatch[], E, R>,
  options?: PatchStreamOptions,
): Effect.Effect<void, E | FlammeError, R | Flamme>;
```

### `prefetch (@flamme-graphql/effect)`

`function` · `src/fns.ts`

```ts
function prefetch<TData>(
  artifact: Artifact<"query", TData>,
  options?: FlammeQueryOptions,
): Effect.Effect<void, FlammeError, Flamme>;
```

### `query`

`function` · `src/fns.ts`

```ts
function query<TData>(
  artifact: Artifact<"query", TData>,
  options?: FlammeQueryOptions,
): Effect.Effect<QueryResult<TData>, FlammeError, Flamme>;
```

### `subscribe`

`function` · `src/fns.ts`

```ts
function subscribe<TData>(
  artifact: Artifact<"subscription", TData>,
  options?: FlammeQueryOptions,
): Stream.Stream<TData, FlammeError, Flamme>;
```

### `PatchStreamOptions`

`interface` · `src/streams.ts`

```ts
interface PatchStreamOptions extends PatchRecordOptions {
  readonly stopOnClearData?: boolean;
}
```

### `FlammeMutationOptions`

`interface` · `src/operations.ts`

```ts
interface FlammeMutationOptions {
  readonly variables: Variables;
  readonly optimistic?: Variables;
}
```

### `FlammeMutationResult`

`type` · `src/operations.ts`

```ts
type FlammeMutationResult<TData> =
  | {
      readonly status: "confirmed";
      readonly data: TData | null;
    }
  | {
      readonly status: "queued";
      readonly id: string;
    };
```

### `FlammeQueryOptions`

`interface` · `src/operations.ts`

```ts
interface FlammeQueryOptions {
  readonly variables?: Variables;
  readonly policy?: CachePolicy;
}
```

### `FlammeCacheMissError`

`class` · `src/errors.ts`

```ts
class FlammeCacheMissError extends Data.TaggedError("FlammeCacheMissError")<{
  readonly message: string;
  readonly artifact: string;
  readonly variables: Variables;
}> {}
```

### `FlammeDisposedError`

`class` · `src/errors.ts`

```ts
class FlammeDisposedError extends Data.TaggedError("FlammeDisposedError")<{
  readonly message: string;
}> {}
```

### `FlammeFragmentError`

`class` · `src/errors.ts`

```ts
class FlammeFragmentError extends Data.TaggedError("FlammeFragmentError")<{
  readonly message: string;
  readonly fragment: string;
  readonly parent: string;
}> {}
```

### `FlammeGraphQLError`

`class` · `src/errors.ts`

```ts
class FlammeGraphQLError extends Data.TaggedError("FlammeGraphQLError")<{
  readonly message: string;
  readonly errors: readonly GraphQLResponseError[];
}> {}
```

### `FlammeGraphQLHttpError`

`class` · `src/errors.ts`

```ts
class FlammeGraphQLHttpError extends Data.TaggedError("FlammeGraphQLHttpError")<{
  readonly message: string;
  readonly status: number;
  readonly body: string;
  readonly cause?: unknown;
}> {}
```

### `FlammeHttpError`

`class` · `src/errors.ts`

```ts
class FlammeHttpError extends Data.TaggedError("FlammeHttpError")<{
  readonly message: string;
  readonly status: number;
  readonly body: string;
  readonly cause?: unknown;
}> {}
```

### `FlammeParkedError`

`class` · `src/errors.ts`

```ts
class FlammeParkedError extends Data.TaggedError("FlammeParkedError")<{
  readonly message: string;
  readonly id: string;
  readonly cause?: unknown;
}> {}
```

### `FlammeRuntimeFailure`

`class` · `src/errors.ts`

```ts
class FlammeRuntimeFailure extends Data.TaggedError("FlammeRuntimeFailure")<{
  readonly message: string;
  readonly code: `FLM${number}`;
  readonly hint?: string;
  readonly cause?: unknown;
}> {}
```

### `FlammeSubscriptionError`

`class` · `src/errors.ts`

```ts
class FlammeSubscriptionError extends Data.TaggedError("FlammeSubscriptionError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}
```

### `FlammeTransportError`

`class` · `src/errors.ts`

```ts
class FlammeTransportError extends Data.TaggedError("FlammeTransportError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}
```

### `FlammeUnknownError`

`class` · `src/errors.ts`

```ts
class FlammeUnknownError extends Data.TaggedError("FlammeUnknownError")<{
  readonly message: string;
  readonly cause: unknown;
}> {}
```

### `isFlammeError`

`function` · `src/errors.ts`

```ts
function isFlammeError(value: unknown): value is FlammeError;
```

### `resultError`

`function` · `src/errors.ts`

```ts
function resultError(
  result: {
    readonly data: unknown;
    readonly errors: readonly GraphQLResponseError[] | null;
  },
  artifact: string,
  variables: Variables,
  isCacheMiss: (error: GraphQLResponseError) => boolean,
): FlammeError | null;
```

### `toFlammeError`

`function` · `src/errors.ts`

```ts
function toFlammeError(cause: unknown, context: FlammeFailureContext): FlammeError;
```

### `FlammeError`

`type` · `src/errors.ts`

```ts
type FlammeError =
  | FlammeTransportError
  | FlammeHttpError
  | FlammeGraphQLHttpError
  | FlammeGraphQLError
  | FlammeCacheMissError
  | FlammeDisposedError
  | FlammeSubscriptionError
  | FlammeParkedError
  | FlammeFragmentError
  | FlammeRuntimeFailure
  | FlammeUnknownError;
```

### `FlammeFailureContext`

`interface` · `src/errors.ts`

```ts
interface FlammeFailureContext {
  readonly operation: string;
  readonly variables: Variables;
}
```

### `makeClientRuntime`

`function` · `src/runtime.ts`

```ts
function makeClientRuntime(
  client: Client,
  options?: ClientLayerOptions,
): ManagedRuntime.ManagedRuntime<Flamme, never>;
```

### `makeRuntime`

`function` · `src/runtime.ts`

```ts
function makeRuntime(config: FlammeConfig): ManagedRuntime.ManagedRuntime<Flamme, never>;
```

## `@flamme-graphql/effect/vue`

The atoms half of the Effect seam: atoms over the same client, the plugin that installs them, the accessor a component reads, and the atom types per document kind.

### `createFlammeAtoms`

`function` · `src/vue/app.ts`

```ts
function createFlammeAtoms(layer: Layer.Layer<Flamme>, settings?: FlammeAtomsOptions): FlammeAtoms;
```

### `flammeAtomsKey`

`const` · `src/vue/app.ts`

```ts
const flammeAtomsKey: InjectionKey<FlammeAtoms>;
```

### `flammeAtomsPlugin`

`function` · `src/vue/app.ts`

```ts
function flammeAtomsPlugin(atoms: FlammeAtoms): {
  install(app: App): void;
};
```

### `useFlammeAtoms`

`function` · `src/vue/app.ts`

```ts
function useFlammeAtoms(): FlammeAtoms;
```

### `FlammeAtoms`

`interface` · `src/vue/app.ts`

```ts
interface FlammeAtoms {
  readonly runtime: Atom.AtomRuntime<Flamme>;
  readonly registry: AtomRegistry.AtomRegistry;
  readonly client: Client;
  query<TData, TInput>(
    artifact: Artifact<"query", TData, TInput>,
    variables?: TInput,
    options?: QueryAtomOptions,
  ): QueryAtom<TData>;
  fragment<A extends Artifact<"fragment">>(
    artifact: A,
    key: FragmentAtomKey<A>,
  ): FragmentAtom<ArtifactData<A>>;
  mutate<TData, TInput>(artifact: Artifact<"mutation", TData, TInput>): MutationAtom<TData, TInput>;
  subscribe<TData, TInput>(
    artifact: Artifact<"subscription", TData, TInput>,
    variables?: TInput,
  ): SubscriptionAtom<TData>;
  meta<TData>(atom: QueryAtom<TData> | FragmentAtom<TData>): Atom.Atom<FlammeAtomMeta>;
  refetch<TData>(atom: QueryAtom<TData>): void;
  dispose(): void;
}
```

### `FlammeAtomsOptions`

`interface` · `src/vue/app.ts`

```ts
interface FlammeAtomsOptions {
  readonly registry?: AtomRegistry.AtomRegistry | undefined;
}
```

### `FlammeAtomMeta`

`interface` · `src/vue/query.ts`

```ts
interface FlammeAtomMeta {
  readonly partial: boolean;
  readonly stale: boolean;
  readonly source: DataSource | null;
  readonly errors: readonly GraphQLResponseError[] | null;
  readonly hasNext: boolean;
  readonly deferred: DeferredState;
  readonly variables: Variables | null;
}
```

### `QueryAtom`

`type` · `src/vue/query.ts`

```ts
type QueryAtom<TData> = Atom.Atom<AsyncResult.AsyncResult<TData, FlammeError>>;
```

### `QueryAtomOptions`

`interface` · `src/vue/query.ts`

```ts
interface QueryAtomOptions {
  readonly policy?: CachePolicy | undefined;
  readonly enabled?: boolean | undefined;
}
```

### `FragmentAtom`

`type` · `src/vue/fragment.ts`

```ts
type FragmentAtom<TData> = Atom.Atom<AsyncResult.AsyncResult<TData, FlammeError>>;
```

### `FragmentAtomKey`

`type` · `src/vue/fragment.ts`

```ts
type FragmentAtomKey<A extends Artifact<"fragment">> =
  | FragmentKeyValue<A>
  | Atom.Atom<FragmentKeyValue<A>>;
```

### `FragmentKeyValue`

`type` · `src/vue/fragment.ts`

```ts
type FragmentKeyValue<A extends Artifact<"fragment">> =
  | ArtifactKey<A>
  | null
  | undefined
  | AsyncResult.AsyncResult<ArtifactKey<A> | null | undefined, unknown>;
```

### `MutationAtom`

`type` · `src/vue/mutation.ts`

```ts
type MutationAtom<TData, TInput> = Atom.AtomResultFn<
  MutationInput<TInput>,
  FlammeMutationResult<TData>,
  FlammeError
>;
```

### `MutationInput`

`interface` · `src/vue/mutation.ts`

```ts
interface MutationInput<TInput> {
  readonly variables: TInput;
  readonly optimistic?: Readonly<Record<string, unknown>> | undefined;
}
```

### `SubscriptionAtom`

`type` · `src/vue/subscription.ts`

```ts
type SubscriptionAtom<TData> = Atom.Atom<
  AsyncResult.AsyncResult<TData, FlammeError | Cause.NoSuchElementError>
>;
```

Also exported from `@flamme-graphql/effect`: [`FlammeError`](/api-reference/effect#flammeerror), [`FlammeMutationResult`](/api-reference/effect#flammemutationresult), [`FlammeParkedError`](/api-reference/effect#flammeparkederror), [`FlammeQueue`](/api-reference/effect#flammequeue), [`FlammeQueueOutcome`](/api-reference/effect#flammequeueoutcome).

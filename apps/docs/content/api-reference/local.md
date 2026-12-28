---
slug: "local"
package: "@flamme-graphql/local"
subpaths: "@flamme-graphql/local/vue, @flamme-graphql/local/server, @flamme-graphql/local/envelop"
exports: 73
summary: "The local-first store: a durable normalized cache, queued local mutations with replay, the adapters it persists through, and the sync status a UI renders."
---

## `@flamme-graphql/local`

The local-first store: a durable normalized cache, queued local mutations with replay, the adapters it persists through, and the sync status a UI renders.

### `memoryAdapter`

`function` · `src/adapter.ts`

```ts
function memoryAdapter(initial?: Readonly<Record<string, string>>): LocalAdapter;
```

### `localStorageAdapter`

`function` · `src/adapter.ts`

```ts
function localStorageAdapter(options?: LocalStorageAdapterOptions): LocalAdapter;
```

### `indexedDBAdapter`

`function` · `src/adapter.ts`

```ts
function indexedDBAdapter(options?: IndexedDBAdapterOptions): LocalAdapter;
```

### `browserAdapter`

`function` · `src/adapter.ts`

```ts
function browserAdapter(options?: BrowserAdapterOptions): LocalAdapter;
```

### `BrowserAdapterOptions`

`type` · `src/adapter.ts`

```ts
type BrowserAdapterOptions = IndexedDBAdapterOptions & LocalStorageAdapterOptions;
```

### `IDBDatabaseLike`

`interface` · `src/adapter.ts`

```ts
interface IDBDatabaseLike {
  readonly objectStoreNames: {
    contains(name: string): boolean;
  };
  createObjectStore(name: string): unknown;
  transaction(name: string, mode: IDBTransactionMode): IDBTransactionLike;
}
```

### `IDBObjectStoreLike`

`interface` · `src/adapter.ts`

```ts
interface IDBObjectStoreLike {
  get(key: string): IDBRequestLike;
  put(value: string, key: string): IDBRequestLike;
  delete(key: string): IDBRequestLike;
}
```

### `IDBOpenRequestLike`

`interface` · `src/adapter.ts`

```ts
interface IDBOpenRequestLike {
  readonly result: IDBDatabaseLike;
  readonly error: unknown;
  addEventListener(type: string, listener: () => void): void;
}
```

### `IDBRequestLike`

`interface` · `src/adapter.ts`

```ts
interface IDBRequestLike {
  readonly result: unknown;
  readonly error: unknown;
  addEventListener(type: string, listener: () => void): void;
}
```

### `IDBTransactionLike`

`interface` · `src/adapter.ts`

```ts
interface IDBTransactionLike {
  objectStore(name: string): IDBObjectStoreLike;
  readonly error: unknown;
  addEventListener(type: string, listener: () => void): void;
}
```

### `IndexedDBAdapterOptions`

`interface` · `src/adapter.ts`

```ts
interface IndexedDBAdapterOptions {
  readonly database?: string;
  readonly store?: string;
  readonly factory?: IndexedDBFactoryLike;
}
```

### `IndexedDBFactoryLike`

`interface` · `src/adapter.ts`

```ts
interface IndexedDBFactoryLike {
  open(name: string, version?: number): IDBOpenRequestLike;
}
```

### `LocalStorageAdapterOptions`

`interface` · `src/adapter.ts`

```ts
interface LocalStorageAdapterOptions {
  readonly storage?: StorageLike;
}
```

### `StorageLike`

`interface` · `src/adapter.ts`

```ts
interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}
```

### `DEFAULT_KEY`

`const` · `src/store.ts`

```ts
const DEFAULT_KEY = "flamme.local.v1";
```

### `createLocalFirst`

`function` · `src/store.ts`

```ts
function createLocalFirst(options: LocalFirstOptions): LocalFirst;
```

### `SNAPSHOT_VERSION`

`const` · `src/snapshot.ts`

```ts
const SNAPSHOT_VERSION = 2;
```

### `encodeSnapshot`

`function` · `src/snapshot.ts`

```ts
function encodeSnapshot(snapshot: LocalSnapshot): string;
```

### `decodeSnapshot`

`function` · `src/snapshot.ts`

```ts
function decodeSnapshot(raw: string): DecodeResult;
```

### `DecodeResult`

`type` · `src/snapshot.ts`

```ts
type DecodeResult =
  | {
      readonly ok: true;
      readonly snapshot: LocalSnapshot;
      readonly dropped: number;
      readonly discarded?: string;
    }
  | {
      readonly ok: false;
      readonly problem: string;
    };
```

### `ConfirmedMutation`

`interface` · `src/types.ts`

```ts
interface ConfirmedMutation {
  readonly id: string;
  readonly data: unknown;
  readonly at: number;
}
```

### `LocalAdapter`

`interface` · `src/types.ts`

```ts
interface LocalAdapter {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}
```

### `LocalError`

`interface` · `src/types.ts`

```ts
interface LocalError {
  readonly kind: LocalErrorKind;
  readonly mutationId: string | null;
  readonly message: string;
  readonly errors: readonly GraphQLResponseError[] | null;
  readonly status: number | null;
  readonly at: number;
}
```

### `LocalErrorKind`

`type` · `src/types.ts`

```ts
type LocalErrorKind = "graphql" | "transport" | "storage" | "auth" | "forbidden" | "user" | "stack";
```

### `LocalChannel`

`interface` · `src/types.ts`

```ts
interface LocalChannel {
  postMessage(message: unknown): void;
  addEventListener(type: "message", listener: (event: { readonly data: unknown }) => void): void;
  close(): void;
}
```

### `LocalChannelFactory`

`type` · `src/types.ts`

```ts
type LocalChannelFactory = (name: string) => LocalChannel;
```

### `LocalEvent`

`type` · `src/types.ts`

```ts
type LocalEvent = {
  readonly [K in LocalEventName]: {
    readonly type: K;
    readonly payload: LocalEvents[K];
  };
}[LocalEventName];
```

### `LocalEventName`

`type` · `src/types.ts`

```ts
type LocalEventName = keyof LocalEvents;
```

### `LocalEvents`

`interface` · `src/types.ts`

```ts
interface LocalEvents {
  readonly change: LocalStatus;
  readonly queued: StoredMutation;
  readonly confirmed: {
    readonly mutation: StoredMutation;
    readonly data: unknown;
  };
  readonly parked: {
    readonly mutation: StoredMutation;
    readonly error: LocalError;
  };
  readonly error: LocalError;
  readonly synced: {
    readonly lastSyncedAt: number;
  };
}
```

### `LocalEventTarget`

`interface` · `src/types.ts`

```ts
interface LocalEventTarget {
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}
```

### `LocalFirst`

`interface` · `src/types.ts`

```ts
interface LocalFirst {
  readonly status: LocalStatus;
  readonly queue: readonly StoredMutation[];
  readonly plugin: ClientPlugin;
  connect(client: Client): void;
  restore(): Promise<void>;
  readonly hydrate: never;
  schedulePersist(): void;
  persist(): Promise<void>;
  flush(): Promise<void>;
  mutate<TData = unknown>(
    artifact: Artifact<"mutation", TData>,
    options: LocalMutateOptions,
  ): Promise<LocalMutationOutcome<TData>>;
  discard(id: string): Promise<void>;
  retry(): Promise<void>;
  resume(): Promise<void>;
  readonly user: string | null | undefined;
  setUser(user: string | null): Promise<void>;
  adoptUnscoped(): Promise<number>;
  subscribe(listener: (event: LocalEvent) => void): () => void;
  dispose(): void;
}
```

### `LocalFirstOptions`

`interface` · `src/types.ts`

```ts
interface LocalFirstOptions {
  readonly client?: Client;
  readonly adapter?: LocalAdapter;
  readonly key?: string;
  readonly scope?: string;
  readonly online?: OnlineSource;
  readonly retry?: LocalRetryOptions;
  readonly persist?: LocalPersistOptions;
  readonly maxAttempts?: number;
  readonly now?: () => number;
  readonly schedule?: LocalScheduler;
  readonly events?: LocalEventTarget | null;
  readonly locks?: LocalLockManager | null;
  readonly channel?: LocalChannelFactory | null;
  readonly user?: string | null;
  readonly maxAge?: number;
  readonly queryMaxAge?: LocalQueryMaxAge;
  readonly maxBytes?: number;
}
```

### `LocalLockManager`

`interface` · `src/types.ts`

```ts
interface LocalLockManager {
  request(name: string, callback: () => Promise<void>): Promise<void>;
}
```

### `LocalMutationOutcome`

`type` · `src/types.ts`

```ts
type LocalMutationOutcome<TData = unknown> =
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
      readonly error: LocalError;
    };
```

### `LocalMutateOptions`

`interface` · `src/types.ts`

```ts
interface LocalMutateOptions {
  readonly variables: Variables;
  readonly optimistic?: Variables;
}
```

### `LocalPersistOptions`

`interface` · `src/types.ts`

```ts
interface LocalPersistOptions {
  readonly delayMs?: number;
  readonly maxDelayMs?: number;
  readonly schedule?: LocalScheduler;
}
```

### `LocalQueryMaxAge`

`type` · `src/types.ts`

```ts
type LocalQueryMaxAge =
  | Readonly<Record<string, number>>
  | ((artifact: Artifact, variables: Variables) => number | undefined);
```

### `LocalRetryOptions`

`interface` · `src/types.ts`

```ts
interface LocalRetryOptions {
  readonly initialDelayMs?: number;
  readonly maxDelayMs?: number;
  readonly factor?: number;
}
```

### `LocalScheduler`

`type` · `src/types.ts`

```ts
type LocalScheduler = (run: () => void, delayMs: number) => () => void;
```

### `LocalSnapshot`

`interface` · `src/types.ts`

```ts
interface LocalSnapshot {
  readonly v: 2;
  readonly scope?: string;
  readonly cache: SerializedCache;
  readonly queue: readonly StoredMutation[];
  readonly lastSyncedAt: number | null;
  readonly confirmed?: readonly ConfirmedMutation[];
  readonly meta?: LocalSnapshotMeta;
}
```

### `LocalSnapshotMeta`

`interface` · `src/types.ts`

```ts
interface LocalSnapshotMeta {
  readonly documents: readonly StoredDocumentMeta[];
}
```

### `LocalStatus`

`interface` · `src/types.ts`

```ts
interface LocalStatus {
  readonly online: boolean;
  readonly pending: number;
  readonly syncing: boolean;
  readonly lastSyncedAt: number | null;
  readonly error: LocalError | null;
  readonly awaitingCredentials: boolean;
  readonly coordinated: boolean;
  readonly user: string | null | undefined;
  readonly unscopedPending: number;
  readonly durable: boolean;
}
```

### `OnlineSource`

`type` · `src/types.ts`

```ts
type OnlineSource = () => boolean;
```

### `StoredDocumentMeta`

`interface` · `src/types.ts`

```ts
interface StoredDocumentMeta {
  readonly key: string;
  readonly fetchedAt: number;
  readonly lastUsedAt: number;
  readonly expiresAt?: number;
  readonly fields: Readonly<Record<RecordId, readonly string[]>>;
  readonly pages?: readonly PageKey[];
}
```

### `StoredMutation`

`interface` · `src/types.ts`

```ts
interface StoredMutation {
  readonly id: string;
  readonly artifact: Artifact<"mutation">;
  readonly variables: Variables;
  readonly optimistic?: Variables;
  readonly createdAt: number;
  readonly attempts: number;
  readonly sent?: true;
  readonly user?: string;
  readonly parked?: LocalError;
  readonly parkRevision?: number;
}
```

Re-exported from [`@flamme-graphql/runtime`](/api-reference/runtime): [`SerializedCache`](/api-reference/runtime#serializedcache).

## `@flamme-graphql/local/vue`

The Vue binding of the local-first store: the plugin, the sync handle, and the per-call mutation handle. `vue` is a peer dependency of this entry point only.

### `LOCAL_KEY`

`const` · `src/vue.ts`

```ts
const LOCAL_KEY: InjectionKey<LocalFirst>;
```

### `localFirstKey`

`function` · `src/vue.ts`

```ts
function localFirstKey(name: string): InjectionKey<LocalFirst>;
```

### `localFirstPlugin`

`function` · `src/vue.ts`

```ts
function localFirstPlugin(local: LocalFirst): {
  install(app: App): void;
};
```

### `LocalFirstHandle`

`interface` · `src/vue.ts`

```ts
interface LocalFirstHandle {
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
  mutate<TData = unknown>(
    artifact: Artifact<"mutation", TData>,
    options: LocalMutateOptions,
  ): Promise<LocalMutationOutcome<TData>>;
  flush(): Promise<void>;
  discard(id: string): Promise<void>;
  retry(): Promise<void>;
  resume(): Promise<void>;
  setUser(user: string | null): Promise<void>;
}
```

### `LocalMutationHandle`

`interface` · `src/vue.ts`

```ts
interface LocalMutationHandle {
  mutate<TData = unknown>(
    artifact: Artifact<"mutation", TData>,
    options: LocalMutateOptions,
  ): Promise<LocalMutationOutcome<TData>>;
  readonly pending: ComputedRef<boolean>;
  readonly result: ShallowRef<LocalMutationOutcome | null>;
}
```

### `useLocalMutation`

`function` · `src/vue.ts`

```ts
function useLocalMutation(name?: string): LocalMutationHandle;
```

### `useLocalFirst`

`function` · `src/vue.ts`

```ts
function useLocalFirst(name?: string): LocalFirstHandle;
```

## `@flamme-graphql/local/server`

**Server only.** The receipt contract of the local-first queue, framework-agnostic: read the idempotency extensions, run a mutation at most once per user and key inside your own database transaction, and answer each refusal with its status.

### `IdempotencyRequest`

`interface` · `src/server.ts`

```ts
interface IdempotencyRequest {
  readonly key: string;
  readonly replayOnly: boolean;
  readonly queuedFor: string | null;
}
```

### `ReceiptResult`

`interface` · `src/server.ts`

```ts
interface ReceiptResult {
  readonly data?: unknown;
  readonly errors?: readonly unknown[];
}
```

### `Receipt`

`interface` · `src/server.ts`

```ts
interface Receipt {
  readonly fingerprint: string;
  readonly result: ReceiptResult;
}
```

### `ReceiptTransaction`

`interface` · `src/server.ts`

```ts
interface ReceiptTransaction<TransactionContext> {
  readonly context: TransactionContext;
  read(): Promise<Receipt | undefined>;
  write(receipt: Receipt): Promise<void>;
}
```

### `ReceiptStore`

`interface` · `src/server.ts`

```ts
interface ReceiptStore<Context, TransactionContext = Context> {
  transaction<T>(
    context: Context,
    scope: string,
    key: string,
    run: (transaction: ReceiptTransaction<TransactionContext>) => Promise<T>,
  ): Promise<T>;
}
```

### `IdempotentOutcome`

`type` · `src/server.ts`

```ts
type IdempotentOutcome =
  | {
      readonly kind: "executed";
      readonly result: ReceiptResult;
    }
  | {
      readonly kind: "replayed";
      readonly result: ReceiptResult;
    }
  | {
      readonly kind: IdempotencyRefusal;
    };
```

### `RunIdempotentOptions`

`interface` · `src/server.ts`

```ts
interface RunIdempotentOptions<Context, TransactionContext> {
  readonly store: ReceiptStore<Context, TransactionContext>;
  readonly context: Context;
  readonly scope: string;
  readonly request: IdempotencyRequest;
  readonly fingerprint: string;
  readonly acceptedFingerprints?: readonly string[];
  execute(context: TransactionContext): Promise<ReceiptResult>;
}
```

### `readIdempotency`

`function` · `src/server.ts`

```ts
function readIdempotency(extensions: unknown): IdempotencyRequest | null;
```

### `fingerprintOf`

`function` · `src/server.ts`

```ts
function fingerprintOf(
  document: string,
  operationName: string | null | undefined,
  variables: Readonly<Record<string, unknown>> | null | undefined,
): string;
```

### `runIdempotent`

`function` · `src/server.ts`

```ts
async function runIdempotent<Context, TransactionContext>(
  options: RunIdempotentOptions<Context, TransactionContext>,
): Promise<IdempotentOutcome>;
```

### `refusalOf`

`function` · `src/server.ts`

```ts
function refusalOf(kind: IdempotencyRefusal): {
  readonly status: number;
  readonly code: string;
  readonly message: string;
};
```

### `createMemoryReceiptStore`

`function` · `src/server.ts`

```ts
function createMemoryReceiptStore<Context>(): ReceiptStore<Context>;
```

### `IDEMPOTENCY_KEY_EXTENSION`

`const` · `src/protocol.ts`

```ts
const IDEMPOTENCY_KEY_EXTENSION = "idempotencyKey";
```

### `IDEMPOTENCY_REFUSALS`

`const` · `src/protocol.ts`

```ts
const IDEMPOTENCY_REFUSALS = {
  missing: { status: 404, code: "IDEMPOTENCY_RECEIPT_NOT_FOUND" },
  conflict: { status: 422, code: "IDEMPOTENCY_KEY_REUSED" },
  user: { status: 409, code: "QUEUED_FOR_ANOTHER_USER" },
} as const;
```

### `QUEUED_FOR_EXTENSION`

`const` · `src/protocol.ts`

```ts
const QUEUED_FOR_EXTENSION = "queuedFor";
```

### `REPLAY_ONLY_EXTENSION`

`const` · `src/protocol.ts`

```ts
const REPLAY_ONLY_EXTENSION = "replayOnly";
```

### `IdempotencyRefusal`

`type` · `src/protocol.ts`

```ts
type IdempotencyRefusal = keyof typeof IDEMPOTENCY_REFUSALS;
```

## `@flamme-graphql/local/envelop`

**Server only.** The receipt contract as an envelop plugin for GraphQL Yoga. `@envelop/core` and `graphql` are optional peer dependencies used by this entry point only.

### `IdempotencyPluginOptions`

`interface` · `src/envelop.ts`

```ts
interface IdempotencyPluginOptions<Context, TransactionContext = Context> {
  readonly store: ReceiptStore<Context, TransactionContext>;
  readonly scope: (context: Context) => string | Promise<string>;
  readonly extensions?: (context: Context) => unknown;
}
```

### `useIdempotency`

`function` · `src/envelop.ts`

```ts
function useIdempotency<Context extends Record<string, any>, TransactionContext = Context>(
  options: IdempotencyPluginOptions<Context, TransactionContext>,
): Plugin<Context>;
```

Also exported from `@flamme-graphql/local/server`: [`IDEMPOTENCY_REFUSALS`](/api-reference/local#idempotency-refusals).

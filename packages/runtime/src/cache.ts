/**
 * The normalized cache (§6, D4): the §6 declarations of the public cache surface.
 *
 * The interfaces (`CacheLayer`, `CacheConfig`, `ReadOptions`, `WriteOptions`, `ListHandle`,
 * `ConnectionSnapshot`, …) are declared here and are the contract every other package compiles
 * against; the classes and functions are implemented under `./cache/**` and re-exported from this
 * module, so `@flamme-graphql/runtime` exposes exactly the §6 names. `RecordId`, `FragmentKey` and
 * `Variables` are the §3.2 declarations, imported rather than re-declared (F9).
 */
import type {
  FragmentKey,
  ListInsertMode,
  ListOperation,
  RecordId,
  SubscriptionSelection,
  Variables,
} from './artifact.js';
import type { CacheCapabilities } from './capabilities.js';
import type { ScalarCodecs } from './scalars.js';

export interface CacheLayer {
  readonly id: number;
  readonly optimistic: boolean;
  /** recordId → field → value */
  readonly fields: Map<string, Map<string, unknown>>;
  /** recordId → field → record id(s) (with `null` slots preserved in nullable lists) */
  readonly links: Map<string, Map<string, string | (string | null)[] | null>>;
  readonly deleted: Set<RecordId>;
  /**
   * Every `@list` operation recorded on this layer in application order; kept mutable so plugins
   * and `serialize` observe appends made through `storage.recordOperation`.
   */
  readonly operations: ListOperation[];
}

export interface StorageSnapshot {
  readonly records: Readonly<Record<RecordId, Readonly<Record<string, unknown>>>>;
  readonly links: Readonly<
    Record<RecordId, Readonly<Record<string, string | readonly (string | null)[] | null>>>
  >;
}

export { InMemoryStorage } from './cache/storage.js';

/** The facade over the storage: the only cache object the rest of the runtime touches. */
export { Cache } from './cache/full.js';
export { createModularCache } from './cache/index.js';

/** Builds a field key from the field name and its arguments, with argument names sorted. */
export { computeKey } from './cache/keys.js';
/** Resolves `$var` occurrences in a `keyRaw` while tracking string state. */
export { evaluateKey } from './cache/keys.js';
/** Joins the key field values with `__`, or falls back for a key-less connection field (§6.3). */
export { computeID } from './cache/keys.js';
/** `config.keys[type]` → `config.defaultKeys` → `['id']`, filtered to fields the type has. */
export { keyFieldsForType } from './cache/keys.js';

/** Garbage collection tuning passed via `CacheConfig.gc`, `ClientConfig.gc`, or `createFlamme`. */
export interface CacheGcConfig {
  /** Records above which a collection evicts least-recently-touched unpinned records; default 10 000. */
  readonly maxRecords?: number;
  /** Called with the evicted record ids, oldest first, after the cache drops them. */
  readonly onEvict?: (recordIds: readonly RecordId[]) => void;
}

export interface CacheConfig {
  /** Type name → key fields. Produced by the compiler (schema `@key` wins over `config.types`) and passed in. */
  readonly keys?: Readonly<Record<string, readonly string[]>>;
  readonly defaultKeys?: readonly string[];
  /** Unkeyed embedded object types opted into field-level merging (`cacheMerge` from `$flamme`). */
  readonly mergeTypes?: readonly string[] | ReadonlySet<string>;
  readonly scalars?: ScalarCodecs;
  /** Milliseconds after which a read is stale. Default `'infinite'`: staleness is invalidation-driven. */
  readonly staleTime?: number | 'infinite';
  /** Cache garbage collection budget and eviction hook. */
  readonly gc?: CacheGcConfig;
  /**
   * Hash of the compiled GraphQL schema (`schemaHash` from `.flamme/runtime/index.ts`), folded into
   * the default snapshot compatibility scope.
   */
  readonly schemaHash?: string;
  /**
   * Snapshot compatibility scope override. When omitted, the cache derives a scope hash from its
   * `schemaHash`, resolved `keys`, `defaultKeys`, and snapshot format version.
   */
  readonly scope?: string;
  /**
   * Optional runtime capability hooks. Omitting a hook on `new Cache()` defaults to full behavior;
   * `createModularCache()` enables only the hooks passed here.
   */
  readonly capabilities?: CacheCapabilities;
}

export interface ReadOptions {
  readonly selection: SubscriptionSelection;
  /** Default `_ROOT_`. */
  readonly parent?: RecordId;
  readonly variables?: Variables;
  /** `true` (the default) returns only `visible` fields plus the ` $fragments` marker. */
  readonly mask?: boolean;
  /** Produce a loading frame instead of stored values (D3). */
  readonly loading?: boolean;
  /**
   * When `true`, computes whole-operation `fetchPartial` in the same walk (checking masked child
   * fields and spread fragments without adding subscription dependencies or allocating objects).
   */
  readonly checkFetch?: boolean;
  /**
   * `true` when reading a `@partial` document: unknown linked list rows read as `undefined`
   * (distinct from server-returned `null` slots), and missing `@required` fields remain missing
   * rather than cascading `null`.
   */
  readonly partialDocument?: boolean;
  /**
   * Optional deferred request id stamped onto ` $fragments` markers along with the response path
   * so sibling components rendering the same entity distinguish their own deferred occurrence.
   */
  readonly deferredRequestId?: number;
  /** Starting response path prepended when propagating `deferredRequestId` through nested fragments. */
  readonly deferredBasePath?: readonly (string | number)[];
  /**
   * Previous snapshot for structural sharing (§6.5 rule 1). Supplied by the **subscription
   * registry**, which owns one last-snapshot slot per `FragmentKey`; a caller that reads without
   * going through a subscription passes nothing and gets a fresh object graph.
   */
  readonly previous?: unknown;
  readonly layer?: CacheLayer;
  /** Document-level scalar codecs merged beneath `CacheConfig.scalars`. */
  readonly scalars?: ScalarCodecs;
}

export interface ReadResult<TData> {
  readonly data: TData | null;
  readonly partial: boolean;
  /** Whole-operation fetch incompleteness when `checkFetch` was enabled, else equal to `partial`. */
  readonly fetchPartial?: boolean;
  readonly stale: boolean;
  readonly hasData: boolean;
  /** Field keys actually resolved; the registry uses this for field-level granularity. */
  readonly readFields: readonly string[];
  /** Response path of a `@required` field whose stored `null` cascaded to the root of this read. */
  readonly requiredNullPath?: readonly (string | number)[];
  /** First missing visible field name encountered during the read, used for optimistic DEV warnings. */
  readonly missingField?: string;
  /** `true` when at least one missing visible field was not annotated with `@loading`. */
  readonly unannotatedMissing?: boolean;
  /** `true` when this read observed at least one field, link, list, or deletion from an optimistic overlay. */
  readonly optimisticTouched?: boolean;
}

export interface WriteOptions {
  readonly selection: SubscriptionSelection;
  readonly data: unknown;
  readonly parent?: RecordId;
  readonly variables?: Variables;
  readonly layer?: CacheLayer;
  readonly applyUpdates?: readonly ('append' | 'prepend')[];
  /** `true` when `data` holds typed client-side optimistic values that must be marshalled to wire format. */
  readonly optimistic?: boolean;
  /** Document-level scalar codecs merged beneath `CacheConfig.scalars` for optimistic writes. */
  readonly scalars?: ScalarCodecs;
}

export interface WriteResult {
  readonly records: readonly RecordId[];
  readonly fields: readonly string[];
  /** Fragment keys whose data changed because of this write (§6.12). */
  readonly dirty: readonly FragmentKey[];
}

export interface SubscriptionSpec {
  readonly key: FragmentKey;
  readonly rootType: string;
  readonly selection: SubscriptionSelection;
  readonly parentID: RecordId;
  readonly variables: () => Variables;
  readonly onMessage: (message: CacheMessage) => void;
  /** Document-level scalar codecs merged beneath `CacheConfig.scalars`. */
  readonly scalars?: ScalarCodecs;
}

export type CacheMessage =
  | { readonly kind: 'update'; readonly data: unknown }
  | { readonly kind: 'refetch'; readonly session?: unknown };

/** Options for cache invalidation methods (`refresh`, `markTypeStale`). */
export interface InvalidateOptions {
  /** When `true`, emit `{ kind: 'refetch' }` so active subscribed queries refetch from the network. */
  readonly refetch?: boolean;
}

/** A direct field value or an updater function receiving the field's current cached value. */
export type CacheFieldModifier =
  | ((current: unknown) => unknown)
  | string
  | number
  | boolean
  | null
  | undefined
  | readonly unknown[]
  | Readonly<Record<string, unknown>>;

export { CacheSubscriptions, subscriptionEntriesOf } from './cache/subscriptions.js';
export type { SubscriptionEntrySnapshot } from './cache/subscriptions.js';

export { ListManager } from './cache/lists.js';
export { opaqueListID } from './cache/list-keys.js';

export interface ListMutationOptions {
  readonly layer?: CacheLayer;
  /** Override page-boundary holding for this insert (`'boundary'` default, `'visible'` immediate). */
  readonly insert?: ListInsertMode;
}

export interface ListHandle {
  readonly name: string;
  readonly type: string;
  readonly connection: boolean;
  insert(recordId: RecordId, position: 'first' | 'last', options?: ListMutationOptions): void;
  remove(recordId: RecordId, options?: { layer?: CacheLayer }): void;
  toggle(recordId: RecordId, options?: ListMutationOptions): void;
  upsert(recordId: RecordId, position: 'first' | 'last', options?: ListMutationOptions): void;
  delete(recordId: RecordId, options?: { layer?: CacheLayer }): void;
  /** In-place field edit on a list entry, applied as a layer write. */
  modify(
    recordId: RecordId,
    fields: Readonly<Record<string, unknown>>,
    options?: { layer?: CacheLayer },
  ): void;
  ids(): readonly RecordId[];
}

export interface ListSnapshot {
  readonly name: string;
  readonly type: string;
  readonly connection: boolean;
  readonly ids: readonly RecordId[];
}

export interface PageInfo {
  readonly startCursor: string | null;
  readonly endCursor: string | null;
  readonly hasNextPage: boolean;
  readonly hasPreviousPage: boolean;
}

export interface ConnectionSnapshot {
  readonly path: readonly string[];
  readonly ids: readonly RecordId[];
  readonly edges: readonly { readonly cursor: string | null; readonly id: RecordId }[];
  readonly pageInfo: PageInfo;
  readonly complete: boolean;
}

export { extractPageInfo } from './cache/pages.js';

/**
 * The imperative page helpers the Vue layer builds its handle on. Deliberately **not reactive**:
 * `runtime` has no Vue dependency (§2.2 rule 3).
 */
export { countPage } from './cache/pages.js';
export { cursorHandlers, offsetHandlers } from './cache/page-handlers.js';
export type { OffsetHandlers } from './cache/pages.js';

export { StaleManager } from './cache/stale.js';

export { GarbageCollector } from './cache/gc.js';
export type { GarbageCollectorOptions } from './cache/gc.js';

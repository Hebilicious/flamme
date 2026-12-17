/**
 * Serialize and hydrate (§6.10).
 *
 * There is exactly **one** snapshot format and it is the storage format: records plus links, exactly
 * the shape `InMemoryStorage.serialize()` produces. `Cache.serialize()` returns the same two tables
 * plus the list, page and timestamp metadata; it never interleaves links into the record table.
 */
import type { RecordId } from './artifact.js';
import type { PageInfo } from './cache.js';
import { SnapshotScopeMismatchError } from './errors.js';

/** `<document name>.<field path joined by '.'>|<root key raw>`. */
export type PageKey = string;

export interface SerializedPage {
  readonly path: readonly string[];
  readonly ids: readonly RecordId[];
  readonly edges: readonly { readonly cursor: string | null; readonly id: RecordId }[];
  readonly pageInfo: PageInfo;
  readonly complete: boolean;
  readonly mode: 'SinglePage' | 'Infinite';
}

/** One named list's membership in a snapshot, with the registration a reload needs (§6.7). */
export interface SerializedList {
  readonly type: string;
  readonly connection: boolean;
  readonly ids: readonly RecordId[];
}

/** One record's field entry: scalars and inlined embedded objects, keys sorted. */
export type SerializedRecordFields = Readonly<Record<string, unknown>>;

/** One record's link entry: `field → RecordId | RecordId[] | null`, keys sorted. */
export type SerializedRecordLinks = Readonly<Record<string, string | readonly string[] | null>>;

export interface SerializedCache {
  readonly v: 2;
  readonly compiler: string;
  /** Compatibility scope: hash of schema, key config and format, or an app-supplied override. */
  readonly scope?: string;
  /** `Record<RecordId, Record<field, value>>` — scalars and **inlined embedded objects** only. */
  readonly records: Readonly<Record<RecordId, SerializedRecordFields>>;
  /** `Record<RecordId, Record<field, RecordId | RecordId[] | null>>` — one entry per composite link. */
  readonly links: Readonly<Record<RecordId, SerializedRecordLinks>>;
  readonly lists: Readonly<Record<string, SerializedList>>;
  readonly pages: Readonly<Record<PageKey, SerializedPage>>;
  readonly fetchedAt: number;
}

/** Bounds enforced atomically by `hydrate` before writing to the cache. */
export interface SnapshotLimits {
  readonly maxBytes?: number;
  readonly maxRecords?: number;
  readonly maxFieldsPerRecord?: number;
  readonly maxLists?: number;
  readonly maxPages?: number;
  readonly maxCollectionLength?: number;
  readonly maxStringLength?: number;
  readonly maxDepth?: number;
}

/** Conservative hydration defaults applied when `hydrate` receives no custom limits. */
export const DEFAULT_SNAPSHOT_LIMITS: Readonly<Required<SnapshotLimits>> = Object.freeze({
  maxBytes: 16 * 1024 * 1024,
  maxRecords: 50_000,
  maxFieldsPerRecord: 1_000,
  maxLists: 1_000,
  maxPages: 10_000,
  maxCollectionLength: 10_000,
  maxStringLength: 1_048_576,
  maxDepth: 32,
});

/** How `hydrate` combines a snapshot with data already in the base layer. */
export type HydrateMergeMode = 'preserve' | 'replace';

/** Options accepted by `Cache.hydrate`, `Cache.hydrateJSON`, and `Client.hydrate`. */
export interface HydrateOptions {
  /**
   * `'preserve'` (default) keeps existing base records, links, lists and pages and adds what is
   * missing. `'replace'` resets the base layer to the snapshot. Optimistic layers are never touched.
   */
  readonly merge?: HydrateMergeMode;
  /** Size and nesting limits checked atomically before writing. */
  readonly limits?: SnapshotLimits;
}

/** Inputs used to derive a deterministic cache snapshot compatibility scope. */
export interface SnapshotScopeInput {
  readonly keys?: Readonly<Record<string, readonly string[]>>;
  readonly defaultKeys?: readonly string[];
  readonly schemaHash?: string;
  readonly version?: number;
}

/** Computes a deterministic compatibility scope hash from format version, schema hash, and key config. */
export function computeSnapshotScope(input: SnapshotScopeInput = {}): string {
  const version = input.version ?? 2;
  const defaultKeys = input.defaultKeys ?? ['id'];
  const keys = input.keys ?? {};
  const sortedKeys = Object.keys(keys)
    .toSorted()
    .map((type) => [type, keys[type] ?? []]);
  const canonical = JSON.stringify({
    v: version,
    schemaHash: input.schemaHash ?? '',
    defaultKeys,
    keys: sortedKeys,
  });
  return `s${version}:${fnv1aPair(canonical)}`;
}

/**
 * Checks whether a snapshot's `scope` matches `expectedScope`, returning a
 * {@link SnapshotScopeMismatchError} (`FLM4022`) on mismatch or `null` when compatible.
 */
export function checkSnapshotScope(
  scope: string | undefined,
  expectedScope: string,
  requireScope = false,
): SnapshotScopeMismatchError | null {
  if (scope !== undefined) {
    if (scope !== expectedScope) {
      return new SnapshotScopeMismatchError(
        `Cannot hydrate the cache: snapshot scope "${scope}" does not match expected scope "${expectedScope}". The cache was left untouched.`,
        scope,
        expectedScope,
        {
          hint: 'discard the old snapshot and regenerate it against the current schema and key configuration',
        },
      );
    }
    return null;
  }
  if (requireScope) {
    return new SnapshotScopeMismatchError(
      `Cannot hydrate the cache: snapshot scope missing does not match expected scope "${expectedScope}". The cache was left untouched.`,
      null,
      expectedScope,
      {
        hint: 'discard the old snapshot and regenerate it against the current schema and key configuration',
      },
    );
  }
  return null;
}

/** Two independent 32-bit FNV-1a passes formatted as 16 lowercase hex chars. */
function fnv1aPair(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x050c5d1f;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code;
    h2 = Math.imul(h2, 0x01000193);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * What changed in a snapshot since the previous changes were drained (§6.10).
 *
 * A consumer that writes the snapshot somewhere (a durable store, a worker, an SSR payload) keeps
 * the previous encoding and re-encodes only these entries instead of walking the cache again.
 * `full` means "this change cannot be described as a delta" (the cache was hydrated or reset) and
 * carries the whole snapshot instead, so a consumer can never silently miss a change.
 *
 * A `null` entry means the record, list or page **left** the snapshot: a record whose last field was
 * deleted, a list that stopped being registered, or a page that is no longer base-only (rule 6).
 */
export type SerializedChanges =
  | {
      readonly full: true;
      /** The whole snapshot, in `Cache.serialize()`'s shape. */
      readonly snapshot: SerializedCache;
    }
  | {
      readonly full: false;
      readonly v: 2;
      readonly compiler: string;
      readonly scope?: string;
      readonly fetchedAt: number;
      /** Records whose field entry changed; `null` when the record left the snapshot. */
      readonly records: ReadonlyMap<RecordId, SerializedRecordFields | null>;
      /** Records whose link entry changed; `null` when the record left the snapshot. */
      readonly links: ReadonlyMap<RecordId, SerializedRecordLinks | null>;
      /** Registered lists whose registration or membership changed; `null` when unregistered. */
      readonly lists: ReadonlyMap<string, SerializedList | null>;
      /** Pages whose snapshot changed; `null` when the page left the snapshot. */
      readonly pages: ReadonlyMap<PageKey, SerializedPage | null>;
    };

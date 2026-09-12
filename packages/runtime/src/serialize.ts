/**
 * Serialize and hydrate (§6.10).
 *
 * There is exactly **one** wire format and it is the storage format: records plus links, exactly
 * the shape `InMemoryStorage.serialize()` produces. `Cache.serialize()` returns the same two tables
 * plus the list, page and timestamp metadata; it never interleaves links into the record table.
 */
import type { RecordId } from './artifact.js';
import type { PageInfo } from './cache.js';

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

export interface SerializedCache {
  readonly v: 1;
  readonly compiler: string;
  /** `Record<RecordId, Record<field, value>>` — scalars and **inlined embedded objects** only. */
  readonly records: Readonly<Record<RecordId, Readonly<Record<string, unknown>>>>;
  /** `Record<RecordId, Record<field, RecordId | RecordId[] | null>>` — one entry per composite link. */
  readonly links: Readonly<
    Record<RecordId, Readonly<Record<string, string | readonly string[] | null>>>
  >;
  readonly lists: Readonly<
    Record<
      string,
      { readonly type: string; readonly connection: boolean; readonly ids: readonly RecordId[] }
    >
  >;
  readonly pages: Readonly<Record<PageKey, SerializedPage>>;
  readonly fetchedAt: number;
}

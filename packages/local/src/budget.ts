/**
 * Persistence lifetime (`maxAge`) and byte budget (`maxBytes`) pruning for `@flamme-graphql/local`.
 *
 * All functions here are pure transforms over {@link LocalSnapshot} and {@link SerializedCache}:
 * - Per-field expiry keeps every `(recordId, fieldKey)` referenced by at least one non-expired
 *   document (longest-lived expiry per field).
 * - Byte-budget eviction drops expired documents first, skips an oversized single new response
 *   without evicting existing documents, then evicts least-recently-used documents while preserving
 *   every record/field still referenced by kept documents and never evicting pending mutations.
 */
import type {
  PageKey,
  RecordId,
  SerializedCache,
  SerializedList,
  SerializedPage,
  SerializedRecordFields,
  SerializedRecordLinks,
} from '@flamme-graphql/runtime';
import { encodeSnapshot } from './snapshot.js';
import type {
  ConfirmedMutation,
  LocalSnapshot,
  LocalSnapshotMeta,
  StoredDocumentMeta,
  StoredMutation,
} from './types.js';

const encoder = new TextEncoder();

export function utf8ByteLength(value: string): number {
  return encoder.encode(value).byteLength;
}

/** Groups `(recordId, fieldKey)` pairs into a canonical deduplicated record map. */
export function groupFieldRefs(
  refs: readonly (readonly [RecordId, string])[],
): Readonly<Record<RecordId, readonly string[]>> {
  const byRecord = new Map<RecordId, Set<string>>();
  for (const [recordId, fieldKey] of refs) {
    let set = byRecord.get(recordId);
    if (set === undefined) {
      set = new Set();
      byRecord.set(recordId, set);
    }
    set.add(fieldKey);
  }
  const out: Record<RecordId, readonly string[]> = {};
  for (const recordId of [...byRecord.keys()].toSorted()) {
    out[recordId] = [...byRecord.get(recordId)!].toSorted();
  }
  return out;
}

function subtractFields(
  fields: Readonly<Record<RecordId, readonly string[]>>,
  covered: Readonly<Record<RecordId, readonly string[]>>,
): { readonly fields: Readonly<Record<RecordId, readonly string[]>>; readonly empty: boolean } {
  const out: Record<RecordId, readonly string[]> = {};
  let empty = true;
  for (const [recordId, keys] of Object.entries(fields)) {
    const coveredSet = new Set(covered[recordId] ?? []);
    const remaining = keys.filter((key) => !coveredSet.has(key));
    if (remaining.length > 0) {
      out[recordId] = remaining;
      empty = false;
    }
  }
  return { fields: out, empty };
}

function mergeFieldMaps(
  first: Readonly<Record<RecordId, readonly string[]>>,
  second: Readonly<Record<RecordId, readonly string[]>>,
): Readonly<Record<RecordId, readonly string[]>> {
  const byRecord = new Map<RecordId, Set<string>>();
  for (const source of [first, second]) {
    for (const [recordId, keys] of Object.entries(source)) {
      let set = byRecord.get(recordId);
      if (set === undefined) {
        set = new Set();
        byRecord.set(recordId, set);
      }
      for (const key of keys) {
        set.add(key);
      }
    }
  }
  const out: Record<RecordId, readonly string[]> = {};
  for (const recordId of [...byRecord.keys()].toSorted()) {
    out[recordId] = [...byRecord.get(recordId)!].toSorted();
  }
  return out;
}

function mergePages(
  first: readonly PageKey[] | undefined,
  second: readonly PageKey[],
): readonly PageKey[] {
  return [...new Set([...(first ?? []), ...second])].toSorted();
}

/**
 * Updates retired ownership entries for `docKey` when a network refetch replaces `previous` with
 * `nextFields`/`nextPages`:
 * - Strips fields/pages now re-owned by `nextFields`/`nextPages` from every retired entry of
 *   `docKey`, deleting entries that become empty so alternating responses stay O(1).
 * - Merges dropped fields/pages into a bucket keyed by `previous.expiresAt` (never a restartable
 *   counter, so restore cannot collide keys).
 * - Collapses already-expired retired buckets (`expiresAt <= now`) into one expired bucket so
 *   repeated polling never grows metadata without bound.
 */
export function reconcileRetiredDocuments(
  documents: Map<string, StoredDocumentMeta>,
  docKey: string,
  previous: StoredDocumentMeta | undefined,
  nextFields: Readonly<Record<RecordId, readonly string[]>>,
  nextPages: readonly PageKey[],
  now: number,
): void {
  const prefix = `${docKey}::retired:`;
  const expiredBucketKey = `${prefix}expired`;
  const nextPageSet = new Set(nextPages);
  let expiredBucket: StoredDocumentMeta | undefined;

  const mergeIntoExpired = (entry: StoredDocumentMeta, pages: readonly PageKey[]): void => {
    const mergedFields =
      expiredBucket === undefined
        ? entry.fields
        : mergeFieldMaps(expiredBucket.fields, entry.fields);
    const mergedPages = mergePages(expiredBucket?.pages, pages);
    expiredBucket = {
      key: expiredBucketKey,
      fetchedAt:
        expiredBucket === undefined
          ? entry.fetchedAt
          : Math.min(expiredBucket.fetchedAt, entry.fetchedAt),
      lastUsedAt:
        expiredBucket === undefined
          ? entry.lastUsedAt
          : Math.min(expiredBucket.lastUsedAt, entry.lastUsedAt),
      expiresAt: 0,
      fields: mergedFields,
      ...(mergedPages.length === 0 ? {} : { pages: mergedPages }),
    };
  };

  for (const [key, entry] of Array.from(documents.entries())) {
    if (!key.startsWith(prefix)) {
      continue;
    }
    const reduced = subtractFields(entry.fields, nextFields);
    const remainingPages = (entry.pages ?? []).filter((pageKey) => !nextPageSet.has(pageKey));
    if (reduced.empty && remainingPages.length === 0) {
      documents.delete(key);
      continue;
    }
    const updated: StoredDocumentMeta = {
      key: entry.key,
      fetchedAt: entry.fetchedAt,
      lastUsedAt: entry.lastUsedAt,
      ...(entry.expiresAt === undefined ? {} : { expiresAt: entry.expiresAt }),
      fields: reduced.fields,
      ...(remainingPages.length === 0 ? {} : { pages: remainingPages }),
    };
    if (key === expiredBucketKey || (updated.expiresAt !== undefined && updated.expiresAt <= now)) {
      documents.delete(key);
      mergeIntoExpired(updated, remainingPages);
    } else {
      documents.set(key, updated);
    }
  }
  if (expiredBucket !== undefined) {
    documents.set(expiredBucketKey, expiredBucket);
  }

  if (previous === undefined) {
    return;
  }
  const dropped = diffDroppedDocument(previous, nextFields, nextPages);
  if (dropped === null) {
    return;
  }
  const isAlreadyExpired = previous.expiresAt !== undefined && previous.expiresAt <= now;
  const bucketKey = isAlreadyExpired
    ? expiredBucketKey
    : `${prefix}${previous.expiresAt === undefined ? 'none' : String(previous.expiresAt)}`;

  const existing = documents.get(bucketKey);
  const mergedFields =
    existing === undefined ? dropped.fields : mergeFieldMaps(existing.fields, dropped.fields);
  const mergedPages = mergePages(existing?.pages, dropped.pages);
  documents.set(bucketKey, {
    key: bucketKey,
    fetchedAt:
      existing === undefined
        ? previous.fetchedAt
        : Math.min(existing.fetchedAt, previous.fetchedAt),
    lastUsedAt:
      existing === undefined
        ? previous.lastUsedAt
        : Math.min(existing.lastUsedAt, previous.lastUsedAt),
    ...(isAlreadyExpired
      ? { expiresAt: 0 }
      : previous.expiresAt === undefined
        ? {}
        : { expiresAt: previous.expiresAt }),
    fields: mergedFields,
    ...(mergedPages.length === 0 ? {} : { pages: mergedPages }),
  });

  const bucketExpires = isAlreadyExpired ? 0 : (previous.expiresAt ?? Number.POSITIVE_INFINITY);
  const droppedPageSet = new Set(dropped.pages);
  for (const [key, entry] of Array.from(documents.entries())) {
    if (!key.startsWith(prefix) || key === bucketKey) {
      continue;
    }
    const entryExpires = entry.expiresAt ?? Number.POSITIVE_INFINITY;
    if (entryExpires > bucketExpires) {
      continue;
    }
    const reduced = subtractFields(entry.fields, dropped.fields);
    const remainingPages = (entry.pages ?? []).filter((pageKey) => !droppedPageSet.has(pageKey));
    if (reduced.empty && remainingPages.length === 0) {
      documents.delete(key);
    } else {
      documents.set(key, {
        key: entry.key,
        fetchedAt: entry.fetchedAt,
        lastUsedAt: entry.lastUsedAt,
        ...(entry.expiresAt === undefined ? {} : { expiresAt: entry.expiresAt }),
        fields: reduced.fields,
        ...(remainingPages.length === 0 ? {} : { pages: remainingPages }),
      });
    }
  }
}

function diffDroppedDocument(
  previous: StoredDocumentMeta,
  nextFields: Readonly<Record<RecordId, readonly string[]>>,
  nextPages: readonly PageKey[],
): {
  readonly fields: Readonly<Record<RecordId, readonly string[]>>;
  readonly pages: readonly PageKey[];
} | null {
  const reduced = subtractFields(previous.fields, nextFields);
  const nextPageSet = new Set(nextPages);
  const droppedPages = (previous.pages ?? []).filter((pageKey) => !nextPageSet.has(pageKey));
  if (reduced.empty && droppedPages.length === 0) {
    return null;
  }
  return { fields: reduced.fields, pages: droppedPages };
}

function collectRefs(documents: readonly StoredDocumentMeta[]): {
  readonly fields: Map<RecordId, Set<string>>;
  readonly pages: Set<PageKey>;
} {
  const fields = new Map<RecordId, Set<string>>();
  const pages = new Set<PageKey>();
  for (const doc of documents) {
    for (const [recordId, keys] of Object.entries(doc.fields)) {
      let set = fields.get(recordId);
      if (set === undefined) {
        set = new Set();
        fields.set(recordId, set);
      }
      for (const key of keys) {
        set.add(key);
      }
    }
    for (const pageKey of doc.pages ?? []) {
      pages.add(pageKey);
    }
  }
  return { fields, pages };
}

/** Removes fields, links, lists, and pages exclusively referenced by `removedDocs` (not in `keptDocs`). */
function pruneExclusive(
  cache: SerializedCache,
  removedDocs: readonly StoredDocumentMeta[],
  keptDocs: readonly StoredDocumentMeta[],
): { readonly cache: SerializedCache; readonly changed: boolean } {
  if (removedDocs.length === 0) {
    return { cache, changed: false };
  }
  const kept = collectRefs(keptDocs);
  const removed = collectRefs(removedDocs);

  let changed = false;
  const nextRecords: Record<RecordId, SerializedRecordFields> = { ...cache.records };
  const nextLinks: Record<RecordId, SerializedRecordLinks> = { ...cache.links };
  const nextLists: Record<string, SerializedList> = { ...cache.lists };
  const nextPages: Record<PageKey, SerializedPage> = { ...cache.pages };

  for (const [recordId, removedFields] of removed.fields) {
    const keptFields = kept.fields.get(recordId);
    const existingFields = nextRecords[recordId];
    const existingLinks = nextLinks[recordId];

    let updatedFields: Record<string, unknown> | null =
      existingFields === undefined ? null : { ...existingFields };
    let updatedLinks: Record<string, string | readonly (string | null)[] | null> | null =
      existingLinks === undefined ? null : { ...existingLinks };

    for (const fieldKey of removedFields) {
      if (keptFields?.has(fieldKey) === true) {
        continue;
      }
      if (updatedFields !== null && Object.hasOwn(updatedFields, fieldKey)) {
        delete updatedFields[fieldKey];
        changed = true;
      }
      if (updatedLinks !== null && Object.hasOwn(updatedLinks, fieldKey)) {
        delete updatedLinks[fieldKey];
        changed = true;
      }
      if (recordId.startsWith('List:') && fieldKey === 'ids') {
        const listName = recordId.slice('List:'.length);
        if (Object.hasOwn(nextLists, listName)) {
          delete nextLists[listName];
          changed = true;
        }
      }
    }

    const remainingFieldKeys =
      updatedFields === null
        ? []
        : Object.keys(updatedFields).filter((key) => key !== '__typename');
    const remainingLinkKeys = updatedLinks === null ? [] : Object.keys(updatedLinks);

    if (remainingFieldKeys.length === 0 && remainingLinkKeys.length === 0) {
      if (Object.hasOwn(nextRecords, recordId)) {
        delete nextRecords[recordId];
        changed = true;
      }
      if (Object.hasOwn(nextLinks, recordId)) {
        delete nextLinks[recordId];
        changed = true;
      }
    } else {
      if (updatedFields !== null) {
        if (Object.keys(updatedFields).length === 0) {
          delete nextRecords[recordId];
        } else {
          nextRecords[recordId] = updatedFields;
        }
      }
      if (updatedLinks !== null) {
        if (remainingLinkKeys.length === 0) {
          delete nextLinks[recordId];
        } else {
          nextLinks[recordId] = updatedLinks;
        }
      }
    }
  }

  for (const pageKey of removed.pages) {
    if (!kept.pages.has(pageKey) && Object.hasOwn(nextPages, pageKey)) {
      delete nextPages[pageKey];
      changed = true;
    }
  }

  if (!changed) {
    return { cache, changed: false };
  }
  return {
    cache: {
      ...cache,
      records: nextRecords,
      links: nextLinks,
      lists: nextLists,
      pages: nextPages,
    },
    changed: true,
  };
}

function retainOnly(
  cache: SerializedCache,
  keptDocs: readonly StoredDocumentMeta[],
): SerializedCache {
  const kept = collectRefs(keptDocs);
  const nextRecords: Record<RecordId, SerializedRecordFields> = {};
  const nextLinks: Record<RecordId, SerializedRecordLinks> = {};
  const nextLists: Record<string, SerializedList> = {};
  const nextPages: Record<PageKey, SerializedPage> = {};

  for (const [recordId, fieldSet] of kept.fields) {
    const existingFields = cache.records[recordId];
    if (existingFields !== undefined) {
      const picked: Record<string, unknown> = {};
      for (const key of Object.keys(existingFields)) {
        if (key === '__typename' || fieldSet.has(key)) {
          picked[key] = existingFields[key];
        }
      }
      if (Object.keys(picked).length > 0) {
        nextRecords[recordId] = picked;
      }
    }
    const existingLinks = cache.links[recordId];
    if (existingLinks !== undefined) {
      const picked: Record<string, string | readonly (string | null)[] | null> = {};
      for (const key of Object.keys(existingLinks)) {
        if (fieldSet.has(key)) {
          picked[key] = existingLinks[key]!;
        }
      }
      if (Object.keys(picked).length > 0) {
        nextLinks[recordId] = picked;
      }
    }
    if (recordId.startsWith('List:') && fieldSet.has('ids')) {
      const listName = recordId.slice('List:'.length);
      const list = cache.lists[listName];
      if (list !== undefined) {
        nextLists[listName] = list;
      }
    }
  }

  for (const pageKey of kept.pages) {
    const page = cache.pages[pageKey];
    if (page !== undefined) {
      nextPages[pageKey] = page;
    }
  }

  return {
    ...cache,
    records: nextRecords,
    links: nextLinks,
    lists: nextLists,
    pages: nextPages,
  };
}

/** Drops every expired document and prunes fields/links/lists/pages no live document references. */
export function pruneExpiredCache(
  cache: SerializedCache,
  meta: LocalSnapshotMeta | undefined,
  now: number,
  globalMaxAge?: number,
): {
  readonly cache: SerializedCache;
  readonly meta: LocalSnapshotMeta | undefined;
  readonly pruned: boolean;
} {
  if (meta === undefined || meta.documents.length === 0) {
    if (
      globalMaxAge !== undefined &&
      Number.isFinite(globalMaxAge) &&
      cache.fetchedAt + globalMaxAge <= now &&
      (Object.keys(cache.records).length > 0 ||
        Object.keys(cache.links).length > 0 ||
        Object.keys(cache.lists).length > 0 ||
        Object.keys(cache.pages).length > 0)
    ) {
      return {
        cache: { ...cache, records: {}, links: {}, lists: {}, pages: {} },
        meta: undefined,
        pruned: true,
      };
    }
    return { cache, meta, pruned: false };
  }

  const live: StoredDocumentMeta[] = [];
  const expired: StoredDocumentMeta[] = [];
  for (const doc of meta.documents) {
    if (doc.expiresAt !== undefined && doc.expiresAt <= now) {
      expired.push(doc);
    } else {
      live.push(doc);
    }
  }

  if (expired.length === 0) {
    return { cache, meta, pruned: false };
  }

  const result = pruneExclusive(cache, expired, live);
  return {
    cache: result.cache,
    meta: live.length === 0 ? undefined : { documents: live },
    pruned: true,
  };
}

/** Replaces `cache` and `meta` on a snapshot without leaking an explicit `meta: undefined`. */
function withCacheAndMeta(
  snapshot: LocalSnapshot,
  cache: SerializedCache,
  meta: LocalSnapshotMeta | undefined,
): LocalSnapshot {
  const { meta: _prevMeta, ...rest } = snapshot;
  return {
    ...rest,
    cache,
    ...(meta === undefined || meta.documents.length === 0 ? {} : { meta }),
  };
}

/**
 * Fits `snapshot` within `maxBytes` UTF-8 bytes:
 * 1. Drops expired data first.
 * 2. Skips any document whose standalone footprint (with pending mutations) exceeds `maxBytes`,
 *    without evicting smaller existing documents (so oversized responses remain in memory only).
 * 3. Otherwise evicts least-recently-used documents one by one, preserving records still referenced
 *    by kept documents and never evicting pending mutations.
 * 4. If even an empty cache with the pending mutations exceeds `maxBytes`, preserves the pending
 *    mutations and returns `exceedsBudget: true` so the caller can surface a storage error.
 */
export function fitSnapshotToBudget(
  snapshot: LocalSnapshot,
  maxBytes: number,
  now: number,
  globalMaxAge?: number,
): {
  readonly snapshot: LocalSnapshot;
  readonly encoded: string;
  readonly skippedOversized: boolean;
  readonly exceedsBudget: boolean;
} {
  const afterExpiry = pruneExpiredCache(snapshot.cache, snapshot.meta, now, globalMaxAge);
  let current = withCacheAndMeta(snapshot, afterExpiry.cache, afterExpiry.meta);
  let encoded = encodeSnapshot(current);
  if (utf8ByteLength(encoded) <= maxBytes) {
    return { snapshot: current, encoded, skippedOversized: false, exceedsBudget: false };
  }

  let skippedOversized = false;
  let documents = [...(current.meta?.documents ?? [])];

  if (documents.length > 0) {
    const oversized: StoredDocumentMeta[] = [];
    const fitting: StoredDocumentMeta[] = [];
    for (const doc of documents) {
      const onlyDocCache = retainOnly(current.cache, [doc]);
      const onlyDocSnapshot = withCacheAndMeta(current, onlyDocCache, {
        documents: [doc],
      });
      if (utf8ByteLength(encodeSnapshot(onlyDocSnapshot)) > maxBytes) {
        oversized.push(doc);
      } else {
        fitting.push(doc);
      }
    }
    if (oversized.length > 0) {
      skippedOversized = true;
      const pruned = pruneExclusive(current.cache, oversized, fitting);
      documents = fitting;
      current = withCacheAndMeta(
        current,
        pruned.cache,
        documents.length === 0 ? undefined : { documents },
      );
      encoded = encodeSnapshot(current);
      if (utf8ByteLength(encoded) <= maxBytes) {
        return { snapshot: current, encoded, skippedOversized, exceedsBudget: false };
      }
    }
  }

  while (utf8ByteLength(encoded) > maxBytes && documents.length > 0) {
    let victimIndex = 0;
    for (let index = 1; index < documents.length; index += 1) {
      const candidate = documents[index]!;
      const best = documents[victimIndex]!;
      if (
        candidate.lastUsedAt < best.lastUsedAt ||
        (candidate.lastUsedAt === best.lastUsedAt && candidate.fetchedAt < best.fetchedAt) ||
        (candidate.lastUsedAt === best.lastUsedAt &&
          candidate.fetchedAt === best.fetchedAt &&
          candidate.key < best.key)
      ) {
        victimIndex = index;
      }
    }
    const victim = documents[victimIndex]!;
    documents.splice(victimIndex, 1);
    const pruned = pruneExclusive(current.cache, [victim], documents);
    current = withCacheAndMeta(
      current,
      pruned.cache,
      documents.length === 0 ? undefined : { documents },
    );
    encoded = encodeSnapshot(current);
  }

  if (utf8ByteLength(encoded) > maxBytes) {
    const emptyCache: SerializedCache = {
      ...current.cache,
      records: {},
      links: {},
      lists: {},
      pages: {},
    };
    current = withCacheAndMeta(current, emptyCache, undefined);
    encoded = encodeSnapshot(current);
  }

  return {
    snapshot: current,
    encoded,
    skippedOversized,
    exceedsBudget: utf8ByteLength(encoded) > maxBytes,
  };
}

/**
 * The minimum UTF-8 byte size of an envelope carrying `queue` (with an empty cache), used before
 * `mutate()` writes an optimistic layer to reject entries that cannot fit in `maxBytes`.
 */
export function minQueueSnapshotBytes(options: {
  readonly scope?: string;
  readonly compiler: string;
  readonly cacheScope?: string;
  readonly fetchedAt: number;
  readonly queue: readonly StoredMutation[];
  readonly lastSyncedAt: number | null;
  readonly confirmed?: readonly ConfirmedMutation[];
}): number {
  const minimal: LocalSnapshot = {
    v: 2,
    ...(options.scope === undefined ? {} : { scope: options.scope }),
    cache: {
      v: 2,
      compiler: options.compiler,
      ...(options.cacheScope === undefined ? {} : { scope: options.cacheScope }),
      records: {},
      links: {},
      lists: {},
      pages: {},
      fetchedAt: options.fetchedAt,
    },
    queue: options.queue,
    lastSyncedAt: options.lastSyncedAt,
    ...(options.confirmed === undefined || options.confirmed.length === 0
      ? {}
      : { confirmed: options.confirmed }),
  };
  return utf8ByteLength(encodeSnapshot(minimal));
}

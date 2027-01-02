/**
 * `@flamme-graphql/core/persisted` — server-side loader and allowlist helpers for
 * `.flamme/persisted.json` manifests (compatible with GraphQL Yoga, Envelop, and APQ servers).
 */

import { readFileSync } from 'node:fs';

import { hashDocument } from './hash.js';

/** Manifest format identifier emitted by `flamme generate --persisted`. */
export const PERSISTED_MANIFEST_FORMAT = 'flamme-persisted-query-manifest' as const;

/** Manifest schema version emitted by `flamme generate --persisted`. */
export const PERSISTED_MANIFEST_VERSION = 1 as const;

const ACCEPTED_MANIFEST_FORMATS: ReadonlySet<string> = new Set([
  PERSISTED_MANIFEST_FORMAT,
  'apollo-persisted-query-manifest',
]);

/** GraphQL operation kind recorded in a persisted manifest entry. */
export type PersistedOperationType = 'query' | 'mutation' | 'subscription';

/** One operation entry from `.flamme/persisted.json`. */
export interface PersistedOperationEntry {
  /** SHA-256 hex digest of `body`. */
  readonly id: string;
  /** Operation name (e.g. `Favorites` or `UserFriends_Pagination_Query`). */
  readonly name: string;
  /** Operation kind (`query`, `mutation`, or `subscription`). */
  readonly type: PersistedOperationType;
  /** Printed GraphQL document text, verbatim. */
  readonly body: string;
}

/** Parsed shape of a `.flamme/persisted.json` file. */
export interface PersistedQueryManifest {
  readonly format: typeof PERSISTED_MANIFEST_FORMAT;
  readonly version: typeof PERSISTED_MANIFEST_VERSION;
  readonly idRule: 'sha256(raw)';
  readonly compiler: string;
  readonly operations: readonly PersistedOperationEntry[];
}

/** Options for parsing or loading persisted query manifests. */
export interface PersistedManifestOptions {
  /** Verify that every entry's `id` matches `sha256(body)`. Defaults to `true`. */
  readonly verifyHashes?: boolean;
}

/** Indexed, immutable lookup store over one or more persisted query manifests. */
export interface PersistedOperationStore {
  readonly format: string;
  readonly version: number;
  readonly compiler: string;
  readonly size: number;
  readonly operations: readonly PersistedOperationEntry[];
  readonly byId: ReadonlyMap<string, PersistedOperationEntry>;
  readonly byName: ReadonlyMap<string, PersistedOperationEntry>;
  /** Returns the GraphQL document body for `id`, or `null` when unknown. */
  get(id: string): string | null;
  /** Returns `true` when `id` is registered in this store. */
  has(id: string): boolean;
  /** Returns the full operation entry for `id`, or `undefined` when unknown. */
  getEntry(id: string): PersistedOperationEntry | undefined;
  /** Returns the full operation entry by operation `name`, or `undefined` when unknown. */
  getByName(name: string): PersistedOperationEntry | undefined;
  /** Returns a plain `{ [id]: body }` dictionary for servers that accept a static map. */
  toRecord(): Record<string, string>;
}

/** Minimal GraphQL HTTP request parameter shape inspected by `extractPersistedOperationId`. */
export interface PersistedRequestParams {
  readonly query?: string | null;
  readonly extensions?: Readonly<Record<string, unknown>> | null;
}

/** Result of checking an incoming GraphQL document string against the manifest allowlist. */
export interface DocumentVerificationResult {
  readonly id: string;
  readonly allowed: boolean;
  readonly entry: PersistedOperationEntry | undefined;
}

/** Server adapter wrapping a {@link PersistedOperationStore} for Yoga, Envelop, or APQ servers. */
export interface PersistedOperationsHandler {
  readonly store: PersistedOperationStore;
  /** Resolves a SHA-256 hash to its GraphQL document body, or `null` if not allowlisted. */
  getPersistedOperation(hash: string): string | null;
  /** Extracts `extensions.persistedQuery.sha256Hash` from an incoming GraphQL request payload. */
  extractPersistedOperationId(params: PersistedRequestParams): string | null;
  /** Hashes a raw GraphQL document string (`sha256(query)`) and reports whether it is allowlisted. */
  verifyDocument(query: string): DocumentVerificationResult;
  /** Returns a plain `{ [id]: body }` dictionary of all allowlisted operations. */
  toRecord(): Record<string, string>;
}

/** Error thrown when a persisted query manifest is malformed or fails hash verification. */
export class PersistedManifestError extends Error {
  override readonly name = 'PersistedManifestError';
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isOperationType(value: unknown): value is PersistedOperationType {
  return value === 'query' || value === 'mutation' || value === 'subscription';
}

function isStore(value: unknown): value is PersistedOperationStore {
  return (
    isRecord(value) &&
    isRecord(value['byId']) &&
    typeof value['get'] === 'function' &&
    typeof value['has'] === 'function' &&
    typeof value['getEntry'] === 'function' &&
    typeof value['toRecord'] === 'function'
  );
}

function createReadonlyMapView<K, V>(backing: ReadonlyMap<K, V>): ReadonlyMap<K, V> {
  const view: ReadonlyMap<K, V> = {
    get size(): number {
      return backing.size;
    },
    get(key: K): V | undefined {
      return backing.get(key);
    },
    has(key: K): boolean {
      return backing.has(key);
    },
    keys(): MapIterator<K> {
      return backing.keys();
    },
    values(): MapIterator<V> {
      return backing.values();
    },
    entries(): MapIterator<[K, V]> {
      return backing.entries();
    },
    forEach(callback: (value: V, key: K, map: ReadonlyMap<K, V>) => void, thisArg?: unknown): void {
      backing.forEach((value, key) => {
        callback.call(thisArg, value, key, view);
      });
    },
    [Symbol.iterator](): MapIterator<[K, V]> {
      return backing[Symbol.iterator]();
    },
  };
  return Object.freeze(view);
}

function buildStore(
  format: string,
  version: number,
  compiler: string,
  entries: readonly PersistedOperationEntry[],
): PersistedOperationStore {
  const byId = new Map<string, PersistedOperationEntry>();
  const byName = new Map<string, PersistedOperationEntry>();
  const operations: PersistedOperationEntry[] = [];

  for (const entry of entries) {
    const existing = byId.get(entry.id);
    if (existing !== undefined) {
      if (existing.body !== entry.body) {
        throw new PersistedManifestError(
          `Conflicting document body for persisted operation id "${entry.id}".`,
        );
      }
      continue;
    }
    const frozen: PersistedOperationEntry = Object.freeze({
      id: entry.id,
      name: entry.name,
      type: entry.type,
      body: entry.body,
    });
    byId.set(frozen.id, frozen);
    byName.set(frozen.name, frozen);
    operations.push(frozen);
  }

  const frozenOps = Object.freeze(operations);
  const readonlyById = createReadonlyMapView(byId);
  const readonlyByName = createReadonlyMapView(byName);
  return Object.freeze({
    format,
    version,
    compiler,
    size: byId.size,
    operations: frozenOps,
    byId: readonlyById,
    byName: readonlyByName,
    get(id: string): string | null {
      return byId.get(id)?.body ?? null;
    },
    has(id: string): boolean {
      return byId.has(id);
    },
    getEntry(id: string): PersistedOperationEntry | undefined {
      return byId.get(id);
    },
    getByName(name: string): PersistedOperationEntry | undefined {
      return byName.get(name);
    },
    toRecord(): Record<string, string> {
      const record: Record<string, string> = {};
      for (const [id, entry] of byId) {
        record[id] = entry.body;
      }
      return record;
    },
  });
}

/**
 * Parses and validates a `.flamme/persisted.json` payload (JSON text or parsed object) into a
 * {@link PersistedOperationStore}.
 */
export function parsePersistedManifest(
  input: string | PersistedQueryManifest | Readonly<Record<string, unknown>>,
  options: PersistedManifestOptions = {},
): PersistedOperationStore {
  const verifyHashes = options.verifyHashes ?? true;
  let parsed: unknown = input;
  if (typeof input === 'string') {
    try {
      parsed = JSON.parse(input);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new PersistedManifestError(`Cannot parse persisted manifest JSON: ${message}`);
    }
  }
  if (!isRecord(parsed)) {
    throw new PersistedManifestError('Persisted manifest must be a JSON object.');
  }
  const format = parsed['format'];
  if (typeof format !== 'string' || !ACCEPTED_MANIFEST_FORMATS.has(format)) {
    throw new PersistedManifestError(
      `Unsupported persisted manifest format: ${String(format)}. Expected "${PERSISTED_MANIFEST_FORMAT}".`,
    );
  }
  const version = parsed['version'];
  if (version !== PERSISTED_MANIFEST_VERSION) {
    throw new PersistedManifestError(
      `Unsupported persisted manifest version: ${String(version)}. Expected ${String(PERSISTED_MANIFEST_VERSION)}.`,
    );
  }
  const rawOperations = parsed['operations'];
  if (!Array.isArray(rawOperations)) {
    throw new PersistedManifestError('Persisted manifest must contain an "operations" array.');
  }
  const compiler = typeof parsed['compiler'] === 'string' ? parsed['compiler'] : 'unknown';
  const entries: PersistedOperationEntry[] = [];

  for (let index = 0; index < rawOperations.length; index += 1) {
    const raw = rawOperations[index];
    if (!isRecord(raw)) {
      throw new PersistedManifestError(
        `Persisted operation at index ${String(index)} must be an object.`,
      );
    }
    const id = raw['id'];
    const name = raw['name'];
    const type = raw['type'];
    const body = raw['body'];
    if (typeof id !== 'string' || id.length === 0) {
      throw new PersistedManifestError(
        `Persisted operation at index ${String(index)} is missing a string "id".`,
      );
    }
    if (typeof name !== 'string' || name.length === 0) {
      throw new PersistedManifestError(`Persisted operation "${id}" is missing a string "name".`);
    }
    if (!isOperationType(type)) {
      throw new PersistedManifestError(
        `Persisted operation "${name}" has invalid type "${String(type)}".`,
      );
    }
    if (typeof body !== 'string' || body.length === 0) {
      throw new PersistedManifestError(`Persisted operation "${name}" is missing a string "body".`);
    }
    if (verifyHashes) {
      const actual = hashDocument(body);
      if (actual !== id) {
        throw new PersistedManifestError(
          `Persisted operation "${name}" hash mismatch: manifest id "${id}" does not match sha256(body) "${actual}".`,
        );
      }
    }
    entries.push({ id, name, type, body });
  }

  return buildStore(format, version, compiler, entries);
}

/** Reads and validates a `.flamme/persisted.json` file from disk synchronously. */
export function loadPersistedManifest(
  filePath: string,
  options?: PersistedManifestOptions,
): PersistedOperationStore {
  let text: string;
  try {
    text = readFileSync(filePath, 'utf8');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new PersistedManifestError(`Cannot read persisted manifest "${filePath}": ${message}`);
  }
  return parsePersistedManifest(text, options);
}

/**
 * Loads and merges multiple deployed `.flamme/persisted.json` manifests into one store for
 * zero-downtime rolling deployments.
 */
export function loadPersistedManifests(
  filePaths: readonly string[],
  options?: PersistedManifestOptions,
): PersistedOperationStore {
  if (filePaths.length === 0) {
    return buildStore(PERSISTED_MANIFEST_FORMAT, PERSISTED_MANIFEST_VERSION, 'unknown', []);
  }
  const merged: PersistedOperationEntry[] = [];
  let format: string = PERSISTED_MANIFEST_FORMAT;
  let version: number = PERSISTED_MANIFEST_VERSION;
  let compiler = 'unknown';

  for (const filePath of filePaths) {
    const store = loadPersistedManifest(filePath, options);
    format = store.format;
    version = store.version;
    compiler = store.compiler;
    for (const entry of store.operations) {
      merged.push(entry);
    }
  }
  return buildStore(format, version, compiler, merged);
}

/**
 * Creates a server-side persisted-operations handler compatible with
 * `@graphql-yoga/plugin-persisted-operations`, `@envelop/persisted-operations`, and APQ servers.
 */
export function createPersistedOperations(
  source:
    | string
    | PersistedOperationStore
    | PersistedQueryManifest
    | Readonly<Record<string, unknown>>,
  options?: PersistedManifestOptions,
): PersistedOperationsHandler {
  const store = isStore(source) ? source : parsePersistedManifest(source, options);

  return Object.freeze({
    store,
    getPersistedOperation(hash: string): string | null {
      return store.get(hash);
    },
    extractPersistedOperationId(params: PersistedRequestParams): string | null {
      const extensions = params.extensions;
      if (!isRecord(extensions)) {
        return null;
      }
      const persistedQuery = extensions['persistedQuery'];
      if (!isRecord(persistedQuery)) {
        return null;
      }
      const sha256Hash = persistedQuery['sha256Hash'];
      return typeof sha256Hash === 'string' && sha256Hash.length > 0 ? sha256Hash : null;
    },
    verifyDocument(query: string): DocumentVerificationResult {
      const id = hashDocument(query);
      const entry = store.getEntry(id);
      return { id, allowed: entry !== undefined, entry };
    },
    toRecord(): Record<string, string> {
      return store.toRecord();
    },
  });
}

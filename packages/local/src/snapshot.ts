/**
 * The persisted envelope's codec: `LocalSnapshot` to a JSON string and back.
 *
 * The cache half is validated by `Cache.hydrate` itself (it raises `SnapshotVersionMismatchError`
 * for a foreign or malformed payload), so this module validates what the cache cannot: the envelope
 * version, and the queue entries, which have to be trustworthy enough to write into the cache. An
 * entry that fails validation is dropped rather than replayed, and the caller reports it.
 */
import type {
  Artifact,
  GraphQLResponseError,
  PageKey,
  RecordId,
  SerializedCache,
} from '@flamme-graphql/runtime';
import { isRecord } from './internal.js';
import type {
  ConfirmedMutation,
  LocalError,
  LocalErrorKind,
  LocalSnapshot,
  LocalSnapshotMeta,
  StoredDocumentMeta,
  StoredMutation,
} from './types.js';

/** The envelope version this package writes and accepts. */
export const SNAPSHOT_VERSION = 2;

/**
 * The envelope version before `2`. Its cache half spells enum literals in field keys unquoted
 * (`name(format: Slug)`), which today's cache can no longer read, but its queue is still exactly
 * what the user did: version-1 envelopes are therefore read with their cache half discarded and
 * their queue kept, each queued artifact's `keyRaw` re-spelled the way today's compiler spells it
 * (see {@link upgradeKeyRaw}).
 */
const PREVIOUS_SNAPSHOT_VERSION = 1;

/** The result of decoding a stored payload. */
export type DecodeResult =
  | {
      readonly ok: true;
      readonly snapshot: LocalSnapshot;
      readonly dropped: number;
      /**
       * Why the stored cache half was discarded (a version-1 envelope), so the caller reports it;
       * the snapshot then carries an empty cache and the stored queue, confirmations included.
       */
      readonly discarded?: string;
    }
  | { readonly ok: false; readonly problem: string };

/** Encodes a snapshot; the payload is JSON by contract (`Cache.serialize()` is JSON-safe, §6.10). */
export function encodeSnapshot(snapshot: LocalSnapshot): string {
  return JSON.stringify(snapshot);
}

/**
 * Decodes and validates a stored payload. A payload with a different version, or one that is not an
 * object at all, is refused with a problem string; unreadable queue entries are dropped and counted,
 * so one bad entry cannot make the whole snapshot unreadable.
 */
export function decodeSnapshot(raw: string): DecodeResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, problem: 'the stored snapshot is not valid JSON' };
  }
  if (!isRecord(parsed)) {
    return { ok: false, problem: 'the stored snapshot is not an object' };
  }
  const previous = parsed['v'] === PREVIOUS_SNAPSHOT_VERSION;
  if (parsed['v'] !== SNAPSHOT_VERSION && !previous) {
    return {
      ok: false,
      problem: `the stored snapshot has version ${String(parsed['v'])}, expected ${SNAPSHOT_VERSION}`,
    };
  }
  const stored = parsed['cache'];
  if (!isCachePayload(stored)) {
    return { ok: false, problem: 'the stored snapshot has no readable cache payload' };
  }
  const cache = previous ? emptyCache(stored) : stored;
  const rawQueue = parsed['queue'];
  const entries = Array.isArray(rawQueue) ? rawQueue : [];
  const queue: StoredMutation[] = [];
  for (const entry of entries) {
    const validated = validateEntry(entry);
    if (validated !== null) {
      queue.push(
        previous ? { ...validated, artifact: upgradeKeys(validated.artifact) } : validated,
      );
    }
  }
  const lastSyncedAt = parsed['lastSyncedAt'];
  const confirmed = readConfirmed(parsed['confirmed']);
  const scope = typeof parsed['scope'] === 'string' ? parsed['scope'] : undefined;
  const meta = previous ? undefined : readMeta(parsed['meta']);
  return {
    ok: true,
    snapshot: {
      v: SNAPSHOT_VERSION,
      ...(scope === undefined ? {} : { scope }),
      cache,
      queue,
      lastSyncedAt:
        typeof lastSyncedAt === 'number' && Number.isFinite(lastSyncedAt) ? lastSyncedAt : null,
      ...(confirmed.length === 0 ? {} : { confirmed }),
      ...(meta === undefined ? {} : { meta }),
    },
    dropped: entries.length - queue.length,
    ...(previous
      ? {
          discarded: `the stored snapshot has version ${PREVIOUS_SNAPSHOT_VERSION}, expected ${SNAPSHOT_VERSION}: its cache was discarded and its queued writes were kept`,
        }
      : {}),
  };
}

/**
 * A version-1 artifact with every `keyRaw` in it re-spelled by {@link upgradeKeyRaw}.
 *
 * The stored artifact is kept rather than swapped for today's artifact of the same name: the queue
 * has no registry of today's artifacts, the document hash does not change with the key spelling,
 * and the stored artifact is what the replay sends and what the server's payload will be shaped
 * like. Only its keys move, so its payload lands under the keys today's readers resolve, even when
 * the mutation's document has changed since the write was queued.
 */
function upgradeKeys<T>(value: T): T {
  if (Array.isArray(value)) {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the same JSON shape, element by element
    return value.map((entry: unknown) => upgradeKeys(entry)) as T;
  }
  if (!isRecord(value)) {
    return value;
  }
  const out: Record<string, unknown> = {};
  for (const [name, entry] of Object.entries(value)) {
    out[name] =
      name === 'keyRaw' && typeof entry === 'string' ? upgradeKeyRaw(entry) : upgradeKeys(entry);
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the same JSON shape, member by member
  return out as T;
}

/** The characters of a GraphQL `Name`. */
const NAME_CHARACTER = /[A-Za-z0-9_]/u;

/**
 * Re-spells a version-1 `keyRaw` (`name(format: Slug)`) the way today's compiler and runtime spell
 * it (`name(format: "Slug")`): an enum literal in an argument value becomes a JSON string. Names in
 * name position (the field, an argument, an input object field), `$variables`, `true`, `false`,
 * `null`, numbers, strings and the `::paginated` suffix are left as they are.
 */
function upgradeKeyRaw(keyRaw: string): string {
  if (!keyRaw.includes('(')) {
    return keyRaw;
  }
  const brackets: string[] = [];
  let expectsValue = false;
  let out = '';
  let index = 0;
  while (index < keyRaw.length) {
    const character = keyRaw.charAt(index);
    if (character === '"') {
      let end = index + 1;
      while (end < keyRaw.length && keyRaw.charAt(end) !== '"') {
        end += keyRaw.charAt(end) === '\\' ? 2 : 1;
      }
      out += keyRaw.slice(index, end + 1);
      index = end + 1;
      continue;
    }
    if (character === '$' || NAME_CHARACTER.test(character)) {
      let end = index + 1;
      while (end < keyRaw.length && NAME_CHARACTER.test(keyRaw.charAt(end))) {
        end += 1;
      }
      const token = keyRaw.slice(index, end);
      const literal =
        character === '$' || /^[-0-9]/u.test(token) || ['true', 'false', 'null'].includes(token);
      out += expectsValue && brackets.length > 0 && !literal ? JSON.stringify(token) : token;
      index = end;
      continue;
    }
    if (character === '(' || character === '{') {
      brackets.push(character);
      expectsValue = false;
    } else if (character === '[') {
      brackets.push(character);
      expectsValue = true;
    } else if (character === ')' || character === '}' || character === ']') {
      brackets.pop();
      expectsValue = false;
    } else if (character === ':') {
      expectsValue = brackets.length > 0;
    } else if (character === ',') {
      expectsValue = brackets.at(-1) === '[';
    }
    out += character;
    index += 1;
  }
  return out;
}

/** An empty cache payload in today's format, for an envelope whose cache half was discarded. */
function emptyCache(stored: SerializedCache): SerializedCache {
  return {
    v: 2,
    compiler: stored.compiler,
    records: {},
    links: {},
    lists: {},
    pages: {},
    fetchedAt: stored.fetchedAt,
  };
}

/** The readable entries of a stored `meta` member, or `undefined` when absent or empty. */
function readMeta(value: unknown): LocalSnapshotMeta | undefined {
  if (!isRecord(value) || !Array.isArray(value['documents'])) {
    return undefined;
  }
  const documents: StoredDocumentMeta[] = [];
  for (const entry of value['documents']) {
    if (!isRecord(entry)) {
      continue;
    }
    const key = entry['key'];
    const fetchedAt = entry['fetchedAt'];
    const lastUsedAt = entry['lastUsedAt'];
    const expiresAt = entry['expiresAt'];
    const rawFields = entry['fields'];
    if (
      typeof key !== 'string' ||
      typeof fetchedAt !== 'number' ||
      !Number.isFinite(fetchedAt) ||
      typeof lastUsedAt !== 'number' ||
      !Number.isFinite(lastUsedAt) ||
      !isRecord(rawFields)
    ) {
      continue;
    }
    const fields: Record<RecordId, readonly string[]> = {};
    for (const [recordId, keys] of Object.entries(rawFields)) {
      if (Array.isArray(keys)) {
        const validKeys = keys.filter((item): item is string => typeof item === 'string');
        if (validKeys.length > 0) {
          fields[recordId] = validKeys;
        }
      }
    }
    const rawPages = entry['pages'];
    const pages: PageKey[] = Array.isArray(rawPages)
      ? rawPages.filter((item): item is PageKey => typeof item === 'string')
      : [];
    documents.push({
      key,
      fetchedAt,
      lastUsedAt,
      ...(typeof expiresAt === 'number' && Number.isFinite(expiresAt) ? { expiresAt } : {}),
      fields,
      ...(pages.length === 0 ? {} : { pages }),
    });
  }
  return documents.length === 0 ? undefined : { documents };
}

/** The readable entries of a stored `confirmed` member; anything else is skipped. */
function readConfirmed(value: unknown): ConfirmedMutation[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const confirmed: ConfirmedMutation[] = [];
  for (const entry of value) {
    if (isRecord(entry) && typeof entry['id'] === 'string') {
      const at = entry['at'];
      confirmed.push({
        id: entry['id'],
        data: entry['data'] ?? null,
        at: typeof at === 'number' && Number.isFinite(at) ? at : 0,
      });
    }
  }
  return confirmed;
}

/**
 * `true` when the value has the shape `Cache.hydrate` accepts.
 *
 * The check is deliberately shallow: the inner records, links, lists and pages are validated by
 * `Cache.hydrate` itself, which refuses a malformed payload with `SnapshotVersionMismatchError`
 * (FLM4005) and leaves the cache untouched. This predicate only decides whether the envelope is
 * worth handing over, which is why a bad inner value is a hydration error rather than a decode one.
 */
function isCachePayload(value: unknown): value is SerializedCache {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value['compiler'] === 'string' &&
    isRecord(value['records']) &&
    isRecord(value['links']) &&
    isRecord(value['lists']) &&
    isRecord(value['pages']) &&
    typeof value['fetchedAt'] === 'number'
  );
}

/**
 * One queue entry, or `null` when it cannot be replayed safely. Also reads the entry another tab
 * announces on the cross-tab channel, which must be as trustworthy as a stored one.
 */
export function validateEntry(value: unknown): StoredMutation | null {
  if (!isRecord(value)) {
    return null;
  }
  const id = value['id'];
  const artifact = value['artifact'];
  const variables = value['variables'];
  if (typeof id !== 'string' || !isArtifact(artifact) || !isRecord(variables)) {
    return null;
  }
  const optimistic = value['optimistic'];
  const createdAt = value['createdAt'];
  const attempts = value['attempts'];
  const parked = readLocalError(value['parked']);
  const parkRevision = value['parkRevision'];
  return {
    id,
    artifact,
    variables,
    ...(isRecord(optimistic) ? { optimistic } : {}),
    createdAt: typeof createdAt === 'number' ? createdAt : 0,
    attempts: typeof attempts === 'number' ? attempts : 0,
    ...(value['sent'] === true ? { sent: true } : {}),
    ...(typeof value['user'] === 'string' ? { user: value['user'] } : {}),
    ...(parked === null ? {} : { parked }),
    ...(typeof parkRevision === 'number' && Number.isInteger(parkRevision) && parkRevision > 0
      ? { parkRevision }
      : {}),
  };
}

function parseLocalErrorKind(value: unknown): LocalErrorKind | null {
  switch (value) {
    case 'graphql':
    case 'transport':
    case 'storage':
    case 'auth':
    case 'forbidden':
    case 'user':
    case 'stack':
      return value;
    default:
      return null;
  }
}

function readLocalError(value: unknown): LocalError | null {
  if (!isRecord(value)) {
    return null;
  }
  const kind = parseLocalErrorKind(value['kind']);
  const message = value['message'];
  if (kind === null || typeof message !== 'string') {
    return null;
  }
  const mutationId = value['mutationId'];
  const status = value['status'];
  const at = value['at'];
  const rawErrors = value['errors'];
  const errors: readonly GraphQLResponseError[] | null = Array.isArray(rawErrors)
    ? rawErrors.filter(
        (entry): entry is GraphQLResponseError =>
          isRecord(entry) && typeof entry['message'] === 'string',
      )
    : null;
  return {
    kind,
    mutationId: typeof mutationId === 'string' ? mutationId : null,
    message,
    errors,
    status: typeof status === 'number' && Number.isFinite(status) ? status : null,
    at: typeof at === 'number' && Number.isFinite(at) ? at : 0,
  };
}

/** `true` when the value is a mutation artifact a replay can send and write. */
function isArtifact(value: unknown): value is Artifact<'mutation'> {
  if (!isRecord(value)) {
    return false;
  }
  return (
    value['kind'] === 'mutation' &&
    typeof value['name'] === 'string' &&
    typeof value['hash'] === 'string' &&
    typeof value['raw'] === 'string' &&
    isRecord(value['selection'])
  );
}

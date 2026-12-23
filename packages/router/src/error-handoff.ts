/**
 * Route error attribution, deduplication, and continuous error handoff across hover prefetch,
 * route loaders, component mounts, Nuxt SSR hydration, and streaming `@defer` patches (FLM-130).
 */
import type {
  Client,
  FieldSpec,
  GraphQLResponseError,
  QueryResult,
  SubscriptionSelection,
  Variables,
} from '@flamme-graphql/runtime';
import { isCacheMiss, stableStringify } from '@flamme-graphql/runtime';

/** Serialized per-document nonfatal route errors carried alongside an SSR cache snapshot. */
export type SerializedRouteErrors = Readonly<Record<string, readonly GraphQLResponseError[]>>;

interface HandoffEntry {
  readonly errors: readonly GraphQLResponseError[];
  readonly occurrence: number;
}

const prefetchErrorsByClient = new WeakMap<Client, Map<string, HandoffEntry>>();
const ssrErrorsByClient = new WeakMap<Client, Map<string, readonly GraphQLResponseError[]>>();
const clearSubscribedClients = new WeakSet<Client>();
let nextOccurrence = 0;

/** Allocates a monotonic occurrence id for deduplicating merged errors across handoff hops. */
export function allocateErrorOccurrence(): number {
  nextOccurrence += 1;
  return nextOccurrence;
}

/** Canonical `(artifactHash, variables)` key isolating distinct documents that share variables. */
export function routeErrorKey(artifactHash: string, variables: Variables): string {
  return `${artifactHash}\0${stableStringify(variables)}`;
}

/**
 * `true` when a page query result carries usable data under its document type:
 * - `@partial` documents accept any non-null `data` (empty reads return `null`, never `{}`).
 * - Ordinary documents require complete (`!partial`), non-null `data`.
 */
export function isUsablePageData<TData>(
  result: Pick<QueryResult<TData>, 'data' | 'partial'>,
  partial: boolean,
): boolean {
  if (result.data === null) {
    return false;
  }
  return partial || !result.partial;
}

/** Filters out the non-fatal `CACHE_MISS` sentinel, returning only real GraphQL/transport errors. */
export function realResponseErrors(
  errors: readonly GraphQLResponseError[] | null | undefined,
): readonly GraphQLResponseError[] {
  if (errors === null || errors === undefined || errors.length === 0) {
    return [];
  }
  return errors.filter((error) => !isCacheMiss(error));
}

/**
 * Deduplicates merged errors by `(occurrence, path, message)` rather than `message` alone so two
 * distinct field failures with the same message are never collapsed.
 */
export function dedupeErrors(
  groups: readonly {
    readonly occurrence?: number;
    readonly errors: readonly GraphQLResponseError[] | null | undefined;
  }[],
): readonly GraphQLResponseError[] | null {
  const merged: GraphQLResponseError[] = [];
  const seen = new Set<string>();
  for (const group of groups) {
    const list = group.errors;
    if (list === null || list === undefined || list.length === 0) {
      continue;
    }
    const occurrence = group.occurrence ?? 0;
    for (const error of list) {
      const pathKey = error.path === undefined ? '' : JSON.stringify(error.path);
      const key = `${occurrence}\0${pathKey}\0${error.message}`;
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(error);
      }
    }
  }
  return merged.length === 0 ? null : merged;
}

/**
 * Attributes composed-request errors to one participant document by matching each error's GraphQL
 * response `path` against `selection`.
 *
 * Pathless errors (and transport errors) apply to every participant; shared fields appear on every
 * participant that selected them.
 */
export function attributeErrorsForSelection(
  selection: SubscriptionSelection,
  errors: readonly GraphQLResponseError[],
): readonly GraphQLResponseError[] {
  if (errors.length === 0) {
    return [];
  }
  const matched: GraphQLResponseError[] = [];
  for (const error of errors) {
    if (error.path === undefined || error.path.length === 0) {
      matched.push(error);
      continue;
    }
    if (selectionContainsPath(selection, error.path, 0)) {
      matched.push(error);
    }
  }
  return matched;
}

function selectionContainsPath(
  selection: SubscriptionSelection,
  path: readonly (string | number)[],
  index: number,
): boolean {
  let cursor = index;
  while (cursor < path.length && typeof path[cursor] === 'number') {
    cursor += 1;
  }
  if (cursor >= path.length) {
    return true;
  }
  const segment = path[cursor];
  if (typeof segment !== 'string') {
    return false;
  }
  const direct = selection.fields?.[segment];
  if (direct !== undefined && fieldContainsPath(direct, path, cursor + 1)) {
    return true;
  }
  if (selection.abstractFields !== undefined) {
    for (const branch of Object.values(selection.abstractFields)) {
      if (selectionContainsPath(branch, path, cursor)) {
        return true;
      }
    }
  }
  return false;
}

function fieldContainsPath(
  spec: FieldSpec,
  path: readonly (string | number)[],
  index: number,
): boolean {
  let cursor = index;
  while (cursor < path.length && typeof path[cursor] === 'number') {
    cursor += 1;
  }
  if (cursor >= path.length) {
    return true;
  }
  if (spec.selection !== undefined && selectionContainsPath(spec.selection, path, cursor)) {
    return true;
  }
  if (spec.abstractFields !== undefined) {
    for (const branch of Object.values(spec.abstractFields)) {
      if (selectionContainsPath(branch, path, cursor)) {
        return true;
      }
    }
  }
  return false;
}

function ensureClearHook(client: Client): void {
  if (clearSubscribedClients.has(client)) {
    return;
  }
  clearSubscribedClients.add(client);
  client.cache?.onDataCleared?.(() => {
    clearEpochByClient.set(client, epochOf(client) + 1);
    prefetchErrorsByClient.delete(client);
    prefetchSlotsByClient.delete(client);
    ssrErrorsByClient.delete(client);
  });
}

function prefetchMapFor(client: Client): Map<string, HandoffEntry> {
  ensureClearHook(client);
  let map = prefetchErrorsByClient.get(client);
  if (map === undefined) {
    map = new Map();
    prefetchErrorsByClient.set(client, map);
  }
  return map;
}

interface PrefetchSlot {
  latestToken: number;
  active: number;
}

export interface PrefetchHandle {
  readonly token: number;
  readonly epoch: number;
}

const clearEpochByClient = new WeakMap<Client, number>();
const prefetchSlotsByClient = new WeakMap<Client, Map<string, PrefetchSlot>>();

function epochOf(client: Client): number {
  return clearEpochByClient.get(client) ?? 0;
}

function prefetchSlotMapFor(client: Client): Map<string, PrefetchSlot> {
  ensureClearHook(client);
  let map = prefetchSlotsByClient.get(client);
  if (map === undefined) {
    map = new Map();
    prefetchSlotsByClient.set(client, map);
  }
  return map;
}

function releasePrefetchSlot(
  client: Client,
  key: string,
  handle: PrefetchHandle | undefined,
): boolean {
  if (handle === undefined) {
    return true;
  }
  if (handle.epoch !== epochOf(client)) {
    return false;
  }
  const map = prefetchSlotsByClient.get(client);
  const slot = map?.get(key);
  if (slot === undefined) {
    return false;
  }
  slot.active = Math.max(0, slot.active - 1);
  const current = handle.token >= slot.latestToken;
  if (slot.active === 0) {
    map?.delete(key);
  }
  return current;
}

/**
 * Reserves an initiation-ordered occurrence handle for a prefetch of `(client, artifactHash, variables)`
 * so an older request settling late can never overwrite a newer replacement or a cleared cache.
 */
export function beginPrefetch(
  client: Client,
  artifactHash: string,
  variables: Variables,
): PrefetchHandle {
  const token = allocateErrorOccurrence();
  const epoch = epochOf(client);
  const key = routeErrorKey(artifactHash, variables);
  const map = prefetchSlotMapFor(client);
  const existing = map.get(key);
  if (existing === undefined) {
    map.set(key, { latestToken: token, active: 1 });
  } else {
    existing.latestToken = token;
    existing.active += 1;
  }
  return { token, epoch };
}

/** Releases an aborted or failed prefetch handle without recording errors. */
export function endPrefetch(
  client: Client,
  artifactHash: string,
  variables: Variables,
  handle: PrefetchHandle,
): void {
  releasePrefetchSlot(client, routeErrorKey(artifactHash, variables), handle);
}

/**
 * Records nonfatal errors observed during hover prefetch (or hydrated from SSR) for single
 * adoption by the next matching navigation keyed by `(client, artifactHash, variables)`.
 */
export function recordPrefetchErrors(
  client: Client,
  artifactHash: string,
  variables: Variables,
  errors: readonly GraphQLResponseError[],
  handle?: PrefetchHandle,
): void {
  const key = routeErrorKey(artifactHash, variables);
  if (!releasePrefetchSlot(client, key, handle)) {
    return;
  }
  if (errors.length === 0) {
    prefetchErrorsByClient.get(client)?.delete(key);
    return;
  }
  const occurrence = handle?.token ?? allocateErrorOccurrence();
  prefetchMapFor(client).set(key, {
    errors: Object.freeze([...errors]),
    occurrence,
  });
}

/** Adopts and consumes any retained prefetch/SSR errors for `(client, artifactHash, variables)`. */
export function adoptPrefetchErrors(
  client: Client,
  artifactHash: string,
  variables: Variables,
): HandoffEntry | null {
  const map = prefetchErrorsByClient.get(client);
  if (map === undefined) {
    return null;
  }
  const key = routeErrorKey(artifactHash, variables);
  const entry = map.get(key) ?? null;
  if (entry !== null) {
    map.delete(key);
  }
  return entry;
}

/** Clears retained prefetch/SSR errors once a fresh error-free network response replaces them. */
export function clearPrefetchErrors(
  client: Client,
  artifactHash: string,
  variables: Variables,
  handle?: PrefetchHandle,
): void {
  const key = routeErrorKey(artifactHash, variables);
  if (handle !== undefined) {
    if (!releasePrefetchSlot(client, key, handle)) {
      return;
    }
    prefetchErrorsByClient.get(client)?.delete(key);
    return;
  }
  const slot = prefetchSlotsByClient.get(client)?.get(key);
  if (slot !== undefined) {
    slot.latestToken = allocateErrorOccurrence();
  }
  prefetchErrorsByClient.get(client)?.delete(key);
}

/** Records nonfatal route errors observed during SSR so `serializeRouteErrors` can emit them. */
export function recordSsrRouteErrors(
  client: Client,
  artifactHash: string,
  variables: Variables,
  errors: readonly GraphQLResponseError[],
): void {
  ensureClearHook(client);
  let map = ssrErrorsByClient.get(client);
  const key = routeErrorKey(artifactHash, variables);
  if (errors.length === 0) {
    map?.delete(key);
    return;
  }
  if (map === undefined) {
    map = new Map();
    ssrErrorsByClient.set(client, map);
  }
  map.set(key, Object.freeze([...errors]));
}

/**
 * Serializes per-navigation nonfatal route errors recorded on `client` during SSR for hydration
 * alongside the cache snapshot. Returns `undefined` when no nonfatal errors were recorded.
 */
export function serializeRouteErrors(client: Client): SerializedRouteErrors | undefined {
  const map = ssrErrorsByClient.get(client);
  if (map === undefined || map.size === 0) {
    return undefined;
  }
  const out: Record<string, readonly GraphQLResponseError[]> = {};
  for (const [key, errors] of map) {
    const entries: GraphQLResponseError[] = [];
    for (const error of errors) {
      const entry: {
        message: string;
        path?: readonly (string | number)[];
        locations?: readonly { readonly line: number; readonly column: number }[];
        extensions?: Readonly<Record<string, unknown>>;
      } = { message: error.message };
      if (error.path !== undefined) {
        entry.path = [...error.path];
      }
      if (error.locations !== undefined) {
        entry.locations = [...error.locations];
      }
      if (error.extensions !== undefined) {
        entry.extensions = error.extensions;
      }
      entries.push(entry);
    }
    out[key] = entries;
  }
  return out;
}

function isGraphQLErrorLike(value: unknown): value is GraphQLResponseError {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    typeof Reflect.get(value, 'message') === 'string'
  );
}

/**
 * Restores SSR-recorded nonfatal route errors onto a browser `client` so hydration preserves
 * `usePageQuery().errors` / `useRouteQuery().errors` on cache hits.
 */
export function hydrateRouteErrors(client: Client, serialized: unknown): void {
  if (typeof serialized !== 'object' || serialized === null || Array.isArray(serialized)) {
    return;
  }
  const map = prefetchMapFor(client);
  for (const [key, value] of Object.entries(serialized)) {
    if (!Array.isArray(value)) {
      continue;
    }
    const valid = value.filter(isGraphQLErrorLike);
    if (valid.length === 0) {
      continue;
    }
    map.set(key, {
      errors: Object.freeze(valid),
      occurrence: allocateErrorOccurrence(),
    });
  }
}

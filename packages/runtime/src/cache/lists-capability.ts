/**
 * Modular `@list` capability covering lazy `ListManager` installation, list reading, mixed-list
 * reconciliation, list writing, pagination bounds, mutation operations, and snapshot serialization
 * (§6.7, §6.8, §7.4).
 *
 * Extracted from `cache/index.ts`, `cache/read.ts`, `cache/write.ts`, and `plugins/mutation.ts` so
 * SPAs without `@list` ship 0 bytes of list-handling code or dynamic `./lists.js` imports.
 */
import type {
  Artifact,
  FieldSpec,
  FragmentSpec,
  ListSpec,
  RecordId,
  SubscriptionSelection,
  Variables,
} from '../artifact.js';
import type { Cache, CacheLayer, ListHandle } from '../cache.js';
import type {
  CacheCapabilityHost,
  ListsCapability,
  ListsReadHelpers,
  ListsWriteHelpers,
} from '../capabilities.js';
import { evaluateValue, isIncluded, whenSatisfied } from '../directives.js';
import type { SerializedList } from '../serialize.js';
import { syncListsModule } from '../sync-fallbacks.js';
import type { ReadContext } from './internal.js';
import { asRecord, evaluateKey, isRecord, recordIdFor, responseKeyFor } from './keys.js';
import {
  artifactHasLists,
  LIST_IDS_FIELD,
  listNameOf,
  listRecordId,
  opaqueListID,
} from './list-keys.js';
import type * as ListsModule from './lists.js';
import type { ListManager } from './lists.js';
import { evaluateArguments } from './read.js';
import { mergePendingListLinks, type ResolvedField } from './storage.js';

type ViteImportMeta = ImportMeta & {
  readonly env?: { readonly PROD?: boolean; readonly SSR?: boolean };
};

const BROWSER_PROD =
  (import.meta as ViteImportMeta).env?.PROD === true &&
  (import.meta as ViteImportMeta).env?.SSR === false;

declare const FLAMME_CAP_LISTS: boolean | undefined;
const CAP_LISTS: boolean = typeof FLAMME_CAP_LISTS === 'undefined' || FLAMME_CAP_LISTS;

let loadedListsMod: typeof ListsModule | null = null;

/** Returns the `@list` module synchronously when already loaded or outside browser prod. */
export function getListsModuleSync(): typeof ListsModule | null {
  if (loadedListsMod !== null) {
    return loadedListsMod;
  }
  if (!BROWSER_PROD) {
    loadedListsMod = syncListsModule();
    return loadedListsMod;
  }
  return null;
}

/** Ensures `cache`'s `ListManager` is loaded and hydrated before a `@list` write or mutation runs. */
export async function ensureCacheLists(cache: Cache): Promise<ListManager> {
  if (!CAP_LISTS) {
    throw new Error('Lists capability is disabled on this build.');
  }
  if (loadedListsMod === null) {
    loadedListsMod = await import('./lists.js');
  }
  return cache.lists;
}

interface ListsHostState {
  manager: ListManager | null;
  pendingHydrateLists: Array<{
    readonly mode: 'replace' | 'preserve';
    readonly entries: Readonly<Record<string, SerializedList>>;
  }>;
  readonly dirtyLists: Set<string>;
}

const listsStateByCache = new WeakMap<Cache, ListsHostState>();

function stateFor(cache: Cache): ListsHostState {
  let state = listsStateByCache.get(cache);
  if (state === undefined) {
    state = {
      manager: null,
      pendingHydrateLists: [],
      dirtyLists: new Set(),
    };
    listsStateByCache.set(cache, state);
  }
  return state;
}

function applyHydratedLists(
  cache: Cache,
  manager: ListManager,
  mode: 'replace' | 'preserve',
  entries: Readonly<Record<string, SerializedList>>,
  touched?: Set<RecordId>,
): void {
  const base = cache.storage.baseLayer();
  for (const [name, list] of Object.entries(entries)) {
    const spec: ListSpec = { name, type: list.type, connection: list.connection };
    manager.register(name, spec);
    if (list.parents !== undefined) {
      manager.restoreParents(name, list.parents, mode);
      if (touched !== undefined) {
        for (const parentId of list.parents) {
          touched.add(parentId);
        }
      }
    }
    if (mode === 'replace' || !cache.storage.has(listRecordId(name), LIST_IDS_FIELD, base)) {
      manager.seed(name, list.ids, base, { preservePositions: true });
      touched?.add(listRecordId(name));
    }
  }
}

function installListManager(host: CacheCapabilityHost, mod: typeof ListsModule): ListManager {
  const state = stateFor(host.cache);
  const manager = new mod.ListManager(host.cache.storage, {
    onChange: (refs) => {
      host.markDirty(host.cache.subscriptions.keysForChanges(refs));
    },
    onRecordsChanged: (records) => {
      host.markRecordsDirty(records);
    },
    onRegister: (name) => {
      state.dirtyLists.add(name);
    },
    onConnectionInsert: (info) => {
      mod.synthesizeConnectionEdge(host.cache, info);
    },
    onConnectionRemove: (info) => {
      mod.dropConnectionEdge(host.cache, info);
    },
  });
  state.manager = manager;
  if (state.pendingHydrateLists.length > 0) {
    const pending = state.pendingHydrateLists;
    state.pendingHydrateLists = [];
    for (const batch of pending) {
      applyHydratedLists(host.cache, manager, batch.mode, batch.entries);
    }
  }
  return manager;
}

function getManager(host: CacheCapabilityHost): ListManager {
  const state = stateFor(host.cache);
  if (state.manager !== null) {
    return state.manager;
  }
  const mod = getListsModuleSync();
  if (mod === null) {
    throw new Error(
      'ListManager has not been loaded yet. Lists load automatically on the first @list query or mutation.',
    );
  }
  return installListManager(host, mod);
}

function readKnownListIds(
  context: ReadContext,
  name: string,
  top?: CacheLayer,
): readonly RecordId[] | null {
  const lists = context.listsIfLoaded === undefined ? context.lists : context.listsIfLoaded;
  if (lists !== null) {
    return lists.knownIds(name, top);
  }
  const resolved = context.storage.resolve(listRecordId(name), LIST_IDS_FIELD, top);
  if (!resolved.found || !Array.isArray(resolved.value)) {
    return null;
  }
  const ids: RecordId[] = [];
  for (const entry of resolved.value) {
    if (typeof entry === 'string') {
      ids.push(entry);
    }
  }
  return ids;
}

function freeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
  }
  return value;
}

function listIDOf(spec: FieldSpec, parentId: RecordId): string | undefined {
  const list = spec.list;
  return list !== undefined && list.includeListID === true
    ? opaqueListID(parentId, list.name)
    : undefined;
}

function isIDArray(value: unknown): value is readonly unknown[] & { readonly ['__id']?: string } {
  return Array.isArray(value);
}

function stampListID(value: unknown, id: string | undefined): unknown {
  if (id === undefined || !isIDArray(value) || value['__id'] === id) {
    return value;
  }
  return freeze(Object.assign([...value], { ['__id']: id }));
}

const MISSING = { missing: true, value: undefined } as const;

function cascadedField(requiredNullPath?: readonly (string | number)[]) {
  return requiredNullPath === undefined
    ? { missing: false, value: null, cascaded: true }
    : { missing: false, value: null, cascaded: true, requiredNullPath };
}

function readListField(
  helpers: ListsReadHelpers,
  spec: FieldSpec,
  recordId: RecordId,
  previous: unknown,
) {
  const list = spec.list;
  if (list === undefined) {
    return MISSING;
  }
  helpers.track(listRecordId(list.name), LIST_IDS_FIELD);
  if (
    helpers.baseLayer === undefined &&
    helpers.context.storage.hasOptimisticOverlay(listRecordId(list.name), helpers.top)
  ) {
    helpers.markOptimisticTouched();
  }
  const ids = readKnownListIds(helpers.context, list.name, helpers.top);
  if (ids === null) {
    return MISSING;
  }
  const elements: unknown[] = [];
  let cascaded = false;
  let requiredNullPath: readonly (string | number)[] | undefined;
  for (let index = 0; index < ids.length; index += 1) {
    const id = ids[index] ?? '';
    if (helpers.deferredRequestId !== undefined) {
      helpers.path.push(index);
    }
    const prev = Array.isArray(previous) ? previous[index] : undefined;
    const read = helpers.readRecord(spec, id, prev);
    if (helpers.deferredRequestId !== undefined) {
      helpers.path.pop();
    }
    if (read.cascaded) {
      if (spec.abstractHasRequired === true) {
        elements.push(helpers.poison());
        continue;
      }
      cascaded = true;
      if (read.requiredNullPath !== undefined) {
        requiredNullPath ??= [index, ...read.requiredNullPath];
      }
      continue;
    }
    elements.push(
      read.value === null ? (helpers.partialDocument ? undefined : null) : freeze(read.value),
    );
  }
  if (cascaded) {
    return cascadedField(requiredNullPath);
  }
  return {
    missing: false,
    value: stampListID(helpers.reuseArray(previous, elements), listIDOf(spec, recordId)),
  };
}

const EMPTY_INSERT_POSITIONS: {
  readonly first: ReadonlySet<RecordId>;
  readonly last: ReadonlySet<RecordId>;
} = {
  first: new Set<RecordId>(),
  last: new Set<RecordId>(),
};

function reconcileMixedList(
  lists: ReadContext['lists'] | null,
  name: string,
  stored: readonly unknown[],
  ids: readonly RecordId[],
  top: CacheLayer | undefined,
): readonly unknown[] {
  const liveSet = new Set(ids);
  const positions = lists === null ? EMPTY_INSERT_POSITIONS : lists.insertPositions(name, top);
  const anchored = new Set(
    stored.filter(
      (entry): entry is RecordId =>
        typeof entry === 'string' &&
        liveSet.has(entry) &&
        !positions.first.has(entry) &&
        !positions.last.has(entry),
    ),
  );
  if (anchored.size === 0) {
    const leading: RecordId[] = [];
    const trailing: RecordId[] = [];
    for (const id of ids) {
      if (positions.last.has(id) && !positions.first.has(id)) {
        trailing.push(id);
      } else {
        leading.push(id);
      }
    }
    return [...leading, ...stored.filter((entry) => typeof entry !== 'string'), ...trailing];
  }
  const firstAnchored = ids.findIndex((id) => anchored.has(id));
  let lastAnchored = ids.length - 1;
  while (lastAnchored >= 0 && !anchored.has(ids[lastAnchored]!)) {
    lastAnchored -= 1;
  }
  const leading = ids.slice(0, firstAnchored);
  const middle = ids.slice(firstAnchored, lastAnchored + 1);
  const trailing = ids.slice(lastAnchored + 1);
  const out: unknown[] = [...leading];
  let middleIndex = 0;
  let remainingSlots = stored.filter(
    (entry): entry is RecordId => typeof entry === 'string' && anchored.has(entry),
  ).length;
  for (const entry of stored) {
    if (typeof entry !== 'string') {
      out.push(entry);
      continue;
    }
    if (!anchored.has(entry)) {
      continue;
    }
    remainingSlots -= 1;
    if (remainingSlots === 0) {
      while (middleIndex < middle.length) {
        out.push(middle[middleIndex]!);
        middleIndex += 1;
      }
    } else if (middleIndex < middle.length) {
      out.push(middle[middleIndex]!);
      middleIndex += 1;
    }
  }
  out.push(...trailing);
  return out;
}

function readInlineListField(
  helpers: ListsReadHelpers,
  spec: FieldSpec,
  value: unknown,
  ownerRecordId: RecordId,
  previous: unknown,
) {
  if (spec.list === undefined) {
    return MISSING;
  }
  if (value === null) {
    helpers.track(listRecordId(spec.list.name), LIST_IDS_FIELD);
    return { missing: false, value: null };
  }
  if (Array.isArray(value) && value.some((entry) => entry === null || isRecord(entry))) {
    helpers.track(listRecordId(spec.list.name), LIST_IDS_FIELD);
    const ids = readKnownListIds(helpers.context, spec.list.name, helpers.top);
    if (ids === null) {
      return MISSING;
    }
    const loadedLists =
      helpers.context.listsIfLoaded === undefined
        ? helpers.context.lists
        : helpers.context.listsIfLoaded;
    const combined =
      ids.length === 0 && !value.some((entry) => typeof entry === 'string')
        ? value
        : reconcileMixedList(loadedLists, spec.list.name, value, ids, helpers.top);
    const inline = helpers.readElementArray(spec, combined, ownerRecordId, previous);
    return {
      ...inline,
      value: stampListID(inline.value, listIDOf(spec, ownerRecordId)),
    };
  }
  return readListField(helpers, spec, ownerRecordId, previous);
}

function mergeDirection(helpers: ListsWriteHelpers, spec: FieldSpec): 'append' | 'prepend' | null {
  if (spec.updates === undefined || helpers.applyUpdates.length === 0) {
    return null;
  }
  return spec.updates.find((entry) => helpers.applyUpdates.includes(entry)) ?? null;
}

function mergeScalar(
  helpers: ListsWriteHelpers,
  spec: FieldSpec,
  before: ResolvedField,
  value: unknown,
): unknown {
  const direction = mergeDirection(helpers, spec);
  if (direction === null || !before.found) {
    return value;
  }
  return direction === 'append' ? value : (before.value ?? value);
}

function mergeLinkArray(
  helpers: ListsWriteHelpers,
  spec: FieldSpec,
  before: ResolvedField,
  targets: readonly (RecordId | null)[],
): (RecordId | null)[] {
  const direction = mergeDirection(helpers, spec);
  if (direction === null || !before.found || !before.link || !Array.isArray(before.value)) {
    return [...targets];
  }
  const previous = before.value.filter(
    (entry): entry is RecordId | null => typeof entry === 'string' || entry === null,
  );
  return direction === 'append' ? [...previous, ...targets] : [...targets, ...previous];
}

function resolveFilters(
  spec: FieldSpec,
  variables: Variables,
): Readonly<Record<string, unknown>> | undefined {
  if (spec.filters === undefined) {
    return undefined;
  }
  const out: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(spec.filters)) {
    out[name] = evaluateValue(value, variables);
  }
  return out;
}

function seedMembership(
  helpers: ListsWriteHelpers,
  spec: FieldSpec,
  ids: readonly RecordId[],
  direction: 'append' | 'prepend' | null = null,
  parentId?: RecordId,
): void {
  const list = spec.list;
  if (list === undefined) {
    return;
  }
  helpers.context.lists.register(list.name, list, resolveFilters(spec, helpers.variables));
  if (parentId !== undefined) {
    helpers.context.lists.rememberParent(list.name, parentId);
  }
  const parents = helpers.context.lists.parents(list.name);
  const singleParent =
    parentId === undefined ||
    parents === undefined ||
    (parents.length === 1 && parents[0] === parentId);
  if (direction === null && (singleParent || spec.pagination?.mode === 'SinglePage')) {
    helpers.context.lists.seed(list.name, [...ids], helpers.layer);
    return;
  }
  const base = helpers.context.storage.baseLayer();
  const stored = helpers.layer === base ? helpers.context.lists.ids(list.name, base) : [];
  if (direction === 'append') {
    const next = [...stored];
    for (const id of ids) {
      if (!next.includes(id)) {
        next.push(id);
      }
    }
    helpers.context.lists.seed(list.name, next, helpers.layer);
    return;
  }
  const next = [...ids];
  for (const id of stored) {
    if (!next.includes(id)) {
      next.push(id);
    }
  }
  helpers.context.lists.seed(list.name, next, helpers.layer);
}

function connectionNodeIds(
  helpers: ListsWriteHelpers,
  spec: FieldSpec,
  connection: Readonly<Record<string, unknown>>,
  connectionId: RecordId,
): RecordId[] {
  const edgesName = responseKeyFor(spec.selection, 'edges');
  if (edgesName === undefined) {
    return [];
  }
  const edges = connection[edgesName];
  if (!Array.isArray(edges)) {
    return [];
  }
  const edgesField = spec.selection?.fields?.[edgesName];
  const nodeName = responseKeyFor(edgesField?.selection, 'node');
  if (nodeName === undefined) {
    return [];
  }
  const nodeSpec = edgesField?.selection?.fields?.[nodeName];
  const ids: RecordId[] = [];
  for (const edge of edges) {
    const node = asRecord(asRecord(edge)?.[nodeName]);
    if (node === null) {
      continue;
    }
    const type =
      nodeSpec !== undefined &&
      nodeSpec.abstractFields !== undefined &&
      typeof node['__typename'] === 'string'
        ? node['__typename']
        : (nodeSpec?.type ?? spec.list?.type ?? spec.type);
    ids.push(recordIdFor(helpers.context.config, type, node) ?? connectionId);
  }
  return ids;
}

function connectionPageBounds(
  helpers: ListsWriteHelpers,
  spec: FieldSpec,
  connectionId: RecordId,
): { readonly hasNextPage: boolean; readonly hasPreviousPage: boolean } {
  const pageInfoKey = responseKeyFor(spec.selection, 'pageInfo') ?? 'pageInfo';
  const pageInfoSpec = spec.selection?.fields?.[pageInfoKey];
  const resolvedKey =
    pageInfoSpec === undefined ? pageInfoKey : evaluateKey(pageInfoSpec.keyRaw, helpers.variables);
  const resolved = helpers.context.storage.resolve(connectionId, resolvedKey, helpers.layer);
  if (!resolved.found) {
    return { hasNextPage: false, hasPreviousPage: false };
  }
  if (resolved.link && typeof resolved.value === 'string') {
    return {
      hasNextPage:
        helpers.context.storage.get(resolved.value, 'hasNextPage', helpers.layer) === true,
      hasPreviousPage:
        helpers.context.storage.get(resolved.value, 'hasPreviousPage', helpers.layer) === true,
    };
  }
  const info = asRecord(resolved.value);
  return {
    hasNextPage: info?.['hasNextPage'] === true,
    hasPreviousPage: info?.['hasPreviousPage'] === true,
  };
}

function offsetPageBounds(
  helpers: ListsWriteHelpers,
  spec: FieldSpec,
  listName: string,
  returnedCount: number,
  direction: 'append' | 'prepend' | null,
): { readonly hasNextPage: boolean; readonly hasPreviousPage: boolean } {
  const limitVar = helpers.variables['limit'];
  const pageSize =
    typeof limitVar === 'number' && limitVar > 0 ? limitVar : (spec.pagination?.pageSize ?? 0);
  const offsetVar = helpers.variables['offset'];
  const offset = typeof offsetVar === 'number' && offsetVar > 0 ? offsetVar : 0;
  const pageHasNext = pageSize > 0 && returnedCount >= pageSize;
  const pageHasPrev = offset > 0;
  if (direction === null || spec.pagination?.mode === 'SinglePage') {
    return { hasNextPage: pageHasNext, hasPreviousPage: pageHasPrev };
  }
  const prior = helpers.context.lists.bounds(listName, helpers.layer);
  if (direction === 'append') {
    return {
      hasNextPage: pageHasNext,
      hasPreviousPage: prior?.hasPreviousPage ?? false,
    };
  }
  return {
    hasNextPage: prior?.hasNextPage ?? pageHasNext,
    hasPreviousPage: pageHasPrev,
  };
}

function spreadWriteHelpers(helpers: ListsWriteHelpers, spread: FragmentSpec): ListsWriteHelpers {
  const unbound = spread.unbound ?? [];
  if (Object.keys(spread.arguments).length === 0 && unbound.length === 0) {
    return helpers;
  }
  const cleared = Object.fromEntries(unbound.map((name) => [name, undefined]));
  return {
    ...helpers,
    variables: {
      ...helpers.variables,
      ...cleared,
      ...evaluateArguments(spread.arguments, helpers.variables, spread.defaults),
    },
  };
}

function forgetEmbeddedLists(
  helpers: ListsWriteHelpers,
  selection: SubscriptionSelection,
  ownerRecordId: RecordId,
  rootPath: string,
): void {
  for (const spec of Object.values(selection.fields ?? {})) {
    if (!isIncluded(spec, helpers.variables)) {
      continue;
    }
    if (spec.list !== undefined) {
      if (helpers.context.lists.parents(spec.list.name)?.includes(ownerRecordId)) {
        helpers.context.lists.forgetSite(spec.list.name, ownerRecordId, rootPath, true);
      }
      continue;
    }
    if (
      spec.selection !== undefined &&
      (helpers.context.config.keys?.[spec.type]?.length ?? 0) === 0
    ) {
      forgetEmbeddedLists(helpers, spec.selection, ownerRecordId, rootPath);
    }
    for (const branch of Object.values(spec.abstractFields ?? {})) {
      forgetEmbeddedLists(helpers, branch, ownerRecordId, rootPath);
    }
  }
  for (const [name, spread] of Object.entries(selection.fragments ?? {})) {
    if (spread.when !== undefined && !whenSatisfied(spread.when, helpers.variables)) {
      continue;
    }
    if (!isIncluded(spread, helpers.variables)) {
      continue;
    }
    const fragment = helpers.context.fragments.get(name);
    if (fragment !== undefined) {
      forgetEmbeddedLists(spreadWriteHelpers(helpers, spread), fragment, ownerRecordId, rootPath);
    }
  }
}

function recordConnectionList(
  helpers: ListsWriteHelpers,
  spec: FieldSpec,
  parentId: RecordId,
  fieldKey: string,
  connectionId: RecordId,
  single: Readonly<Record<string, unknown>>,
): void {
  if (spec.list?.connection !== true) {
    return;
  }
  const site = {
    name: spec.list.name,
    parentId,
    fieldKey,
    connectionId,
    field: spec,
    variables: helpers.variables,
  };
  const pageIds = connectionNodeIds(helpers, spec, single, connectionId);
  const edgesName = responseKeyFor(spec.selection, 'edges');
  const edgesSpec = edgesName === undefined ? undefined : spec.selection?.fields?.[edgesName];
  const direction = edgesSpec === undefined ? null : mergeDirection(helpers, edgesSpec);
  helpers.context.lists.rememberConnection(site);
  seedMembership(helpers, spec, pageIds, direction, parentId);
  if (spec.pagination !== undefined) {
    const bounds = connectionPageBounds(helpers, spec, connectionId);
    helpers.context.lists.reconcilePage(spec.list.name, pageIds, bounds, helpers.layer, site);
  }
}

function serializeListEntry(
  manager: ListManager | null,
  name: string,
  base: CacheLayer,
): SerializedList | null {
  if (manager === null) {
    return null;
  }
  const spec = manager.spec(name);
  if (spec === null) {
    return null;
  }
  const parents = manager.parents(name);
  return {
    type: spec.type,
    connection: spec.connection,
    ids: [...manager.ids(name, base)],
    ...(parents === undefined ? {} : { parents }),
  };
}

/** Standard `@list` capability hook wired into `Cache` when lists are enabled. */
export const listsCapability: ListsCapability = /* @__PURE__ */ Object.freeze({
  mergeListLinks: mergePendingListLinks,
  getManager,
  getManagerIfLoaded: (host: CacheCapabilityHost): ListManager | null =>
    listsStateByCache.get(host.cache)?.manager ?? null,
  listHandle: (host: CacheCapabilityHost, name: string): ListHandle => getManager(host).list(name),
  ensureLoaded: async (cache: Cache, artifact?: Artifact): Promise<void> => {
    if (artifact !== undefined && !artifactHasLists(artifact)) {
      return;
    }
    await ensureCacheLists(cache);
  },
  artifactHasLists,
  applyOperations: (
    cache: Cache,
    artifact: Artifact,
    data: unknown,
    variables: Variables,
    layer: CacheLayer,
  ): void => {
    if (!artifactHasLists(artifact)) {
      return;
    }
    const mod = getListsModuleSync();
    if (mod === null) {
      throw new Error(
        'ListManager has not been loaded yet. Lists load automatically on the first @list query or mutation.',
      );
    }
    mod.applyArtifactOperations(cache, artifact, data, variables, layer);
  },
  listRecordId,
  listIdsField: LIST_IDS_FIELD,
  listNameOf,
  readKnownListIds,
  readListField,
  readInlineListField,
  listIDOf,
  recordConnectionList,
  seedMembership,
  reconcileOffsetPage: (
    helpers: ListsWriteHelpers,
    spec: FieldSpec,
    targetIds: readonly RecordId[],
    direction: 'append' | 'prepend' | null,
  ): void => {
    if (spec.list === undefined || spec.pagination?.method !== 'offset') {
      return;
    }
    const bounds = offsetPageBounds(helpers, spec, spec.list.name, targetIds.length, direction);
    helpers.context.lists.reconcilePage(spec.list.name, targetIds, bounds, helpers.layer);
  },
  forgetSite: (
    helpers: ListsWriteHelpers,
    name: string,
    recordId: RecordId,
    fieldKey: string,
  ): void => {
    helpers.context.lists.forgetSite(name, recordId, fieldKey);
  },
  forgetEmbeddedLists,
  mergeDirection,
  mergeScalar,
  mergeLinkArray,
  removeRecord: (host: CacheCapabilityHost, recordId: RecordId, layer: CacheLayer): void => {
    listsStateByCache.get(host.cache)?.manager?.remove(recordId, layer);
  },
  forgetParent: (host: CacheCapabilityHost, recordId: RecordId): void => {
    listsStateByCache.get(host.cache)?.manager?.forgetParent(recordId);
  },
  pinnedRecords: (host: CacheCapabilityHost, into: Set<RecordId>): void => {
    const manager = listsStateByCache.get(host.cache)?.manager ?? null;
    if (manager === null) {
      return;
    }
    for (const name of manager.names) {
      into.add(`List:${name}`);
      for (const id of manager.ids(name)) {
        into.add(id);
      }
    }
  },
  serializeLists: (host: CacheCapabilityHost, base: CacheLayer): Record<string, SerializedList> => {
    const manager = listsStateByCache.get(host.cache)?.manager ?? null;
    if (manager === null) {
      return {};
    }
    const lists: Record<string, SerializedList> = {};
    for (const name of manager.names) {
      const entry = serializeListEntry(manager, name, base);
      if (entry !== null) {
        lists[name] = entry;
      }
    }
    return lists;
  },
  serializeList: (
    host: CacheCapabilityHost,
    name: string,
    base: CacheLayer,
  ): SerializedList | null =>
    serializeListEntry(listsStateByCache.get(host.cache)?.manager ?? null, name, base),
  drainDirtyListNames: (host: CacheCapabilityHost): readonly string[] => {
    const state = listsStateByCache.get(host.cache);
    if (state === undefined || state.dirtyLists.size === 0) {
      return [];
    }
    const names = [...state.dirtyLists];
    state.dirtyLists.clear();
    return names;
  },
  hasDirtyLists: (host: CacheCapabilityHost): boolean =>
    (listsStateByCache.get(host.cache)?.dirtyLists.size ?? 0) > 0,
  restoreLists: (
    host: CacheCapabilityHost,
    mode: 'replace' | 'preserve',
    entries: Readonly<Record<string, SerializedList>>,
    touched?: Set<RecordId>,
  ): void => {
    const state = stateFor(host.cache);
    if (mode === 'replace') {
      state.manager?.resetBase();
      state.pendingHydrateLists = [];
    }
    const listEntries = Object.entries(entries);
    if (listEntries.length === 0) {
      return;
    }
    if (BROWSER_PROD && state.manager === null && loadedListsMod === null) {
      const base = host.cache.storage.baseLayer();
      for (const [name, entry] of listEntries) {
        const id = listRecordId(name);
        if (mode === 'replace' || !host.cache.storage.has(id, LIST_IDS_FIELD, base)) {
          host.cache.storage.setLink(id, LIST_IDS_FIELD, [...entry.ids], base);
          touched?.add(id);
        }
      }
      state.pendingHydrateLists.push({ mode, entries });
      void ensureCacheLists(host.cache).catch(() => undefined);
      return;
    }
    applyHydratedLists(host.cache, getManager(host), mode, entries, touched);
  },
  clear: (host: CacheCapabilityHost): void => {
    const state = listsStateByCache.get(host.cache);
    if (state === undefined) {
      return;
    }
    state.manager?.clear();
    state.pendingHydrateLists = [];
    state.dirtyLists.clear();
  },
});

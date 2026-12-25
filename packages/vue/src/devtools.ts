/**
 * Vue DevTools inspector and timeline plugin for `@flamme-graphql/vue`.
 *
 * Inspects normalized cache records grouped by GraphQL type (`Type:key`), cache layers
 * (`Base`, `Optimistic`, `Local`), active queries/fragments/subscriptions, recent operations, and
 * `@flamme-graphql/local` offline outbox state. Communicates directly with the standard Vue
 * DevTools global hook protocol (`__VUE_DEVTOOLS_GLOBAL_HOOK__`, `__VUE_DEVTOOLS_KIT_PLUGIN_BUFFER__`,
 * `__VUE_DEVTOOLS_HOOK_REPLAY__`, and `__VUE_DEVTOOLS_PLUGINS__`) so it works in Vue DevTools
 * v6/v7/v8 and Nuxt DevTools with zero runtime dependencies and tree-shakes to 0 bytes in
 * production builds.
 */
import type { App } from 'vue';
import type {
  ArtifactKind,
  CacheLayer,
  CachePolicy,
  Client,
  ClientPlugin,
  DataSource,
  FragmentKey,
  RecordId,
  RequestCause,
  RequestContext,
  RequestOutcomeKind,
  RequestTraceEvent,
  Variables,
} from '@flamme-graphql/runtime';
import {
  attachObserverPlugin,
  formatRequestCause,
  observeRequestTrace,
  requestStateOf,
  ROOT_RECORD,
  subscriptionEntriesOf,
} from '@flamme-graphql/runtime';
import type { LocalError, LocalFirst, LocalStatus } from '@flamme-graphql/local';

import { activeStoresOf } from './stores.js';
import {
  liveSubscriptionsOf,
  observeSubscriptions,
  type SubscriptionActivityEvent,
} from './subscription.js';

/** Vue DevTools plugin identifier registered by Flamme. */
export const FLAMME_DEVTOOLS_PLUGIN_ID = 'flamme-graphql';

/** Vue DevTools custom inspector identifier registered by Flamme. */
export const FLAMME_DEVTOOLS_INSPECTOR_ID = 'flamme-graphql';

/** Vue DevTools timeline layer identifier for Flamme operations. */
export const FLAMME_DEVTOOLS_TIMELINE_ID = 'flamme-graphql:operations';

const LOCAL_LAYER_KEY: unique symbol = Symbol.for('flamme.localLayer');
const DEFAULT_MAX_OPERATIONS = 50;
const FLAMME_COLOR = 0xea580c;

/** Classification of a cache layer in the storage stack. */
export type DevtoolsLayerKind = 'Base' | 'Optimistic' | 'Local';

/** One normalized cache record extracted for DevTools inspection. */
export interface DevtoolsRecordSnapshot {
  readonly id: RecordId;
  readonly type: string;
  readonly key: string;
  readonly fields: Readonly<Record<string, unknown>>;
  readonly links: Readonly<Record<string, string | readonly (string | null)[] | null>>;
  readonly stale: boolean;
  readonly layers: readonly number[];
}

/** One cache layer (`Base`, `Optimistic`, or `Local`) extracted for DevTools inspection. */
export interface DevtoolsLayerSnapshot {
  readonly id: number;
  readonly kind: DevtoolsLayerKind;
  readonly optimistic: boolean;
  readonly mutationId?: string;
  readonly operationName?: string;
  readonly recordCount: number;
  readonly deletedRecords: readonly RecordId[];
  readonly listOperations: number;
  readonly fields: Readonly<Record<RecordId, Readonly<Record<string, unknown>>>>;
  readonly links: Readonly<
    Record<RecordId, Readonly<Record<string, string | readonly (string | null)[] | null>>>
  >;
}

/** One active `useQuery` store snapshot. */
export interface DevtoolsActiveQuerySnapshot {
  readonly key: string;
  readonly name: string;
  readonly kind: ArtifactKind;
  readonly refs: number;
  readonly fetching: boolean;
  readonly partial: boolean;
  readonly stale: boolean;
  readonly hasNext: boolean;
  readonly source: DataSource | null;
  readonly variables: Variables | null;
  readonly errorCount: number;
}

/** One active cache subscription (query or fragment) in the cache registry. */
export interface DevtoolsCacheSubscriptionSnapshot {
  readonly key: FragmentKey;
  readonly kind: 'query' | 'fragment';
  readonly rootType: string;
  readonly parentID: RecordId;
  readonly listeners: number;
  readonly fields: readonly string[];
}

/** One live `useSubscription` transport connection. */
export interface DevtoolsLiveSubscriptionSnapshot {
  readonly id: number;
  readonly name: string;
  readonly variables: Variables;
  readonly connected: boolean;
  readonly hasData: boolean;
  readonly errorCount: number;
}

/** One recent GraphQL operation observed by the DevTools pipeline plugin. */
export interface DevtoolsOperationSnapshot {
  readonly id: number;
  readonly correlationId?: number;
  readonly name: string;
  readonly kind: ArtifactKind;
  readonly hash: string;
  readonly policy: CachePolicy;
  readonly variables: Variables;
  readonly status: 'pending' | 'complete' | 'error' | 'aborted';
  readonly source: DataSource | null;
  readonly cause?: RequestCause;
  readonly causes?: readonly RequestCause[];
  readonly outcome?: RequestOutcomeKind;
  readonly after?: number;
  readonly startedAt: number;
  readonly endedAt: number | null;
  readonly durationMs: number | null;
  readonly errors: readonly string[];
}

/** One queued or parked entry in `@flamme-graphql/local`'s outbox. */
export interface DevtoolsOutboxEntrySnapshot {
  readonly id: string;
  readonly operationName: string;
  readonly variables: Variables;
  readonly createdAt: number;
  readonly attempts: number;
  readonly sent: boolean;
  readonly user?: string;
  readonly parked?: LocalError;
  readonly hasOptimistic: boolean;
}

/** Snapshot of `@flamme-graphql/local`'s sync status and mutation queue. */
export interface DevtoolsOutboxSnapshot {
  readonly status: LocalStatus;
  readonly entries: readonly DevtoolsOutboxEntrySnapshot[];
}

/** Complete DevTools snapshot for one Flamme client. */
export interface DevtoolsClientSnapshot {
  readonly name: string;
  readonly epoch: number;
  readonly records: readonly DevtoolsRecordSnapshot[];
  readonly recordsByType: Readonly<Record<string, readonly DevtoolsRecordSnapshot[]>>;
  readonly layers: readonly DevtoolsLayerSnapshot[];
  readonly activeQueries: readonly DevtoolsActiveQuerySnapshot[];
  readonly activeFragments: readonly DevtoolsCacheSubscriptionSnapshot[];
  readonly liveSubscriptions: readonly DevtoolsLiveSubscriptionSnapshot[];
  readonly recentOperations: readonly DevtoolsOperationSnapshot[];
  readonly outbox: DevtoolsOutboxSnapshot | null;
}

/** Top-level DevTools snapshot across all clients of a Flamme app. */
export interface DevtoolsSnapshot {
  readonly clients: readonly DevtoolsClientSnapshot[];
}

/** One client entry passed to {@link extractDevtoolsSnapshot} and {@link setupFlammeDevtools}. */
export interface DevtoolsClientTarget {
  readonly name: string;
  readonly client: Client;
  readonly local: LocalFirst | null;
  readonly tracker?: DevtoolsTracker;
}

/** Dev-only pipeline tracker that records recent operations for DevTools. */
export interface DevtoolsTracker {
  readonly plugin: ClientPlugin;
  operations(): readonly DevtoolsOperationSnapshot[];
  subscribe(listener: (operation?: DevtoolsOperationSnapshot) => void): () => void;
  recordSubscription(event: SubscriptionActivityEvent): void;
  recordTrace(event: RequestTraceEvent): void;
  clear(): void;
}

/** One tag badge rendered beside a Vue DevTools inspector tree node. */
export interface DevtoolsNodeTag {
  readonly label: string;
  readonly textColor: number;
  readonly backgroundColor: number;
}

/** One node in the Vue DevTools custom inspector tree. */
export interface DevtoolsTreeNode {
  readonly id: string;
  readonly label: string;
  readonly tags?: readonly DevtoolsNodeTag[];
  readonly children?: readonly DevtoolsTreeNode[];
}

/** One key/value row in the Vue DevTools inspector state panel. */
export interface DevtoolsStateField {
  readonly key: string;
  readonly value: unknown;
}

/** Structured state sections returned to Vue DevTools for a selected inspector node. */
export type DevtoolsInspectorState = Readonly<Record<string, readonly DevtoolsStateField[]>>;

/** Minimal Vue DevTools plugin descriptor matching `@vue/devtools-api`. */
export interface DevtoolsPluginDescriptor {
  readonly id: string;
  readonly label: string;
  readonly packageName: string;
  readonly homepage: string;
  readonly logo: string;
  readonly app: App;
}

/** Minimal Vue DevTools plugin API surface used by Flamme. */
export interface DevtoolsPluginApiLike {
  addInspector(options: {
    readonly id: string;
    readonly label: string;
    readonly icon?: string;
    readonly treeFilterPlaceholder?: string;
    readonly actions?: readonly {
      readonly icon: string;
      readonly tooltip: string;
      readonly action: () => void;
    }[];
  }): void;
  addTimelineLayer?(options: {
    readonly id: string;
    readonly label: string;
    readonly color: number;
  }): void;
  addTimelineEvent?(options: {
    readonly layerId: string;
    readonly event: {
      readonly time: number;
      readonly title: string;
      readonly subtitle?: string;
      readonly logType?: 'default' | 'warning' | 'error';
      readonly data: Readonly<Record<string, unknown>>;
    };
  }): void;
  sendInspectorTree(inspectorId: string): void;
  sendInspectorState(inspectorId: string): void;
  readonly on: {
    getInspectorTree(
      handler: (payload: {
        readonly app: unknown;
        readonly inspectorId: string;
        readonly filter: string;
        rootNodes: DevtoolsTreeNode[];
      }) => void,
    ): void;
    getInspectorState(
      handler: (payload: {
        readonly app: unknown;
        readonly inspectorId: string;
        readonly nodeId: string;
        state: DevtoolsInspectorState;
      }) => void,
    ): void;
  };
}

/** Minimal Vue DevTools global hook contract. */
export interface DevtoolsHookLike {
  emit(
    event: string,
    descriptor: DevtoolsPluginDescriptor,
    setupFn: (api: DevtoolsPluginApiLike) => void,
  ): void;
}

/** Options accepted by {@link setupFlammeDevtools}. */
export interface DevtoolsSetupOptions {
  /** Overrides the global Vue DevTools hook (primarily for unit tests). */
  readonly hook?: DevtoolsHookLike;
}

/** Handle returned by {@link setupFlammeDevtools} to detach DevTools listeners on unmount. */
export interface DevtoolsHandle {
  /** Stops all DevTools subscriptions and notifications. Idempotent. */
  dispose(): void;
}

interface LocalLayerMeta {
  readonly mutationId: string;
  readonly operationName: string;
}

interface MutableOperation {
  readonly id: number;
  correlationId?: number;
  readonly name: string;
  readonly kind: ArtifactKind;
  readonly hash: string;
  readonly policy: CachePolicy;
  readonly variables: Variables;
  status: 'pending' | 'complete' | 'error' | 'aborted';
  source: DataSource | null;
  cause?: RequestCause;
  causes?: readonly RequestCause[];
  outcome?: RequestOutcomeKind;
  after?: number;
  readonly startedAt: number;
  endedAt: number | null;
  durationMs: number | null;
  errors: readonly string[];
}

const GLOBAL_HOOK_KEY = '__VUE_DEVTOOLS_GLOBAL_HOOK__';
const HOOK_REPLAY_KEY = '__VUE_DEVTOOLS_HOOK_REPLAY__';
const KIT_PLUGIN_BUFFER_KEY = '__VUE_DEVTOOLS_KIT_PLUGIN_BUFFER__';
const LEGACY_PLUGINS_KEY = '__VUE_DEVTOOLS_PLUGINS__';

function isDevtoolsHook(value: unknown): value is DevtoolsHookLike {
  return (
    typeof value === 'object' && value !== null && typeof Reflect.get(value, 'emit') === 'function'
  );
}

function errorMessageOf(error: unknown): string {
  return error instanceof Error ? error.message : JSON.stringify(error);
}

function readLocalLayerMeta(layer: CacheLayer): LocalLayerMeta | undefined {
  const value: unknown = Reflect.get(layer, LOCAL_LAYER_KEY);
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const mutationId: unknown = Reflect.get(value, 'mutationId');
  const operationName: unknown = Reflect.get(value, 'operationName');
  if (typeof mutationId === 'string' && typeof operationName === 'string') {
    return { mutationId, operationName };
  }
  return undefined;
}

function splitRecordId(id: RecordId): { readonly type: string; readonly key: string } {
  const separator = id.indexOf(':');
  if (separator < 0) {
    return { type: id, key: id };
  }
  return {
    type: id.slice(0, separator),
    key: id.slice(separator + 1),
  };
}

function mapToPlainRecord<V>(map: ReadonlyMap<string, V>): Readonly<Record<string, V>> {
  const out: Record<string, V> = {};
  for (const [key, value] of [...map.entries()].toSorted(([left], [right]) =>
    left.localeCompare(right),
  )) {
    out[key] = value;
  }
  return out;
}

function nestedMapToPlainRecord<V>(
  table: ReadonlyMap<string, ReadonlyMap<string, V>>,
): Readonly<Record<string, Readonly<Record<string, V>>>> {
  const out: Record<string, Readonly<Record<string, V>>> = {};
  for (const [recordId, inner] of [...table.entries()].toSorted(([left], [right]) =>
    left.localeCompare(right),
  )) {
    out[recordId] = mapToPlainRecord(inner);
  }
  return out;
}

function layerKindOf(
  layer: CacheLayer,
  index: number,
  localMeta?: LocalLayerMeta,
): DevtoolsLayerKind {
  if (index === 0) {
    return 'Base';
  }
  if (localMeta !== undefined || !layer.optimistic) {
    return 'Local';
  }
  return 'Optimistic';
}

function fieldsOf(record: object): DevtoolsStateField[] {
  const result: DevtoolsStateField[] = [];
  for (const [key, value] of Object.entries(record)) {
    if (value !== undefined) {
      result.push({ key, value });
    }
  }
  return result;
}

function formatCausesSummary(op: DevtoolsOperationSnapshot): string | undefined {
  if (op.causes !== undefined && op.causes.length > 0) {
    return op.causes.map(formatRequestCause).join('+');
  }
  return op.cause === undefined ? undefined : formatRequestCause(op.cause);
}

function snapshotOf(op: MutableOperation): DevtoolsOperationSnapshot {
  return {
    id: op.id,
    ...(op.correlationId === undefined ? {} : { correlationId: op.correlationId }),
    name: op.name,
    kind: op.kind,
    hash: op.hash,
    policy: op.policy,
    variables: op.variables,
    status: op.status,
    source: op.source,
    ...(op.cause === undefined ? {} : { cause: op.cause }),
    ...(op.causes === undefined ? {} : { causes: [...op.causes] }),
    ...(op.outcome === undefined ? {} : { outcome: op.outcome }),
    ...(op.after === undefined ? {} : { after: op.after }),
    startedAt: op.startedAt,
    endedAt: op.endedAt,
    durationMs: op.durationMs,
    errors: op.errors,
  };
}

/**
 * Creates a dev-only pipeline tracker capturing recent GraphQL operations in a bounded ring buffer.
 */
export function createDevtoolsTracker(maxOperations = DEFAULT_MAX_OPERATIONS): DevtoolsTracker {
  const limit = Math.max(1, maxOperations);
  let nextId = 1;
  const entries: MutableOperation[] = [];
  const activeByContext = new WeakMap<RequestContext, MutableOperation>();
  const byCorrelationId = new Map<number, MutableOperation>();
  const listeners = new Set<(operation?: DevtoolsOperationSnapshot) => void>();

  const trim = (): void => {
    while (entries.length > limit) {
      const removed = entries.pop();
      if (removed?.correlationId !== undefined) {
        byCorrelationId.delete(removed.correlationId);
      }
    }
  };

  const notify = (operation?: DevtoolsOperationSnapshot): void => {
    for (const listener of Array.from(listeners)) {
      listener(operation);
    }
  };

  const plugin: ClientPlugin = {
    name: 'flamme-devtools',
    start(ctx: RequestContext): void {
      if (ctx.setup) {
        return;
      }
      const record: MutableOperation = {
        id: nextId++,
        ...(ctx.correlationId === undefined ? {} : { correlationId: ctx.correlationId }),
        name: ctx.artifact.name,
        kind: ctx.artifact.kind,
        hash: ctx.artifact.hash,
        policy: ctx.policy,
        variables: ctx.variables,
        status: 'pending',
        source: null,
        ...(ctx.cause === undefined ? {} : { cause: ctx.cause }),
        ...(ctx.causes === undefined ? {} : { causes: [...ctx.causes] }),
        ...(ctx.cause?.after === undefined ? {} : { after: ctx.cause.after }),
        startedAt: Date.now(),
        endedAt: null,
        durationMs: null,
        errors: [],
      };
      activeByContext.set(ctx, record);
      if (ctx.correlationId !== undefined) {
        byCorrelationId.set(ctx.correlationId, record);
      }
      entries.unshift(record);
      trim();
      notify();
    },
    end(ctx: RequestContext): void {
      const record = activeByContext.get(ctx);
      if (record === undefined) {
        return;
      }
      activeByContext.delete(ctx);
      const state = requestStateOf(ctx);
      const now = Date.now();
      record.endedAt = now;
      record.durationMs = Math.max(0, now - record.startedAt);
      record.source = ctx.result.source;
      if (ctx.causes !== undefined) {
        record.causes = [...ctx.causes];
      }
      const errors = ctx.result.errors?.map((error) => error.message) ?? [];
      if (state.error !== undefined && errors.length === 0) {
        errors.push(errorMessageOf(state.error));
      }
      record.errors = errors;
      if (state.aborted) {
        record.status = 'aborted';
        record.outcome = 'aborted';
      } else if (errors.length > 0) {
        record.status = 'error';
        record.outcome = 'failed';
      } else {
        record.status = 'complete';
        record.outcome = !state.fetched && ctx.result.source === 'cache' ? 'cache-hit' : 'network';
      }
      notify(snapshotOf(record));
    },
  };

  return {
    plugin,
    operations: () => entries.map(snapshotOf),
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    recordSubscription(event: SubscriptionActivityEvent) {
      const now = Date.now();
      const record: MutableOperation = {
        id: nextId++,
        name: event.name,
        kind: 'subscription',
        hash: event.type,
        policy: 'NetworkOnly',
        variables: event.variables,
        status: event.type === 'error' ? 'error' : 'complete',
        source: 'network',
        startedAt: now,
        endedAt: now,
        durationMs: 0,
        errors: event.errors,
      };
      entries.unshift(record);
      trim();
      notify(snapshotOf(record));
    },
    recordTrace(event: RequestTraceEvent) {
      const existing = byCorrelationId.get(event.correlationId);
      if (existing !== undefined) {
        existing.cause = event.cause;
        existing.causes = [...event.causes];
        existing.outcome = event.outcome;
        if (event.after !== undefined) {
          existing.after = event.after;
        }
        if (event.errors.length > 0 && existing.errors.length === 0) {
          existing.errors = event.errors;
        }
        notify();
        return;
      }
      const status: MutableOperation['status'] =
        event.outcome === 'aborted' ? 'aborted' : event.outcome === 'failed' ? 'error' : 'complete';
      const source: DataSource | null =
        event.outcome === 'cache-hit' ? 'cache' : event.outcome === 'network' ? 'network' : null;
      const record: MutableOperation = {
        id: nextId++,
        correlationId: event.correlationId,
        name: event.operationName,
        kind: event.kind,
        hash: event.hash,
        policy: event.policy,
        variables: {},
        status,
        source,
        cause: event.cause,
        causes: [...event.causes],
        outcome: event.outcome,
        ...(event.after === undefined ? {} : { after: event.after }),
        startedAt: event.startedAt,
        endedAt: event.endedAt,
        durationMs: event.durationMs,
        errors: event.errors,
      };
      byCorrelationId.set(event.correlationId, record);
      entries.unshift(record);
      trim();
      notify(snapshotOf(record));
    },
    clear() {
      entries.length = 0;
      byCorrelationId.clear();
      notify();
    },
  };
}

/**
 * Extracts a pure, serializable DevTools state snapshot from one or more Flamme clients.
 */
export function extractDevtoolsSnapshot(
  targets: readonly DevtoolsClientTarget[],
): DevtoolsSnapshot {
  return {
    clients: targets.map((target) => extractClientSnapshot(target)),
  };
}

function extractClientSnapshot(target: DevtoolsClientTarget): DevtoolsClientSnapshot {
  const cache = target.client.cache;
  const storage = cache.storage;
  const flattenedFields = storage.records();
  const flattenedLinks = storage.links();
  const layers = storage.layers;

  const layersByRecord = new Map<RecordId, number[]>();
  const layerSnapshots: DevtoolsLayerSnapshot[] = layers.map((layer, index) => {
    const localMeta = readLocalLayerMeta(layer);
    const touched = new Set<RecordId>([
      ...layer.fields.keys(),
      ...layer.links.keys(),
      ...layer.deleted,
    ]);
    for (const recordId of touched) {
      let bucket = layersByRecord.get(recordId);
      if (bucket === undefined) {
        bucket = [];
        layersByRecord.set(recordId, bucket);
      }
      bucket.push(layer.id);
    }
    const base: DevtoolsLayerSnapshot = {
      id: layer.id,
      kind: layerKindOf(layer, index, localMeta),
      optimistic: layer.optimistic,
      recordCount: touched.size,
      deletedRecords: [...layer.deleted].toSorted(),
      listOperations: layer.operations.length,
      fields: nestedMapToPlainRecord(layer.fields),
      links: nestedMapToPlainRecord(layer.links),
    };
    return localMeta === undefined
      ? base
      : Object.assign(base, {
          mutationId: localMeta.mutationId,
          operationName: localMeta.operationName,
        });
  });

  const allRecordIds = new Set<RecordId>([...flattenedFields.keys(), ...flattenedLinks.keys()]);
  const records: DevtoolsRecordSnapshot[] = [];
  const recordsByTypeMutable: Record<string, DevtoolsRecordSnapshot[]> = {};

  for (const id of [...allRecordIds].toSorted()) {
    const { type, key } = splitRecordId(id);
    const fields = flattenedFields.get(id) ?? {};
    const links = flattenedLinks.get(id) ?? {};
    const fieldKeys = [...Object.keys(fields), ...Object.keys(links)];
    const stale = fieldKeys.some((field) =>
      cache.stale.isStale(id, field, cache.config.staleTime ?? 'infinite'),
    );
    const snapshot: DevtoolsRecordSnapshot = {
      id,
      type,
      key,
      fields,
      links,
      stale,
      layers: layersByRecord.get(id) ?? [],
    };
    records.push(snapshot);
    const bucket = recordsByTypeMutable[type];
    if (bucket === undefined) {
      recordsByTypeMutable[type] = [snapshot];
    } else {
      bucket.push(snapshot);
    }
  }

  const recordsByType: Record<string, readonly DevtoolsRecordSnapshot[]> = {};
  for (const type of Object.keys(recordsByTypeMutable).toSorted()) {
    recordsByType[type] = recordsByTypeMutable[type] ?? [];
  }

  const activeQueries: DevtoolsActiveQuerySnapshot[] = activeStoresOf(target.client).map(
    (active) => {
      const state = active.entry.store.state;
      return {
        key: active.entry.key,
        name: active.artifactName,
        kind: active.artifactKind,
        refs: active.entry.refs,
        fetching: state.fetching,
        partial: state.partial,
        stale: state.stale,
        hasNext: state.hasNext,
        source: state.source,
        variables: state.variables,
        errorCount: state.errors?.length ?? 0,
      };
    },
  );

  const activeFragments: DevtoolsCacheSubscriptionSnapshot[] = subscriptionEntriesOf(
    cache.subscriptions,
  )
    .filter((entry) => entry.parentID !== ROOT_RECORD)
    .map((entry): DevtoolsCacheSubscriptionSnapshot => ({
      key: entry.key,
      kind: 'fragment',
      rootType: entry.rootType,
      parentID: entry.parentID,
      listeners: entry.listeners,
      fields: entry.fields.map(([recordId, field]) => `${recordId}.${field}`),
    }))
    .toSorted((left, right) => left.key.localeCompare(right.key));

  const liveSubscriptions: DevtoolsLiveSubscriptionSnapshot[] = liveSubscriptionsOf(
    target.client,
  ).map((entry) => ({
    id: entry.id,
    name: entry.name,
    variables: entry.variables(),
    connected: entry.connected(),
    hasData: entry.hasData(),
    errorCount: entry.errorCount(),
  }));

  const outbox: DevtoolsOutboxSnapshot | null =
    target.local === null
      ? null
      : {
          status: target.local.status,
          entries: target.local.queue.map((entry) => ({
            id: entry.id,
            operationName: entry.artifact.name,
            variables: entry.variables,
            createdAt: entry.createdAt,
            attempts: entry.attempts,
            sent: entry.sent === true,
            ...(entry.user === undefined ? {} : { user: entry.user }),
            ...(entry.parked === undefined ? {} : { parked: entry.parked }),
            hasOptimistic: entry.optimistic !== undefined,
          })),
        };

  return {
    name: target.name,
    epoch: target.client.epoch,
    records,
    recordsByType,
    layers: layerSnapshots,
    activeQueries,
    activeFragments,
    liveSubscriptions,
    recentOperations: target.tracker?.operations() ?? [],
    outbox,
  };
}

function tag(label: string, backgroundColor: number, textColor = 0xffffff): DevtoolsNodeTag {
  return { label, textColor, backgroundColor };
}

function filterTree(
  nodes: readonly DevtoolsTreeNode[],
  needle: string,
): readonly DevtoolsTreeNode[] {
  if (needle.length === 0) {
    return nodes;
  }
  const matched: DevtoolsTreeNode[] = [];
  for (const node of nodes) {
    const children = node.children === undefined ? [] : filterTree(node.children, needle);
    const selfMatches =
      node.label.toLowerCase().includes(needle) || node.id.toLowerCase().includes(needle);
    if (selfMatches) {
      matched.push(node);
    } else if (children.length > 0) {
      matched.push({ ...node, children });
    }
  }
  return matched;
}

function buildClientNodes(client: DevtoolsClientSnapshot, prefix: string): DevtoolsTreeNode[] {
  const id = (path: string): string => (prefix.length === 0 ? path : `${prefix}::${path}`);

  const typeNodes: DevtoolsTreeNode[] = Object.entries(client.recordsByType).map(
    ([type, list]) => ({
      id: id(`type:${type}`),
      label: type,
      tags: [tag(String(list.length), 0x334155)],
      children: list.map((record) => ({
        id: id(`record:${record.id}`),
        label: record.id,
        tags: [
          ...(record.stale ? [tag('stale', 0xd97706)] : []),
          ...(record.layers.length > 1
            ? [tag(`${String(record.layers.length)} layers`, 0x7c3aed)]
            : []),
        ],
      })),
    }),
  );

  const layerNodes: DevtoolsTreeNode[] = client.layers.map((layer) => ({
    id: id(`layer:${String(layer.id)}`),
    label:
      layer.operationName === undefined
        ? `${layer.kind} (#${String(layer.id)})`
        : `${layer.kind} (#${String(layer.id)} · ${layer.operationName})`,
    tags: [
      tag(`${String(layer.recordCount)} records`, layer.kind === 'Base' ? 0x0f766e : 0x7c3aed),
    ],
  }));

  const activeChildren: DevtoolsTreeNode[] = [
    ...client.activeQueries.map((query) => ({
      id: id(`query:${query.key}`),
      label: query.name,
      tags: [
        tag('query', 0x2563eb),
        ...(query.fetching ? [tag('fetching', 0xd97706)] : []),
        ...(query.partial ? [tag('partial', 0xb45309)] : []),
        ...(query.stale ? [tag('stale', 0x92400e)] : []),
        ...(query.errorCount > 0 ? [tag(`${String(query.errorCount)} err`, 0xdc2626)] : []),
      ],
    })),
    ...client.activeFragments.map((sub) => ({
      id: id(`sub:${sub.key}`),
      label: `${sub.rootType} (${sub.parentID})`,
      tags: [tag('fragment', 0x059669), tag(`${String(sub.listeners)} refs`, 0x334155)],
    })),
    ...client.liveSubscriptions.map((sub) => ({
      id: id(`live:${String(sub.id)}`),
      label: sub.name,
      tags: [
        tag('subscription', 0x9333ea),
        tag(sub.connected ? 'connected' : 'closed', sub.connected ? 0x16a34a : 0x64748b),
      ],
    })),
  ];

  const operationNodes: DevtoolsTreeNode[] = client.recentOperations.map((op) => {
    const causeLabel = formatCausesSummary(op);
    return {
      id: id(`op:${String(op.id)}`),
      label: op.name,
      tags: [
        tag(op.kind, 0x475569),
        ...(causeLabel === undefined ? [] : [tag(causeLabel, 0x0369a1)]),
        ...(op.after === undefined ? [] : [tag(`after #${String(op.after)}`, 0x7c3aed)]),
        tag(
          op.outcome ?? op.status,
          op.status === 'error' ? 0xdc2626 : op.status === 'pending' ? 0xd97706 : 0x16a34a,
        ),
        ...(op.durationMs === null ? [] : [tag(`${String(op.durationMs)}ms`, 0x334155)]),
      ],
    };
  });

  const sections: DevtoolsTreeNode[] = [
    {
      id: id('records'),
      label: 'Cache Records',
      tags: [tag(String(client.records.length), FLAMME_COLOR)],
      children: typeNodes,
    },
    {
      id: id('layers'),
      label: 'Cache Layers',
      tags: [tag(String(client.layers.length), 0x7c3aed)],
      children: layerNodes,
    },
    {
      id: id('active'),
      label: 'Active Queries & Subscriptions',
      tags: [tag(String(activeChildren.length), 0x2563eb)],
      children: activeChildren,
    },
    {
      id: id('operations'),
      label: 'Recent Operations',
      tags: [tag(String(operationNodes.length), 0x475569)],
      children: operationNodes,
    },
  ];

  if (client.outbox !== null) {
    const outbox = client.outbox;
    sections.push({
      id: id('outbox'),
      label: 'Local-First Outbox',
      tags: [
        tag(
          outbox.status.online ? 'online' : 'offline',
          outbox.status.online ? 0x16a34a : 0xd97706,
        ),
        tag(`${String(outbox.entries.length)} queued`, 0x334155),
      ],
      children: outbox.entries.map((entry) => ({
        id: id(`outbox:${entry.id}`),
        label: `${entry.operationName} (${entry.id})`,
        tags: [
          ...(entry.parked === undefined
            ? [tag('pending', 0xd97706)]
            : [tag(`parked:${entry.parked.kind}`, 0xdc2626)]),
          ...(entry.sent ? [tag('sent', 0x2563eb)] : []),
        ],
      })),
    });
  }

  return sections;
}

/**
 * Builds the Vue DevTools custom inspector tree for a {@link DevtoolsSnapshot}.
 */
export function buildInspectorTree(
  snapshot: DevtoolsSnapshot,
  filter = '',
): readonly DevtoolsTreeNode[] {
  const needle = filter.trim().toLowerCase();
  const roots: DevtoolsTreeNode[] =
    snapshot.clients.length === 1 && snapshot.clients[0] !== undefined
      ? buildClientNodes(snapshot.clients[0], '')
      : snapshot.clients.map((client) => ({
          id: `client:${client.name}`,
          label: `Client: ${client.name}`,
          tags: [tag(`${String(client.records.length)} records`, FLAMME_COLOR)],
          children: buildClientNodes(client, `client:${client.name}`),
        }));
  return filterTree(roots, needle);
}

/**
 * Builds the Vue DevTools right-hand state panel for the selected `nodeId`.
 */
export function buildInspectorState(
  snapshot: DevtoolsSnapshot,
  nodeId: string,
): DevtoolsInspectorState {
  let client = snapshot.clients[0];
  let localId = nodeId;
  if (nodeId.startsWith('client:')) {
    const split = nodeId.indexOf('::');
    const clientName =
      split < 0 ? nodeId.slice('client:'.length) : nodeId.slice('client:'.length, split);
    client = snapshot.clients.find((entry) => entry.name === clientName);
    if (split < 0) {
      if (client === undefined) {
        return {};
      }
      return {
        Summary: [
          { key: 'client', value: client.name },
          { key: 'epoch', value: client.epoch },
          { key: 'records', value: client.records.length },
          { key: 'layers', value: client.layers.length },
          { key: 'activeQueries', value: client.activeQueries.length },
          { key: 'activeFragments', value: client.activeFragments.length },
          { key: 'liveSubscriptions', value: client.liveSubscriptions.length },
          { key: 'outboxPending', value: client.outbox?.entries.length ?? 0 },
        ],
      };
    }
    localId = nodeId.slice(split + 2);
  }
  if (client === undefined) {
    return {};
  }

  if (localId === 'records') {
    return {
      Summary: fieldsOf({
        totalRecords: client.records.length,
        types: Object.keys(client.recordsByType),
        cacheEpoch: client.epoch,
      }),
    };
  }
  if (localId.startsWith('type:')) {
    const type = localId.slice('type:'.length);
    const list = client.recordsByType[type] ?? [];
    return {
      Type: fieldsOf({
        name: type,
        count: list.length,
        ids: list.map((record) => record.id),
      }),
    };
  }
  if (localId.startsWith('record:')) {
    const record = client.records.find((entry) => entry.id === localId.slice('record:'.length));
    if (record === undefined) {
      return {};
    }
    const { fields, links, ...metadata } = record;
    return { Metadata: fieldsOf(metadata), Fields: fieldsOf(fields), Links: fieldsOf(links) };
  }
  if (localId === 'layers') {
    return {
      Stack: client.layers.map((layer) => ({
        key: `#${String(layer.id)} (${layer.kind})`,
        value: {
          optimistic: layer.optimistic,
          recordCount: layer.recordCount,
          deletedRecords: layer.deletedRecords,
          listOperations: layer.listOperations,
          ...(layer.operationName === undefined ? {} : { operationName: layer.operationName }),
        },
      })),
    };
  }
  if (localId.startsWith('layer:')) {
    const layer = client.layers.find(
      (entry) => entry.id === Number(localId.slice('layer:'.length)),
    );
    if (layer === undefined) {
      return {};
    }
    const { fields, links, ...metadata } = layer;
    return { Layer: fieldsOf(metadata), Fields: fieldsOf(fields), Links: fieldsOf(links) };
  }
  if (localId === 'active') {
    return {
      Summary: fieldsOf({
        activeQueries: client.activeQueries.length,
        activeFragments: client.activeFragments.length,
        liveSubscriptions: client.liveSubscriptions.length,
      }),
    };
  }
  if (localId.startsWith('query:')) {
    const query = client.activeQueries.find(
      (entry) => entry.key === localId.slice('query:'.length),
    );
    if (query === undefined) {
      return {};
    }
    const { key: _key, ...rest } = query;
    return { Query: fieldsOf(rest) };
  }
  if (localId.startsWith('sub:')) {
    const sub = client.activeFragments.find((entry) => entry.key === localId.slice('sub:'.length));
    return sub === undefined ? {} : { Subscription: fieldsOf(sub) };
  }
  if (localId.startsWith('live:')) {
    const sub = client.liveSubscriptions.find(
      (entry) => entry.id === Number(localId.slice('live:'.length)),
    );
    if (sub === undefined) {
      return {};
    }
    const { id: _id, ...rest } = sub;
    return { Subscription: fieldsOf(rest) };
  }
  if (localId === 'operations') {
    return {
      Recent: client.recentOperations.map((op) => {
        const causeLabel = formatCausesSummary(op);
        const link = op.after === undefined ? '' : `, after #${String(op.after)}`;
        const details = [
          ...(causeLabel === undefined ? [] : [causeLabel]),
          op.outcome ?? op.source ?? 'pending',
          ...(op.durationMs === null ? [] : [`${String(op.durationMs)}ms`]),
        ].join(', ');
        return {
          key: `#${String(op.correlationId ?? op.id)} ${op.name}`,
          value: `${op.status} (${details}${link})`,
        };
      }),
    };
  }
  if (localId.startsWith('op:')) {
    const op = client.recentOperations.find(
      (entry) => entry.id === Number(localId.slice('op:'.length)),
    );
    if (op === undefined) {
      return {};
    }
    const { startedAt: _startedAt, endedAt: _endedAt, ...rest } = op;
    const causality =
      op.cause === undefined && op.outcome === undefined && op.correlationId === undefined
        ? {}
        : {
            Causality: fieldsOf({
              correlationId: op.correlationId,
              reason: op.cause?.reason,
              changedVariables: op.cause?.changedVariables,
              detail: op.cause?.detail,
              causes: op.causes?.map(formatRequestCause),
              outcome: op.outcome,
              after: op.after,
            }),
          };
    return { Operation: fieldsOf(rest), ...causality };
  }
  if (localId === 'outbox' && client.outbox !== null) {
    return { Status: fieldsOf(client.outbox.status) };
  }
  if (localId.startsWith('outbox:') && client.outbox !== null) {
    const entry = client.outbox.entries.find((item) => item.id === localId.slice('outbox:'.length));
    return entry === undefined ? {} : { 'Queue Entry': fieldsOf(entry) };
  }

  return {};
}

function pruneGlobalQueue(key: string, matches: (entry: unknown) => boolean): void {
  const existing: unknown = Reflect.get(globalThis, key);
  if (!Array.isArray(existing)) {
    return;
  }
  for (let index = existing.length - 1; index >= 0; index -= 1) {
    if (matches(existing[index])) {
      existing.splice(index, 1);
    }
  }
}

function matchesRegisteredPlugin(
  entry: unknown,
  descriptor: DevtoolsPluginDescriptor,
  setupFn: (api: DevtoolsPluginApiLike) => void,
): boolean {
  if (Array.isArray(entry)) {
    return entry[0] === descriptor || entry[1] === setupFn;
  }
  if (typeof entry === 'object' && entry !== null) {
    return (
      Reflect.get(entry, 'pluginDescriptor') === descriptor ||
      Reflect.get(entry, 'setupFn') === setupFn
    );
  }
  return false;
}

function registerDevtoolsPlugin(
  descriptor: DevtoolsPluginDescriptor,
  setupFn: (api: DevtoolsPluginApiLike) => void,
  state: { readonly isDisposed: () => boolean; readonly isAttached: () => boolean },
  overrideHook?: DevtoolsHookLike,
): () => void {
  let replayCallback: ((hook: DevtoolsHookLike) => void) | undefined;
  const cleanup = (): void => {
    pruneGlobalQueue(KIT_PLUGIN_BUFFER_KEY, (entry) =>
      matchesRegisteredPlugin(entry, descriptor, setupFn),
    );
    pruneGlobalQueue(LEGACY_PLUGINS_KEY, (entry) =>
      matchesRegisteredPlugin(entry, descriptor, setupFn),
    );
    if (replayCallback !== undefined) {
      const target = replayCallback;
      pruneGlobalQueue(HOOK_REPLAY_KEY, (entry) => entry === target);
    }
  };

  if (overrideHook !== undefined) {
    overrideHook.emit('devtools-plugin:setup', descriptor, setupFn);
    return cleanup;
  }
  const existingHook: unknown = Reflect.get(globalThis, GLOBAL_HOOK_KEY);
  if (isDevtoolsHook(existingHook)) {
    existingHook.emit('devtools-plugin:setup', descriptor, setupFn);
    return cleanup;
  }

  const kitEntry: readonly [DevtoolsPluginDescriptor, (api: DevtoolsPluginApiLike) => void] = [
    descriptor,
    setupFn,
  ];
  const existingKitBuffer: unknown = Reflect.get(globalThis, KIT_PLUGIN_BUFFER_KEY);
  const kitBuffer: unknown[] = Array.isArray(existingKitBuffer) ? existingKitBuffer : [];
  kitBuffer.push(kitEntry);
  Reflect.set(globalThis, KIT_PLUGIN_BUFFER_KEY, kitBuffer);

  const legacyEntry = { pluginDescriptor: descriptor, setupFn };
  const existingLegacy: unknown = Reflect.get(globalThis, LEGACY_PLUGINS_KEY);
  const legacy: unknown[] = Array.isArray(existingLegacy) ? existingLegacy : [];
  legacy.push(legacyEntry);
  Reflect.set(globalThis, LEGACY_PLUGINS_KEY, legacy);

  replayCallback = (hook: DevtoolsHookLike): void => {
    queueMicrotask(() => {
      if (!state.isDisposed() && !state.isAttached()) {
        hook.emit('devtools-plugin:setup', descriptor, setupFn);
      }
    });
  };
  const existingReplay: unknown = Reflect.get(globalThis, HOOK_REPLAY_KEY);
  const replay: unknown[] = Array.isArray(existingReplay) ? existingReplay : [];
  replay.push(replayCallback);
  Reflect.set(globalThis, HOOK_REPLAY_KEY, replay);

  return cleanup;
}

/**
 * Registers the Flamme GraphQL custom inspector and operations timeline with Vue DevTools.
 *
 * Works in Vue DevTools v6/v7/v8 and Nuxt DevTools (which mounts all registered Vue DevTools
 * plugins on the Nuxt Vue app). Call the returned `dispose()` when the app unmounts.
 */
export function setupFlammeDevtools(
  app: App,
  targets: readonly DevtoolsClientTarget[],
  options: DevtoolsSetupOptions = {},
): DevtoolsHandle {
  let disposed = false;
  let attached = false;
  let api: DevtoolsPluginApiLike | null = null;
  let refreshQueued = false;
  const unsubscribers: (() => void)[] = [];

  const scheduleRefresh = (): void => {
    if (disposed || api === null || refreshQueued) {
      return;
    }
    refreshQueued = true;
    queueMicrotask(() => {
      refreshQueued = false;
      if (disposed || api === null) {
        return;
      }
      api.sendInspectorTree(FLAMME_DEVTOOLS_INSPECTOR_ID);
      api.sendInspectorState(FLAMME_DEVTOOLS_INSPECTOR_ID);
    });
  };

  const resolvedTargets: DevtoolsClientTarget[] = targets.map((target) => {
    if (target.tracker !== undefined) {
      return target;
    }
    const tracker = createDevtoolsTracker();
    unsubscribers.push(attachObserverPlugin(target.client, tracker.plugin));
    return { name: target.name, client: target.client, local: target.local, tracker };
  });

  for (const target of resolvedTargets) {
    const tracker = target.tracker;
    if (tracker !== undefined) {
      unsubscribers.push(
        tracker.subscribe((operation) => {
          if (operation !== undefined && api !== null && !disposed) {
            const causeLabel = formatCausesSummary(operation);
            const outcomeLabel =
              operation.kind === 'subscription'
                ? operation.hash
                : (operation.outcome ?? operation.source ?? operation.status);
            api.addTimelineEvent?.({
              layerId: FLAMME_DEVTOOLS_TIMELINE_ID,
              event: {
                time: operation.endedAt ?? operation.startedAt,
                title: `${operation.kind}: ${operation.name}`,
                subtitle:
                  causeLabel === undefined ? outcomeLabel : `${causeLabel} -> ${outcomeLabel}`,
                logType: operation.status === 'error' ? 'error' : 'default',
                data: {
                  client: target.name,
                  ...(operation.correlationId === undefined
                    ? {}
                    : { correlationId: operation.correlationId }),
                  ...(operation.cause === undefined ? {} : { cause: operation.cause }),
                  ...(operation.causes === undefined ? {} : { causes: operation.causes }),
                  ...(operation.outcome === undefined ? {} : { outcome: operation.outcome }),
                  ...(operation.after === undefined ? {} : { after: operation.after }),
                  status: operation.status,
                  policy: operation.policy,
                  durationMs: operation.durationMs,
                  variables: operation.variables,
                  errors: operation.errors,
                },
              },
            });
          }
          scheduleRefresh();
        }),
      );
      unsubscribers.push(
        observeRequestTrace(target.client, (event) => {
          tracker.recordTrace(event);
        }),
      );
      unsubscribers.push(
        observeSubscriptions(target.client, (event) => {
          tracker.recordSubscription(event);
        }),
      );
    }
    if (target.local !== null) {
      unsubscribers.push(
        target.local.subscribe((event) => {
          if (api !== null && !disposed && event.type !== 'change') {
            api.addTimelineEvent?.({
              layerId: FLAMME_DEVTOOLS_TIMELINE_ID,
              event: {
                time: Date.now(),
                title: `outbox: ${event.type}`,
                subtitle: target.name,
                logType: event.type === 'parked' || event.type === 'error' ? 'error' : 'default',
                data: { client: target.name, event: event.type, payload: event.payload },
              },
            });
          }
          scheduleRefresh();
        }),
      );
    }
  }

  const descriptor: DevtoolsPluginDescriptor = {
    id: FLAMME_DEVTOOLS_PLUGIN_ID,
    label: 'Flamme GraphQL',
    packageName: '@flamme-graphql/vue',
    homepage: 'https://flamme.hebilicious.workers.dev',
    logo: 'https://flamme.hebilicious.workers.dev/mark.svg',
    app,
  };

  const unregisterPlugin = registerDevtoolsPlugin(
    descriptor,
    (devtoolsApi) => {
      if (disposed || attached) {
        return;
      }
      attached = true;
      api = devtoolsApi;
      devtoolsApi.addInspector({
        id: FLAMME_DEVTOOLS_INSPECTOR_ID,
        label: 'Flamme GraphQL',
        icon: 'local_fire_department',
        treeFilterPlaceholder: 'Filter records, layers, operations...',
        actions: [
          {
            icon: 'refresh',
            tooltip: 'Refresh Flamme snapshot',
            action: () => {
              if (!disposed) {
                devtoolsApi.sendInspectorTree(FLAMME_DEVTOOLS_INSPECTOR_ID);
                devtoolsApi.sendInspectorState(FLAMME_DEVTOOLS_INSPECTOR_ID);
              }
            },
          },
        ],
      });
      devtoolsApi.addTimelineLayer?.({
        id: FLAMME_DEVTOOLS_TIMELINE_ID,
        label: 'Flamme Operations',
        color: FLAMME_COLOR,
      });
      devtoolsApi.on.getInspectorTree((payload) => {
        if (
          disposed ||
          payload.inspectorId !== FLAMME_DEVTOOLS_INSPECTOR_ID ||
          (payload.app !== undefined && payload.app !== app)
        ) {
          return;
        }
        payload.rootNodes = [
          ...buildInspectorTree(extractDevtoolsSnapshot(resolvedTargets), payload.filter),
        ];
      });
      devtoolsApi.on.getInspectorState((payload) => {
        if (
          disposed ||
          payload.inspectorId !== FLAMME_DEVTOOLS_INSPECTOR_ID ||
          (payload.app !== undefined && payload.app !== app)
        ) {
          return;
        }
        payload.state = buildInspectorState(
          extractDevtoolsSnapshot(resolvedTargets),
          payload.nodeId,
        );
      });
    },
    {
      isDisposed: () => disposed,
      isAttached: () => attached,
    },
    options.hook,
  );

  return {
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      api = null;
      unregisterPlugin();
      for (const unsubscribe of unsubscribers.splice(0)) {
        unsubscribe();
      }
      resolvedTargets.length = 0;
    },
  };
}

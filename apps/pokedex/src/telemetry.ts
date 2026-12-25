/**
 * Real-time Flamme OS telemetry tracker for the Pokédex hardware HUD.
 *
 * Telemetry state is scoped per Flamme `Client` via a `WeakMap` so SSR requests and multi-client
 * tests never leak counters across instances, while falling back to the active store for direct
 * unit tests that inspect telemetry outside a Vue setup scope.
 */
import { hasInjectionContext, ref, shallowRef, type Ref, type ShallowRef } from 'vue';
import type { LocalEvent } from '@flamme-graphql/local';
import type { Client, ClientPlugin, TransportFn } from '@flamme-graphql/runtime';
import { useFlamme } from '@flamme-graphql/vue';

/** One recorded GraphQL wire request for the telemetry feed. */
export interface TelemetryEvent {
  readonly id: number;
  readonly operationName: string;
  readonly durationMs: number;
  readonly bytes: number;
  readonly incremental: boolean;
  readonly prefetch: boolean;
  readonly status: 'ok' | 'error';
  readonly timestamp: number;
}

/** Reactive telemetry state owned by one Flamme client instance. */
export interface TelemetryStore {
  readonly events: ShallowRef<readonly TelemetryEvent[]>;
  readonly activeRequests: ShallowRef<readonly { id: number; name: string }[]>;
  readonly syncEvent: Ref<string>;
  readonly totalRequests: Ref<number>;
  readonly totalBytes: Ref<number>;
  readonly localCacheReads: Ref<number>;
  readonly cacheHits: Ref<number>;
  readonly activeType: Ref<string>;
  readonly activeSecondaryType: Ref<string | null>;
  /** Records one committed lookup against an index already held in memory for this client. */
  recordLocalRead(): void;
  /** Updates the active specimen typing for this client's ambient lighting. */
  setActiveSpecimenTypes(primary: string | null, secondary?: string | null): void;
}

const MAX_EVENTS = 16;

let nextEventId = 1;
const byClient = new WeakMap<Client, TelemetryStore>();

function makeStore(): TelemetryStore {
  const localCacheReads = ref(0);
  const activeType = ref<string>('normal');
  const activeSecondaryType = ref<string | null>(null);
  return {
    events: shallowRef<readonly TelemetryEvent[]>([]),
    activeRequests: shallowRef<readonly { id: number; name: string }[]>([]),
    syncEvent: ref(''),
    totalRequests: ref(0),
    totalBytes: ref(0),
    localCacheReads,
    cacheHits: ref(0),
    activeType,
    activeSecondaryType,
    recordLocalRead() {
      localCacheReads.value += 1;
    },
    setActiveSpecimenTypes(primary: string | null, secondary: string | null = null) {
      activeType.value = primary?.toLowerCase() ?? 'fire';
      activeSecondaryType.value = secondary?.toLowerCase() ?? null;
    },
  };
}

let activeStore: TelemetryStore = makeStore();

/** Creates a fresh per-client telemetry store and registers it as the fallback store. */
export function createTelemetryStore(): TelemetryStore {
  const store = makeStore();
  activeStore = store;
  return store;
}

/** Binds a telemetry store to its owning Flamme `Client` instance. */
export function attachTelemetry(client: Client, store: TelemetryStore): void {
  byClient.set(client, store);
}

/** Returns the telemetry store bound to `client`, falling back to the active store. */
export function telemetryFor(client: Client): TelemetryStore {
  return byClient.get(client) ?? activeStore;
}

function currentStore(): TelemetryStore {
  if (hasInjectionContext()) {
    try {
      const bound = byClient.get(useFlamme());
      if (bound !== undefined) {
        return bound;
      }
    } catch {
      return activeStore;
    }
  }
  return activeStore;
}

/** One end callback belongs to a single request, even when stores reuse request numbers. */
export function createTelemetryPlugin(store?: TelemetryStore): ClientPlugin {
  return {
    name: 'pokedex-telemetry',
    end({ client, artifact, setup, signal, result }) {
      const target = store ?? byClient.get(client) ?? activeStore;
      if (
        artifact.kind === 'query' &&
        !setup &&
        !signal.aborted &&
        result.source === 'cache' &&
        result.data !== null &&
        !result.partial &&
        !result.stale &&
        !result.fetching &&
        !result.hasNext &&
        !result.errors?.length
      ) {
        target.cacheHits.value += 1;
      }
    },
  };
}

/** Only expose the operation name and its queue transition. */
export function recordSyncEvent(event: LocalEvent, store?: TelemetryStore): void {
  const target = store ?? activeStore;
  if (event.type === 'queued') target.syncEvent.value = event.payload.artifact.name + ' · queued';
  if (event.type === 'confirmed' || event.type === 'parked') {
    target.syncEvent.value = event.payload.mutation.artifact.name + ' · ' + event.type;
  }
}

/** Records one committed lookup against an index already held in memory. */
export function recordLocalRead(): void {
  currentStore().recordLocalRead();
}

/** Updates the active specimen typing so the Pokédex ambient lighting reflects it. */
export function setActiveSpecimenTypes(
  primary: string | null,
  secondary: string | null = null,
): void {
  currentStore().setActiveSpecimenTypes(primary, secondary);
}

/** Resets telemetry counters (used in tests). */
export function resetTelemetry(): void {
  activeStore.events.value = [];
  activeStore.activeRequests.value = [];
  activeStore.syncEvent.value = '';
  activeStore.totalRequests.value = 0;
  activeStore.totalBytes.value = 0;
  activeStore.localCacheReads.value = 0;
  activeStore.cacheHits.value = 0;
  activeStore.activeType.value = 'fire';
  activeStore.activeSecondaryType.value = null;
}

/** Wraps a Flamme transport to collect live wire metrics for the Telemetry HUD. */
export function instrumentTransport(
  base: TransportFn,
  prefetch = false,
  store?: TelemetryStore,
): TransportFn {
  return async (request, signal) => {
    const target = store ?? activeStore;
    const start = performance.now();
    const id = nextEventId++;
    const { operationName } = request;
    target.activeRequests.value = [...target.activeRequests.value, { id, name: operationName }];
    target.totalRequests.value += 1;
    let bytes = 0;
    let incremental = false;
    let status: TelemetryEvent['status'] = 'error';
    try {
      const response = await base(request, signal);
      incremental = response.hasNext === true || response.patches !== undefined;
      bytes = incremental ? 0 : new TextEncoder().encode(JSON.stringify(response)).length;
      target.totalBytes.value += bytes;
      if (!response.errors?.length) status = 'ok';
      return response;
    } finally {
      target.activeRequests.value = target.activeRequests.value.filter((item) => item.id !== id);
      const entry: TelemetryEvent = {
        id,
        operationName,
        durationMs: Math.max(0, Math.round((performance.now() - start) * 10) / 10),
        bytes,
        incremental,
        status,
        prefetch,
        timestamp: Date.now(),
      };
      target.events.value = [entry, ...target.events.value].slice(0, MAX_EVENTS);
    }
  };
}

/** Reactive telemetry snapshot for the Flamme OS HUD. */
export function useFlammeTelemetry(): TelemetryStore {
  return currentStore();
}

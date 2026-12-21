/**
 * Real-time Flamme OS telemetry tracker for the Pokédex hardware HUD.
 *
 * Wraps the app's GraphQL transport to record wire requests, response sizes, incremental `@defer`
 * streams, and latency without perturbing transport semantics or adding overhead to cache hits.
 */
import { computed, ref, shallowRef } from 'vue';
import type { LocalEvent } from '@flamme-graphql/local';

import type { ClientPlugin, TransportFn } from '@flamme-graphql/runtime';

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

const MAX_EVENTS = 16;

let nextEventId = 1;
const events = shallowRef<readonly TelemetryEvent[]>([]);
const activeRequests = shallowRef<readonly { id: number; name: string }[]>([]);
const syncEvent = ref('');
const stream = ref('');
const totalRequests = ref(0);
const totalBytes = ref(0);
const localCacheReads = ref(0);
const cacheHits = ref(0);
const activeType = ref<string>('fire');
const activeSecondaryType = ref<string | null>(null);

/** One end callback belongs to a single request, even when stores reuse request numbers. */
export function createTelemetryPlugin(): ClientPlugin {
  return {
    name: 'pokedex-telemetry',
    end({ artifact, setup, signal, result }) {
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
        cacheHits.value += 1;
      }
    },
  };
}

/** Only expose the operation name and its queue transition. */
export function recordSyncEvent(event: LocalEvent): void {
  if (event.type === 'queued') syncEvent.value = event.payload.artifact.name + ' · queued';
  if (event.type === 'confirmed' || event.type === 'parked') {
    syncEvent.value = event.payload.mutation.artifact.name + ' · ' + event.type;
  }
}

/** Records one committed lookup against an index already held in memory. */
export function recordLocalRead(): void {
  localCacheReads.value += 1;
}

/** Updates the active specimen typing so the Pokédex ambient lighting reflects it. */
export function setActiveSpecimenTypes(
  primary: string | null,
  secondary: string | null = null,
): void {
  activeType.value = primary?.toLowerCase() ?? 'fire';
  activeSecondaryType.value = secondary?.toLowerCase() ?? null;
}

/** Resets telemetry counters (used in tests). */
export function resetTelemetry(): void {
  events.value = [];
  activeRequests.value = [];
  syncEvent.value = '';
  stream.value = '';
  totalRequests.value = 0;
  totalBytes.value = 0;
  localCacheReads.value = 0;
  cacheHits.value = 0;
  activeType.value = 'fire';
  activeSecondaryType.value = null;
}

/** Wraps a Flamme transport to collect live wire metrics for the Telemetry HUD. */
export function instrumentTransport(base: TransportFn, prefetch = false): TransportFn {
  return async (request, signal) => {
    const start = performance.now();
    const id = nextEventId++;
    const { operationName } = request;
    activeRequests.value = [...activeRequests.value, { id, name: operationName }];
    totalRequests.value += 1;
    let bytes = 0;
    let incremental = false;
    let status: TelemetryEvent['status'] = 'error';
    try {
      const response = await base(request, signal);
      incremental = response.hasNext === true || response.patches !== undefined;
      bytes = incremental ? 0 : new TextEncoder().encode(JSON.stringify(response)).length;
      totalBytes.value += bytes;
      if (!response.errors?.length) status = 'ok';
      return response;
    } finally {
      activeRequests.value = activeRequests.value.filter((item) => item.id !== id);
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
      events.value = [entry, ...events.value].slice(0, MAX_EVENTS);
    }
  };
}

/** Reactive telemetry snapshot for the Flamme OS HUD. */
export function useFlammeTelemetry() {
  const lastEvent = computed(() => events.value[0] ?? null);
  const averageLatencyMs = computed(() => {
    const list = events.value;
    if (list.length === 0) {
      return 0;
    }
    const sum = list.reduce((acc, item) => acc + item.durationMs, 0);
    return Math.round((sum / list.length) * 10) / 10;
  });

  return {
    events,
    activeRequests,
    syncEvent,
    stream,
    totalRequests,
    totalBytes,
    localCacheReads,
    cacheHits,
    lastEvent,
    averageLatencyMs,
    activeType,
    activeSecondaryType,
  };
}

/**
 * Real-time Flamme OS telemetry tracker for the Pokédex hardware HUD.
 *
 * Wraps the app's GraphQL transport to record wire requests, response sizes, incremental `@defer`
 * streams, and latency without perturbing transport semantics or adding overhead to cache hits.
 */
import { computed, ref } from 'vue';

import type { TransportFn } from '@flamme-graphql/runtime';

/** One recorded GraphQL wire request for the telemetry feed. */
export interface TelemetryEvent {
  readonly id: number;
  readonly operationName: string;
  readonly durationMs: number;
  readonly bytes: number;
  readonly incremental: boolean;
  readonly status: 'ok' | 'error';
  readonly timestamp: number;
}

const MAX_EVENTS = 16;

let nextEventId = 1;
const events = ref<readonly TelemetryEvent[]>([]);
const totalRequests = ref(0);
const totalBytes = ref(0);
const localCacheReads = ref(0);
const activeType = ref<string>('fire');
const activeSecondaryType = ref<string | null>(null);

/** Records one local/cache-satisfied navigation or lookup (0 network round trips). */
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
  totalRequests.value = 0;
  totalBytes.value = 0;
  localCacheReads.value = 0;
  activeType.value = 'fire';
  activeSecondaryType.value = null;
}

/** Wraps a Flamme transport to collect live wire metrics for the Telemetry HUD. */
export function instrumentTransport(base: TransportFn): TransportFn {
  return async (request, signal) => {
    const start = performance.now();
    const incremental =
      request.artifact.deferred !== undefined && request.artifact.deferred.length > 0;
    try {
      const response = await base(request, signal);
      const durationMs = Math.max(0, Math.round((performance.now() - start) * 10) / 10);
      const bytes =
        Symbol.asyncIterator in response
          ? 0
          : new TextEncoder().encode(JSON.stringify(response)).length;
      totalRequests.value += 1;
      totalBytes.value += bytes;
      const entry: TelemetryEvent = {
        id: nextEventId++,
        operationName: request.operationName,
        durationMs,
        bytes,
        incremental,
        status: 'ok',
        timestamp: Date.now(),
      };
      events.value = [entry, ...events.value].slice(0, MAX_EVENTS);
      return response;
    } catch (error) {
      const durationMs = Math.max(0, Math.round((performance.now() - start) * 10) / 10);
      totalRequests.value += 1;
      const entry: TelemetryEvent = {
        id: nextEventId++,
        operationName: request.operationName,
        durationMs,
        bytes: 0,
        incremental,
        status: 'error',
        timestamp: Date.now(),
      };
      events.value = [entry, ...events.value].slice(0, MAX_EVENTS);
      throw error;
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
    totalRequests,
    totalBytes,
    localCacheReads,
    lastEvent,
    averageLatencyMs,
    activeType,
    activeSecondaryType,
  };
}

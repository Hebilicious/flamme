/**
 * DEV-only causal request observability (`FLM-184`).
 *
 * Tracks why each Flamme request fired, per-client monotonic correlation IDs, merged causes on
 * deduped/batched requests, and final outcomes (`cache-hit`, `deduped`, `network`, `aborted`,
 * `failed`). Every runtime call site guards construction and emission on `DEV` so Vite/Rolldown
 * production builds eliminate 100% of this module and its reason strings to 0 bytes.
 */
import type { ArtifactKind, CachePolicy, Variables } from './artifact.js';
import type { Client } from './client.js';
import { DEV } from './dev.js';
import { stableStringify } from './requests.js';

/** The Flamme-native trigger that initiated a request. */
export type RequestCauseReason =
  | 'mount'
  | 'route-load'
  | 'route-prefetch'
  | 'variables'
  | 'enabled'
  | 'refetch'
  | 'poll'
  | 'focus'
  | 'reconnect'
  | 'page'
  | 'missing-fields'
  | 'client-defer'
  | 'offline-replay'
  | 'manual';

/** Structured metadata describing why a request ran (never carries variable values). */
export interface RequestCause {
  readonly reason: RequestCauseReason;
  /** Sorted names of variables that changed for `'variables'` triggers; never holds values. */
  readonly changedVariables?: readonly string[];
  /** Parent correlation ID when triggered after or joined onto another request. */
  readonly after?: number;
  /** Optional non-secret context such as a fragment name, route path, or outbox entry id. */
  readonly detail?: string;
}

/** Final disposition of a tracked request. */
export type RequestOutcomeKind = 'cache-hit' | 'deduped' | 'network' | 'aborted' | 'failed';

/** One settled causal trace record emitted for a client in dev/test environments. */
export interface RequestTraceEvent {
  /** Monotonic per-client correlation ID (distinct across stores, batchers, and outbox replays). */
  readonly correlationId: number;
  readonly operationName: string;
  readonly kind: ArtifactKind;
  readonly hash: string;
  readonly policy: CachePolicy;
  /** Primary trigger that created this request. */
  readonly cause: RequestCause;
  /** All triggers attached to this request (multiple entries when deduped or batched). */
  readonly causes: readonly RequestCause[];
  readonly outcome: RequestOutcomeKind;
  /** Leader or triggering parent correlation ID when causally linked. */
  readonly after?: number;
  readonly startedAt: number;
  readonly endedAt: number;
  readonly durationMs: number;
  readonly errors: readonly string[];
}

/** Listener notified whenever a tracked request settles on a client. */
export type RequestTraceListener = (event: RequestTraceEvent) => void;

const clientCorrelationCounters = new WeakMap<Client, number>();
const clientTraceListeners = new WeakMap<Client, Set<RequestTraceListener>>();

/** Allocates the next monotonic per-client correlation ID (returns `0` in production). */
export function allocateCorrelationId(client: Client): number {
  if (!DEV) {
    return 0;
  }
  const next = (clientCorrelationCounters.get(client) ?? 0) + 1;
  clientCorrelationCounters.set(client, next);
  return next;
}

/** Subscribes to DEV-only causal request trace events for `client`. Returns an unsubscribe callback. */
export function observeRequestTrace(client: Client, listener: RequestTraceListener): () => void {
  if (!DEV) {
    return () => undefined;
  }
  let listeners = clientTraceListeners.get(client);
  if (listeners === undefined) {
    listeners = new Set();
    clientTraceListeners.set(client, listeners);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      clientTraceListeners.delete(client);
    }
  };
}

/** `true` when `DEV` is active and at least one causal trace observer is attached to `client`. */
export function hasTraceObservers(client: Client): boolean {
  return DEV && (clientTraceListeners.get(client)?.size ?? 0) > 0;
}

/** Formats an arbitrary thrown value without ever throwing on proxies, getters, or cycles. */
export function safeErrorMessage(error: unknown): string {
  try {
    if (error instanceof Error) {
      return error.message;
    }
    if (typeof error === 'string') {
      return error;
    }
    return JSON.stringify(error) ?? String(error);
  } catch {
    return '[unserializable error]';
  }
}

/** Publishes one settled causal trace event to all attached observers of `client` (DEV-only). */
export function emitRequestTrace(client: Client, event: RequestTraceEvent): void {
  if (!DEV) {
    return;
  }
  const listeners = clientTraceListeners.get(client);
  if (listeners === undefined || listeners.size === 0) {
    return;
  }
  for (const listener of Array.from(listeners)) {
    try {
      listener(event);
    } catch {
      continue;
    }
  }
}

/**
 * Returns sorted variable names whose values changed between `previous` and `next`.
 * Never captures or returns variable values so secrets cannot leak into logs or DevTools.
 */
export function changedVariableNames(
  previous: Variables | null | undefined,
  next: Variables | null | undefined,
): readonly string[] {
  const prevRecord = previous ?? {};
  const nextRecord = next ?? {};
  const keys = new Set([...Object.keys(prevRecord), ...Object.keys(nextRecord)]);
  const changed: string[] = [];
  for (const key of keys) {
    if (stableStringify(prevRecord[key]) !== stableStringify(nextRecord[key])) {
      changed.push(key);
    }
  }
  return changed.toSorted();
}

/** Formats one {@link RequestCause} compactly without exposing variable values. */
export function formatRequestCause(cause: RequestCause): string {
  if (
    cause.reason === 'variables' &&
    cause.changedVariables !== undefined &&
    cause.changedVariables.length > 0
  ) {
    return `variables(${cause.changedVariables.join(',')})`;
  }
  return cause.reason;
}

/** Formats one settled trace event as a deterministic summary line for `requestLog(client).sent`. */
export function formatRequestTraceLine(event: RequestTraceEvent): string {
  const causesText =
    event.causes.length > 0
      ? event.causes.map(formatRequestCause).join('+')
      : formatRequestCause(event.cause);
  const link = event.after === undefined ? '' : ` after #${String(event.after)}`;
  return `${event.operationName} [${causesText}] -> ${event.outcome} (#${String(event.correlationId)}${link})`;
}

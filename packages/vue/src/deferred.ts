/**
 * The deferred boundary (§7.13): `useDeferred` and the `<Deferred>` component.
 *
 * A `@defer`ed selection is part of the document but not of the first payload, so a component that
 * renders it needs three answers: is it still coming, has it arrived, and did the stream end without
 * it. Those are the boundary's `pending`, `ready` and `failed`, read from the result's per-label
 * state rather than from the data — a masked deferred fragment's fields are not in the parent's data
 * at all, which is exactly why the label state exists.
 *
 * The boundary is deliberately thin: it renders `ready` as the default slot and everything else as
 * the `fallback` slot, and it reads only `result.deferred[label]` and `result.hasNext`, so a patch
 * that fills in a *different* label does not re-render it. A fragment child under the boundary keeps
 * its own `useFragment` subscription, so the data itself re-renders the child, not the route.
 */
import {
  computed,
  defineComponent,
  isRef,
  type ComputedRef,
  type MaybeRefOrGetter,
  type PropType,
} from 'vue';
import type { DeferredState, DeferredStatus, QueryResult } from '@flamme-graphql/runtime';

/** Internal well-known symbol linking query/fragment handles to per-label `@defer` retry control. */
export const DEFERRED_RETRY_CONTROL: symbol = Symbol.for('flamme.deferredRetryControl');

/** Internal per-label retry control attached to `useFragment` and `useQuery` handles. */
export interface DeferredRetryControl {
  readonly canRetry: (label: string) => boolean;
  readonly retry: (label: string) => Promise<void>;
}

/** What the boundary reads: a result, or a handle's `deferred`/`hasNext` refs. */
export interface DeferredSource {
  /** Per-label delivery state. A ref or getter keeps the boundary reactive. */
  readonly deferred: MaybeRefOrGetter<DeferredState>;
  /** `true` while the transport still has patches to deliver. */
  readonly hasNext: MaybeRefOrGetter<boolean>;
}

/** A source, or a getter returning a whole result (the shape a `useQuery` handle's result has). */
export type DeferredInput = DeferredSource | (() => QueryResult | DeferredSource);

/** The boundary's state for one label. */
export interface DeferredBoundary {
  /** `pending` until the label's patch is merged; `ready` afterwards (or when none was requested). */
  readonly status: ComputedRef<DeferredStatus>;
  /** The patch has not arrived yet. */
  readonly pending: ComputedRef<boolean>;
  /** The patch arrived, or the server answered the whole document at once. */
  readonly ready: ComputedRef<boolean>;
  /**
   * The stream ended (`hasNext: false`) while the label was still pending, so it will never arrive:
   * an error tore the stream down, or the server dropped the selection. The boundary stops waiting.
   */
  readonly failed: ComputedRef<boolean>;
  /**
   * `true` when this occurrence failed and can be retried individually via its keyed refetch
   * companion (`Node` or `resolveQuery`). `false` for inline `@defer`, unkeyed embedded objects,
   * `@stream`, non-failed occurrences, or plain `DeferredSource` values.
   */
  readonly canRetry: ComputedRef<boolean>;
  /**
   * Retries only this failed `@defer` occurrence through its refetch companion without refetching
   * the parent query, clearing loop-prevention state for this occurrence and preserving sibling
   * errors. Resolves as a no-op when `canRetry` is `false`.
   */
  readonly retry: () => Promise<void>;
}

/**
 * Unwraps one member of the source: a plain value, a `ref`/`computed`, or a getter. All three are
 * read inside the boundary's `computed`, so whichever the caller passed stays reactive.
 */
function unwrapDeferred(value: DeferredState | MaybeRefOrGetter<DeferredState>): DeferredState {
  if (isRef(value)) {
    return value.value;
  }
  return typeof value === 'function' ? value() : value;
}

function unwrapFlag(value: MaybeRefOrGetter<boolean>): boolean {
  if (isRef(value)) {
    return value.value;
  }
  return typeof value === 'function' ? value() : value;
}

function unwrapSource(
  input: DeferredInput | null | undefined,
): QueryResult | DeferredSource | null {
  if (input === null || input === undefined) {
    return null;
  }
  if (typeof input === 'function') {
    const value = input();
    return value === null || value === undefined ? null : value;
  }
  return input;
}

function readRetryControl(
  source: QueryResult | DeferredSource | null,
): DeferredRetryControl | undefined {
  if (source === null || typeof source !== 'object') {
    return undefined;
  }
  const control: unknown = Reflect.get(source, DEFERRED_RETRY_CONTROL);
  if (
    typeof control === 'object' &&
    control !== null &&
    typeof Reflect.get(control, 'canRetry') === 'function' &&
    typeof Reflect.get(control, 'retry') === 'function'
  ) {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- runtime-checked internal symbol capability
    return control as DeferredRetryControl;
  }
  return undefined;
}

/**
 * The `deferred`/`hasNext` pair behind one unwrapped source. A missing source (a nullable handle, a
 * component whose prop has not been supplied yet) is treated as "no incremental target": the
 * boundary renders its content rather than shimmering on no information.
 */
function readState(source: QueryResult | DeferredSource | null): {
  readonly deferred: DeferredState;
  readonly hasNext: boolean;
} {
  if (source === null) {
    return { deferred: {}, hasNext: false };
  }
  return { deferred: unwrapDeferred(source.deferred), hasNext: unwrapFlag(source.hasNext) };
}

/**
 * The delivery state of one `@defer`/`@stream` label.
 *
 * ```ts
 * const boundary = useDeferred(() => query, 'evolutionChain')
 * ```
 *
 * `query` may be a `useQuery`/`useFragment` handle and `result` a whole `QueryResult`; both expose
 * `deferred` and `hasNext`, and query/fragment handles also enable targeted per-label `canRetry`
 * and `retry()` for keyed deferred fragment spreads.
 */
export function useDeferred(
  input: DeferredInput | null | undefined,
  label: string,
): DeferredBoundary {
  const source = computed(() => unwrapSource(input));
  const state = computed(() => readState(source.value));
  const status = computed<DeferredStatus>(() => state.value.deferred[label] ?? 'ready');
  const pending = computed(() => status.value === 'pending');
  const ready = computed(() => status.value === 'ready');
  const failed = computed(
    () => status.value === 'failed' || (pending.value && !state.value.hasNext),
  );
  const canRetry = computed(
    () => failed.value && (readRetryControl(source.value)?.canRetry(label) ?? false),
  );

  async function retry(): Promise<void> {
    if (!canRetry.value) {
      return;
    }
    const control = readRetryControl(source.value);
    if (control === undefined) {
      return;
    }
    await control.retry(label);
  }

  return {
    status,
    pending,
    ready,
    failed,
    canRetry,
    retry,
  };
}

/**
 * `<Deferred :result="query" label="evolutionChain">` renders its default slot once the label's patch
 * has been merged and its `#fallback` slot until then; the fallback receives
 * `{ pending, failed, canRetry, retry }` so a failed keyed `@defer` occurrence can render a targeted
 * retry control without refetching the parent query.
 *
 * Uses `defineComponent` for standard Vue and Vapor-interop apps. Pure Vue 3.6 Vapor apps running
 * `createVaporApp` without `vaporInteropPlugin` should use {@link useDeferred} directly.
 *
 * ```vue
 * <Deferred :result="query" label="evolutionChain">
 *   <EvolutionChain :species="species" />
 *   <template #fallback="{ failed, canRetry, retry }">
 *     <ChainSkeleton :failed="failed" />
 *     <button v-if="canRetry" @click="retry()">Retry</button>
 *   </template>
 * </Deferred>
 * ```
 */
export const Deferred = defineComponent({
  name: 'FlammeDeferred',
  props: {
    /** A query/fragment handle or a result: anything with `deferred` and `hasNext`. */
    result: { type: Object as PropType<DeferredSource>, required: true },
    /** The `label:` the document gave the `@defer`/`@stream` target. */
    label: { type: String, required: true },
  },
  setup(props, { slots }) {
    const boundary = useDeferred(() => props.result, props.label);
    return () =>
      boundary.ready.value
        ? slots['default']?.()
        : slots['fallback']?.({
            pending: boundary.pending.value,
            failed: boundary.failed.value,
            canRetry: boundary.canRetry.value,
            retry: () => boundary.retry(),
          });
  },
});

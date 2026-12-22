/**
 * Runtime completeness tracking and the `isComplete(data)` type guard (FLM-130).
 *
 * Flamme records every complete snapshot it produces in a WeakSet so `isComplete(data)` returns
 * `true` only for verified Flamme snapshots whose selection was completely resolved, never for
 * partial snapshots or arbitrary user objects. For `@partial` documents, the compiler wraps the
 * result type in `PartialResult<TPartial, TComplete>` so `isComplete(data)` narrows directly to
 * the exact generated complete type.
 */

/**
 * Phantom carrier attaching a `@partial` document's exact complete type to its deep-optional
 * result type so `isComplete(data)` narrows accurately while preserving conditional, deferred,
 * nullable, fragment-reference, and custom-scalar types.
 */
export type PartialResult<TPartial, TComplete> = TPartial & {
  readonly ' $complete'?: TComplete;
};

/** Extracts the exact complete type from a `PartialResult`, or returns `NonNullable<T>`. */
export type CompleteResultOf<T> =
  NonNullable<T> extends PartialResult<unknown, infer TComplete>
    ? Extract<TComplete, NonNullable<T>>
    : NonNullable<T>;

const COMPLETE_SNAPSHOTS = new WeakSet<object>();

/** Marks a Flamme-produced complete snapshot so `isComplete(data)` recognizes it. */
export function markCompleteSnapshot<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    COMPLETE_SNAPSHOTS.add(value);
  }
  return value;
}

/**
 * Returns `true` only when `data` is a non-null Flamme-produced read snapshot whose own selection
 * resolved completely, narrowing `@partial` results to their exact complete type.
 */
export function isComplete<T>(data: T): data is CompleteResultOf<T> {
  return typeof data === 'object' && data !== null && COMPLETE_SNAPSHOTS.has(data);
}

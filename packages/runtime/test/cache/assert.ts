/**
 * Type-safe assertions and accessors for the cache tests.
 *
 * The suite reads untyped `$result`-shaped objects, so every access goes through a guard instead of
 * a type assertion: a helper that lies about a shape would make a failing test look like a passing
 * one, and an assertion would be exactly that lie.
 */

/** `true` when `value` is a plain object. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The object view of a value; throws a test failure when it is not an object. */
export function asRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error(`expected an object, received ${typeof value}`);
  }
  return value;
}

/** The array view of a value; throws a test failure when it is not an array. */
export function asArray(value: unknown): readonly unknown[] {
  if (!Array.isArray(value)) {
    throw new Error(`expected an array, received ${typeof value}`);
  }
  return value;
}

/** `value[key]` as an object. */
export function recordAt(value: unknown, key: string): Record<string, unknown> {
  return asRecord(asRecord(value)[key]);
}

/** `value[key]` as an array. */
export function arrayAt(value: unknown, key: string): readonly unknown[] {
  return asArray(asRecord(value)[key]);
}

/**
 * Runs `fn`, requires it to throw an instance of `ctor`, and returns the narrowed error so the
 * test can assert its code fields without a conditional `expect`.
 */
export function thrownBy<T extends Error>(
  fn: () => unknown,
  ctor: abstract new (...args: never[]) => T,
): T {
  try {
    fn();
  } catch (error) {
    if (error instanceof ctor) {
      return error;
    }
    throw error;
  }
  throw new Error(`expected the call to throw ${ctor.name}`);
}

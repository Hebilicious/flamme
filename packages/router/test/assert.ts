/**
 * Test narrowing helpers: a caught rejection is `unknown`, so tests narrow it with a guard instead
 * of an unsafe assertion.
 */
import { QueryLoaderError } from '../src/loader.js';

/** Returns the value as a `QueryLoaderError`, failing the test when it is not one. */
export function asLoaderError(value: unknown): QueryLoaderError {
  if (!(value instanceof QueryLoaderError)) {
    throw new Error(`expected a QueryLoaderError, received ${String(value)}`);
  }
  return value;
}

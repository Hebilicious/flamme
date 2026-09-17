/**
 * Reading and writing a route's query, in one place.
 *
 * The app's filters are **URL state** (`/dex?q=&type=&gen=`, `/:id?gen=`), so every one of them needs
 * the same two operations: read one key as a string, and produce the next query with one key set or
 * dropped while the keys the app does not own (`focus=search`) are left where they are. Both are
 * here rather than in each filter module because a second spelling of "what a query value is" is
 * exactly how a filter drifts from the URL that is supposed to be its source of truth.
 *
 * vue-router types a query value as `string | null | (string | null)[]`: a repeated key arrives as an
 * array, and a key with no value (`?q=`) arrives as `null`. Neither is a value the app's state can
 * hold, so both read as "there is no value here" and the caller's default applies.
 */
import type { LocationQuery, LocationQueryRaw } from 'vue-router';

/** One query value as the string the reader typed, or `null` when the key holds no value at all. */
export function queryValue(value: unknown): string | null {
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === 'string' && first !== '' ? first : null;
}

/**
 * The same query without `keys`, as a fresh record. Every other key keeps its own value, arrays
 * included: a query the app does not own belongs to whoever wrote it.
 */
export function withoutQueryKeys(query: LocationQuery, keys: readonly string[]): LocationQueryRaw {
  const next: LocationQueryRaw = {};
  const dropped = new Set(keys);
  for (const [key, value] of Object.entries(query)) {
    if (!dropped.has(key) && value !== null && value !== undefined) {
      next[key] = value;
    }
  }
  return next;
}

/** `true` when two queries hold the same keys and the same values, so a write would be a no-op. */
export function sameQuery(left: LocationQueryRaw, right: LocationQueryRaw): boolean {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const key of keys) {
    const a = left[key];
    const b = right[key];
    if (String(a ?? '') !== String(b ?? '')) {
      return false;
    }
  }
  return true;
}

/**
 * The three keys the Vue layer derives: the store-registry key of a `(artifact, variables)` pair,
 * the variables comparison the variables watcher gates on, and a key for the once-per-site warnings.
 */
import type { InjectionKey } from 'vue';
import type {
  Artifact,
  Client,
  DocumentStore,
  FragmentReference,
  Variables,
} from '@flamme-graphql/runtime';

import type { LocalFirst } from './local-types.js';

/** Injection key for the app's local-first store (shared with `@flamme-graphql/local/vue` via `Symbol.for`). */
export const LOCAL_KEY: InjectionKey<LocalFirst> = /* @__PURE__ */ Symbol.for('flamme.local');

/** Injection key for a named client's local-first store (shared with `@flamme-graphql/local/vue` via `Symbol.for`). */
export function localFirstKey(name: string): InjectionKey<LocalFirst> {
  return Symbol.for(`flamme.local.${name}`);
}

/**
 * Lightweight descriptor registered on query/fragment handles that carry `@defer` specs so
 * `fragment-deferred.ts` can attach per-label retry control lazily only when `useDeferred` is used.
 */
export type DeferredRetryTarget =
  | {
      readonly kind: 'fragment';
      readonly client: Client;
      readonly artifact: Artifact<'fragment'>;
      readonly canCheck: (label: string) => boolean;
      readonly activeRef: () => FragmentReference | null;
      onReset?: () => void;
    }
  | {
      readonly kind: 'query';
      readonly client: Client;
      readonly artifact: Artifact<'query'>;
      readonly hasData: () => boolean;
      readonly variables: () => Variables;
      readonly store: () => DocumentStore;
      onReset?: () => void;
    };

/** Weak registry linking deferred-capable handles to their retry target without bundling retry code. */
export const DEFERRED_RETRY_TARGETS: WeakMap<object, DeferredRetryTarget> =
  /* @__PURE__ */ new WeakMap();

let opaqueStoreSeq = 0;

/** Computes a non-reversible 64-bit hex digest so header credentials never appear in store keys or DevTools snapshots. */
function hashHeaderSignature(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193);
    h2 = Math.imul(h2 ^ code, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * The registry key of an observed document: `${hash}::${stable variables}` (§5.6's dedupe key),
 * isolated with an opaque suffix when `context` is supplied or an opaque header digest when
 * `headers` is supplied.
 */
export function storeKey(
  artifact: Artifact,
  variables: Variables,
  context?: Readonly<Record<string, unknown>>,
  headers?: Readonly<Record<string, string>>,
): string {
  const base = `${artifact.hash}::${stableStringify(variables)}`;
  if (context !== undefined) {
    opaqueStoreSeq += 1;
    return `${base}::opaque:${opaqueStoreSeq}`;
  }
  if (headers === undefined) {
    return base;
  }
  const normalized = Object.fromEntries(
    Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]),
  );
  return `${base}::hdr:${hashHeaderSignature(stableStringify(normalized))}`;
}

/** `true` for an object that can be used as a variables record. */
export function isVariables(value: unknown): value is Variables {
  return isRecord(value);
}

/** The variables record of a generated input, or `{}` when the caller passed none. */
export function asVariables(value: unknown): Variables {
  return isVariables(value) ? value : {};
}

/** `true` for a plain object: never `null`, never an array, never a primitive. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Structural equality for variable values (plain objects and arrays recurse; other values use `Object.is`). */
function sameValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) {
    return true;
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    return (
      left.length === right.length && left.every((item, index) => sameValue(item, right[index]))
    );
  }
  if (isPlainRecord(left) && isPlainRecord(right)) {
    return sameVariables(left, right);
  }
  return false;
}

/** Structural `Object.is` over a variables record (recursing into plain objects and arrays). */
export function sameVariables(left: Variables, right: Variables): boolean {
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) {
    return false;
  }
  return leftKeys.every((key) => Object.hasOwn(right, key) && sameValue(left[key], right[key]));
}

/** A JSON serialization with sorted plain-object keys that still honors `toJSON()` (such as `Date`). */
export function stableStringify(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) => {
    if (!isPlainRecord(entry)) {
      return entry;
    }
    return Object.fromEntries(
      Object.entries(entry).toSorted(([left], [right]) => (left < right ? -1 : 1)),
    );
  });
}

/** `true` for a plain object (`Object.prototype` or `null` prototype; never an array, `Date`, or `null`). */
function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

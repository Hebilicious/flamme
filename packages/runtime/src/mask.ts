/**
 * The ` $fragments` masking channel: `fragmentKey` and the guards a hand-written parent, the Vue
 * layer or a generated prop descriptor use to validate a reference before reading through it.
 *
 * The marker object itself is `FragmentMarker` and the payload is `FragmentReference` (§3.2); this
 * module owns only the runtime half, because the key spelling with its leading space (D2) is a
 * runtime constant every slice must share.
 */
import type { Artifact, ArtifactKey, FragmentKey, FragmentRef, Variables } from './artifact.js';
import { stableStringify } from './requests.js';

/** The key a masked read writes fragment references under. `' $fragments'`, leading space (D2). */
export const fragmentKey = ' $fragments';

/**
 * `true` when `value` is a `{ parent, variables }` fragment reference. Total: it never throws and
 * it rejects `null`, arrays, a bare record id and a payload missing either field.
 */
export function isFragmentRef(value: unknown): value is FragmentRef {
  return (
    typeof value === 'object' &&
    value !== null &&
    'parent' in value &&
    'variables' in value &&
    typeof value.parent === 'string' &&
    typeof value.variables === 'object' &&
    value.variables !== null
  );
}

/**
 * `true` when `value` carries a ` $fragments` entry for `name` that is a real
 * `{ parent, variables }` reference.
 *
 * This is the runtime half of the generated fragment prop descriptor (`props.ts`, §8.9): the
 * generated `is<Name>Key` predicate is a thin call to it. It is total and name-only, and it is
 * deliberately the same check `useFragment` performs before reading through a reference (§8.4):
 *
 * - a masked value and a loading frame both validate, because a frame keeps the references it was
 *   read with;
 * - a plain object with the fragment's field names does not, because there is no marker to read
 *   through and no parent record to subscribe to;
 * - `null`, a primitive, an array, a non-object marker and an entry belonging to a different
 *   fragment do not.
 *
 * Two directive cases are the honest edge of the check:
 *
 * - a spread that `@include`/`@skip` excludes keeps its entry with the value `undefined` (§7.6).
 *   The parent did spread the fragment, so the value validates, exactly as the generated `$key`
 *   accepts it; the child reads nothing and subscribes to nothing.
 * - `@mask_disable` writes no marker at all, because the spread is inlined as the parent's own
 *   fields. Such a value does not validate; the generated `$key` type rejects it too, and a child
 *   that wants the inlined data takes the parent's own type (`$unmasked`).
 */
export function hasFragment(value: unknown, name: string): boolean {
  if (typeof value !== 'object' || value === null || !(fragmentKey in value)) {
    return false;
  }
  const marker = value[fragmentKey];
  if (!isRecord(marker) || !Object.hasOwn(marker, name)) {
    return false;
  }
  const entry = marker[name];
  return entry === undefined || isFragmentRef(entry);
}

/**
 * Builds a typed fragment reference (`ArtifactKey<A>`) for a cached record identified by key.
 *
 * Pass a single scalar key (`'overgrow'`, `25`) for single-key types, or an ordered tuple of key
 * values (`['flamme', 'core']`) matching the type's configured `keys` order for composite keys.
 * The resulting object matches the masked ` $fragments` channel that `useFragment`,
 * `client.readFragment`, `client.subscribeFragment`, and `hasFragment` accept.
 */
export function createFragmentRef<A extends Artifact<'fragment'>>(
  artifact: A,
  key: string | number | readonly (string | number)[],
  variables: Variables = {},
): ArtifactKey<A> {
  let encoded: string;
  if (Array.isArray(key)) {
    if (key.length === 0) {
      throw new Error(
        `createFragmentRef(${artifact.name}) requires at least one key value for "${artifact.rootType}".`,
      );
    }
    encoded = key.map((part) => String(part)).join('__');
  } else {
    encoded = String(key);
  }
  const ref: FragmentRef = { parent: `${artifact.rootType}:${encoded}`, variables };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- matches the generated $key channel for this fragment artifact
  return { [fragmentKey]: { [artifact.name]: ref } } as ArtifactKey<A>;
}

/**
 * The cache subscription key of one fragment read (§6.6): the parent record and the fragment's
 * hash, plus the reference's variables when it carries bound arguments. Two bindings of one
 * fragment on one record are therefore two subscriptions, each with its own field index and its
 * own last snapshot, and a write under one binding never notifies the other.
 */
export function fragmentSubscriptionKey(reference: FragmentRef, hash: string): FragmentKey {
  const base = `${reference.parent}::${hash}`;
  return Object.keys(reference.variables).length === 0
    ? base
    : `${base}::${stableStringify(reference.variables)}`;
}

/** `true` for a plain object: the only shape a ` $fragments` marker is written as. */
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

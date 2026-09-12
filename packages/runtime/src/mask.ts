/**
 * The ` $fragments` masking channel: `fragmentKey` and the tiny guard a hand-written parent or the
 * Vue layer uses to validate a reference before reading through it.
 *
 * The marker object itself is `FragmentMarker` and the payload is `FragmentReference` (§3.2); this
 * module owns only the runtime half, because the key spelling with its leading space (D2) is a
 * runtime constant every slice must share.
 */
import type { FragmentRef } from './artifact.js';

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

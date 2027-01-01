/**
 * `@required` read-path capability for `cache/read.ts` and cache plugins (§7.5).
 *
 * Extracted from the core selection walker so SPAs without `@required` ship 0 bytes of abstract
 * poison values, required-missing warnings, and synthetic null-cascade errors.
 */
import type { RequiredReadCapability } from '../capabilities.js';
import { REQUIRED_MISSING_TYPENAME, requiredNullError, warnRequiredMissing } from '../required.js';

const POISON: Record<string, unknown> = /* @__PURE__ */ Object.freeze({
  __typename: REQUIRED_MISSING_TYPENAME,
});

/** Standard `@required` read capability hook wired into `Cache` when `@required` is enabled. */
export const requiredReadCapability: RequiredReadCapability = /* @__PURE__ */ Object.freeze({
  poison: () => POISON,
  warnMissing: warnRequiredMissing,
  nullError: requiredNullError,
});

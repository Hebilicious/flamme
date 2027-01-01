/**
 * `@defer` read-path capability for `cache/read.ts` (§7.13).
 *
 * Extracted from the core selection walker so SPAs without `@defer` ship 0 bytes of deferred
 * branch evaluation, client-deferred marker tracking, and occurrence comparison code.
 */
import type { FragmentReference } from '../artifact.js';
import type { DeferReadCapability } from '../capabilities.js';
import { isClientDeferredReference, markClientDeferredReference } from '../deferred-lite.js';
import { isDeferActive } from '../directives.js';

function sameOccurrence(
  left: FragmentReference['deferredOccurrence'],
  right: FragmentReference['deferredOccurrence'],
): boolean {
  if (left === undefined && right === undefined) {
    return true;
  }
  if (left === undefined || right === undefined || left.requestId !== right.requestId) {
    return false;
  }
  if (left.path.length !== right.path.length) {
    return false;
  }
  return left.path.every((segment, index) => segment === right.path[index]);
}

/** Standard `@defer` read capability hook wired into `Cache` when `@defer`/`@stream` is enabled. */
export const deferReadCapability: DeferReadCapability = /* @__PURE__ */ Object.freeze({
  isDeferActive,
  markClientDeferred: markClientDeferredReference,
  isClientDeferred: isClientDeferredReference,
  sameOccurrence,
});

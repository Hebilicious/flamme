/**
 * The registry: `check:` name → the function that decides the claim.
 *
 * The content's `proof` blocks name a check by string, so this map is the contract between the prose
 * and the code. `test/content.test.ts` asserts that every proof in the content names a registered
 * check and that every registered check is named by at least one proof, which is what keeps a rename
 * from shipping as a button that reports "unknown check".
 */

import { maskedReadHidesParentFields } from './checks/masked-read.js';
import { offlineWriteReplaysOnce } from './checks/offline-write.js';
import { warmCachePaints } from './checks/warm-cache.js';
import type { ProofCheck } from './types.js';

/** Every check the content may name, by name. */
export const CHECKS: ReadonlyMap<string, ProofCheck> = new Map<string, ProofCheck>([
  ['warm-cache-paints', warmCachePaints],
  ['offline-write-replays-once', offlineWriteReplaysOnce],
  ['masked-read-hides-parent-fields', maskedReadHidesParentFields],
]);

/** The check a `proof` block names, or `null` when the content is ahead of the code. */
export function checkNamed(name: string): ProofCheck | null {
  return CHECKS.get(name) ?? null;
}

/** Every registered name, for the report and for the tests. */
export function checkNames(): readonly string[] {
  return [...CHECKS.keys()];
}

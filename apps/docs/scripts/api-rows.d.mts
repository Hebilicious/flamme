/**
 * The public types of `scripts/api-rows.mjs`.
 *
 * The API-reference generator is plain JavaScript on purpose: `node` runs it with no TypeScript
 * loader, in the `api-reference` task and in a developer's shell alike. This file is the seam the
 * app's suite reads it through, so `test/api-reference.test.ts` can call the same check the task
 * runs instead of spawning a process.
 */

/** The comparison the generator's `--check` mode reports, as a value rather than an exit code. */
export interface ApiReferenceCheck {
  /** `true` when the committed page is the page the packages generate, with nothing unresolved. */
  readonly current: boolean;
  /** The number of table rows the generated page carries. */
  readonly rows: number;
  /** The exports that resolved to no declaration, as `<section>: <name>`. */
  readonly unresolved: readonly string[];
  /** The first differing line, or `null` when the page is current. */
  readonly difference: string | null;
}

/** Regenerates the page in memory and compares it with the committed one. */
export function checkPage(options?: {
  readonly repoRoot?: string;
}): Promise<ApiReferenceCheck>;

/** The page this script owns, as an absolute path. */
export const pagePath: string;

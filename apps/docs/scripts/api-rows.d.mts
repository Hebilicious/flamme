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
  /** `true` when the committed hub and package pages match the workspace packages, with nothing unresolved. */
  readonly current: boolean;
  /** The number of declarations documented across all package pages. */
  readonly rows: number;
  /** The number of per-package API reference pages. */
  readonly packages: number;
  /** The exports that resolved to no declaration, as `<section>: <name>`. */
  readonly unresolved: readonly string[];
  /** The first differing line, or `null` when all generated files are current. */
  readonly difference: string | null;
}

/** Regenerates the hub and package pages in memory and compares them with the committed files. */
export function checkPage(options?: { readonly repoRoot?: string }): Promise<ApiReferenceCheck>;

/** The hub page this script owns, as an absolute path. */
export const pagePath: string;

/** The per-package directory this script owns, as an absolute path. */
export const apiDir: string;

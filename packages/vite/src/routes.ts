/**
 * Filesystem route generation (REQ-1, REQ-2): the plugin's half of `research/routing-report.md`.
 *
 * The convention engine lives in `@flamme/router` (`planRoutes`, `emitRoutesModule`); this module is
 * the driver that gives it a project: which files exist under the pages directory, which documents
 * the compiler extracted, which artifacts it compiled, and where the generated tree is written.
 *
 * Two files are produced, and both are only rewritten when their content changed:
 *
 * - `<runtimeDir>/routes.ts` — the route table (`spec`-shaped records with their loaders), the page
 *   metadata map and the typed page registry. Apps import it through `$flamme/routes`.
 * - `<runtimeDir>/auto-routes.ts` — the shim `@flamme/router/auto` imports to install that table
 *   into `createFlammeRouter()`. It is what keeps the router package free of a build-time import of
 *   a file that does not exist until codegen has run.
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { toPosix, walkFiles, type Diagnostic, type ResolvedConfig } from '@flamme/core';
import {
  emitRoutesModule,
  emitRoutesShim,
  planRoutes,
  resolveRoutingConfig,
  type RoutePlan,
  type RouteWarning,
} from '@flamme/router/codegen';

/** The generated route module, relative to `runtimeDir`. */
export const ROUTES_FILE = 'routes.ts';

/** The generated shim module, relative to `runtimeDir`. */
export const ROUTES_SHIM_FILE = 'auto-routes.ts';

/** What one route generation pass produced. */
export interface RoutesRun {
  /** The plan the generator computed. */
  readonly plan: RoutePlan;
  /** Generated file (relative to `runtimeDir`) -> content. */
  readonly files: ReadonlyMap<string, string>;
  /** Findings about the route tree, reported through the plugin's logger. */
  readonly warnings: readonly RouteWarning[];
  /** Extraction diagnostics (`walkFiles` reports unreadable directories through these). */
  readonly diagnostics: readonly Diagnostic[];
}

/** The input of {@link generateRoutes}: everything codegen already knows plus the project's paths. */
export interface GenerateRoutesOptions {
  /** The resolved compiler config (its `routing` member holds the conventions). */
  readonly config: ResolvedConfig;
  /**
   * The documents `extractProject` found, as `{ relativePath, name, kind, raw, ast, surface }`.
   * Passing the compiler's own extraction (rather than rescanning) is what guarantees a route's
   * loader names an artifact that exists.
   */
  readonly documents: readonly RoutesDocument[];
  /** The compiled artifact names. */
  readonly artifacts: readonly string[];
}

/**
 * The document shape `planRoutes` reads. `@flamme/core`'s `RawDocument` satisfies it structurally,
 * so the plugin passes the extraction result through without copying it.
 */
export type RoutesDocument = Parameters<typeof planRoutes>[0]['documents'][number];

/**
 * Reads the pages tree and plans the route table. Pure apart from the directory walk, so a test can
 * point it at a temp project.
 */
export async function generateRoutes(options: GenerateRoutesOptions): Promise<RoutesRun> {
  const { config } = options;
  const routing = resolveRoutingConfig(config);
  const walked = await pageFiles(config, routing.pagesDir);
  const plan = planRoutes({
    config,
    projectDir: toPosix(config.projectDir),
    runtimeDir: toPosix(config.runtimeDir),
    files: walked.files,
    documents: options.documents,
    artifacts: options.artifacts,
  });
  const { code } = emitRoutesModule(plan);
  return {
    plan,
    files: new Map([
      [ROUTES_FILE, code],
      [ROUTES_SHIM_FILE, emitRoutesShim()],
    ]),
    warnings: plan.warnings,
    diagnostics: walked.diagnostics,
  };
}

/** The pages tree, as absolute posix path -> source, plus the walk's diagnostics. */
async function pageFiles(
  config: ResolvedConfig,
  pagesDir: string,
): Promise<{ readonly files: Record<string, string>; readonly diagnostics: readonly Diagnostic[] }> {
  const diagnostics: Diagnostic[] = [];
  const discovered = await walkFiles(
    config.projectDir,
    // The pages directory is a convention, not a second `include`: a project whose `include` does
    // not cover `src/pages` simply plans no routes, which the warnings below make visible.
    [pagesDir === '' ? '**/*' : `${pagesDir}/**/*`],
    config.exclude,
    diagnostics,
    'flamme.config.ts',
  );
  const entries = await Promise.all(
    discovered.map(async (entry): Promise<readonly [string, string] | undefined> => {
      const source = await readFile(entry.absolute, 'utf8').catch(() => undefined);
      return source === undefined ? undefined : [toPosix(entry.absolute), source];
    }),
  );
  const files: Record<string, string> = {};
  for (const entry of entries) {
    if (entry !== undefined) {
      files[entry[0]] = entry[1];
    }
  }
  return { files, diagnostics };
}

/**
 * `true` when the generated route modules on disk already carry this run's content, so a caller can
 * skip writing (and a hot path can skip planning altogether).
 */
export async function routesAreCurrent(run: RoutesRun, runtimeDir: string): Promise<boolean> {
  const current = await Promise.all(
    [...run.files].map(async ([file, content]): Promise<boolean> => {
      const existing = await readFile(join(runtimeDir, file), 'utf8').catch(() => undefined);
      return existing === content;
    }),
  );
  return current.every(Boolean);
}

/** Writes the generated route modules, skipping the files whose content is unchanged. */
export async function writeRoutes(run: RoutesRun, runtimeDir: string): Promise<readonly string[]> {
  const outcomes = await Promise.all(
    [...run.files].map(async ([file, content]): Promise<string | undefined> => {
      const target = join(runtimeDir, file);
      const existing = await readFile(target, 'utf8').catch(() => undefined);
      if (existing === content) {
        return undefined;
      }
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, content, 'utf8');
      return file;
    }),
  );
  return outcomes.filter((file): file is string => file !== undefined);
}

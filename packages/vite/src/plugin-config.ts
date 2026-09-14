/**
 * The route generator as a compiler plugin (REQ-1, REQ-2).
 *
 * `flamme()` writes `$flamme/routes` in its own codegen pass, but the compiler has a second driver:
 * `flamme generate` (the CLI, and `moon run <app>:codegen`) calls `@flamme/core`'s `generate()`
 * directly. A project whose typecheck or CI runs the CLI must get the same generated route table, so
 * the plugin below adds it to that pass:
 *
 * ```ts
 * // flamme.config.ts
 * import { defineConfig } from '@flamme/core'
 * import { flammeRoutesPlugin } from '@flamme/vite'
 *
 * export default defineConfig({
 *   schemaPath: './server/schema.graphql',
 *   plugins: [flammeRoutesPlugin()],
 * })
 * ```
 *
 * `afterEmit` is synchronous in the compiler's contract, so this hook is synchronous too: it plans
 * from the **IR documents the pass just emitted** (each carries its `RawDocument`, so no second scan
 * can drift from the compiler) and writes the two modules with `node:fs`'s synchronous API, which
 * completes before `generate()` returns.
 *
 * A planning failure is a plugin failure, and the compiler's error contract is that a plugin that
 * throws fails the run: the host reports `FLM2005` naming `flamme:routes`, and nothing is written.
 * Pass `onError: 'ignore'` to keep the earlier behaviour, where an unplannable page tree leaves the
 * previous generated table in place and the pass still succeeds.
 */

import {
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
  type Dirent,
} from 'node:fs';
import { dirname, join } from 'node:path';

import { toPosix, type CompilerPlugin, type EmitContext, type RawDocument } from '@flamme/core';
import { emitRoutesModule, emitRoutesShim, planRoutes } from '@flamme/router/codegen';

import { ROUTES_FILE, ROUTES_SHIM_FILE, withGeneratedBanner } from './routes.js';

/** Options of {@link flammeRoutesPlugin}. */
export interface FlammeRoutesPluginOptions {
  /**
   * What a planning failure does. `fail` (the default) lets the error reach the compiler's plugin
   * host, which fails the run with an `FLM2005` diagnostic naming `flamme:routes`; `ignore` writes
   * nothing and leaves the previous generated table in place.
   */
  readonly onError?: 'fail' | 'ignore';
}

/** A compiler plugin that writes the generated route table next to the artifacts. */
export function flammeRoutesPlugin(options: FlammeRoutesPluginOptions = {}): CompilerPlugin {
  const onError = options.onError ?? 'fail';
  return {
    name: 'flamme:routes',
    afterEmit: (context: EmitContext) => {
      try {
        const documents = rawDocumentsOf(context);
        const plan = planRoutes({
          config: context.config,
          projectDir: toPosix(context.config.projectDir),
          runtimeDir: toPosix(context.runtimeDir),
          files: pageFiles(context),
          documents,
          artifacts: documents.map((document) => document.name),
        });
        write(
          join(context.runtimeDir, ROUTES_FILE),
          withGeneratedBanner(emitRoutesModule(plan).code),
        );
        write(join(context.runtimeDir, ROUTES_SHIM_FILE), withGeneratedBanner(emitRoutesShim()));
      } catch (error) {
        // `ignore` is the documented opt-out: a CLI pass whose page tree cannot be read leaves the
        // previous generated table in place. The Vite plugin's own pass reports the same
        // diagnostics with positions.
        if (onError === 'fail') {
          throw error;
        }
      }
    },
  };
}

/**
 * The raw documents of one pass: each IR document carries the `RawDocument` it was built from, so
 * the planner sees the same sources, surfaces and ASTs the artifacts were compiled from.
 */
function rawDocumentsOf(context: EmitContext): readonly RawDocument[] {
  const documents: RawDocument[] = [];
  for (const entry of context.documents) {
    const document = rawDocumentOf(entry);
    if (document !== undefined) {
      documents.push(document);
    }
  }
  return documents;
}

/** The `RawDocument` behind one IR document, or `undefined` for a shape this build does not know. */
function rawDocumentOf(entry: unknown): RawDocument | undefined {
  if (typeof entry !== 'object' || entry === null) {
    return undefined;
  }
  const nested: unknown = Reflect.get(entry, 'document');
  if (typeof nested !== 'object' || nested === null) {
    return undefined;
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the IR document's `document` member is the RawDocument the compiler extracted
  return nested as RawDocument;
}

/**
 * The page tree as absolute posix path -> source.
 *
 * The hook is synchronous and the pages directory is a convention rather than a compiler input, so
 * the tree is read here directly: every file under `routing.pagesDir` (`walkFiles` does the same in
 * the async path, with the config's globs). An unreadable directory is an empty pages tree, which
 * the planner reports as no routes.
 */
function pageFiles(context: EmitContext): Readonly<Record<string, string>> {
  const routing: unknown = context.config.routing;
  const configured =
    typeof routing === 'object' && routing !== null ? Reflect.get(routing, 'pagesDir') : undefined;
  const pagesDir =
    typeof configured === 'string' && configured.length > 0 ? configured : 'src/pages';
  const files: Record<string, string> = {};
  walk(join(context.config.projectDir, pagesDir), files);
  return files;
}

/** Reads one directory tree into `files`, keyed by absolute posix path. */
function walk(directory: string, files: Record<string, string>): void {
  let entries: readonly Dirent[];
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const absolute = join(directory, entry.name);
    if (entry.isDirectory()) {
      walk(absolute, files);
      continue;
    }
    try {
      if (statSync(absolute).isFile()) {
        files[toPosix(absolute)] = readFileSync(absolute, 'utf8');
      }
    } catch {
      // an unreadable entry contributes no route rather than failing the whole pass
    }
  }
}

/** Writes a generated module, creating its directory and leaving it unchanged when identical. */
function write(target: string, content: string): void {
  if (safeRead(target) === content) {
    return;
  }
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content, 'utf8');
}

/** The current content of a path, or `undefined` when it cannot be read. */
function safeRead(target: string): string | undefined {
  try {
    return readFileSync(target, 'utf8');
  } catch {
    return undefined;
  }
}

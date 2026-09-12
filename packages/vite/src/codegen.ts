/**
 * The codegen driver the plugin calls from `configureServer` and `buildStart`
 * (`spec/spec.md` §10.2): the same `generate()` entry point the CLI uses, so
 * dev, build and CI write byte-identical trees (REQ-6.3).
 */

import { readFile } from 'node:fs/promises';

import {
  CompileError,
  extractProject,
  formatDiagnostics,
  generate,
  hasErrors,
  type CodegenResult,
  type Diagnostic,
  type ResolvedConfig,
  type SfcAnalysis,
} from '@flamme/core';

import { documentNameOf, indexFromCodegen, type ArtifactIndex } from './indexes.js';
import { generateRoutes, type RoutesRun } from './routes.js';
import type { BlockNames } from './state.js';

/** A document name per `<gql>` block index, for every `.vue` file. */
export type BlockRegistry = ReadonlyMap<string, BlockNames>;

/** What one codegen pass produced. */
export interface CodegenRun {
  /** The core result: artifacts, diagnostics and the files written. */
  readonly result: CodegenResult;
  /** The transform's lookup over the artifacts. */
  readonly index: ArtifactIndex;
  /** `.vue` sources that declare at least one `<gql>` block. */
  readonly gqlBlockFiles: readonly string[];
  /** `<gql>` block names per file, seeded into the virtual-module registry. */
  readonly blocks: BlockRegistry;
  /**
   * The filesystem route generation pass (`research/routing-report.md`). `generate()` reports the
   * artifacts but not the raw documents the route planner needs, so the extraction is repeated
   * through the same `extractProject` entry point: both calls walk the same config, so the document
   * set is identical, and no second scanner can drift from the compiler.
   */
  readonly routes: RoutesRun;
}

/** Options for {@link runCodegen}. */
export interface CodegenOptions {
  /** The resolved project config. */
  readonly config: ResolvedConfig;
  /** Restricts the run to these project-relative posix files (HMR). */
  readonly files?: readonly string[];
  /** The SFC analyzer used to discover `<gql>` blocks in `.vue` sources. */
  readonly analyze: (source: string, filename: string) => SfcAnalysis;
}

/**
 * Plans the route table **without** running artifact codegen, for the one hook that must have
 * `$flamme/routes` on disk before any module resolution happens (`configResolved`).
 *
 * The full pass (`runCodegen`) generates routes from the same extraction; this one exists so a
 * consumer that only runs Vite's `config`/`configResolved` stage - a test runner whose plugin never
 * gets a dev server, a build whose `buildStart` has not run - still finds the generated module.
 */
export async function planRoutesFor(config: ResolvedConfig): Promise<RoutesRun> {
  const extraction = await extractProject(config, {});
  return generateRoutes({
    config,
    documents: extraction.documents,
    artifacts: extraction.documents.map((document) => document.name),
  });
}

/** The error diagnostics of one run, in the `file:line:col` form. */
export function formatDiagnosticList(diagnostics: readonly Diagnostic[]): string {
  return formatDiagnostics(diagnostics);
}

/** The message a failed codegen pass hands to Vite's overlay and the CLI. */
export function formatCompileError(error: CompileError): string {
  return `flamme codegen failed:\n${formatDiagnosticList(error.diagnostics)}`;
}

/** Reads and analyzes the `.vue` artifact sources, collecting `<gql>` blocks. */
export async function collectGqlBlocks(
  files: readonly string[],
  analyze: CodegenOptions['analyze'],
): Promise<{ readonly gqlBlockFiles: string[]; readonly blocks: Map<string, BlockNames> }> {
  const blocks = new Map<string, BlockNames>();
  const gqlBlockFiles: string[] = [];
  const sources = [...new Set(files.filter((file) => file.endsWith('.vue')))];
  const analyzed = await Promise.all(
    sources.map(async (file) => ({ file, source: await readFile(file, 'utf8').catch(() => undefined) })),
  );
  for (const { file, source } of analyzed) {
    if (source === undefined) {
      continue;
    }
    let analysis: SfcAnalysis;
    try {
      analysis = analyze(source, file);
    } catch {
      continue;
    }
    const gql = analysis.customBlocks.filter((block) => block.type === 'gql');
    if (gql.length === 0) {
      continue;
    }
    const byType = new Map<number, string | undefined>();
    const byGlobal = new Map<number, string | undefined>();
    analysis.customBlocks.forEach((block, globalIndex) => {
      // Only `<gql>` blocks belong in either map: a later block of another type
      // would otherwise clobber the gql block's per-type index
      // (`research/review-slice25-adversarial.md` §1.3 F5).
      if (block.type !== 'gql') {
        return;
      }
      const name = block.name ?? documentNameOf(block.content);
      byType.set(block.index, name);
      byGlobal.set(globalIndex, name);
    });
    blocks.set(file, { byType, byGlobal });
    gqlBlockFiles.push(file);
  }
  return { gqlBlockFiles, blocks };
}

/**
 * Runs one codegen pass and throws `CompileError` when any error diagnostic
 * exists, so the Vite build fails instead of serving a half-generated tree.
 */
export async function runCodegen(options: CodegenOptions): Promise<CodegenRun> {
  const result = await generate(
    options.config,
    options.files === undefined ? {} : { files: options.files },
  );
  if (hasErrors(result.diagnostics)) {
    throw new CompileError(result.diagnostics);
  }
  const collected = await collectGqlBlocks(
    result.artifacts.map((artifact) => artifact.file),
    options.analyze,
  );
  // The route table is generated in the same pass as the artifacts, from the same extraction and
  // the same artifact names, so a route's loader can only ever name a document that exists.
  const extraction = await extractProject(options.config, {});
  const routes = await generateRoutes({
    config: options.config,
    documents: extraction.documents,
    artifacts: result.artifacts.map((artifact) => artifact.name),
  });
  return {
    result,
    index: indexFromCodegen(result),
    gqlBlockFiles: collected.gqlBlockFiles,
    blocks: collected.blocks,
    routes,
  };
}


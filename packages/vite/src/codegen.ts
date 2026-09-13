/**
 * The codegen driver the plugin calls from `configureServer` and `buildStart`
 * (`spec/spec.md` §10.2): the same `generate()` entry point the CLI uses, so
 * dev, build and CI write byte-identical trees (REQ-6.3).
 */

import {
  CompileError,
  extractProject,
  formatDiagnostics,
  generate,
  hasErrors,
  type CodegenResult,
  type Diagnostic,
  type ResolvedConfig,
} from '@flamme/core';

import { indexFromCodegen, type ArtifactIndex } from './indexes.js';
import { generateRoutes, type RoutesRun } from './routes.js';

/** What one codegen pass produced. */
export interface CodegenRun {
  /** The core result: artifacts, diagnostics and the files written. */
  readonly result: CodegenResult;
  /** The transform's lookup over the artifacts. */
  readonly index: ArtifactIndex;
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
  // The route table is generated in the same pass as the artifacts, from the same extraction and
  // the same artifact names, so a route's loader can only ever name a document that exists.
  const extraction = await extractProject(options.config, {});
  const routes = await generateRoutes({
    config: options.config,
    documents: extraction.documents,
    artifacts: result.artifacts.map((artifact) => artifact.name),
  });
  return { result, index: indexFromCodegen(result), routes };
}


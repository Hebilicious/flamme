/**
 * The codegen driver the plugin calls from `configureServer` and `buildStart`
 * (`spec/spec.md` §10.2): the same `generate()` entry point the CLI uses, so
 * dev, build and CI write byte-identical trees (REQ-6.3).
 */

import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  CompileError,
  clientConfig,
  clientsOf,
  extractProject,
  formatDiagnostics,
  generate,
  hasErrors,
  toPosix,
  walkFiles,
  type CodegenResult,
  type Diagnostic,
  type ExtractResult,
  type GenerateOptions,
  type RawDocument,
  type ResolvedConfig,
} from '@flamme-graphql/core';
import { planComposition, planRoutes, type RouteComposition } from '@flamme-graphql/router/codegen';

/**
 * The per-project state one codegen pass hands the next. It is read off
 * `GenerateOptions` rather than imported by name so this package does not need a
 * second export added to core's barrel for a type it only forwards.
 */
export type GenerateCache = NonNullable<GenerateOptions['cache']> & {
  /**
   * Every document of the project as of the previous pass, for the route planner. A change-set
   * extraction holds only the changed files' documents (the native backend keeps the rest in its
   * own session), so the route table and the composition are planned from this, updated with the
   * change set, rather than from the change set alone.
   */
  routeDocuments?: readonly RawDocument[];
};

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
  /**
   * The sources that changed since the previous run, as project-relative posix
   * paths. Every other file is served from `cache`, so one edit re-reads one file
   * (the tree still describes the whole project). `undefined` is a full run.
   */
  readonly files?: readonly string[];
  /**
   * The state the previous run left behind, owned by the caller (the plugin
   * state) so it survives across HMR batches. Without it, `files` still selects
   * what to re-emit but nothing can be reused.
   */
  readonly cache?: GenerateCache;
}

/**
 * Plans the route table **without** running artifact codegen, for the one hook that must have
 * `$flamme/routes` on disk before any module resolution happens (`configResolved`).
 *
 * The full pass (`runCodegen`) generates routes from the same extraction; this one exists so a
 * consumer that only runs Vite's `config`/`configResolved` stage - a test runner whose plugin never
 * gets a dev server, a build whose `buildStart` has not run - still finds the generated module.
 *
 * It composes only the records whose composed artifact module **already exists** on disk: this stage
 * runs before any codegen, so a composed loader that named a module no run had written yet would be
 * an unresolvable import (`FLM1017`). After a codegen pass the modules are there, and the table this
 * stage writes matches the one the full pass writes, which is what a dev server started with codegen
 * skipped needs.
 */
export async function planRoutesFor(config: ResolvedConfig): Promise<RoutesRun> {
  if (config.clients !== undefined) {
    const extractions = await extractClients(config, {});
    const documents = clientDocuments(config, extractions);
    const composition = await composeClientRoutes(config, extractions);
    const artifacts = documents.map((document) => document.name);
    return generateRoutes({
      config,
      documents,
      artifacts,
      composition: withExistingArtifacts(composition, config.runtimeDir),
    });
  }
  const extraction = await extractProject(config, {});
  const composition = await composeRoutes(config, extraction.documents);
  return generateRoutes({
    config,
    documents: extraction.documents,
    artifacts: extraction.documents.map((document) => document.name),
    composition: withExistingArtifacts(composition, config.runtimeDir),
  });
}

/**
 * The extraction of every client (`spec/spec.md` §4.10), each through its own config: its schema,
 * its globs and its client name, which is what makes a document belong to exactly one schema.
 */
export async function extractClients(
  config: ResolvedConfig,
  options: { readonly files?: readonly string[]; readonly previous?: Readonly<Record<string, ExtractResult>> },
): Promise<Readonly<Record<string, ExtractResult>>> {
  const extractions: Record<string, ExtractResult> = {};
  for (const client of clientsOf(config)) {
    const previous = options.previous?.[client.name];
    // oxlint-disable-next-line eslint/no-await-in-loop -- one extraction per client
    const extraction = await extractProject(clientConfig(config, client.name), {
      ...(options.files === undefined ? {} : { files: options.files }),
      ...(previous === undefined ? {} : { previous }),
    });
    extractions[client.name] = tagClient(extraction, client.name);
  }
  return extractions;
}

/** Every client's documents, tagged with the client that owns them, in declaration order. */
function clientDocuments(
  config: ResolvedConfig,
  extractions: Readonly<Record<string, ExtractResult>>,
): readonly RawDocument[] {
  return clientsOf(config).flatMap((client) => extractions[client.name]?.documents ?? []);
}

/** One client's extraction with its documents tagged (`RawDocument.client`). */
function tagClient(extraction: ExtractResult, client: string): ExtractResult {
  return {
    ...extraction,
    documents: extraction.documents.map((document) => ({ ...document, client })),
  };
}

/**
 * The composition of a multi-client project: one plan over the whole pages tree, one composed
 * document **per client** for every record whose participants belong to it.
 *
 * Planning once is what keeps the route table single: a record that composes on both clients gets
 * two composed loaders, and a navigation across the two schemas is one composed request per client,
 * in parallel.
 */
export async function composeClientRoutes(
  config: ResolvedConfig,
  extractions: Readonly<Record<string, ExtractResult>>,
): Promise<RouteComposition> {
  const routing = config.routing;
  const compose =
    typeof routing === 'object' && routing !== null ? Reflect.get(routing, 'compose') : undefined;
  if (compose === 'document') {
    return { documents: [], byRecord: new Map(), warnings: [], errors: [] };
  }
  const documents = clientDocuments(config, extractions);
  const plan = planRoutes({
    config,
    projectDir: config.projectDir,
    runtimeDir: config.runtimeDir,
    files: await pageFileSources(config),
    documents,
  });
  return planComposition({
    plan,
    documents,
    config,
    clients: clientsOf(config).map((client) => ({
      name: client.name,
      documents: extractions[client.name]?.documents ?? [],
    })),
  });
}

/** The composition restricted to the records whose composed artifact module is already on disk. */
function withExistingArtifacts(
  composition: RouteComposition,
  runtimeDir: string,
): RouteComposition {
  if (composition.documents.length === 0) {
    return composition;
  }
  const artifactsDirOf = (client: string | undefined): string =>
    client === undefined ? join(runtimeDir, 'artifacts') : join(runtimeDir, client, 'artifacts');
  const documents = composition.documents.filter((document) =>
    existsSync(join(artifactsDirOf(document.client), `${document.name}.ts`)),
  );
  if (documents.length === composition.documents.length) {
    return composition;
  }
  const byRecord = new Map(
    [...composition.byRecord].map(([record, records]) => [
      record,
      records.filter((entry) => documents.some((document) => document.name === entry.name)),
    ]),
  );
  return { ...composition, documents, byRecord };
}

/**
 * Every document of the project after one pass: the previous pass's documents with the change set's
 * files replaced by what they hold now (a deleted file contributes nothing). A full pass, or a first
 * change-set pass with nothing to start from, is its own extraction.
 */
export function projectDocuments<D extends { readonly relativePath: string }>(
  previous: readonly D[] | undefined,
  extracted: readonly D[],
  files: readonly string[] | undefined,
): readonly D[] {
  if (files === undefined || previous === undefined) {
    return extracted;
  }
  const changed = new Set(files);
  const fresh = new Set(extracted.map((document) => document.relativePath));
  return [
    ...previous.filter(
      (document) => !changed.has(document.relativePath) && !fresh.has(document.relativePath),
    ),
    ...extracted,
  ];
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
  if (options.config.clients !== undefined) {
    return runCodegenClients(options);
  }
  const extraction =
    options.cache?.extraction === undefined
      ? await extractProject(
          options.config,
          options.files === undefined ? {} : { files: options.files },
        )
      : await extractProject(options.config, {
          ...(options.files === undefined ? {} : { files: options.files }),
          previous: options.cache.extraction,
        });
  const documents = projectDocuments(
    options.cache?.routeDocuments,
    extraction.documents,
    options.files,
  );
  const composition = await composeRoutes(options.config, documents);
  if (composition.errors.length > 0) {
    throw new CompileError(composition.errors);
  }
  const result = await generate(options.config, {
    extraction,
    ...(options.files === undefined ? {} : { files: options.files }),
    ...(options.cache === undefined ? {} : { cache: options.cache }),
    ...(composition.documents.length === 0 ? {} : { routeDocuments: composition.documents }),
  });
  if (hasErrors(result.diagnostics)) {
    throw new CompileError(result.diagnostics);
  }
  const diagnostics = mergeDiagnostics(result.diagnostics, composition.warnings);
  const routes = await generateRoutes({
    config: options.config,
    documents,
    artifacts:
      options.files === undefined
        ? result.artifacts.map((artifact) => artifact.name)
        : documents.map((document) => document.name),
    composition,
  });
  if (options.cache !== undefined) {
    options.cache.routeDocuments = documents;
  }
  return {
    result: { ...result, diagnostics },
    index: indexFromCodegen(result),
    routes,
  };
}

/**
 * One codegen pass over a multi-client project (`spec/spec.md` §4.10).
 *
 * The shape mirrors the single-schema pass: extract every client, plan the composition once over the
 * union, hand both to `generate()` (which compiles one native pass per client and merges the trees),
 * then write the one app-level route table. The record's own loaders and the composed ones carry the
 * client the planner attributed them to, so the generated `$flamme/routes` names
 * `$flamme/<client>/artifacts/<Name>` and binds each loader to its own client.
 */
async function runCodegenClients(options: CodegenOptions): Promise<CodegenRun> {
  const { config } = options;
  const extractions = await extractClients(config, {
    ...(options.files === undefined ? {} : { files: options.files }),
    ...(options.cache?.clientExtractions === undefined
      ? {}
      : { previous: options.cache.clientExtractions }),
  });
  const composition = await composeClientRoutes(config, extractions);
  if (composition.errors.length > 0) {
    throw new CompileError(composition.errors);
  }
  const result = await generate(config, {
    clientsExtraction: extractions,
    ...(options.files === undefined ? {} : { files: options.files }),
    ...(options.cache === undefined ? {} : { cache: options.cache }),
    ...(composition.documents.length === 0 ? {} : { routeDocuments: composition.documents }),
  });
  if (hasErrors(result.diagnostics)) {
    throw new CompileError(result.diagnostics);
  }
  const documents = clientDocuments(config, extractions);
  const diagnostics = mergeDiagnostics(result.diagnostics, composition.warnings);
  const routes = await generateRoutes({
    config,
    documents,
    artifacts: result.artifacts.map((artifact) => artifact.name),
    composition,
  });
  if (options.cache !== undefined) {
    options.cache.clientExtractions = extractions;
    delete options.cache.extraction;
  }
  return { result: { ...result, diagnostics }, index: indexFromCodegen(result), routes };
}

/**
 * Plans the project's composed route documents, or nothing when the project composes per document.
 *
 * The route table is planned **without** artifacts here (they do not exist yet); `generateRoutes`
 * plans it again with them, which is what reports `FLM3002`. `planRoutes` is pure and cheap, so
 * planning twice is the cheapest way to keep the compile single-pass.
 */
export async function composeRoutes(
  config: ResolvedConfig,
  documents: readonly Parameters<typeof planRoutes>[0]['documents'][number][],
): Promise<RouteComposition> {
  const routing = config.routing;
  const compose =
    typeof routing === 'object' && routing !== null
      ? Reflect.get(routing, 'compose')
      : undefined;
  if (compose === 'document') {
    return { documents: [], byRecord: new Map(), warnings: [], errors: [] };
  }
  const files = await pageFileSources(config);
  const plan = planRoutes({
    config,
    projectDir: config.projectDir,
    runtimeDir: config.runtimeDir,
    files,
    documents,
  });
  return planComposition({ plan, documents, config });
}

/** The pages tree, as absolute posix path -> source; the planner reads it for the record set. */
async function pageFileSources(config: ResolvedConfig): Promise<Readonly<Record<string, string>>> {
  const routing = config.routing;
  const configured =
    typeof routing === 'object' && routing !== null ? Reflect.get(routing, 'pagesDir') : undefined;
  const pagesDir =
    typeof configured === 'string' && configured.length > 0 ? configured : 'src/pages';
  const discovered = await walkFiles(
    config.projectDir,
    [pagesDir === '' ? '**/*' : `${pagesDir}/**/*`],
    config.exclude,
    [],
    'flamme.config.ts',
  );
  const files: Record<string, string> = {};
  await Promise.all(
    discovered.map(async (entry) => {
      const source = await readFile(entry.absolute, 'utf8').catch(() => undefined);
      if (source !== undefined) {
        files[toPosix(entry.absolute)] = source;
      }
    }),
  );
  return files;
}

/**
 * The composition warnings appended to the run's diagnostics.
 *
 * Reported through `CodegenResult.diagnostics`, which is the one list the Vite plugin logs
 * (`reportWarnings`) and the CLI prints, so a fallen-back route is visible in dev, in `flamme
 * generate` and in `flamme check`.
 */
function mergeDiagnostics(
  diagnostics: readonly Diagnostic[],
  composition: readonly Diagnostic[],
): readonly Diagnostic[] {
  if (composition.length === 0) {
    return diagnostics;
  }
  return [...diagnostics, ...composition];
}


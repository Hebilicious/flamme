/**
 * The Rust backend driver (`docs/architecture.md`).
 *
 * What stays here is orchestration: resolve the config (already done by the
 * caller), discover and read every source file, read the SDL and the committed
 * persisted manifest, hand the native compiler one JSON request, then run the
 * plugin host over the tree it returned and write it with the same atomic writer,
 * rollback and tombstone semantics the TypeScript pipeline uses. The native call
 * itself does schema indexing, extraction, validation, IR and emit, and returns
 * the whole tree as data.
 *
 * A user plugin that needs the compiler's own IR (`transformDocument`, `validate`)
 * or that mutates the extracted documents (`afterExtract`) cannot be honoured by a
 * single native pass, and such a project falls back to the TypeScript compiler
 * with a message (see `generate.ts`). A plugin that only observes (`config`,
 * `configResolved`, `beforeExtract`, `schema`) or contributes files (`beforeEmit`,
 * `afterEmit`) runs unchanged, and when one of those hooks is registered the
 * request asks for the full IR so `context.documents` is the real thing.
 */

import { readFile, stat } from 'node:fs/promises';
import { join, relative, resolve as resolvePath } from 'node:path';

import { parse } from 'graphql';

import { type ResolvedConfig } from './config.js';
import {
  CompileError,
  createDiagnostic,
  errorMessage,
  hasErrors,
  type Diagnostic,
} from './diagnostics.js';
import {
  type DocumentSurface,
  type ExtractResult,
  type GqlImport,
  type RawDocument,
} from './extract.js';
import { type GenerateOptions } from './generate.js';
import { walkFiles, type DiscoveredFile } from './glob.js';
import type { IrDocument } from './ir.js';
import { loadNativeModule, type NativeModule } from './native.js';
import { toPosix } from './offsets.js';
import { createCompilerHost, type CompilerHost, type CompilerPlugin } from './plugins/host.js';
import { readSchemaSourceForCompiler } from './schema.js';
import type { SubscriptionSelection } from './contract.js';

/** One artifact of a native compile, as the native module reports it. */
export interface NativeArtifact {
  readonly name: string;
  readonly kind: 'query' | 'fragment' | 'mutation' | 'subscription';
  readonly hash: string;
  readonly raw: string;
  readonly file: string;
  readonly source: string;
  readonly artifactFile: string;
  readonly paginated: readonly (readonly string[])[];
  readonly lists: readonly string[];
}

/** One extracted document of a native compile. */
export interface NativeDocument {
  readonly name: string;
  readonly kind: 'query' | 'fragment' | 'mutation' | 'subscription';
  readonly raw: string;
  readonly file: string;
  readonly relativePath: string;
  readonly surface: string;
  readonly offset: number;
  readonly start: number;
  readonly end: number;
  readonly sourceOffsets: readonly number[];
}

/** One `.gql` import of a native compile. */
export interface NativeImport {
  readonly file: string;
  readonly relativePath: string;
  readonly specifier: string;
  readonly resolved?: string | undefined;
  readonly offset: number;
}

/** One IR document of a native compile, without its `RawDocument`. */
type NativeIrDocument = Omit<IrDocument, 'ast' | 'document'> & {
  readonly fragmentSelections: Readonly<Record<string, SubscriptionSelection>>;
  readonly fragmentTypes: Readonly<Record<string, string>>;
  readonly injectedKeys: Readonly<Record<string, string>>;
};

/** The native module's response. */
export interface NativeResponse {
  readonly files: readonly { readonly path: string; readonly contents: string }[];
  readonly diagnostics: readonly Diagnostic[];
  readonly artifacts: readonly NativeArtifact[];
  readonly extractionDiagnostics: readonly Diagnostic[];
  readonly documents: readonly NativeDocument[];
  readonly imports: readonly NativeImport[];
  readonly importedNames: readonly string[];
  readonly irDocuments?: readonly NativeIrDocument[] | undefined;
}

/** Everything one native pass produced, in the shape the drivers consume. */
export interface RustRun {
  readonly host: CompilerHost;
  readonly response: NativeResponse;
  readonly extraction: ExtractResult;
  readonly discovered: readonly DiscoveredFile[];
}

/** True when a plugin needs IR the single-pass native compiler cannot provide. */
export function needsTypeScriptPipeline(plugins: readonly CompilerPlugin[]): string | undefined {
  for (const plugin of plugins) {
    if (plugin.transformDocument !== undefined) {
      return `plugin "${plugin.name}" defines transformDocument`;
    }
    if (plugin.validate !== undefined) {
      return `plugin "${plugin.name}" defines validate`;
    }
    if (plugin.afterExtract !== undefined) {
      return `plugin "${plugin.name}" defines afterExtract`;
    }
  }
  return undefined;
}

/** True when any plugin hook reads the compiler's documents or the emit bag. */
function needsIr(plugins: readonly CompilerPlugin[]): boolean {
  return plugins.some(
    (plugin) => plugin.beforeEmit !== undefined || plugin.afterEmit !== undefined,
  );
}

/** The config subset the native compiler reads, in its own field names. */
function nativeConfig(config: ResolvedConfig): Record<string, unknown> {
  return {
    projectDir: config.projectDir,
    runtimeDir: config.runtimeDir,
    include: config.include,
    exclude: config.exclude,
    scalars: config.scalars,
    types: config.types,
    defaultKeys: config.defaultKeys,
    defaultCachePolicy: config.defaultCachePolicy,
    defaultPartial: config.defaultPartial,
    defaultPaginateMode: config.defaultPaginateMode,
    defaultListPosition: config.defaultListPosition,
    defaultListTarget: config.defaultListTarget,
    defaultFragmentMasking: config.defaultFragmentMasking,
    logLevel: config.logLevel,
    routing: config.routing ?? {},
  };
}

/** Reads every discovered file into the request's `SourceFile` shape. */
async function readSources(
  discovered: readonly DiscoveredFile[],
): Promise<
  { relative: string; absolute: string; text: string; size: number; mtimeMs: number }[]
> {
  return Promise.all(
    discovered.map(async (file) => {
      const text = await readFile(file.absolute, 'utf8');
      const info = await stat(file.absolute);
      return {
        relative: file.relative,
        absolute: file.absolute,
        text,
        size: info.size,
        mtimeMs: info.mtimeMs,
      };
    }),
  );
}

/**
 * Runs one native compile: discovery, file reading, the schema source, the
 * committed persisted manifest, the call, and the rehydrated extraction.
 */
export async function runNative(
  config: ResolvedConfig,
  options: GenerateOptions,
  diagnostics: Diagnostic[],
  plugins: readonly CompilerPlugin[],
): Promise<RustRun> {
  const native = loadNativeModule();
  if (native === undefined) {
    throw new CompileError([
      createDiagnostic({
        code: 'FLM2002',
        severity: 'error',
        message: 'the Rust compiler is not available',
        location: { file: 'flamme.config.ts', line: 1, column: 1, length: 1 },
      }),
    ]);
  }

  const inputsStarted = performance.now();
  const discovered = await walkFiles(config.projectDir, config.include, config.exclude, diagnostics);
  const sources = await readSources(discovered);
  const schema = await readSchemaSourceForCompiler(config);
  options.onPhase?.({ phase: 'inputs', ms: performance.now() - inputsStarted });
  const check = options.check === true || options.update === false;
  const persisted = options.persisted === true;
  const persistedPath = toPosix(relative(config.projectDir, join(config.runtimeDir, 'persisted.json')));
  const committed =
    persisted && check
      ? await readFile(join(config.runtimeDir, 'persisted.json'), 'utf8').catch(() => undefined)
      : undefined;

  const request = {
    config: nativeConfig(config),
    schema: { sdl: schema.sdl, file: schema.file },
    files: sources,
    options: {
      check,
      persisted,
      ...(options.files === undefined ? {} : { files: options.files }),
      includeIr: needsIr(plugins),
    },
    persistedCommitted: committed ?? null,
    persistedPath,
  };

  const nativeStarted = performance.now();
  let response: NativeResponse;
  try {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the native module's own contract
    response = JSON.parse(native.compile(JSON.stringify(request))) as NativeResponse;
  } catch (error) {
    throw new CompileError([
      ...diagnostics,
      createDiagnostic({
        code: 'FLM2002',
        severity: 'error',
        message: `the Rust compiler failed: ${errorMessage(error)}`,
        location: { file: 'flamme.config.ts', line: 1, column: 1, length: 1 },
      }),
    ]);
  }

  options.onPhase?.({ phase: 'native', ms: performance.now() - nativeStarted });
  diagnostics.push(...response.diagnostics);
  return {
    host: createCompilerHost(config, {
      plugins,
      defaults: [],
      run: { check, persisted, ...(options.files === undefined ? {} : { files: options.files }) },
      diagnostics,
    }),
    response,
    extraction: rehydrateExtraction(response, sources, discovered),
    discovered,
  };
}

/** The surface spelling the extraction reports, as the TypeScript union. */
function surfaceOf(value: string): DocumentSurface {
  return value === 'tag' ? 'tag' : value === 'script' ? 'script' : 'file';
}

/** Rebuilds the `ExtractResult` the Vite route pass and the plugin context read. */
export function rehydrateExtraction(
  response: NativeResponse,
  sources: readonly { readonly relative: string; readonly text: string }[],
  discovered: readonly DiscoveredFile[],
): ExtractResult {
  const texts = new Map(sources.map((source) => [source.relative, source.text]));
  const documents: RawDocument[] = response.documents.map((document) => ({
    name: document.name,
    kind: document.kind,
    raw: document.raw,
    file: document.file,
    relativePath: document.relativePath,
    surface: surfaceOf(document.surface),
    offset: document.offset,
    start: document.start,
    end: document.end,
    sourceOffsets: document.sourceOffsets,
    ast: parse(document.raw),
    source: texts.get(document.relativePath) ?? '',
  }));
  const imports: GqlImport[] = response.imports.map((entry) => ({
    file: entry.file,
    relativePath: entry.relativePath,
    specifier: entry.specifier,
    resolved: entry.resolved,
    offset: entry.offset,
    source: texts.get(entry.relativePath) ?? '',
  }));
  return {
    documents,
    diagnostics: response.extractionDiagnostics,
    imports,
    importedNames: response.importedNames,
    files: discovered,
    // The incremental cache is a TypeScript-side structure; a native run compiles
    // the whole project every time, so it reports no per-file records.
    byFile: new Map(),
  };
}

/**
 * A record the native side may send either as a JSON object (a `JsObject`) or as
 * an array of pairs (a Rust `Vec<(String, T)>`), rebuilt as a `Map`.
 */
function pairMap<T>(value: Readonly<Record<string, T>> | readonly (readonly [string, T])[] | undefined): Map<string, T> {
  if (value === undefined) {
    return new Map();
  }
  if (Array.isArray(value)) {
    return new Map(value as readonly (readonly [string, T])[]);
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the record shape this branch tests for
  return new Map(Object.entries(value as Readonly<Record<string, T>>));
}

/** Rebuilds the IR documents the plugin host exposes, when the request asked. */
function rehydrateDocuments(
  response: NativeResponse,
  extraction: ExtractResult,
): readonly IrDocument[] {
  const byName = new Map(extraction.documents.map((document) => [document.name, document]));
  return (response.irDocuments ?? []).map((document): IrDocument =>
    rehydrateDocument(document, byName.get(document.name)),
  );
}

/** One IR document from the response, with its `RawDocument` reattached. */
function rehydrateDocument(document: NativeIrDocument, raw: RawDocument | undefined): IrDocument {
  {
    const fallback: RawDocument = {
      name: document.name,
      kind: document.kind,
      raw: document.raw,
      file: document.file,
      relativePath: document.source,
      surface: 'file',
      offset: 0,
      start: 0,
      end: 0,
      sourceOffsets: [],
      ast: parse(document.raw),
      source: '',
    };
    return {
      name: document.name,
      kind: document.kind,
      raw: document.raw,
      hash: document.hash,
      file: document.file,
      source: document.source,
      rootType: document.rootType,
      selection: document.selection,
      input: document.input,
      ...(document.refetch === undefined ? {} : { refetch: document.refetch }),
      // A native compile never carries plugin data across the boundary: it is the
      // plugin's own to add in `beforeEmit`.
      pluginData: {},
      ...(document.enableLoadingState === undefined
        ? {}
        : { enableLoadingState: document.enableLoadingState }),
      ...(document.policy === undefined ? {} : { policy: document.policy }),
      ...(document.partial === undefined ? {} : { partial: document.partial }),
      paginated: document.paginated,
      lists: document.lists,
      ...(document.deferred === undefined ? {} : { deferred: document.deferred }),
      ...(document.optimisticKeys === undefined ? {} : { optimisticKeys: document.optimisticKeys }),
      injectedKeys: pairMap(document.injectedKeys),
      fragmentTypes: pairMap(document.fragmentTypes),
      fragmentSelections: pairMap(document.fragmentSelections),
      ast: raw?.ast ?? parse(document.raw),
      document: fallback,
    };
  }
}

/**
 * Fills the emit bag from a native response, runs the plugin host's emit hooks and
 * returns the host plus the documents the stale sweep must keep.
 */
export async function prepareNativeTree(
  run: RustRun,
  plugins: readonly CompilerPlugin[],
): Promise<{ host: CompilerHost; documentNames: readonly string[] }> {
  const host = run.host;
  await host.resolveConfig();
  await host.beforeExtract();
  for (const file of run.response.files) {
    host.emit.set(file.path, file.contents);
  }
  // The built-in output is the native tree, so the host's own document list is the
  // native IR when a plugin hook needs it.
  const documents = needsIr(plugins) ? rehydrateDocuments(run.response, run.extraction) : [];
  await host.afterExtract([...run.extraction.documents]);
  for (const document of documents) {
    // `transformDocument` is not supported on this backend (`needsTypeScriptPipeline`
    // rejects it), so this only records the document in the host context.
    // oxlint-disable-next-line eslint/no-await-in-loop -- document order is the run's order
    await host.transformDocument(document);
  }
  return { host, documentNames: run.response.artifacts.map((artifact) => artifact.name) };
}

/** The schema source path the driver reports for a schema that could not load. */
export const NATIVE_SCHEMA_FILE = 'flamme.config.ts';

/** Re-exported so the driver can resolve a schema path the same way `loadConfig` does. */
export function absoluteSchemaPath(config: ResolvedConfig, path: string): string {
  return toPosix(resolvePath(config.projectDir, path));
}

/** Unused re-export guard: keeps `CompileError` reachable for callers of this module. */
export { CompileError, hasErrors };

/** The native module, for tests that need to check it is the Rust one. */
export function nativeModuleOrUndefined(): NativeModule | undefined {
  return loadNativeModule();
}

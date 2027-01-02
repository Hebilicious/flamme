/**
 * The generation driver both the CLI and the Vite plugin call (`spec/spec.md`
 * §4, §10.1): compile, then write the tree the compiler returned, deterministic,
 * with stale-artifact deletion and a check mode that writes nothing.
 *
 * One compiler: the Rust crate (`crates/flamme-core`) reached through the napi
 * binding. This file is orchestration only: resolve the config, hand the native
 * compiler one JSON request (plus the files a change set names), run the plugin
 * host over the tree it returned and land it with the atomic writer. Discovery,
 * reading, the incremental cache, schema indexing, extraction, validation, the IR
 * and emit all happen inside Rust; a run without the built module is an `FLM2010`
 * failure, not a different compiler.
 */

import { createHash } from 'node:crypto';
import { readFile, readdir, rm, stat } from 'node:fs/promises';
import { join, relative } from 'node:path';

import {
  clientConfig,
  clientsOf,
  documentExtensionsOf,
  documentFileNames,
  loadConfig,
  resolveConfig,
  type FlammeConfig,
  type ResolvedConfig,
} from './config.js';
import { routingLayoutsPrefix, routingPagesPrefix } from './page-module.js';
import { isCancellation, stopIfCancelled } from './cancellation.js';
import { clientOwnershipDiagnostics, documentCandidatesOf } from './clients.js';
import { matchesAny } from './glob.js';
import {
  emitAggregateManifest,
  emitClientBindings,
  emitClientsModule,
  emitRootIndex,
  emitRootTsconfig,
  emitRootVueEntry,
  mergeAmbient,
  rootOwnedPath,
  type AggregateManifestDocument,
  type ClientAmbientDeclaration,
  type ClientFragmentRegistryDeclaration,
} from './client-tree.js';
import {
  artifactNameOf,
  fileOutput,
  needsIr,
  prepareNativeTree,
  rehydrateIrDocuments,
  rehydrateSchemaIndex,
  runNative,
  unsupportedPluginHook,
  type NativeArtifact,
  type RustRun,
} from './rust-backend.js';
import {
  CompileError,
  EmitError,
  createDiagnostic,
  errorMessage,
  hasErrors,
  type Diagnostic,
} from './diagnostics.js';
import { type ExtractResult, type PhaseObserver, type RawDocument } from './extract.js';
import { type IrDocument } from './ir.js';
import { writeOutputs } from './landing.js';
import { artifactModulePath } from './naming.js';
import { toPosix } from './offsets.js';
import {
  createCompilerHost,
  setOutput,
  snapshotFiles,
  type CompilerHost,
  type CompilerPlugin,
  type RouteDocument,
} from './plugins/host.js';
import { resolveSchemaFiles, type SchemaIndex } from './schema.js';

/** One compiled artifact, as `manifest.json` and the drivers see it. */
export interface CompiledArtifact {
  readonly name: string;
  readonly kind: IrDocument['kind'];
  readonly hash: string;
  readonly raw: string;
  /** Absolute path of the source file. */
  readonly file: string;
  /** Posix path relative to `projectDir`. */
  readonly source: string;
  /** Path relative to `runtimeDir` (`artifacts/Info.ts`). */
  readonly artifactFile: string;
  /**
   * The client that compiled this document (`spec/spec.md` §4.10). Absent for a single-schema
   * project; a multi-client artifact's specifier is `$flamme/<client>/<artifactFile>`.
   */
  readonly client?: string;
  readonly paginated: readonly (readonly string[])[];
  readonly lists: readonly string[];
}

/** What `compileProject` and `generate` return. */
export interface CodegenResult {
  readonly artifacts: readonly CompiledArtifact[];
  readonly diagnostics: readonly Diagnostic[];
  /** Files written by this run, relative to `runtimeDir`; empty in check or memory mode. */
  readonly written: readonly string[];
  /**
   * Emitted module texts keyed by path relative to `runtimeDir` (`artifacts/Info.ts`,
   * `runtime.ts`, `<client>/artifacts/Info.ts`). Populated in both disk and `memory` modes so
   * Vite, Node loaders, and HMR can serve or hash modules without reading `.flamme/` from disk.
   */
  readonly files?: ReadonlyMap<string, string>;
  /**
   * The documents this run rebuilt, by their **compiler** names: the names the
   * extraction found, before any `transformDocument` hook renamed them, plus every
   * fragment whose `$key` changed because the project started or stopped spreading it
   * under a condition. Every other document came from the cache. The artifact-name set the emit bag is keyed by is
   * not this list (see `RunResult.compiledArtifacts`).
   */
  readonly compiled: readonly string[];
  /**
   * The extraction this run performed, so a caller that also needs the raw
   * documents (the Vite plugin's route pass) does not walk and parse the project
   * a second time. `undefined` only when the schema failed to load.
   */
  readonly extraction: ExtractResult | undefined;
}

/**
 * The full IR of a project: what the read-only inspection drivers (`flamme
 * explain`, `flamme refs`) need beyond `CompiledArtifact`, without writing
 * anything.
 */
export interface CompiledProject {
  readonly documents: readonly IrDocument[];
  readonly diagnostics: readonly Diagnostic[];
  /** `undefined` when the schema could not be loaded; `documents` is empty then. */
  readonly schema: SchemaIndex | undefined;
  /**
   * The per-client view of the same compile (`spec/spec.md` §4.10): each client's schema and the
   * documents validated against it. Absent for a single-schema project.
   */
  readonly clients?: readonly CompiledClientProject[];
}

/** Options shared by the drivers. */
export interface GenerateOptions {
  /** Restricts extraction to these project-relative posix paths (incremental rebuild). */
  readonly files?: readonly string[];
  /** `false` is check mode: nothing is written or deleted. Default `true`. */
  readonly update?: boolean;
  /** Alias for `update: false`. */
  readonly check?: boolean;
  /**
   * Compile and emit every module into `CodegenResult.files` in memory without writing `.flamme/`
   * to disk, while still updating `options.cache` for fast incremental HMR passes.
   */
  readonly memory?: boolean;
  /**
   * Persisted queries (`research/answers-report.md` Q4): write
   * `<runtimeDir>/persisted.json` and register it in `manifest.json`. In check
   * mode nothing is written and a missing or stale manifest is reported as
   * `FLM1025`, which is what lets CI enforce the committed file. Default `false`:
   * a plain run produces exactly the tree it produced before this option existed.
   */
  readonly persisted?: boolean;
  /**
   * Cancels the run: `generate()` rejects with the signal's reason before it writes or deletes a
   * file. An abort that arrives once writing has started is ignored, so the write finishes.
   */
  readonly signal?: AbortSignal | undefined;
  /** Phase measurements; nothing else reads them. */
  readonly onPhase?: PhaseObserver;
  /**
   * State the previous run of the same project left behind, so this one can skip
   * every file and document the change set cannot affect. Only meaningful with
   * `files`; a cache without a change set still re-reads and re-parses the project.
   */
  readonly cache?: GenerateCache;
  /**
   * An extraction the caller already performed, reused instead of walking the project again.
   *
   * The Vite codegen driver extracts once, plans the route composition from that extraction and
   * hands both back here, so one pass reads and parses the project once. The extraction must have
   * been made with the same config (and, for a change-set run, the same `files`/`previous`) the run
   * would have used; `@flamme-graphql/vite` builds it exactly that way.
   */
  readonly extraction?: ExtractResult;
  /**
   * Synthetic route documents to compile in this run
   * (`research/route-composition-design.md` §4.1).
   *
   * The Vite codegen driver plans them before the compile (it needs the extraction, which it
   * already has) and hands them over here, so they are validated, IR'd, emitted and manifested
   * exactly like discovered documents in one pass. When this is absent, a plugin that implements
   * `routeDocuments` supplies them instead (the CLI path, where `generate()` is the only driver).
   *
   * A multi-client project carries one entry per (record, client) here, each with its `client` set:
   * the run compiles a composed document in its own client's pass, and no other.
   */
  readonly routeDocuments?: readonly RouteDocument[];
  /**
   * The extraction of every client, when the caller already performed it (`spec/spec.md` §4.10).
   *
   * A multi-client run needs the documents before it can plan a composition or check ownership, and
   * the Vite driver extracts every client anyway to plan its routes. Handing the result over keeps
   * the run single-pass per client; without it, `generate()` extracts first and compiles second.
   */
  readonly clientsExtraction?: Readonly<Record<string, ExtractResult>>;
}

/**
 * What one `generate` call may hand to the next.
 *
 * The Vite plugin keeps one of these for the life of a dev server. It is opt-in
 * because a cache is only valid while the caller owns change detection: `files`
 * must name every source that changed since the previous run, and no compiler
 * plugin may mutate an `IrDocument` in place (`plugin.validate` receives one).
 *
 * A run installs its state only once its tree is on disk, so the cache always
 * describes what was written: a run that fails before or during the write leaves
 * the previous state in place, and the next run rebuilds the documents whose
 * modules it never landed.
 */
export interface GenerateCache {
  /** The previous extraction, reused per file. */
  extraction?: ExtractResult;
  /** Fragment name to its raw text in the previous run, for dependency checks. */
  fragmentRaws?: ReadonlyMap<string, string>;
  /** Document name to the IR the previous run built. */
  documents?: ReadonlyMap<string, IrDocument>;
  /** The schema hash the previous run compiled against. */
  schemaHash?: string;
  /** The `@list` registrations of the previous run. */
  lists?: string;
  /**
   * The Rust backend's session state, opaque to TypeScript
   * (`crates/flamme-core/src/session.rs`). It carries the per-file extraction and
   * the IR of every document, so a native run compiles only what changed; the
   * TypeScript fields above are the oracle's own cache and are never mixed with it.
   */
  native?: string;
  /**
   * A multi-client project's session state, one entry per client name
   * (`spec/spec.md` §4.10). One native call compiles one schema, so there is one
   * opaque state per client and the single-client `native` member is unused.
   */
  clients?: Record<string, string>;
  /**
   * A multi-client project's per-client extraction, the mirror of `extraction` for the Vite
   * driver's incremental pass: a watcher change set re-reads the files it names in every client
   * that owns them, and nothing else.
   */
  clientExtractions?: Readonly<Record<string, ExtractResult>>;
  /**
   * Cached per-client native runs from the last landed multi-client write, keyed by client name,
   * so an incremental pass skips unaffected clients without invoking Rust.
   */
  clientRuns?: Record<string, CachedClientRun>;
}

/** One client's cached native run and input fingerprints for incremental skipping. */
export interface CachedClientRun {
  readonly run: RustRun;
  readonly configFingerprint: string;
  readonly composedFingerprint: string;
  readonly schemaFingerprint: string | undefined;
  readonly schemaHash: string | undefined;
  readonly watchedFiles: ReadonlySet<string>;
  readonly expectedDiskFiles: readonly string[];
  readonly includeIr: boolean;
}

/**
 * The state one run would record in the caller's {@link GenerateCache}. The
 * TypeScript pipeline fills the first five members; a native run fills `native`.
 */
interface CacheState {
  readonly extraction?: ExtractResult;
  readonly fragmentRaws?: ReadonlyMap<string, string>;
  readonly documents?: ReadonlyMap<string, IrDocument>;
  readonly schemaHash?: string;
  readonly lists?: string;
  readonly native?: string;
}

/**
 * Installs what a run compiled. It is called only once the tree the state
 * describes is on disk: a run whose write did not land may not claim that its
 * documents are current, or the artifact an unfinished run left behind would
 * never be rebuilt (`emitProject`'s missing-module repair only sees a file that
 * is gone, not one carrying older bytes).
 */
function commitCache(cache: GenerateCache | undefined, state: CacheState | undefined): void {
  if (cache === undefined || state === undefined) {
    return;
  }
  if (state.native !== undefined) {
    cache.native = state.native;
    delete cache.extraction;
    delete cache.documents;
    delete cache.fragmentRaws;
    delete cache.schemaHash;
    delete cache.lists;
    return;
  }
  if (state.extraction !== undefined) {
    cache.extraction = state.extraction;
  }
  if (state.documents !== undefined) {
    cache.documents = state.documents;
  }
  if (state.fragmentRaws !== undefined) {
    cache.fragmentRaws = state.fragmentRaws;
  }
  if (state.schemaHash !== undefined) {
    cache.schemaHash = state.schemaHash;
  }
  if (state.lists !== undefined) {
    cache.lists = state.lists;
  }
  delete cache.native;
}

interface RunResult {
  readonly config: ResolvedConfig;
  readonly extracted: ExtractResult | undefined;
  /**
   * Every document this run describes, after `transformDocument`. It is what the
   * stale sweep must keep in `artifacts/`, and what {@link emitSet} walks.
   */
  readonly documentNames: readonly string[];
  /**
   * `false` when the run never reached a tree (a schema that did not load): nothing
   * is emitted and nothing is deleted.
   */
  readonly emittable: boolean;
  /**
   * The artifacts this run re-serializes: the compiler computes them before the emit
   * bag is filled, because the native response leaves out the documents it re-used
   * whose module is already on disk. `undefined` means "every artifact", which is
   * what a caller with no cache gets.
   */
  readonly emitArtifacts?: ReadonlySet<string> | undefined;
  /** Names of the documents this run built, rather than reused from the cache. */
  readonly compiled: readonly string[];
  /**
   * The **artifact** names this run rebuilt: the names above after every
   * `transformDocument` hook, which is what the emit bag is keyed by. A hook that
   * renames a document would otherwise leave the artifact it renamed out of the
   * incremental re-serialization set.
   */
  readonly compiledArtifacts: ReadonlySet<string>;
  /**
   * What this run would record in the caller's cache, once `emitProject` has put
   * the tree it describes on disk. `undefined` when there is no cache to update
   * or the run never reached the IR stage.
   */
  readonly cacheState: CacheState | undefined;
  readonly diagnostics: readonly Diagnostic[];
  /** The plugin host of this run; `emitProject` fills the bag through it. */
  readonly host: CompilerHost;
}

/**
 * Re-locates the diagnostics of the synthetic composed documents.
 *
 * A composed document has no file on disk, so a diagnostic that points into one sends the reader to
 * a path they cannot open. Two things can be said about such a finding, and this is where the run
 * decides which it is:
 *
 * - the **same** finding already exists for a participant (the composed document spreads the same
 *   fragment, selects the same field), so it is the participant's own warning re-reported once per
 *   composition: it is dropped, which is what keeps a three-record chain from printing the same
 *   sentence three times;
 * - the finding exists **only** in the union (a rule the composer did not model), so it is kept and
 *   moved to the record's own file with the composed document named in the message. Failing loudly
 *   is deliberate: the composed document is real, and a project must not ship one the compiler
 *   rejected.
 */
function relocateComposedDiagnostics(
  diagnostics: readonly Diagnostic[],
  sources: readonly RouteDocument[],
): readonly Diagnostic[] {
  if (sources.length === 0) {
    return diagnostics;
  }
  const byPath = new Map(sources.map((source) => [source.relativePath, source]));
  const kept: Diagnostic[] = [];
  const located = new Set<string>();
  const pending: { readonly diagnostic: Diagnostic; readonly source: RouteDocument }[] = [];
  for (const diagnostic of diagnostics) {
    const source = byPath.get(diagnostic.location.file);
    if (source === undefined) {
      kept.push(diagnostic);
      located.add(`${diagnostic.code}|${diagnostic.message}`);
      continue;
    }
    pending.push({ diagnostic, source });
  }
  for (const { diagnostic, source } of pending) {
    if (located.has(`${diagnostic.code}|${diagnostic.message}`)) {
      continue;
    }
    kept.push({
      ...diagnostic,
      message:
        `${diagnostic.message} (this finding is in the composed document "${source.name}" of the ` +
        `route "${source.record}", which merges ${source.participants.map((name) => `"${name}"`).join(', ')})`,
      location: { file: source.file, line: 1, column: 1, length: 1 },
    });
  }
  return kept;
}

/** Runs `body`, reporting its wall-clock time to `observe` under `phase`. */
async function timed<T>(
  observe: PhaseObserver | undefined,
  phase: string,
  body: () => Promise<T>,
): Promise<T> {
  if (observe === undefined) {
    return body();
  }
  const started = performance.now();
  try {
    return await body();
  } finally {
    observe({ phase, ms: performance.now() - started });
  }
}

/**
 * Runs one native compile, composing the route documents when a plugin plans them.
 *
 * A caller that already supplies `options.routeDocuments` gets a single native call carrying them.
 * Otherwise, when a plugin implements `routeDocuments` (such as `flammeRoutesPlugin` in
 * `flamme generate` or `@flamme-graphql/vite`'s codegen driver), this runs the native compiler
 * twice: the first call compiles the project and returns what it extracted, the plugin host plans
 * the composition from that, and the second call carries the composed documents, the first call's
 * discovered source list, and its cache state. The second call is a change-set run with an empty
 * change set, so it re-uses every file the first call read and extracts only the composed
 * documents, which are a handful of small queries.
 */
async function runNativeComposed(
  config: ResolvedConfig,
  options: GenerateOptions,
  diagnostics: Diagnostic[],
  extra: { readonly includeIr?: boolean } = {},
): Promise<RustRun> {
  const plugins = config.plugins ?? [];
  const composes = plugins.some((plugin) => plugin.routeDocuments !== undefined);
  if (options.routeDocuments !== undefined || !composes) {
    const direct = await runNative(config, options, diagnostics, plugins, extra);
    const sources = options.routeDocuments ?? [];
    if (sources.length > 0) {
      const relocated = relocateComposedDiagnostics(diagnostics, sources);
      diagnostics.splice(0, diagnostics.length, ...relocated);
    }
    return direct;
  }
  const before = diagnostics.length;
  const first = await runNative(config, options, diagnostics, plugins, {
    ...extra,
    saveCache: true,
  });
  if (!first.prepared) {
    return first;
  }
  const afterFirst = diagnostics.length;
  const composed = await first.host.routeDocuments(first.extraction.documents);
  const composedDiagnostics = diagnostics.splice(afterFirst);
  if (composed === undefined || composed.documents.length === 0) {
    diagnostics.push(...composedDiagnostics);
    return first;
  }
  diagnostics.length = before;
  const second = await runNative(config, options, diagnostics, plugins, {
    ...extra,
    routeDocuments: composed.documents,
    previousCache: first.response.cacheState,
    changeSet: [],
    discovered: first.discovered,
  });
  diagnostics.push(...composedDiagnostics);
  const relocated = relocateComposedDiagnostics(diagnostics, composed.documents);
  diagnostics.splice(0, diagnostics.length, ...relocated);
  return afterEarlierPass(first, second);
}

/**
 * The second pass of a two-pass compile, carrying what the first one rebuilt: the second pass
 * continues from the first one's cache, so a document only the first pass rebuilt (or re-emitted,
 * like a fragment whose `$key` changed) is not in the second pass's `compiled` or tree.
 */
function afterEarlierPass(first: RustRun, second: RustRun): RustRun {
  const rebuilt = new Set([...first.response.compiled, ...second.response.compiled]);
  const files = new Map(first.response.files.map((file) => [file.path, file]));
  for (const file of second.response.files) {
    files.set(file.path, file);
  }
  return {
    ...second,
    response: {
      ...second.response,
      files: [...files.values()],
      compiled: second.response.artifacts
        .map((artifact) => artifact.name)
        .filter((name) => rebuilt.has(name)),
    },
  };
}

/**
 * Compiles a resolved config without writing, throwing `CompileError` when an error
 * diagnostic exists (§4.9). A `cache` passed here is read but never advanced: it
 * describes the tree a previous write left.
 */
export async function compileProject(
  config: ResolvedConfig,
  options: GenerateOptions = {},
): Promise<CodegenResult> {
  const unsupported = unsupportedPluginDiagnostic(config);
  if (unsupported !== undefined) {
    throw new CompileError([unsupported]);
  }
  if (config.clients !== undefined) {
    return compileClientsProject(config, options);
  }
  return compileProjectWithRust(config, options);
}

/**
 * The multi-client compile without a write: one pass per client, the artifacts of every client under
 * the client that compiled them, and a throw when any error diagnostic exists (§4.9).
 *
 * `compileProject` is the read-only half of `generate` and stays read-only here: the composition is
 * planned (a plugin may supply it), nothing is written, nothing is deleted and no cache advances.
 */
async function compileClientsProject(
  config: ResolvedConfig,
  options: GenerateOptions,
): Promise<CodegenResult> {
  const diagnostics: Diagnostic[] = [];
  const plugins = config.plugins ?? [];
  const host = createCompilerHostFor(config, plugins, { ...options, check: true }, diagnostics);
  const runs = await runClientPasses(
    config,
    clientConfigsOf(config),
    { ...options, check: true },
    diagnostics,
    plugins,
    host,
  );
  if (runs === undefined) {
    await host.resolveConfig();
    throw new CompileError(diagnostics);
  }
  const artifacts = runs.flatMap((entry) => clientArtifactsOf(entry));
  if (hasErrors(diagnostics)) {
    throw new CompileError(diagnostics);
  }
  return {
    artifacts,
    diagnostics,
    written: [],
    compiled: artifacts.map((artifact) => `${artifact.client}/${artifact.name}`),
    extraction: mergeExtractions(
      runs.map((entry) => entry.run.extraction),
      runs.flatMap((entry) => entry.run.extraction.documents),
    ),
  };
}

/** Every artifact of one client's pass, tagged with the client that compiled it. */
function clientArtifactsOf(entry: ClientCodegenRun): readonly CompiledArtifact[] {
  return entry.run.response.artifacts.map((artifact) => ({
    ...toCompiledArtifact(artifact),
    client: entry.name,
  }));
}

/**
 * The diagnostic for a plugin hook the Rust compiler cannot honour, or `undefined`.
 *
 * There is no fallback compiler: a project whose plugin needs the compiler's own IR
 * in TypeScript fails with `FLM2005` naming the plugin and the hook, rather than
 * compiling a document the hook never saw.
 */
function unsupportedPluginDiagnostic(config: ResolvedConfig): Diagnostic | undefined {
  const unsupported = unsupportedPluginHook(config.plugins ?? []);
  if (unsupported === undefined) {
    return undefined;
  }
  return createDiagnostic({
    code: 'FLM2005',
    severity: 'error',
    message: `${unsupported}, which the Rust compiler cannot run: the IR lives in Rust and is not handed back to a hook that would change it.`,
    hint: 'remove the hook, or report the finding without changing the documents',
    location: { file: 'flamme.config.ts', line: 1, column: 1, length: 1 },
  });
}

/** The native compile without a write, for `compileProject`. */
async function compileProjectWithRust(
  config: ResolvedConfig,
  options: GenerateOptions,
): Promise<CodegenResult> {
  const diagnostics: Diagnostic[] = [];
  const nativeRun = await runNativeComposed(config, options, diagnostics);
  if (!nativeRun.prepared) {
    await nativeRun.host.resolveConfig();
    throw new CompileError(diagnostics);
  }
  const { host } = await prepareNativeTree(nativeRun, config.plugins);
  await host.beforeEmit();
  if (hasErrors(diagnostics)) {
    throw new CompileError(diagnostics);
  }
  return {
    artifacts: nativeRun.response.artifacts.map(toCompiledArtifact),
    diagnostics,
    written: [],
    compiled: nativeRun.response.compiled,
    extraction: nativeRun.extraction,
  };
}

/** One native artifact, as `CodegenResult.artifacts` reports it. */
function toCompiledArtifact(artifact: NativeArtifact): CompiledArtifact {
  return {
    name: artifact.name,
    kind: artifact.kind,
    hash: artifact.hash,
    raw: artifact.raw,
    file: artifact.file,
    source: artifact.source,
    artifactFile: artifact.artifactFile,
    paginated: artifact.paginated,
    lists: artifact.lists,
  };
}

/**
 * Runs the plugin host over the compiler's tree. {@link emitProject} writes the
 * final bag and commits the cache. Check mode and a failed compile write nothing.
 */
async function generateWithRust(
  config: ResolvedConfig,
  options: GenerateOptions,
  diagnostics: Diagnostic[],
): Promise<CodegenResult> {
  const nativeRun = await runNativeComposed(config, options, diagnostics);
  const artifacts = nativeRun.response.artifacts.map(toCompiledArtifact);
  const compiled = nativeRun.response.compiled;
  if (!nativeRun.prepared) {
    await nativeRun.host.resolveConfig();
    return {
      artifacts,
      diagnostics,
      written: [],
      compiled,
      extraction: undefined,
    };
  }
  const documentNames = artifacts.map((artifact) => artifact.name);
  const compiledArtifacts = new Set(compiled);
  const emitArtifacts = await emitSet(
    {
      config,
      documentNames,
      emittable: true,
      compiled,
      compiledArtifacts,
    },
    options.memory === true,
  );
  const { host } = await prepareNativeTree(nativeRun, config.plugins, emitArtifacts);
  const result: RunResult = {
    config,
    extracted: nativeRun.extraction,
    documentNames,
    emittable: !hasErrors(diagnostics),
    emitArtifacts,
    compiled,
    compiledArtifacts,
    cacheState:
      nativeRun.response.cacheState === undefined
        ? undefined
        : { native: nativeRun.response.cacheState },
    diagnostics,
    host,
  };
  const check = options.check === true || options.update === false;
  const memory = options.memory === true;
  if (hasErrors(diagnostics) || check || memory) {
    await host.beforeEmit();
    if (
      !hasErrors(diagnostics) &&
      memory &&
      options.cache !== undefined &&
      result.cacheState?.native !== undefined
    ) {
      options.cache.native = result.cacheState.native;
    }
    const files = snapshotFiles(host.emit);
    return {
      artifacts,
      diagnostics,
      written: [],
      get files() {
        return files();
      },
      compiled,
      extraction: nativeRun.extraction,
    };
  }
  let written: readonly string[];
  try {
    written = await emitProject(result, options);
  } catch (error) {
    if (isCancellation(error, options.signal)) {
      throw error;
    }
    const code = error instanceof EmitError ? error.code : 'FLM2003';
    const files = snapshotFiles(host.emit);
    return {
      artifacts,
      diagnostics: [
        ...diagnostics,
        createDiagnostic({
          code,
          severity: 'error',
          message: errorMessage(error),
          location: { file: 'flamme.config.ts', line: 1, column: 1, length: 1 },
        }),
      ],
      written: [],
      get files() {
        return files();
      },
      compiled,
      extraction: nativeRun.extraction,
    };
  }
  const files = snapshotFiles(host.emit);
  return {
    artifacts,
    diagnostics,
    written,
    get files() {
      return files();
    },
    compiled,
    extraction: nativeRun.extraction,
  };
}

/**
 * Compiles a resolved config and returns the full IR (documents, their
 * selections and the schema index) plus every diagnostic; writes nothing and
 * never throws, so a read-only driver can report the same diagnostics `check`
 * does. This is the seam `flamme explain` and `flamme refs` read.
 *
 * The Rust compiler compiles the project, so `explain`/`refs` and `generate`/`check`
 * cannot contradict each other: they are the same compiler over the same documents.
 *
 * `options` carries what a caller needs beyond the config: `routeDocuments` for a
 * project whose records compose (the composed documents are compiled in the same
 * pass and come back with the rest), `files` for a change set, and a `cache` a
 * previous run left.
 */
export async function compileDocuments(
  config: ResolvedConfig,
  options: GenerateOptions = {},
): Promise<CompiledProject> {
  const unsupported = unsupportedPluginDiagnostic(config);
  if (unsupported !== undefined) {
    return { documents: [], diagnostics: [unsupported], schema: undefined };
  }
  if (config.clients !== undefined) {
    return compileClients(config, options);
  }
  return compileDocumentsWithRust(config, options);
}

/**
 * The read-only inspection: one compile that asks for the IR and the schema surface
 * it was built against. Nothing is written and no plugin hook runs.
 */
async function compileDocumentsWithRust(
  config: ResolvedConfig,
  options: GenerateOptions,
): Promise<CompiledProject> {
  const diagnostics: Diagnostic[] = [];
  const nativeRun = await runNativeComposed(config, { ...options, check: true }, diagnostics, {
    includeIr: true,
  });
  if (!nativeRun.prepared) {
    await nativeRun.host.resolveConfig();
    return { documents: [], diagnostics, schema: undefined };
  }
  const schema: SchemaIndex | undefined = rehydrateSchemaIndex(nativeRun.response);
  return {
    documents: rehydrateIrDocuments(nativeRun.response, nativeRun.extraction),
    diagnostics,
    schema,
  };
}

/**
 * Writes the generated tree atomically, skipping unchanged files and deleting stale artifacts.
 *
 * The tree is the host's emit bag: `beforeEmit` runs first and every plugin contributes its files,
 * then the bag is written in sorted path order and `afterEmit` observes `written`. A schema that
 * failed to load, or an error diagnostic from before `beforeEmit`, writes nothing.
 */
export async function emitProject(
  result: RunResult,
  options: GenerateOptions = {},
): Promise<readonly string[]> {
  const host = result.host;
  if (!result.emittable || hasErrors(result.diagnostics)) {
    return [];
  }
  const artifacts = result.emitArtifacts ?? (await emitSet(result));
  await timed(options.onPhase, 'emit', async () => host.beforeEmit(artifacts));
  if (hasErrors(result.diagnostics)) {
    return [];
  }
  const written = await landTree({
    config: result.config,
    host,
    documentNames: result.documentNames,
    signal: options.signal,
    ...(options.onPhase === undefined ? {} : { onPhase: options.onPhase }),
  });
  commitCache(options.cache, result.cacheState);
  return written;
}

/** What {@link landTree} writes and sweeps. */
export interface LandTreeInput {
  readonly config: ResolvedConfig;
  readonly host: CompilerHost;
  /**
   * Every artifact the stale sweep must keep. A single-schema run names them by document
   * (`Info`); a multi-client run names them by their client-relative path
   * (`shop/artifacts/Info.ts`), which is also what it passes as `artifactDirectories`.
   */
  readonly documentNames: readonly string[];
  /**
   * The `artifacts` directories to sweep, relative to `runtimeDir`. Default `['artifacts']`; a
   * multi-client run adds one per client, and the root `artifacts/` is swept too so a project that
   * switched from one schema to `clients` does not keep the tree the old shape wrote.
   */
  readonly artifactDirectories?: readonly string[];
  readonly onPhase?: PhaseObserver;
  /** Cancels the landing before its first write. */
  readonly signal?: AbortSignal | undefined;
}

/**
 * Writes the host's emit bag atomically, removes tombstoned files and stale
 * artifacts and runs `afterEmit` for both single-schema and multi-client projects.
 */
export async function landTree(input: LandTreeInput): Promise<readonly string[]> {
  const { config, host, documentNames } = input;
  await stopIfCancelled(input.signal);
  const directories = input.artifactDirectories ?? ['artifacts'];
  const options = input.onPhase === undefined ? {} : { onPhase: input.onPhase };
  const written: string[] = [];
  try {
    await timed(options.onPhase, 'write', () =>
      writeOutputs(config.runtimeDir, host.emit, written),
    );
  } catch (error) {
    await Promise.all(written.map((file) => rm(join(config.runtimeDir, file), { force: true })));
    throw error instanceof EmitError ? error : new EmitError(errorMessage(error));
  }
  await removeEmitted(config, host.emit.deleted());
  for (const directory of directories) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- one sweep per artifact directory
    await removeStaleArtifacts(config, staleKeepSet(documentNames, host), directory);
  }
  await host.afterEmit(written);
  return written;
}

/**
 * The `artifacts/` names the stale sweep must keep: every document, plus every path
 * the bag itself carries, so a plugin's own module under `artifacts/` survives.
 */
function staleKeepSet(documentNames: readonly string[], host: CompilerHost): ReadonlySet<string> {
  const keep = new Set<string>();
  for (const name of documentNames) {
    keep.add(name.includes('/') ? baseNameOf(name.slice(name.lastIndexOf('/') + 1)) : name);
  }
  for (const file of host.emit.paths()) {
    if (!file.endsWith('.ts')) {
      continue;
    }
    const base = file.slice(file.lastIndexOf('/') + 1);
    const artifact = base.slice(0, -'.ts'.length);
    if (artifact.length > 0 && !artifact.includes('/')) {
      keep.add(artifact);
    }
  }
  return keep;
}

/** Removes the paths plugins tombstoned with `emit.delete`, relative to `runtimeDir`. */
async function removeEmitted(config: ResolvedConfig, deleted: readonly string[]): Promise<void> {
  for (const file of deleted) {
    try {
      // oxlint-disable-next-line eslint/no-await-in-loop -- a failure names its path
      await rm(join(config.runtimeDir, file), { force: true });
    } catch (error) {
      throw new EmitError(`cannot delete ${file}: ${errorMessage(error)}`);
    }
  }
}

/**
 * The artifacts this run has to serialize: the ones it rebuilt, under their post-transform names,
 * plus any cached document whose module file is missing on disk. A rollback or an `emit.delete` can
 * remove an artifact the incremental cache still considers current, and a later run has to put it
 * back rather than leave a manifest that names a file which is gone. `undefined` means "every
 * artifact", which is what a caller with no cache (the CLI, `flamme check`) gets. The native path
 * computes this set itself, before it fills the emit bag, and passes it as `emitArtifacts`.
 */
/** What {@link emitSet} reads; a {@link RunResult} satisfies it structurally. */
interface EmitSetInput {
  readonly config: ResolvedConfig;
  readonly documentNames: readonly string[];
  readonly emittable: boolean;
  readonly compiled: readonly string[];
  readonly compiledArtifacts: ReadonlySet<string>;
}

async function emitSet(
  input: EmitSetInput,
  skipDiskProbe = false,
): Promise<ReadonlySet<string> | undefined> {
  if (!input.emittable || input.compiled.length === input.documentNames.length) {
    return undefined;
  }
  const emit = new Set(input.compiledArtifacts);
  if (skipDiskProbe) {
    return emit;
  }
  const missing = await Promise.all(
    input.documentNames
      .filter((name) => !emit.has(name))
      .map(async (name): Promise<string | undefined> => {
        const file = join(input.config.runtimeDir, artifactModulePath(name));
        const present = await stat(file).then(
          (entry) => entry.isFile(),
          () => false,
        );
        return present ? undefined : name;
      }),
  );
  for (const name of missing) {
    if (name !== undefined) {
      emit.add(name);
    }
  }
  return emit;
}

/**
 * Deletes artifact files whose document is gone, plus `.tmp` litter. A temporary
 * whose base name is still live is kept only while the process that created it is
 * alive: a crashed run must not leave a permanent `.tmp` beside a live artifact (A24).
 */
async function removeStaleArtifacts(
  config: ResolvedConfig,
  keep: ReadonlySet<string>,
  artifactsDirectory = 'artifacts',
): Promise<void> {
  const directory = join(config.runtimeDir, artifactsDirectory);
  const entries = await readdir(directory).catch(() => [] as string[]);
  const stale = entries.filter((entry) => {
    if (!entry.endsWith('.ts') && !entry.endsWith('.tmp')) {
      return false;
    }
    if (keep.has(baseNameOf(entry))) {
      return entry.endsWith('.tmp') && isAbandoned(entry);
    }
    return true;
  });
  await Promise.all(stale.map((entry) => rm(join(directory, entry), { force: true })));
}

/** The artifact name a file in `artifacts/` belongs to (`Q.ts`, `Q.ts.1-1.tmp` → `Q`). */
function baseNameOf(entry: string): string {
  const match = /^(.*?)\.ts(?:\..*\.tmp)?$/.exec(entry);
  return match?.[1] ?? entry.replace(/\.tmp$/, '');
}

/** True when a temporary belongs to no live process (a crashed run's litter). */
function isAbandoned(entry: string): boolean {
  const pid = /\.ts\.(\d+)-\d+\.tmp$/.exec(entry)?.[1];
  if (pid === undefined) {
    return true;
  }
  const value = Number.parseInt(pid, 10);
  if (value === process.pid) {
    return true;
  }
  try {
    process.kill(value, 0);
    return false;
  } catch {
    return true;
  }
}

/**
 * The one entry point: resolves the config (`projectDir` or a loaded config),
 * compiles, and writes the tree unless `check`/`update: false`.
 */
export async function generate(
  projectDirOrConfig: string | ResolvedConfig | FlammeConfig,
  options: GenerateOptions = {},
): Promise<CodegenResult> {
  const diagnostics: Diagnostic[] = [];
  const config =
    typeof projectDirOrConfig === 'string'
      ? await loadConfig(projectDirOrConfig, { diagnostics })
      : isResolvedConfig(projectDirOrConfig)
        ? projectDirOrConfig
        : resolveConfig(projectDirOrConfig, projectDirOrConfig.projectDir ?? process.cwd());

  const unsupported = unsupportedPluginDiagnostic(config);
  if (unsupported !== undefined) {
    diagnostics.push(unsupported);
    return {
      artifacts: [],
      diagnostics,
      written: [],
      compiled: [],
      extraction: undefined,
    };
  }
  if (config.clients !== undefined) {
    return generateClients(config, options, diagnostics);
  }
  return generateWithRust(config, options, diagnostics);
}

/**
 * One client's compile inside a multi-client run (`spec/spec.md` §4.10).
 *
 * A project with `clients` compiles once per client, because one native call compiles one schema:
 * the schema, the discovery globs and the generated tree are all per client, and the runtime's
 * caches are separate by construction.
 */
interface ClientCodegenRunBase {
  /** The client name (a key of `config.clients`). */
  readonly name: string;
  /** The client's own resolved config: its schema, its globs, `<runtimeDir>/<name>`. */
  readonly config: ResolvedConfig;
  readonly run: RustRun;
  /**
   * The artifacts this client's pass re-serializes. `undefined` is every one. Filled in once the
   * passes are done, because the probe reads the client's own generated directory.
   */
  emitArtifacts: ReadonlySet<string> | undefined;
}

interface ReusedClientCodegenRun extends ClientCodegenRunBase {
  readonly reused: true;
  readonly cached: CachedClientRun;
}

interface FreshClientCodegenRun extends ClientCodegenRunBase {
  readonly reused: false;
  readonly configFingerprint: string;
  readonly composedFingerprint: string;
  readonly schemaFingerprint: string | undefined;
}

type ClientCodegenRun = ReusedClientCodegenRun | FreshClientCodegenRun;

type FirstPassClientRun =
  | {
      readonly config: ResolvedConfig;
      readonly reused: true;
      readonly cached: CachedClientRun;
    }
  | {
      readonly config: ResolvedConfig;
      readonly run: RustRun;
      readonly reused: false;
      readonly diagnostics: readonly Diagnostic[];
      readonly configFingerprint: string;
      readonly schemaFingerprint: string | undefined;
    };

/** Deterministic fingerprint of every config field that affects one client's compile. */
function clientConfigFingerprint(client: ResolvedConfig, persisted: boolean): string {
  return JSON.stringify({
    projectDir: client.projectDir,
    runtimeDir: client.runtimeDir,
    include: client.include,
    exclude: client.exclude,
    scalars: client.scalars,
    types: client.types,
    defaultKeys: client.defaultKeys,
    cacheMode: client.cacheMode,
    defaultCachePolicy: client.defaultCachePolicy,
    defaultPaginateMode: client.defaultPaginateMode,
    defaultListPosition: client.defaultListPosition,
    defaultListTarget: client.defaultListTarget,
    defaultFragmentMasking: client.defaultFragmentMasking,
    inlineLeafFragments: client.inlineLeafFragments,
    logLevel: client.logLevel,
    routing: client.routing,
    clientName: client.clientName,
    schemaPath: client.schemaPath,
    schema: client.schema,
    url: client.url,
    persisted,
  });
}

/** Deterministic fingerprint of one client's composed route documents. */
function composedFingerprintOf(composed: readonly RouteDocument[]): string {
  return JSON.stringify(
    composed.map((document) => [document.name, document.relativePath, document.raw]),
  );
}

/** Local `schemaPath` or file-backed `schema` entry on `client`, or `undefined` for inline/URL schemas. */
function schemaSourceRawOf(client: ResolvedConfig): string | readonly string[] | undefined {
  return (
    client.schemaPath ??
    (typeof client.schema === 'string' &&
    !/^\s*(schema|type|interface|union|enum|input|scalar|directive|extend)\b/mu.test(client.schema)
      ? client.schema
      : undefined)
  );
}

/** Content hash of local schema file(s), or `undefined` when absent or unreadable. */
async function schemaFileFingerprint(client: ResolvedConfig): Promise<string | undefined> {
  const raw = schemaSourceRawOf(client);
  if (raw === undefined) {
    return undefined;
  }
  try {
    const paths = await resolveSchemaFiles(client.projectDir, raw);
    const contents = await Promise.all(paths.map((path) => readFile(path)));
    const hash = createHash('sha256');
    for (let index = 0; index < paths.length; index += 1) {
      hash.update(toPosix(paths[index]!)).update('\0').update(contents[index]!).update('\0');
    }
    return hash.digest('hex');
  } catch {
    return undefined;
  }
}

/** Every project-relative posix path that fed one client's native compile. */
async function watchedFilesOf(run: RustRun, client: ResolvedConfig): Promise<ReadonlySet<string>> {
  const watched = new Set<string>();
  for (const source of run.response.sources) {
    watched.add(toPosix(source.relative));
  }
  for (const entry of run.extraction.imports) {
    if (entry.resolved !== undefined) {
      watched.add(toPosix(relative(client.projectDir, entry.resolved)));
    }
  }
  const raw = schemaSourceRawOf(client);
  if (raw !== undefined) {
    const schemaFiles = await resolveSchemaFiles(client.projectDir, raw).catch(
      () => [] as readonly string[],
    );
    for (const schemaFile of schemaFiles) {
      watched.add(toPosix(relative(client.projectDir, schemaFile)));
    }
  }
  return watched;
}

/** True when any path in `changedFiles` can affect `client`. */
function clientFilesAffected(
  client: ResolvedConfig,
  cached: CachedClientRun,
  changedFiles: readonly string[],
): boolean {
  for (const raw of changedFiles) {
    const file = toPosix(raw);
    if (file === 'flamme.config.ts' || file === 'graphql.config.ts') {
      return true;
    }
    if (matchesAny(client.include, file) && !matchesAny(client.exclude, file)) {
      return true;
    }
    if (cached.watchedFiles.has(file)) {
      return true;
    }
  }
  return false;
}

/** True when every generated file a cached client expects is still present on disk. */
async function expectedFilesExist(files: readonly string[]): Promise<boolean> {
  const checks = await Promise.all(
    files.map((file) =>
      stat(file).then(
        (entry) => entry.isFile(),
        () => false,
      ),
    ),
  );
  return checks.every(Boolean);
}

/** The files that must remain on disk for a cached client run to be safely skipped. */
function expectedDiskFilesOf(client: ResolvedConfig, run: RustRun): readonly string[] {
  const files = new Set<string>();
  for (const file of run.response.files) {
    if (rootOwnedPath(file.path)) {
      continue;
    }
    if (file.path === 'index.ts') {
      files.add(join(client.runtimeDir, 'bindings.ts'));
    }
    files.add(join(client.runtimeDir, file.path));
  }
  for (const artifact of run.response.artifacts) {
    files.add(join(client.runtimeDir, artifact.artifactFile));
  }
  return [...files];
}

/** Constructs a reused client run and replays its cached diagnostics into `diagnostics`. */
function reusedClientRun(
  name: string,
  client: ResolvedConfig,
  cached: CachedClientRun,
  diagnostics: Diagnostic[],
): ReusedClientCodegenRun {
  diagnostics.push(...cached.run.response.diagnostics);
  return {
    name,
    config: client,
    run: {
      ...cached.run,
      response: {
        ...cached.run.response,
        files: [],
        compiled: [],
      },
    },
    emitArtifacts: new Set<string>(),
    reused: true,
    cached,
  };
}

/** Constructs a freshly compiled client run. */
function freshClientRun(
  name: string,
  client: ResolvedConfig,
  run: RustRun,
  configFingerprint: string,
  composedFingerprint: string,
  schemaFingerprint: string | undefined,
): FreshClientCodegenRun {
  return {
    name,
    config: client,
    run,
    emitArtifacts: undefined,
    reused: false,
    configFingerprint,
    composedFingerprint,
    schemaFingerprint,
  };
}

/** Previous native cache state for `name`, dropped when the client's config fingerprint changed. */
function previousNativeCacheOf(
  options: GenerateOptions,
  name: string,
  configFingerprint: string,
): string | undefined {
  return options.cache?.clientRuns?.[name]?.configFingerprint === configFingerprint
    ? options.cache?.clients?.[name]
    : undefined;
}

/** Drops one client's cached run once it is invalidated so a failed compile cannot be reused later. */
function invalidateClientCache(options: GenerateOptions, name: string): void {
  if (
    options.cache?.clientRuns !== undefined &&
    options.check !== true &&
    options.update !== false
  ) {
    delete options.cache.clientRuns[name];
  }
}

/** Flushes Pass 1 per-client diagnostics into `diagnostics` when two-pass compilation exits early. */
function flushFirstPassDiagnostics(
  first: readonly FirstPassClientRun[],
  diagnostics: Diagnostic[],
): void {
  for (const entry of first) {
    if (!entry.reused) {
      diagnostics.push(...entry.diagnostics);
    }
  }
}

/** Returns the cached client run when `client` is provably unaffected by this incremental pass. */
async function reusableClientRun(
  name: string,
  client: ResolvedConfig,
  options: GenerateOptions,
  plugins: readonly CompilerPlugin[],
  extra: { readonly includeIr?: boolean },
  configFingerprint: string,
  schemaFingerprint: string | undefined,
  composedFingerprint: string | undefined,
): Promise<CachedClientRun | undefined> {
  if (options.files === undefined || options.persisted === true || client.url !== undefined) {
    return undefined;
  }
  const cached = options.cache?.clientRuns?.[name];
  if (cached === undefined || !cached.run.prepared) {
    return undefined;
  }
  const wantsIr = extra.includeIr === true || needsIr(plugins);
  if (wantsIr && !cached.includeIr) {
    return undefined;
  }
  if (cached.configFingerprint !== configFingerprint) {
    return undefined;
  }
  if (cached.schemaFingerprint !== schemaFingerprint) {
    return undefined;
  }
  if (composedFingerprint !== undefined && cached.composedFingerprint !== composedFingerprint) {
    return undefined;
  }
  if (clientFilesAffected(client, cached, options.files)) {
    return undefined;
  }
  if (!(await expectedFilesExist(cached.expectedDiskFiles))) {
    return undefined;
  }
  return cached;
}

/** One client's compiled IR, for the read-only inspectors (`flamme explain`, `flamme refs`). */
export interface CompiledClientProject {
  readonly name: string;
  /** `undefined` when that client's schema could not be loaded. */
  readonly schema: SchemaIndex | undefined;
  readonly documents: readonly IrDocument[];
}

/** A multi-client result that never reached a tree: nothing written, nothing deleted. */
function noClientTree(diagnostics: Diagnostic[], extraction?: ExtractResult): CodegenResult {
  return { artifacts: [], diagnostics, written: [], compiled: [], extraction };
}

/** One client's config, in declaration order. */
function clientConfigsOf(config: ResolvedConfig): readonly ResolvedConfig[] {
  return clientsOf(config).map((client) => clientConfig(config, client.name));
}

/** User-authored documents of an extraction, excluding synthetic composed route documents. */
function userDocumentsOf(extraction: ExtractResult): readonly RawDocument[] {
  return extraction.documents.filter((document) => document.surface !== 'composed');
}

/**
 * The ownership check of a multi-client run (`FLM2006`/`FLM2007`).
 *
 * A document belongs to exactly one client: the one whose `include` globs match it. The check runs
 * before a single artifact is emitted, because a document whose client is ambiguous is a document
 * validated against a schema it may not belong to.
 */
async function clientOwnershipOf(
  config: ResolvedConfig,
  extractions: readonly ExtractResult[],
): Promise<readonly Diagnostic[]> {
  const documents = extractions.flatMap((extraction) =>
    userDocumentsOf(extraction).map((document) => document.relativePath),
  );
  const candidates = await documentCandidatesOf(config, documents);
  return clientOwnershipDiagnostics(config, candidates);
}

/**
 * Compiles every client and returns one run per client, or `undefined` when the run has no tree to
 * describe (a schema that could not be read, or an ownership error).
 *
 * Two shapes, mirroring the single-schema `runNativeComposed`:
 *
 * - a caller that passes pre-extracted per-client documents (`options.clientsExtraction`) plans
 *   from them and runs one native pass per client;
 * - a caller that relies on native extraction (`flamme generate` and `@flamme-graphql/vite`) gets
 *   the two-phase shape: one pass per client to extract, the composition planned **once** over the
 *   union, and a second pass per client carrying its own composed documents. Planning once is what
 *   makes a navigation touching two clients one composed request **per client**, in parallel.
 */
async function runClientPasses(
  config: ResolvedConfig,
  configs: readonly ResolvedConfig[],
  options: GenerateOptions,
  diagnostics: Diagnostic[],
  plugins: readonly CompilerPlugin[],
  host: CompilerHost,
  extra: { readonly includeIr?: boolean } = {},
): Promise<readonly ClientCodegenRun[] | undefined> {
  const provided = options.routeDocuments;
  const composes = plugins.some((plugin) => plugin.routeDocuments !== undefined);
  const extracted = options.clientsExtraction;

  if (extracted !== undefined) {
    const documentsOf = (name: string): readonly RawDocument[] => extracted[name]?.documents ?? [];
    let composed = provided;
    if (composed === undefined && composes) {
      const planned = await host.routeDocuments(
        Object.values(extracted).flatMap((extraction) => extraction.documents),
        configs.map((client) => ({
          name: client.clientName ?? '',
          documents: documentsOf(client.clientName ?? ''),
        })),
      );
      composed = planned?.documents ?? [];
    }
    const runs = await runClientPassesFor(
      configs,
      options,
      diagnostics,
      plugins,
      extra,
      composed ?? [],
    );
    diagnostics.push(...(await clientOwnershipOf(config, Object.values(extracted))));
    return hasErrors(diagnostics) ? undefined : runs;
  }

  if (provided !== undefined || !composes) {
    const runs = await runClientPassesFor(
      configs,
      options,
      diagnostics,
      plugins,
      extra,
      provided ?? [],
    );
    diagnostics.push(
      ...(await clientOwnershipOf(
        config,
        runs.map((entry) => entry.run.extraction),
      )),
    );
    return hasErrors(diagnostics) ? undefined : runs;
  }

  const first: FirstPassClientRun[] = [];
  const persisted = options.persisted === true;
  for (const client of configs) {
    const name = client.clientName ?? '';
    const configFingerprint = clientConfigFingerprint(client, persisted);
    // oxlint-disable-next-line eslint/no-await-in-loop -- one schema check per client
    const schemaFingerprint = await schemaFileFingerprint(client);
    // oxlint-disable-next-line eslint/no-await-in-loop -- one reuse check per client
    const cached = await reusableClientRun(
      name,
      client,
      options,
      plugins,
      extra,
      configFingerprint,
      schemaFingerprint,
      undefined,
    );
    if (cached !== undefined) {
      first.push({
        config: client,
        reused: true,
        cached,
      });
      continue;
    }
    const previousCache = previousNativeCacheOf(options, name, configFingerprint);
    invalidateClientCache(options, name);
    const clientDiagnostics: Diagnostic[] = [];
    // oxlint-disable-next-line eslint/no-await-in-loop -- one native compile per client
    const run = await runNative(client, options, clientDiagnostics, plugins, {
      ...extra,
      previousCache,
      saveCache: true,
    });
    first.push({
      config: client,
      run,
      reused: false,
      diagnostics: clientDiagnostics,
      configFingerprint,
      schemaFingerprint,
    });
  }
  if (
    first.some((entry) => !entry.reused && (!entry.run.prepared || hasErrors(entry.diagnostics)))
  ) {
    flushFirstPassDiagnostics(first, diagnostics);
    return undefined;
  }
  diagnostics.push(
    ...(await clientOwnershipOf(
      config,
      first.map((entry) => (entry.reused ? entry.cached.run : entry.run).extraction),
    )),
  );
  if (hasErrors(diagnostics)) {
    flushFirstPassDiagnostics(first, diagnostics);
    return undefined;
  }
  const union = first.flatMap((entry) =>
    userDocumentsOf((entry.reused ? entry.cached.run : entry.run).extraction),
  );
  const planned = await host.routeDocuments(
    union,
    first.map((entry) => ({
      name: entry.config.clientName ?? '',
      documents: userDocumentsOf((entry.reused ? entry.cached.run : entry.run).extraction),
    })),
  );
  const composed = planned?.documents ?? [];
  const runs: ClientCodegenRun[] = [];
  for (const entry of first) {
    const name = entry.config.clientName ?? '';
    const clientComposed = composed.filter((document) => document.client === name);
    const composedFingerprint = composedFingerprintOf(clientComposed);
    if (entry.reused && entry.cached.composedFingerprint === composedFingerprint) {
      runs.push(reusedClientRun(name, entry.config, entry.cached, diagnostics));
      continue;
    }
    if (!entry.reused && clientComposed.length === 0) {
      diagnostics.push(...entry.diagnostics);
      runs.push(
        freshClientRun(
          name,
          entry.config,
          entry.run,
          entry.configFingerprint,
          composedFingerprint,
          entry.schemaFingerprint,
        ),
      );
      continue;
    }
    const baseRun = entry.reused ? entry.cached.run : entry.run;
    const previousCache = baseRun.response.cacheState ?? options.cache?.clients?.[name];
    invalidateClientCache(options, name);
    // oxlint-disable-next-line eslint/no-await-in-loop -- one native compile per client
    const run = await runNative(entry.config, options, diagnostics, plugins, {
      ...extra,
      routeDocuments: clientComposed,
      previousCache,
      changeSet: [],
      discovered: baseRun.discovered,
    });
    const configFingerprint = entry.reused
      ? entry.cached.configFingerprint
      : entry.configFingerprint;
    const schemaFingerprint = entry.reused
      ? entry.cached.schemaFingerprint
      : entry.schemaFingerprint;
    runs.push(
      freshClientRun(
        name,
        entry.config,
        entry.reused ? run : afterEarlierPass(entry.run, run),
        configFingerprint,
        composedFingerprint,
        schemaFingerprint,
      ),
    );
  }
  return runs;
}

/** One native pass per client, skipping clients unaffected by an incremental change set. */
async function runClientPassesFor(
  configs: readonly ResolvedConfig[],
  options: GenerateOptions,
  diagnostics: Diagnostic[],
  plugins: readonly CompilerPlugin[],
  extra: { readonly includeIr?: boolean },
  composed: readonly RouteDocument[],
): Promise<readonly ClientCodegenRun[]> {
  const runs: ClientCodegenRun[] = [];
  const persisted = options.persisted === true;
  for (const client of configs) {
    const name = client.clientName ?? '';
    const clientComposed = composed.filter((document) => document.client === name);
    const configFingerprint = clientConfigFingerprint(client, persisted);
    const composedFingerprint = composedFingerprintOf(clientComposed);
    // oxlint-disable-next-line eslint/no-await-in-loop -- one schema check per client
    const schemaFingerprint = await schemaFileFingerprint(client);
    // oxlint-disable-next-line eslint/no-await-in-loop -- one reuse check per client
    const cached = await reusableClientRun(
      name,
      client,
      options,
      plugins,
      extra,
      configFingerprint,
      schemaFingerprint,
      composedFingerprint,
    );
    if (cached !== undefined) {
      runs.push(reusedClientRun(name, client, cached, diagnostics));
      continue;
    }
    const previousCache = previousNativeCacheOf(options, name, configFingerprint);
    invalidateClientCache(options, name);
    // oxlint-disable-next-line eslint/no-await-in-loop -- one native compile per client
    const run = await runNative(client, options, diagnostics, plugins, {
      ...extra,
      previousCache,
      routeDocuments: clientComposed,
    });
    runs.push(
      freshClientRun(name, client, run, configFingerprint, composedFingerprint, schemaFingerprint),
    );
  }
  return runs;
}

/** True when a standalone document file is a colocated routing document (`+page.*`, `+layout.*`, or Nuxt `*.page.*`/`*.layout.*`). */
function isRoutingDocumentPath(
  docPath: string,
  filename: string,
  config: ResolvedConfig,
  exemptFiles: readonly string[],
  extensions: readonly string[],
): boolean {
  for (const name of exemptFiles) {
    if (filename === name) {
      return true;
    }
    const dot = name.lastIndexOf('.');
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    if (filename.startsWith(`${stem}.`) && filename.endsWith(ext)) {
      const end = ext.length > 0 ? filename.length - ext.length : filename.length;
      const handle = filename.slice(stem.length + 1, end);
      if (handle.length > 0 && /^[\w]+$/u.test(handle)) {
        return true;
      }
    }
  }
  if (config.routing?.convention === 'nuxt') {
    const lower = filename.toLowerCase();
    const pagesPrefix = routingPagesPrefix(config);
    const layoutsPrefix = routingLayoutsPrefix(config);
    if (docPath.startsWith(pagesPrefix)) {
      return extensions.some(
        (ext) => lower.endsWith(`.page${ext}`) && lower.length > `.page${ext}`.length,
      );
    }
    if (layoutsPrefix !== undefined && docPath.startsWith(layoutsPrefix)) {
      return extensions.some(
        (ext) => lower.endsWith(`.layout${ext}`) && lower.length > `.layout${ext}`.length,
      );
    }
  }
  return false;
}

const FRAGMENT_REGISTRY_ENTRY_RE =
  /^\treadonly "[^":]+:([^"]+)": \{\n\t\treadonly owner: "([^"]+)";\n([\s\S]*?)\n\t\};$/gmu;

function readClientFragmentRegistries(
  clientName: string,
  ambientContents: string,
): readonly ClientFragmentRegistryDeclaration[] {
  const entries: ClientFragmentRegistryDeclaration[] = [];
  for (const match of ambientContents.matchAll(FRAGMENT_REGISTRY_ENTRY_RE)) {
    const name = match[1];
    const owner = match[2];
    const body = match[3] ?? '';
    if (name === undefined || owner === undefined) {
      continue;
    }
    entries.push({
      client: clientName,
      name,
      owner,
      modulePath: `./${clientName}/artifacts/${name}`,
      inlineData: body.includes('readonly inlined:'),
    });
  }
  return entries;
}

/**
 * Fills one host's emit bag with every client's tree, prefixed by the client name, and collects what
 * the root synthesizer needs: the documents of the aggregate manifest and the `.gql` declarations of
 * the merged `ambient.d.ts`.
 *
 * A client's own `tsconfig.json` is skipped: it sits one level too deep for its `../src/**`
 * includes, and the root synthesizer writes the one program that covers every client.
 */
function fillClientTree(
  host: CompilerHost,
  runs: readonly ClientCodegenRun[],
): {
  readonly documents: readonly AggregateManifestDocument[];
  readonly ambient: readonly ClientAmbientDeclaration[];
  readonly fragmentRegistries: readonly ClientFragmentRegistryDeclaration[];
} {
  const documents: AggregateManifestDocument[] = [];
  const ambient: ClientAmbientDeclaration[] = [];
  const fragmentRegistries: ClientFragmentRegistryDeclaration[] = [];
  for (const entry of runs) {
    let clientAmbient = '';
    for (const file of entry.run.response.files) {
      if (file.path === 'ambient.d.ts') {
        clientAmbient = file.contents;
      }
      if (rootOwnedPath(file.path)) {
        continue;
      }
      const artifact = artifactNameOf(file.path);
      if (
        artifact !== undefined &&
        entry.emitArtifacts !== undefined &&
        !entry.emitArtifacts.has(artifact)
      ) {
        continue;
      }
      setOutput(host.emit, `${entry.name}/${file.path}`, fileOutput(file));
    }
    fragmentRegistries.push(...readClientFragmentRegistries(entry.name, clientAmbient));
    const importedFiles = new Set(
      entry.run.extraction.imports
        .map((gqlImport) => gqlImport.resolved)
        .filter((resolved): resolved is string => resolved !== undefined),
    );
    const extensions = documentExtensionsOf(entry.config.routing);
    const exemptFiles = [
      ...documentFileNames(entry.config.routing, 'page'),
      ...documentFileNames(entry.config.routing, 'layout'),
    ];
    for (const document of entry.run.extraction.documents) {
      if (document.surface !== 'file') {
        continue;
      }
      const filename = document.relativePath.split('/').at(-1) ?? document.relativePath;
      if (
        isRoutingDocumentPath(
          document.relativePath,
          filename,
          entry.config,
          exemptFiles,
          extensions,
        )
      ) {
        continue;
      }
      const artifactFile = entry.run.response.files.find(
        (file) => file.path === `artifacts/${document.name}.ts`,
      );
      const hasInput =
        document.kind !== 'fragment' ||
        artifactFile?.contents.includes(`export type ${document.name}$input =`) === true;
      ambient.push({
        client: entry.name,
        name: document.name,
        kind: document.kind,
        hasInput,
        filename: document.relativePath,
        modulePath: `./${entry.name}/artifacts/${document.name}`,
        imported: importedFiles.has(document.file),
      });
    }
    const barrel = host.emit.get(`${entry.name}/index.ts`);
    if (barrel !== undefined) {
      host.emit.set(`${entry.name}/index.ts`, `${barrel}\nexport * from './bindings'\n`);
      host.emit.set(`${entry.name}/bindings.ts`, emitClientBindings(entry.name));
    }
    for (const artifact of entry.run.response.artifacts) {
      documents.push({
        client: entry.name,
        name: artifact.name,
        kind: artifact.kind,
        hash: artifact.hash,
        file: `${entry.name}/${artifact.artifactFile}`,
        sources: [artifact.source],
      });
    }
  }
  return { documents, ambient, fragmentRegistries };
}

/** The union of every client's extraction, in client order. */
function mergeExtractions(
  extractions: readonly ExtractResult[],
  documents: readonly ExtractResult['documents'][number][],
): ExtractResult {
  return {
    documents,
    diagnostics: extractions.flatMap((extraction) => extraction.diagnostics),
    imports: extractions.flatMap((extraction) => extraction.imports),
    importedNames: [...new Set(extractions.flatMap((extraction) => extraction.importedNames))],
    files: extractions.flatMap((extraction) => extraction.files),
    byFile: new Map(),
  };
}

/**
 * The schema hash of every client, read back from the per-client manifest the pass emitted.
 *
 * The hash is the Rust schema index's own (`sha256` of the SDL plus the directives the compiler
 * merges in), and reading it back is what keeps this file from recomputing a hash it cannot.
 */
function schemaHashesOf(
  host: CompilerHost,
  runs: readonly ClientCodegenRun[],
): Record<string, string> {
  const hashes: Record<string, string> = {};
  for (const entry of runs) {
    const manifest = host.emit.get(`${entry.name}/manifest.json`);
    if (manifest === undefined) {
      if (entry.reused && entry.cached.schemaHash !== undefined) {
        hashes[entry.name] = entry.cached.schemaHash;
      }
      continue;
    }
    try {
      const parsed: unknown = JSON.parse(manifest);
      const hash = Reflect.get(Object(parsed), 'schemaHash');
      if (typeof hash === 'string') {
        hashes[entry.name] = hash;
      }
    } catch {}
  }
  return hashes;
}

/** The plugin host of one multi-client run: the app-level config and the app-level emit bag. */
function createCompilerHostFor(
  config: ResolvedConfig,
  plugins: readonly CompilerPlugin[],
  options: GenerateOptions,
  diagnostics: Diagnostic[],
): CompilerHost {
  return createCompilerHost(config, {
    plugins,
    defaults: [],
    run: {
      check: options.check === true || options.update === false,
      persisted: options.persisted === true,
      ...(options.files === undefined ? {} : { files: options.files }),
    },
    diagnostics,
  });
}

/**
 * Compiles and lands a multi-client tree: one native pass per client, the root files only a
 * multi-client project has, one plugin pass over the merged bag, and one atomic write.
 */
async function generateClients(
  config: ResolvedConfig,
  options: GenerateOptions,
  diagnostics: Diagnostic[],
): Promise<CodegenResult> {
  const plugins = config.plugins ?? [];
  const check = options.check === true || options.update === false;
  const host = createCompilerHostFor(config, plugins, options, diagnostics);
  const configs = clientConfigsOf(config);
  const runs = await runClientPasses(config, configs, options, diagnostics, plugins, host);
  if (runs === undefined) {
    await host.resolveConfig();
    return noClientTree(diagnostics, undefined);
  }
  const artifacts = runs.flatMap((entry) => clientArtifactsOf(entry));
  const documents = runs.flatMap((entry) => entry.run.extraction.documents);
  const extraction = mergeExtractions(
    runs.map((entry) => entry.run.extraction),
    documents,
  );
  const compiled: string[] = [];
  const cacheState: Record<string, string> = {};
  for (const entry of runs) {
    if (entry.reused) {
      const state = entry.run.response.cacheState;
      if (state !== undefined) {
        cacheState[entry.name] = state;
      }
      continue;
    }
    const clientArtifacts = entry.run.response.artifacts;
    const clientCompiled = entry.run.response.compiled;
    // oxlint-disable-next-line eslint/no-await-in-loop -- one probe per client
    const emitted = await emitSet(
      {
        config: entry.config,
        documentNames: clientArtifacts.map((artifact) => artifact.name),
        emittable: true,
        compiled: clientCompiled,
        compiledArtifacts: new Set(clientCompiled),
      },
      options.memory === true,
    );
    entry.emitArtifacts = emitted;
    clientArtifacts
      .filter((artifact) => emitted === undefined || emitted.has(artifact.name))
      .forEach((artifact) => compiled.push(`${entry.name}/${artifact.artifactFile}`));
    const state = entry.run.response.cacheState;
    if (state !== undefined) {
      cacheState[entry.name] = state;
    }
  }
  const { documents: manifestDocuments, ambient, fragmentRegistries } = fillClientTree(host, runs);
  await host.resolveConfig();
  await host.beforeExtract();
  await host.afterExtract(documents);
  if (needsIr(plugins)) {
    for (const entry of runs) {
      const ir = rehydrateIrDocuments(entry.run.response, entry.run.extraction);
      for (const document of ir) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- document order is the run's order
        await host.transformDocument({ ...document, client: entry.name });
      }
    }
  }
  const merged = mergeAmbient(ambient, fragmentRegistries);
  diagnostics.push(...merged.diagnostics);
  host.emit.set('clients.ts', emitClientsModule(config));
  host.emit.set('index.ts', emitRootIndex());
  host.emit.set('vue.ts', emitRootVueEntry());
  host.emit.set('tsconfig.json', emitRootTsconfig(config));
  host.emit.set('ambient.d.ts', merged.contents);
  const schemaHashes = schemaHashesOf(host, runs);
  host.emit.set('manifest.json', emitAggregateManifest(config, schemaHashes, manifestDocuments));
  const documentNames = runs.flatMap((entry) =>
    entry.run.response.artifacts.map((artifact) => `${entry.name}/${artifact.artifactFile}`),
  );
  const memory = options.memory === true;
  await host.beforeEmit(new Set(compiled));
  if (hasErrors(diagnostics) || check || memory) {
    if (
      !hasErrors(diagnostics) &&
      memory &&
      options.cache !== undefined &&
      Object.keys(cacheState).length > 0
    ) {
      options.cache.clients = cacheState;
    }
    const files = snapshotFiles(host.emit);
    return {
      artifacts,
      diagnostics,
      written: [],
      get files() {
        return files();
      },
      compiled,
      extraction,
    };
  }
  try {
    const written = await landTree({
      config,
      host,
      documentNames,
      artifactDirectories: ['artifacts', ...runs.map((entry) => `${entry.name}/artifacts`)],
      signal: options.signal,
      ...(options.onPhase === undefined ? {} : { onPhase: options.onPhase }),
    });
    if (options.cache !== undefined && Object.keys(cacheState).length > 0) {
      const includeIr = needsIr(plugins);
      const resolvedEntries = await Promise.all(
        runs.map(async (entry): Promise<readonly [string, CachedClientRun]> => {
          if (entry.reused) {
            return [entry.name, entry.cached];
          }
          return [
            entry.name,
            {
              run: entry.run,
              configFingerprint: entry.configFingerprint,
              composedFingerprint: entry.composedFingerprint,
              schemaFingerprint: entry.schemaFingerprint,
              schemaHash: schemaHashes[entry.name],
              watchedFiles: await watchedFilesOf(entry.run, entry.config),
              expectedDiskFiles: expectedDiskFilesOf(entry.config, entry.run),
              includeIr,
            },
          ];
        }),
      );
      const nextRuns: Record<string, CachedClientRun> = Object.fromEntries(resolvedEntries);
      options.cache.clients = cacheState;
      options.cache.clientRuns = nextRuns;
      delete options.cache.native;
      delete options.cache.extraction;
      delete options.cache.documents;
      delete options.cache.fragmentRaws;
      delete options.cache.schemaHash;
      delete options.cache.lists;
    }
    const files = snapshotFiles(host.emit);
    return {
      artifacts,
      diagnostics,
      written,
      get files() {
        return files();
      },
      compiled,
      extraction,
    };
  } catch (error) {
    if (isCancellation(error, options.signal)) {
      throw error;
    }
    const code = error instanceof EmitError ? error.code : 'FLM2003';
    return {
      artifacts,
      diagnostics: [
        ...diagnostics,
        createDiagnostic({
          code,
          severity: 'error',
          message: errorMessage(error),
          location: { file: 'flamme.config.ts', line: 1, column: 1, length: 1 },
        }),
      ],
      written: [],
      compiled,
      extraction,
    };
  }
}

/** The read-only multi-client inspection `flamme explain` and `flamme refs` read. */
async function compileClients(
  config: ResolvedConfig,
  options: GenerateOptions,
): Promise<CompiledProject> {
  const plugins = config.plugins ?? [];
  const diagnostics: Diagnostic[] = [];
  const host = createCompilerHostFor(config, plugins, { ...options, check: true }, diagnostics);
  const configs = clientConfigsOf(config);
  const runs = await runClientPasses(
    config,
    configs,
    { ...options, check: true },
    diagnostics,
    plugins,
    host,
    { includeIr: true },
  );
  if (runs === undefined) {
    await host.resolveConfig();
    return { documents: [], diagnostics, schema: undefined };
  }
  const documents: IrDocument[] = [];
  const clients: CompiledClientProject[] = [];
  for (const entry of runs) {
    const clientDocuments: IrDocument[] = [];
    for (const document of rehydrateIrDocuments(entry.run.response, entry.run.extraction)) {
      clientDocuments.push({ ...document, client: entry.name });
    }
    documents.push(...clientDocuments);
    clients.push({
      name: entry.name,
      schema: rehydrateSchemaIndex(entry.run.response),
      documents: clientDocuments,
    });
  }
  return {
    documents,
    diagnostics,
    schema: clients.length === 1 ? clients[0]?.schema : undefined,
    clients,
  };
}

/** True when a config object has already been through `resolveConfig`. */
function isResolvedConfig(value: FlammeConfig | ResolvedConfig): value is ResolvedConfig {
  return (
    'projectDir' in value &&
    typeof value.projectDir === 'string' &&
    'include' in value &&
    Array.isArray(value.include) &&
    'plugins' in value &&
    Array.isArray(value.plugins)
  );
}

/** Formats a project-relative path for diagnostics; kept here for the CLI slice. */
export function relativePath(config: ResolvedConfig, absolute: string): string {
  return toPosix(relative(config.projectDir, absolute));
}

export { CompileError, EmitError };

/**
 * Every hook body of the two plugins (`spec/spec.md` §10.1-§10.4), written as
 * plain functions over {@link PluginState} so they can be driven from tests with
 * a fake context and no Vite server. `plugin.ts` only wires them up.
 */

import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

import {
  CompileError,
  emitTsconfig,
  formatDiagnostic,
  scanCode,
  toPosix,
  type Diagnostic,
  type ResolvedConfig,
  type SfcAnalysis,
} from '@flamme/core';
import type { UserConfig } from 'vite';

import { injectAliases } from './aliases.js';
import { formatCompileError, planRoutesFor, runCodegen, type CodegenRun } from './codegen.js';
import type {
  DevServerLike,
  ErrorContextLike,
  HotUpdateLike,
  HotUpdateReturn,
  RawSourceMapLike,
  ResolvedConfigLike,
  TransformContextLike,
  TransformOutput,
  UserConfigLike,
} from './context.js';
import { VizeSeamError } from './errors.js';
import { createHmrRunner, type ChangedArtifact } from './hmr.js';
import { CODEGEN_PLUGIN_NAME } from './names.js';
import { artifactSpecifier, documentNameOf, indexFromManifest } from './indexes.js';
import {
  defaultRuntimeDir,
  fallbackConfig,
  loadProjectConfig,
  missingConfigError,
  warnOnPluginOrder,
} from './options.js';
import { rewriteFile, blockRequestFor } from './rewrite.js';
import { ROUTES_SHIM_FILE, writeRoutes } from './routes.js';
import { selectAnalyzer } from './analyzer.js';
import { createPluginState, includeGlobs, type BlockNames, type PluginState } from './state.js';
import {
  MANIFEST_RESOLVED_ID,
  MANIFEST_VIRTUAL_ID,
  ROUTES_RESOLVED_ID,
  ROUTES_VIRTUAL_ID,
  blockVirtualId,
  parseBlockRequest,
  parseBlockVirtualId,
  splitId,
  vizeCompiledFile,
} from './virtual.js';

export { createPluginState };


/** The env escape hatch that skips codegen (`spec/spec.md` §10.2 `buildStart`). */
export const SKIP_GENERATE_ENV = 'FLAMME_SKIP_GENERATE';

/** `true` when `FLAMME_SKIP_GENERATE` is set to a truthy value. */
export function skipGenerateEnv(): boolean {
  const value = process.env[SKIP_GENERATE_ENV];
  return value === '1' || value === 'true';
}

/** Reads `server.watch.ignored` without depending on Vite's matcher type. */
function userIgnored(userConfig: UserConfigLike): string[] {
  const server: unknown = userConfig.server;
  const watch = typeof server === 'object' && server !== null ? Reflect.get(server, 'watch') : undefined;
  const ignored =
    typeof watch === 'object' && watch !== null ? Reflect.get(watch, 'ignored') : undefined;
  if (typeof ignored === 'string') {
    return [ignored];
  }
  if (Array.isArray(ignored)) {
    return ignored.filter((entry): entry is string => typeof entry === 'string');
  }
  return [];
}

/** The ignore globs Vite's watcher gets, merged with the user's. */
function ignoredGlobs(userConfig: UserConfigLike): string[] {
  return [...new Set(['**/.flamme/**', '**/*.flamme_tmp', ...userIgnored(userConfig)])];
}

/** Writes `.flamme/tsconfig.json` when it is absent or stale (§10.2 `config`). */
async function writeTsconfig(runtimeDir: string): Promise<boolean> {
  const content = emitTsconfig();
  const target = join(runtimeDir, 'tsconfig.json');
  const existing = await readFile(target, 'utf8').catch(() => undefined);
  if (existing === content) {
    return false;
  }
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, content, 'utf8');
  return true;
}

/** The `config` hook: aliases, watcher ignores and the generated tsconfig. */
export async function runConfig(state: PluginState, userConfig: UserConfigLike): Promise<UserConfig> {
  state.root = resolve(userConfig.root ?? process.cwd());
  try {
    state.config = await loadProjectConfig(state.root, state.options);
    state.configError = undefined;
  } catch (error) {
    state.configError = error;
    state.config = fallbackConfig(state.root, state.options);
  }
  const runtimeDir = state.config.runtimeDir;
  await writeTsconfig(runtimeDir);
  return {
    resolve: { alias: injectAliases(userConfig, runtimeDir) },
    server: { watch: { ignored: ignoredGlobs(userConfig) } },
  };
}

/** Resolves the config for on-disk paths, applying the `skipCodegen` tolerance. */
async function resolveConfigForRoot(state: PluginState, root: string): Promise<void> {
  state.root = resolve(root);
  try {
    state.config = await loadProjectConfig(state.root, state.options);
    state.configError = undefined;
  } catch (error) {
    state.configError = error;
    if (!state.options.skipCodegen) {
      throw missingConfigError(state.root, error);
    }
    state.config = fallbackConfig(state.root, state.options);
  }
}

/** The `configResolved` hook: config load, analyzer choice, ordering warning. */
export async function runConfigResolved(
  state: PluginState,
  config: ResolvedConfigLike,
): Promise<void> {
  state.command = config.command;
  state.hasVizePlugin = config.plugins.some(
    (plugin) => plugin.name === 'vize' || plugin.name.startsWith('vize:'),
  );
  if (state.config === undefined || state.configError !== undefined || resolve(config.root) !== state.root) {
    await resolveConfigForRoot(state, config.root);
  }
  warnOnPluginOrder(config.plugins, (message) => config.logger.warn(`flamme: ${message}`));
  const choice = await selectAnalyzer({
    ...(state.options.sfc === undefined ? {} : { sfc: state.options.sfc }),
    hasVizePlugin: state.hasVizePlugin,
  });
  state.analyzer = choice.analyzer;
  state.vizeVersion = choice.vizeVersion;
  state.analyzerReason = choice.reason;
  config.logger.info(`flamme: SFC analyzer: ${choice.analyzer.name} (${choice.reason})`);
  await ensureRoutes(state);
}

/**
 * Writes `$flamme/routes` before anything can import it.
 *
 * `configResolved` is the earliest hook that runs for every consumer (a dev server, a build, a test
 * runner) and the alias injected by `config` resolves to real files, so the generated module has to
 * exist by the time the first `import '$flamme/routes'` is resolved. The passes that follow
 * (`buildStart`, `configureServer`, HMR) regenerate it from the artifacts and the write is skipped
 * when the content is identical, so this is an ordering guarantee, not a second generator.
 */
async function ensureRoutes(state: PluginState): Promise<void> {
  const config = state.config;
  if (config === undefined || state.options.skipCodegen || skipGenerateEnv()) {
    return;
  }
  try {
    const run = await planRoutesFor(config);
    await writeRoutes(run, config.runtimeDir);
    reportRouteWarnings(state, { routes: run });
  } catch (error) {
    // a project that cannot be extracted reports through the codegen passes that follow; this hook
    // must not make a dev server fail to start
    state.warn?.(`flamme: route generation skipped: ${
      error instanceof Error ? error.message : String(error)
    }`);
  }
}

/**
 * Writes the generated route modules and records them in the own-write window, so the watcher does
 * not treat our own write as a user edit (the `isOwnWrite` rule, §4.8 step 7).
 */
async function writeRouteFiles(
  state: PluginState,
  run: CodegenRun,
  config: ResolvedConfig,
): Promise<void> {
  const written = await writeRoutes(run.routes, config.runtimeDir);
  const stamp = Date.now();
  for (const file of written) {
    state.ownWrites.set(join(config.runtimeDir, file), stamp);
  }
}

/** Applies one codegen run to the shared state. */
function applyRun(state: PluginState, run: CodegenRun, config: ResolvedConfig): void {
  state.index = run.index;
  state.hashes = new Map(run.result.artifacts.map((artifact) => [artifact.name, artifact.hash]));
  const documentFiles = new Map<string, Set<string>>();
  for (const artifact of run.result.artifacts) {
    const names = documentFiles.get(artifact.file) ?? new Set<string>();
    names.add(artifact.name);
    documentFiles.set(artifact.file, names);
  }
  state.documentFiles = documentFiles;
  for (const [file, names] of run.blocks) {
    state.blocks.set(file, names);
  }
  for (const file of run.gqlBlockFiles) {
    state.gqlBlockFiles.add(file);
  }
  const stamp = Date.now();
  for (const file of run.result.written) {
    state.ownWrites.set(join(config.runtimeDir, file), stamp);
  }
}

/** Prints every warning diagnostic through the state's logger (FLM1018 etc.). */
function reportWarnings(state: PluginState, diagnostics: readonly Diagnostic[]): void {
  const warn = state.warn;
  if (warn === undefined) {
    return;
  }
  for (const diagnostic of diagnostics) {
    if (diagnostic.severity === 'warning') {
      warn(formatDiagnostic(diagnostic));
    }
  }
}

/**
 * Reports a failed codegen pass without throwing (`research/review-slice25-correctness.md`
 * C4): the diagnostics go through the logger and the dev-server error overlay, so a dev
 * server whose project is momentarily broken keeps running and the next edit recovers.
 */
function reportCompileFailure(state: PluginState, error: CompileError): void {
  const message = formatCompileError(error);
  state.warn?.(message);
  const server = state.server;
  if (server === undefined) {
    return;
  }
  server.ws.send({
    type: 'error',
    err: {
      message,
      stack: '',
      plugin: CODEGEN_PLUGIN_NAME,
    },
  });
}

/** Loads the artifact index from `manifest.json` when codegen is skipped. */
async function loadIndexFromManifest(state: PluginState): Promise<void> {
  const config = state.config;
  if (config === undefined) {
    return;
  }
  const index = await indexFromManifest(config.projectDir, config.runtimeDir).catch(() => undefined);
  if (index === undefined) {
    return;
  }
  state.index = index;
  const documentFiles = new Map<string, Set<string>>();
  for (const entry of index.records) {
    if (entry.file === undefined) {
      continue;
    }
    const names = documentFiles.get(entry.file) ?? new Set<string>();
    names.add(entry.name);
    documentFiles.set(entry.file, names);
  }
  state.documentFiles = documentFiles;
}

/** Runs the full pipeline, or loads the manifest when codegen is skipped. */
async function prepare(state: PluginState): Promise<void> {
  const config = state.config;
  if (config === undefined) {
    return;
  }
  if (state.options.skipCodegen || skipGenerateEnv()) {
    await loadIndexFromManifest(state);
    return;
  }
  const run = await runCodegen({
    config,
    analyze: (source, filename) => state.analyzer.analyze(source, filename),
  });
  reportWarnings(state, run.result.diagnostics);
  await writeRouteFiles(state, run, config);
  reportRouteWarnings(state, run);
  applyRun(state, run, config);
}

/** Prints the route generator's findings (`FLM3001`-`FLM3004`) through the plugin's logger. */
function reportRouteWarnings(state: PluginState, run: { readonly routes: CodegenRun['routes'] }): void {
  const warn = state.warn;
  if (warn === undefined) {
    return;
  }
  for (const warning of run.routes.warnings) {
    warn(`${warning.code} ${warning.file}: ${warning.message}`);
  }
}

/** The `buildStart` hook: codegen in build mode, a no-op in dev. */
export async function runBuildStart(state: PluginState, context: ErrorContextLike): Promise<void> {
  if (state.command !== 'build') {
    return;
  }
  state.warn = (message) => context.warn(message);
  try {
    await prepare(state);
  } catch (error) {
    if (error instanceof CompileError) {
      context.error(formatCompileError(error));
    }
    throw error;
  }
}

/** The `configureServer` hook: codegen in dev, then the HMR runner is wired. */
export async function runConfigureServer(
  state: PluginState,
  server: DevServerLike,
  context: ErrorContextLike,
): Promise<void> {
  state.server = server;
  state.warn = (message) => context.warn(message);
  try {
    await prepare(state);
  } catch (error) {
    // A broken project (a deleted document still imported, a field that no longer
    // exists) must not kill the dev server: report the diagnostics and wire the
    // HMR runner anyway, so the next edit recovers (`research/review-slice25-correctness.md`
    // C4). Build mode still fails loudly in `runBuildStart`.
    if (!(error instanceof CompileError)) {
      throw error;
    }
    reportCompileFailure(state, error);
  }
  state.runner = createHmrRunner({
    projectDir: state.config?.projectDir ?? state.root,
    runtimeDir: state.config?.runtimeDir ?? defaultRuntimeDir(state.root, state.options),
    include: includeGlobs(state),
    regenerate: (files) => regenerate(state, files),
    readFile: (file) => readFile(file, 'utf8').catch(() => undefined),
    isKnownDocumentFile: (file) => state.documentFiles.has(file),
    isOwnWrite: (file) => isOwnWrite(state, file),
    onDelete: async (files) => {
      const runtimeDir = state.config?.runtimeDir;
      await Promise.all(
        files.map(async (file) => {
          // Prune the deleted document's artifact before regeneration: when the
          // batch also carries unrelated codegen errors, `generate` returns before
          // its stale-artifact sweep, and the stale module would otherwise survive
          // the delete forever (`research/review-slice25-correctness.md` C4).
          const record = state.index.byFile(file);
          if (record !== undefined && runtimeDir !== undefined) {
            await rm(join(runtimeDir, record.artifactFile), { force: true }).catch(() => undefined);
          }
          state.documentFiles.delete(file);
          state.blocks.delete(file);
        }),
      );
    },
    invalidate: (artifacts) => invalidateArtifacts(server, artifacts),
    send: (payload) => server.ws.send(payload),
  });
}

/** Re-runs codegen and reports the artifacts whose content changed. */
async function regenerate(state: PluginState, files: readonly string[]): Promise<readonly ChangedArtifact[]> {
  const config = state.config;
  if (config === undefined) {
    return [];
  }
  // The run is deliberately unrestricted: core's stale-artifact deletion keeps
  // the *whole* document set, so a `files`-restricted run would delete every
  // artifact the batch did not mention.
  void files;
  let run: CodegenRun;
  try {
    run = await runCodegen({
      config,
      analyze: (source, filename) => state.analyzer.analyze(source, filename),
    });
  } catch (error) {
    // The batch must resolve (an unhandled rejection inside the debounce timer has
    // no visible cause) and the diagnostics must reach the logger and the overlay.
    if (!(error instanceof CompileError)) {
      throw error;
    }
    reportCompileFailure(state, error);
    return [];
  }
  reportWarnings(state, run.result.diagnostics);
  await writeRouteFiles(state, run, config);
  reportRouteWarnings(state, run);
  const changed: ChangedArtifact[] = [];
  for (const artifact of run.result.artifacts) {
    if (state.hashes.get(artifact.name) === artifact.hash) {
      continue;
    }
    changed.push({
      path: join(config.runtimeDir, artifact.artifactFile),
      name: artifact.name,
      hash: artifact.hash,
    });
  }
  applyRun(state, run, config);
  return changed;
}

/** Invalidates the module-graph nodes of the changed artifacts. */
function invalidateArtifacts(
  server: DevServerLike,
  artifacts: readonly ChangedArtifact[],
): void {
  for (const artifact of artifacts) {
    const modules = server.moduleGraph.getModulesByFile(artifact.path);
    if (modules === undefined) {
      continue;
    }
    for (const module of modules) {
      server.moduleGraph.invalidateModule(module);
    }
  }
}

/** The own-write guard window, in milliseconds. */
const OWN_WRITE_WINDOW_MS = 2000;

/** `true` when the plugin wrote this file itself recently (§4.8 step 7). */
export function isOwnWrite(state: PluginState, file: string): boolean {
  const stamp = state.ownWrites.get(file);
  return stamp !== undefined && Date.now() - stamp < OWN_WRITE_WINDOW_MS;
}

/** Registers every `<gql>` block of one analyzed file. */
export function registerBlocks(state: PluginState, file: string, analysis: SfcAnalysis): BlockNames {
  const byType = new Map<number, string | undefined>();
  const byGlobal = new Map<number, string | undefined>();
  analysis.customBlocks.forEach((block, globalIndex) => {
    if (block.type !== 'gql') {
      return;
    }
    const name = block.name ?? documentNameOf(block.content);
    byType.set(block.index, name);
    byGlobal.set(globalIndex, name);
  });
  const names = { byType, byGlobal };
  if (byType.size > 0) {
    state.blocks.set(file, names);
  }
  return names;
}

/** The registered block names of a file, analyzing it from disk if needed. */
async function ensureBlocks(state: PluginState, file: string): Promise<BlockNames | undefined> {
  const existing = state.blocks.get(file);
  if (existing !== undefined) {
    return existing;
  }
  const source = await readFile(file, 'utf8').catch(() => undefined);
  if (source === undefined) {
    return undefined;
  }
  try {
    return registerBlocks(state, file, state.analyzer.analyze(source, file));
  } catch {
    return undefined;
  }
}

/** `true` when `code` already imports a binding named `name`. */
function alreadyImports(code: string, name: string): boolean {
  const escaped = name.replaceAll(/[$\\^.*+?()[\]{}|]/g, '\\$&');
  return new RegExp(`import\\s[^;\\n]*\\b${escaped}\\b[^;\\n]*from`, 'u').test(code);
}

/** Adds the artifact a rewritten document points at to the watch list. */
function watchArtifacts(state: PluginState, context: TransformContextLike, names: readonly string[]): void {
  const config = state.config;
  if (config === undefined) {
    return;
  }
  for (const name of names) {
    const record = state.index.byName(name);
    if (record !== undefined) {
      context.addWatchFile(join(config.runtimeDir, record.artifactFile));
    }
  }
}

/** Serves a `.gql` file that reached the bundler as a module. */
function serveDocumentFile(state: PluginState, context: TransformContextLike, file: string): TransformOutput {
  const record = state.index.byFile(file);
  if (record === undefined) {
    return null;
  }
  watchArtifacts(state, context, [record.name]);
  return { code: `export { default } from '${artifactSpecifier(record)}'`, map: null };
}

/**
 * Fails loudly when the rewritten module still carries a `graphql()` document:
 * an unbound document ships the tag source, and the runtime then throws
 * `graphql() must be compiled away` into an empty `#app` (§10.3 step 6, §10.4).
 * A document codegen did not compile is the case this catches.
 */
function assertNoSurvivingDocuments(code: string, file: string, relativePath: string): void {
  const scanned = scanCode(code, `${file}.ts`, relativePath, 0, code, 'ts');
  if (scanned.candidates.length === 0) {
    return;
  }
  const names = [
    ...new Set(scanned.candidates.map((candidate) => documentNameOf(candidate.text) ?? '(unparsable)')),
  ];
  throw new VizeSeamError(
    `${scanned.candidates.length} graphql() document(s) in "${file}" survived the Vize ` +
      `compiled-module rewrite: ${names.join(', ')}.`,
    {
      hint:
        'The bundle would throw "graphql() must be compiled away" at runtime. Run codegen so ' +
        'every document surface has an artifact before the bundler, or drop `skipCodegen`.',
    },
  );
}

/**
 * The secondary Vize strategy (`research/vize.md` §E.2/F.1, D8): Vize's plugin is
 * also `enforce: 'pre'` and resolves every `.vue` request to its own compiled
 * module `<abs>.vue.ts?vue&vize`, so {@link runTransform} never sees the SFC and
 * the primary rewrite cannot run under `vize()`.
 *
 * The compiled module still carries the `<script setup>` surfaces, so they are
 * rewritten here with the same artifact index the primary strategy uses:
 * `graphql()` tags and `.gql` import specifiers. The SFC's `<gql>` blocks are not
 * part of the compiled module at all; their artifact imports are appended, and
 * the blocks themselves are served by our own `resolveId`/`load`. Vize's resolver
 * returns `null` for these non-style `?vue&` requests, so nothing of its own is
 * displaced.
 */
async function secondaryTransform(
  state: PluginState,
  context: TransformContextLike,
  code: string,
  id: string,
  file: string,
): Promise<TransformOutput> {
  const config = state.config;
  if (config === undefined) {
    return null;
  }
  const relativePath = toPosix(relative(config.projectDir, file));
  const source = await readFile(file, 'utf8').catch(() => undefined);
  let analysis: SfcAnalysis | undefined;
  if (source !== undefined) {
    try {
      analysis = state.analyzer.analyze(source, file);
      registerBlocks(state, file, analysis);
    } catch {
      // An SFC Vize compiled but our analyzer cannot read has no blocks we can
      // see; the buildEnd guard still reports the files codegen found blocks in.
      analysis = undefined;
    }
  }

  const rewritten = rewriteFile(code, {
    filename: id.split('?')[0] ?? `${file}.ts`,
    relativePath,
    index: state.index,
  });
  const documents = rewritten.documents.map((document) => document.name);
  let out = rewritten.code;

  for (const block of analysis?.customBlocks ?? []) {
    if (block.type !== 'gql') {
      continue;
    }
    const request = blockRequestFor(file, block, state.index);
    if (request === undefined) {
      if (block.content.trim().length === 0) {
        // An empty block has no document to lose.
        continue;
      }
      throw new VizeSeamError(
        `The <gql> block "${block.name ?? documentNameOf(block.content) ?? '(unparsable)'}" in ` +
          `"${file}" has no compiled artifact.`,
        {
          hint:
            'The document is not in the generated manifest, so the block cannot be served. Run ' +
            'codegen before the bundler, or drop `skipCodegen`.',
        },
      );
    }
    documents.push(request.name);
    if (alreadyImports(out, request.name)) {
      continue;
    }
    out += `\nimport ${request.name} from '${request.specifier}';\n`;
  }

  if (analysis?.customBlocks.some((block) => block.type === 'gql') === true) {
    state.handled.add(file);
  }
  assertNoSurvivingDocuments(out, file, relativePath);
  if (out === code) {
    return null;
  }
  watchArtifacts(state, context, documents);
  return { code: out, map: rewritten.map === undefined ? null : viteMap(rewritten.map, id) };
}

/** The `transform` hook: the six-step algorithm's step 5. */
export async function runTransform(
  state: PluginState,
  context: TransformContextLike,
  code: string,
  id: string,
): Promise<TransformOutput> {
  if (id.startsWith('\0')) {
    return null;
  }
  const compiled = vizeCompiledFile(id);
  if (compiled !== undefined) {
    return secondaryTransform(state, context, code, id, compiled);
  }
  const { file, query } = splitId(id);
  if (query !== undefined && query.length > 0) {
    return null;
  }
  if (state.config === undefined) {
    return null;
  }
  if (/\.(gql|graphql)$/.test(file)) {
    return serveDocumentFile(state, context, file);
  }
  if (!/\.(vue|ts|tsx|js|jsx|mts|cts)$/.test(file)) {
    return null;
  }
  const relativePath = toPosix(relative(state.config.projectDir, file));
  let result: ReturnType<typeof rewriteFile>;
  try {
    result = rewriteFile(code, {
      filename: file,
      relativePath,
      index: state.index,
      analyze: (source, filename) => state.analyzer.analyze(source, filename),
    });
  } catch {
    return null;
  }
  if (file.endsWith('.vue') && result.blocks.every((block) => block.name !== undefined || block.empty)) {
    state.handled.add(file);
  }
  if (!result.changed) {
    return null;
  }
  watchArtifacts(
    state,
    context,
    result.documents.map((document) => document.name),
  );
  return { code: result.code, map: result.map === undefined ? null : viteMap(result.map, file) };
}

/** Converts a MagicString sourcemap into the raw map Vite's hooks expect. */
function viteMap(
  map: {
    readonly mappings: string;
    readonly names: readonly string[];
    readonly sources: readonly string[];
    readonly sourcesContent: readonly (string | null)[] | undefined;
  },
  source: string,
): RawSourceMapLike {
  return {
    version: 3,
    file: source,
    mappings: map.mappings,
    names: [...map.names],
    sources: [...map.sources],
    sourcesContent: map.sourcesContent === undefined ? [] : [...map.sourcesContent],
  };
}

/** The `resolveId` hook: `<gql>` block requests, the generated routes and the manifest module. */
export function runResolveId(state: PluginState, id: string): string | null {
  void state;
  if (id === MANIFEST_VIRTUAL_ID) {
    return MANIFEST_RESOLVED_ID;
  }
  if (id === ROUTES_VIRTUAL_ID) {
    return ROUTES_RESOLVED_ID;
  }
  const request = parseBlockRequest(id);
  return request === undefined
    ? null
    : blockVirtualId(request.file, request.index, {
        global: request.global,
        src: request.src,
      });
}

/** The generated `auto-routes.ts` path, or `undefined` before the config is resolved. */
function runRoutesFile(state: PluginState): string | undefined {
  const config = state.config;
  return config === undefined ? undefined : join(config.runtimeDir, ROUTES_SHIM_FILE);
}

/** The inlined `manifest.json` module (dev only, §10.2 `load`). */
async function manifestModule(state: PluginState): Promise<string | null> {
  const config = state.config;
  if (config === undefined) {
    return null;
  }
  const text = await readFile(join(config.runtimeDir, 'manifest.json'), 'utf8').catch(() => undefined);
  return text === undefined ? 'export default null' : `export default ${text}`;
}

/**
 * Serves one `<gql>` block request, whatever id shape it arrived under.
 *
 * `global` selects the numbering `index` is in (`spec/spec.md` §4.3): our own
 * rewrite emits the per-type index with no `lang` query parameter, while
 * `@vitejs/plugin-vue` numbers custom blocks across *all* types and marks its
 * requests with `&lang.<lang>` (`research/review-slice25-adversarial.md` §1.3
 * F2). Picking the wrong map serves the wrong document.
 */
async function serveBlock(
  state: PluginState,
  context: TransformContextLike,
  file: string,
  index: number,
  global: boolean,
): Promise<string> {
  const known = await ensureBlocks(state, file);
  if (known === undefined) {
    throw new VizeSeamError(
      `The <gql> block "${file}?vue&type=gql&index=${index}" cannot be served: ` +
        'the SFC could not be analyzed.',
      { hint: 'Check that the file exists and is a valid Vue single-file component.' },
    );
  }
  const names = global ? known.byGlobal : known.byType;
  if (!names.has(index)) {
    throw new VizeSeamError(`No <gql> block with index ${index} exists in "${file}".`, {
      hint:
        'A plugin requested a custom block that is not there; check the SFC and the ' +
        'flamme() plugin order.',
    });
  }
  const name = names.get(index);
  if (name === undefined) {
    return 'export default null';
  }
  const record = state.index.byName(name);
  if (record === undefined) {
    // A named block with no artifact is the `skipCodegen` stale-manifest hole: the
    // old code served `export default null` and shipped an uncompiled document with
    // a green build (`research/review-slice25-adversarial.md` F3). Fail loudly.
    throw new VizeSeamError(
      `The <gql> block "${name}" in "${file}" has no compiled artifact.`,
      {
        hint:
          'The document is not in the generated manifest. Run codegen before the bundler, or ' +
          'drop `skipCodegen` so the block is compiled before it is served.',
      },
    );
  }
  watchArtifacts(state, context, [name]);
  return `export { default } from '${artifactSpecifier(record)}'`;
}

/**
 * Serves a `<gql src="…">` sub-request from the **target document's** artifact
 * (`spec/spec.md` §4.3): the request's file is the target, not an SFC, so it is
 * never SFC-parsed. A target that codegen did not compile (a path outside the
 * project, or an owning `.vue` that `include` does not match) is reported by
 * name instead of surfacing as an SFC parse failure
 * (`research/review-slice25-adversarial.md` §1.3 F1).
 */
async function serveSrcBlock(
  state: PluginState,
  context: TransformContextLike,
  target: string,
): Promise<string> {
  const config = state.config;
  if (config !== undefined) {
    const relativePath = toPosix(relative(config.projectDir, target));
    if (relativePath.startsWith('..') || isAbsolute(relativePath)) {
      throw new VizeSeamError(
        `The <gql src> target "${target}" resolves outside the project and cannot be served.`,
        {
          hint:
            'A src block must point at a file inside the project directory; codegen reports ' +
            'FLM1011 for a target that escapes it.',
        },
      );
    }
  }
  const record = state.index.byFile(target);
  if (record === undefined) {
    throw new VizeSeamError(
      `The <gql src> target "${target}" has no compiled artifact and cannot be served.`,
      {
        hint:
          'Run codegen before the bundler, and make sure the .vue file that owns the block is ' +
          'matched by include, so its src target is compiled.',
      },
    );
  }
  watchArtifacts(state, context, [record.name]);
  return `export { default } from '${artifactSpecifier(record)}'`;
}

/**
 * The `load` hook: artifact re-exports for `<gql>` blocks and `.gql` files, the
 * manifest module. Both the virtual id and the file-with-query id are answered,
 * because `vite:resolve` may resolve the request to the real file before our
 * `resolveId` sees it (the query survives that resolution).
 */
export async function runLoad(
  state: PluginState,
  context: TransformContextLike,
  id: string,
): Promise<string | null> {
  if (id === MANIFEST_RESOLVED_ID) {
    return manifestModule(state);
  }
  if (id === ROUTES_RESOLVED_ID) {
    // the same module on disk (`<runtimeDir>/auto-routes.ts`), so an inspector and the bundler see
    // byte-identical content
    const file = runRoutesFile(state);
    return file === undefined ? null : readFile(file, 'utf8').catch(() => null);
  }
  const parsed = parseBlockVirtualId(id);
  if (parsed !== undefined) {
    return parsed.src
      ? serveSrcBlock(state, context, parsed.file)
      : serveBlock(state, context, parsed.file, parsed.index, parsed.global);
  }
  const request = parseBlockRequest(id);
  if (request !== undefined) {
    return request.src
      ? serveSrcBlock(state, context, request.file)
      : serveBlock(state, context, request.file, request.index, request.global);
  }
  const { file, query } = splitId(id);
  if ((query === undefined || query.length === 0) && /\.(gql|graphql)$/.test(file)) {
    const record = state.index.byFile(file);
    if (record !== undefined) {
      watchArtifacts(state, context, [record.name]);
      return `export { default } from '${artifactSpecifier(record)}'`;
    }
  }
  return null;
}

/** The fail-loudly assertion over a build graph (§10.3 step 6, §10.4). */
export function assertBlocksServed(input: {
  /** `.vue` files in the build graph that declare a `<gql>` block. */
  readonly files: readonly string[];
  /** `.vue` files at least one strategy handled. */
  readonly handled: ReadonlySet<string>;
  /** The Vize version to name in the message, when known. */
  readonly vizeVersion: string | undefined;
}): void {
  const missing = input.files.filter((file) => !input.handled.has(file));
  if (missing.length === 0) {
    return;
  }
  const version = input.vizeVersion === undefined ? 'unknown' : input.vizeVersion;
  throw new VizeSeamError(
    `${missing.length} .vue file(s) contain a <gql> block but neither the primary ` +
      `(SFC rewrite) nor the secondary (.vue.ts?vue&vize) strategy served it: ${missing.join(', ')}.`,
    {
      hint:
        `The block would have been dropped silently. List flamme() before the Vue ` +
        `compiler plugin (vize@${version}), or set the sfc option to 'vue-compiler'.`,
    },
  );
}

/** The `buildEnd` guard: every `<gql>` file in the graph must have been served. */
export function runBuildEnd(state: PluginState, moduleIds: Iterable<string>): void {
  if (state.command !== 'build' || state.gqlBlockFiles.size === 0) {
    return;
  }
  const files = new Set<string>();
  for (const id of moduleIds) {
    const { file } = splitId(id);
    const candidate = file.endsWith('.vue')
      ? file
      : file.endsWith('.vue.ts')
        ? file.slice(0, -'.ts'.length)
        : undefined;
    if (candidate !== undefined && state.gqlBlockFiles.has(candidate)) {
      files.add(candidate);
    }
  }
  assertBlocksServed({
    files: [...files],
    handled: state.handled,
    vizeVersion: state.vizeVersion,
  });
}

/** The `hotUpdate` hook: ownership short-circuit, then the debounced pipeline. */
export async function runHotUpdate(
  state: PluginState,
  event: HotUpdateLike,
): Promise<HotUpdateReturn> {
  const runner = state.runner;
  if (runner === undefined) {
    return undefined;
  }
  const ownership = await runner.ownership(event.file);
  if (ownership === 'generated') {
    return [];
  }
  if (ownership === 'other') {
    return undefined;
  }
  // Own writes are filtered inside the runner's queue as well; a generated path
  // already returned above, so nothing else here can be a file we wrote.
  runner.enqueue({ file: event.file, type: event.type });
  // A `.gql` file is not a module of its own: suppress Vite's cascade and let
  // the artifact invalidation we push after codegen drive the update.
  return /\.(gql|graphql)$/.test(event.file) ? [] : undefined;
}


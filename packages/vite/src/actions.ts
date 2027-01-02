/**
 * Every hook body of the two plugins (`spec/spec.md` §10.1-§10.4), written as
 * plain functions over {@link PluginState} so they can be driven from tests with
 * a fake context and no Vite server. `plugin.ts` only wires them up.
 */

import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';

import {
  CompileError,
  clientsOf,
  documentExtensionsOf,
  emitTsconfig,
  formatDiagnostic,
  fragmentImportViolation,
  hasDocumentExtension,
  matchesSchemaPath,
  scanCode,
  toPosix,
  type Diagnostic,
  type ResolvedConfig,
} from '@flamme-graphql/core';
import type { UserConfig } from 'vite';

import { injectAliases } from './aliases.js';
import { resolveBuildCapabilityDefines } from './capabilities.js';
import { formatCompileError, planRoutesFor, runCodegen, type CodegenRun } from './codegen.js';
import type {
  ConfigEnvLike,
  DevServerLike,
  ErrorContextLike,
  HotUpdateLike,
  HotUpdateReturn,
  RawSourceMapLike,
  ResolveContextLike,
  ResolvedConfigLike,
  TransformContextLike,
  TransformOutput,
  UserConfigLike,
} from './context.js';
import { VizeSeamError } from './errors.js';
import { createHmrRunner, type ChangedArtifact } from './hmr.js';
import { CODEGEN_PLUGIN_NAME } from './names.js';
import {
  artifactSpecifier,
  documentNameOf,
  indexFromManifest,
  type ArtifactRecord,
} from './indexes.js';
import {
  defaultRuntimeDir,
  fallbackConfig,
  type FlammePluginOptions,
  loadProjectConfig,
  missingConfigError,
  warnOnPluginOrder,
} from './options.js';
import { rewriteFile } from './rewrite.js';
import { hasRoutingTree, ROUTES_SHIM_FILE, writeRoutes } from './routes.js';
import { selectAnalyzer } from './analyzer.js';
import {
  createPluginState,
  includeGlobs,
  type PluginState,
  type RecordModuleLike,
} from './state.js';
import {
  MANIFEST_RESOLVED_ID,
  MANIFEST_VIRTUAL_ID,
  MEMORY_PREFIX,
  PUBLIC_ROUTES_RESOLVED_ID,
  PUBLIC_ROUTES_VIRTUAL_ID,
  ROUTES_RESOLVED_ID,
  ROUTES_VIRTUAL_ID,
  RUNTIME_RESOLVED_ID,
  RUNTIME_VIRTUAL_ID,
  flammeRuntimeSubpath,
  fromMemoryId,
  resolveMemorySpecifier,
  splitId,
  toMemoryId,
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
  const watch =
    typeof server === 'object' && server !== null ? Reflect.get(server, 'watch') : undefined;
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

/** True when `file` matches a local schema file configured on `config` or its clients. */
function isSchemaFile(config: ResolvedConfig | undefined, file: string): boolean {
  if (config === undefined) {
    return false;
  }
  const matches = (raw: string | readonly string[] | undefined): boolean => {
    if (raw === undefined) {
      return false;
    }
    if (
      typeof raw === 'string' &&
      /^\s*(schema|type|interface|union|enum|input|scalar|directive|extend)\b/mu.test(raw)
    ) {
      return false;
    }
    return matchesSchemaPath(config.projectDir, raw, file);
  };
  if (matches(config.schemaPath) || (typeof config.schema === 'string' && matches(config.schema))) {
    return true;
  }
  return clientsOf(config).some(
    (client) =>
      matches(client.schemaPath) || (typeof client.schema === 'string' && matches(client.schema)),
  );
}

/** `true` when Vite serves compiled artifacts and routes in memory (the default). */
function isVirtualMode(state: PluginState): boolean {
  return state.options.virtual !== false;
}

/** Stable key for one artifact across single- and multi-client projects. */
function artifactKey(client: string | undefined, name: string): string {
  return `${client ?? ''}:${name}`;
}

/** Relative path under `runtimeDir` for an artifact (`artifacts/Info.ts` or `<client>/artifacts/Info.ts`). */
function emittedArtifactPath(client: string | undefined, artifactFile: string): string {
  return client === undefined ? artifactFile : `${client}/${artifactFile}`;
}

/** `true` when `relPath` points at an emitted artifact module (`artifacts/*.ts` or `<client>/artifacts/*.ts`). */
function isArtifactModulePath(relPath: string): boolean {
  return (
    (relPath.startsWith('artifacts/') || relPath.includes('/artifacts/')) && relPath.endsWith('.ts')
  );
}

/** `true` when an in-memory generated module has zero import-time side effects for bundler tree-shaking. */
function isSideEffectFreeMemoryModule(relPath: string): boolean {
  return (
    isArtifactModulePath(relPath) ||
    relPath === 'index.ts' ||
    relPath.endsWith('/index.ts') ||
    relPath === 'vue.ts' ||
    relPath === 'runtime/selection.ts' ||
    relPath.endsWith('/runtime/selection.ts')
  );
}

/** Content hash for HMR comparison (catches metadata-only edits such as `@loading`). */
function hashText(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** Extracts `@defer`/`@stream` readiness helper exports (`is<Label>Ready`, `has<Label>`) from an artifact module. */
function readinessHelpersOf(moduleText: string | undefined): readonly string[] {
  if (moduleText === undefined) {
    return [];
  }
  const names: string[] = [];
  for (const match of moduleText.matchAll(
    /^export\s+function\s+((?:is[A-Z]\w*Ready|has[A-Z]\w*))\s*\(/gmu,
  )) {
    const name = match[1];
    if (name !== undefined && !names.includes(name)) {
      names.push(name);
    }
  }
  return names;
}

/** The `config` hook: aliases, watcher ignores, generated tsconfig, and build capability defines. */
export async function runConfig(
  state: PluginState,
  userConfig: UserConfigLike,
  env?: ConfigEnvLike,
): Promise<UserConfig> {
  state.root = resolve(userConfig.root ?? process.cwd());
  state.buildPreparation = { status: 'idle' };
  try {
    state.config = await loadProjectConfig(state.root, state.options);
    state.configError = undefined;
  } catch (error) {
    state.configError = error;
    state.config = fallbackConfig(state.root, state.options);
  }
  const runtimeDir = state.config.runtimeDir;
  state.injectedRuntimeDir = runtimeDir;
  if (!isVirtualMode(state) && state.configError === undefined) {
    await writeTsconfig(runtimeDir);
  }
  let define: Record<string, string> | undefined;
  const isBrowserBuild =
    env?.command === 'build' &&
    env.isSsrBuild !== true &&
    userConfig.build?.ssr !== true &&
    typeof userConfig.build?.ssr !== 'string';
  if (isBrowserBuild && state.config !== undefined && state.configError === undefined) {
    const warnings: string[] = [];
    state.warn = (message) => {
      warnings.push(message);
    };
    const envOwnedDefines: Record<string, ReadonlySet<string>> = {};
    if (userConfig.environments !== undefined) {
      for (const [envName, envConfig] of Object.entries(userConfig.environments)) {
        if (envConfig?.define !== undefined) {
          envOwnedDefines[envName] = new Set(Object.keys(envConfig.define));
        }
      }
    }
    try {
      await prepare(state);
      state.buildPreparation = {
        status: 'ready',
        root: state.root,
        warnings,
        injectedDefines: {},
        envOwnedDefines,
      };
    } catch (error) {
      state.buildPreparation = { status: 'failed', root: state.root, warnings, error };
    } finally {
      state.warn = undefined;
    }
    if (state.buildPreparation.status === 'ready') {
      const resolvedDefines = await resolveBuildCapabilityDefines({
        config: state.config,
        emittedFiles: state.emittedFiles,
        option: state.options.capabilities,
        existingDefine: userConfig.define,
      });
      if (Object.keys(resolvedDefines).length > 0) {
        define = resolvedDefines;
        state.buildPreparation = {
          ...state.buildPreparation,
          injectedDefines: resolvedDefines,
        };
      }
    }
  }
  return {
    resolve: { alias: injectAliases(userConfig, runtimeDir) },
    server: { watch: { ignored: ignoredGlobs(userConfig) } },
    ...(define === undefined ? {} : { define }),
  };
}

/** Resolves the config for on-disk paths, applying the `skipCodegen` tolerance. */
async function resolveConfigForRoot(state: PluginState, root: string): Promise<void> {
  state.root = resolve(root);
  state.lazyPreparation = { status: 'idle' };
  state.buildPreparation = { status: 'idle' };
  try {
    state.config = await loadProjectConfig(state.root, state.options);
    state.configError = undefined;
  } catch (error) {
    state.configError = error;
    if (error instanceof CompileError) {
      throw error;
    }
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
  const resolvedRoot = resolve(config.root);
  if (state.buildPreparation.status === 'ready' && state.buildPreparation.root !== resolvedRoot) {
    const staleEntries = Object.entries(state.buildPreparation.injectedDefines);
    if (config.define !== undefined) {
      for (const [key, injectedValue] of staleEntries) {
        if (config.define[key] === injectedValue) {
          Reflect.deleteProperty(config.define, key);
        }
      }
    }
    if (config.environments !== undefined) {
      for (const [envName, envConfig] of Object.entries(config.environments)) {
        if (envConfig?.define !== undefined) {
          const owned = state.buildPreparation.envOwnedDefines[envName];
          for (const [key, injectedValue] of staleEntries) {
            if (!owned?.has(key) && envConfig.define[key] === injectedValue) {
              Reflect.deleteProperty(envConfig.define, key);
            }
          }
        }
      }
    }
  }
  if (
    state.config === undefined ||
    state.configError !== undefined ||
    resolvedRoot !== state.root
  ) {
    await resolveConfigForRoot(state, config.root);
  }
  if (state.config !== undefined && !isVirtualMode(state)) {
    await writeTsconfig(state.config.runtimeDir);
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
  if (state.buildPreparation.status !== 'ready' || state.buildPreparation.root !== state.root) {
    await ensureRoutes(state);
  }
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
async function ensureRoutes(state: PluginState, force = false): Promise<void> {
  const config = state.config;
  if (config === undefined || state.options.skipCodegen || skipGenerateEnv()) {
    return;
  }
  if (!force && !hasRoutingTree(config)) {
    return;
  }
  try {
    const run = await planRoutesFor(config);
    if (isVirtualMode(state)) {
      for (const [file, content] of run.files) {
        state.emittedFiles.set(file, content);
      }
    } else {
      await writeRoutes(run, config.runtimeDir);
    }
    state.recordModules = run.records;
    reportRouteWarnings(state, { routes: run });
  } catch (error) {
    state.warn?.(
      `flamme: route generation skipped: ${error instanceof Error ? error.message : String(error)}`,
    );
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
  if (isVirtualMode(state)) {
    return;
  }
  const written = await writeRoutes(run.routes, config.runtimeDir);
  const stamp = Date.now();
  for (const file of written) {
    state.ownWrites.set(join(config.runtimeDir, file), stamp);
  }
}

/** Applies one codegen run to the shared state. */
function applyRun(state: PluginState, run: CodegenRun, config: ResolvedConfig): void {
  state.index = run.index;
  if (run.result.files !== undefined) {
    for (const [file, content] of run.result.files) {
      state.emittedFiles.set(file, content);
    }
  }
  if (run.routes.files.size === 0) {
    for (const key of state.emittedFiles.keys()) {
      if (
        key === 'routes.ts' ||
        key === ROUTES_SHIM_FILE ||
        key === 'records.ts' ||
        key.startsWith('records/') ||
        key.startsWith('pages/')
      ) {
        state.emittedFiles.delete(key);
      }
    }
  } else {
    for (const [file, content] of run.routes.files) {
      state.emittedFiles.set(file, content);
    }
  }
  const nextHashes = new Map<string, string>();
  const nextContentHashes = new Map<string, string>();
  const liveArtifactPaths = new Set<string>();
  const documentFiles = new Map<string, Set<string>>();
  for (const artifact of run.result.artifacts) {
    const key = artifactKey(artifact.client, artifact.name);
    const rel = emittedArtifactPath(artifact.client, artifact.artifactFile);
    liveArtifactPaths.add(rel);
    nextHashes.set(key, artifact.hash);
    const moduleText = state.emittedFiles.get(rel);
    nextContentHashes.set(key, moduleText === undefined ? artifact.hash : hashText(moduleText));
    const names = documentFiles.get(artifact.file) ?? new Set<string>();
    names.add(artifact.name);
    documentFiles.set(artifact.file, names);
  }
  for (const existing of state.emittedFiles.keys()) {
    if (isArtifactModulePath(existing) && !liveArtifactPaths.has(existing)) {
      state.emittedFiles.delete(existing);
    }
  }
  state.hashes = nextHashes;
  state.contentHashes = nextContentHashes;
  state.documentFiles = documentFiles;
  state.recordModules = run.routes.records;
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
  const index = await indexFromManifest(config.projectDir, config.runtimeDir).catch(
    () => undefined,
  );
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
    cache: state.cache,
    ...(isVirtualMode(state) ? { memory: true } : {}),
  });
  reportWarnings(state, run.result.diagnostics);
  await writeRouteFiles(state, run, config);
  reportRouteWarnings(state, run, run.result.diagnostics);
  applyRun(state, run, config);
}

/**
 * Prints the route generator's findings (`FLM3001`-`FLM3009`) through the plugin's logger.
 *
 * A project that registers `flammeRoutesPlugin()` gets the same findings from the compiler pass as
 * diagnostics (`diagnostics`), which the caller has already printed; the `${code}:${file}` pairs
 * they cover are skipped here so one warning is not reported twice.
 */
function reportRouteWarnings(
  state: PluginState,
  run: { readonly routes: CodegenRun['routes'] },
  diagnostics: readonly Diagnostic[] = [],
): void {
  const warn = state.warn;
  if (warn === undefined) {
    return;
  }
  const reported = new Set(
    diagnostics
      .filter((entry) => entry.code.startsWith('FLM3'))
      .map((entry) => `${entry.code}:${entry.location.file}`),
  );
  for (const warning of run.routes.warnings) {
    if (reported.has(`${warning.code}:${warning.file}`)) {
      continue;
    }
    warn(`${warning.code} ${warning.file}: ${warning.message}`);
  }
}

/**
 * One full codegen pass for a project root, outside any Vite server or build: the artifacts, the
 * generated tsconfig and the route modules, exactly what `buildStart` writes.
 *
 * A host that prepares a project without starting Vite calls it (`@flamme-graphql/nuxt` runs it on
 * `nuxi prepare`, so `nuxi typecheck` sees the artifacts). A compile error throws `CompileError`.
 */
export async function generateProject(
  root: string,
  options: FlammePluginOptions = {},
): Promise<CodegenRun> {
  const state = createPluginState(options);
  await resolveConfigForRoot(state, root);
  const config = state.config;
  if (config === undefined) {
    throw missingConfigError(root, new Error('the config did not resolve'));
  }
  await writeTsconfig(config.runtimeDir);
  const run = await runCodegen({
    config,
    cache: state.cache,
    ...(options.virtual === true ? { memory: true } : {}),
  });
  await writeRoutes(run.routes, config.runtimeDir);
  return run;
}

/** Returns the active `runtimeDir` plus any stale `runtimeDir` captured during `config`. */
function knownRuntimeDirs(state: PluginState): readonly string[] {
  const current = state.config?.runtimeDir;
  const injected = state.injectedRuntimeDir;
  if (current === undefined) {
    return injected === undefined ? [] : [injected];
  }
  if (injected === undefined || resolve(injected) === resolve(current)) {
    return [current];
  }
  return [current, injected];
}

/**
 * Runs initial preparation once in serve hosts without `configureServer` (such as Vitest),
 * deduplicating concurrent hooks while leaving dev-server lifecycle to `configureServer` and HMR.
 */
async function ensureLazyPrepared(state: PluginState): Promise<void> {
  if (state.config === undefined || state.command !== 'serve' || state.server !== undefined) {
    return;
  }
  const current = state.lazyPreparation;
  if (current.status === 'ready') {
    return;
  }
  if (current.status === 'preparing') {
    await current.promise;
    return;
  }
  const promise = (async () => {
    try {
      await prepare(state);
      state.lazyPreparation = { status: 'ready' };
    } catch (error) {
      state.lazyPreparation = { status: 'idle' };
      throw error;
    }
  })();
  state.lazyPreparation = { status: 'preparing', promise };
  await promise;
}

/** `true` when `id` may depend on generated artifacts or virtual Flamme modules. */
function needsPreparedModules(state: PluginState, id: string): boolean {
  if (
    id === MANIFEST_VIRTUAL_ID ||
    id === MANIFEST_RESOLVED_ID ||
    id === RUNTIME_VIRTUAL_ID ||
    id === RUNTIME_RESOLVED_ID ||
    id === PUBLIC_ROUTES_VIRTUAL_ID ||
    id === PUBLIC_ROUTES_RESOLVED_ID ||
    id === ROUTES_VIRTUAL_ID ||
    id === ROUTES_RESOLVED_ID ||
    id.startsWith(MEMORY_PREFIX)
  ) {
    return true;
  }
  if (flammeRuntimeSubpath(id, knownRuntimeDirs(state)) !== undefined) {
    return true;
  }
  return isDocumentImportId(state, id);
}

/** Remaps a disk-mode specifier rewritten by a stale `config`-hook alias to the final `runtimeDir`. */
function remapInjectedRuntimeId(state: PluginState, id: string): string | null {
  const injected = state.injectedRuntimeDir;
  const current = state.config?.runtimeDir;
  if (injected === undefined || current === undefined || isVirtualMode(state)) {
    return null;
  }
  const normalizedCurrent = resolve(current).replaceAll('\\', '/').replace(/\/+$/u, '');
  if (resolve(injected).replaceAll('\\', '/').replace(/\/+$/u, '') === normalizedCurrent) {
    return null;
  }
  const { file, query } = splitId(id);
  if (file === '$flamme' || file.startsWith('$flamme/')) {
    return null;
  }
  const subpath = flammeRuntimeSubpath(file, [injected]);
  if (subpath === undefined) {
    return null;
  }
  const target = subpath.length === 0 ? normalizedCurrent : `${normalizedCurrent}/${subpath}`;
  return query === undefined ? target : `${target}?${query}`;
}

/** Resolves virtual Flamme ids and remaps stale `config`-hook alias targets on disk. */
export async function resolveFlammeId(
  state: PluginState,
  resolver: ResolveContextLike,
  id: string,
  importer?: string,
): Promise<string | { readonly id: string } | null> {
  if (needsPreparedModules(state, id)) {
    await ensureLazyPrepared(state);
  }
  const direct = resolveVirtualOrMemoryId(state, id, importer);
  if (direct !== null) {
    return direct;
  }
  const remapped = remapInjectedRuntimeId(state, id);
  if (remapped !== null) {
    return resolver.resolve(remapped, importer, { skipSelf: true });
  }
  return null;
}

/** The `buildStart` hook: codegen in build mode, a no-op in dev. */
export async function runBuildStart(state: PluginState, context: ErrorContextLike): Promise<void> {
  if (state.command !== 'build') {
    return;
  }
  state.warn = (message) => context.warn(message);
  const prepared = state.buildPreparation;
  if (prepared.status !== 'idle' && prepared.root === state.root) {
    state.buildPreparation = { status: 'idle' };
    for (const warning of prepared.warnings) {
      context.warn(warning);
    }
    if (prepared.status === 'failed') {
      if (prepared.error instanceof CompileError) {
        context.error(formatCompileError(prepared.error));
      }
      throw prepared.error;
    }
    return;
  }
  state.buildPreparation = { status: 'idle' };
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
    if (!(error instanceof CompileError)) {
      throw error;
    }
    reportCompileFailure(state, error);
  }
  state.runner = createHmrRunner({
    projectDir: state.config?.projectDir ?? state.root,
    runtimeDir: state.config?.runtimeDir ?? defaultRuntimeDir(state.root, state.options),
    include: includeGlobs(state),
    ...(state.config === undefined
      ? {}
      : { documentExtensions: documentExtensionsOf(state.config.routing) }),
    regenerate: (files) => regenerate(state, files),
    readFile: (file) => readFile(file, 'utf8').catch(() => undefined),
    isKnownDocumentFile: (file) => state.documentFiles.has(file),
    isOwnWrite: (file) => isOwnWrite(state, file),
    onDelete: async (files) => {
      const runtimeDir = state.config?.runtimeDir;
      await Promise.all(
        files.map(async (file) => {
          const records = state.index.allByFile(file);
          const removals: Promise<unknown>[] = [];
          for (const record of records) {
            const rel = emittedArtifactPath(record.client, record.artifactFile);
            state.emittedFiles.delete(rel);
            const virtualNode = server.moduleGraph.getModuleById?.(toMemoryId(rel));
            if (virtualNode !== undefined && virtualNode !== null) {
              server.moduleGraph.invalidateModule(virtualNode);
            }
            if (!isVirtualMode(state) && runtimeDir !== undefined) {
              removals.push(rm(join(runtimeDir, rel), { force: true }).catch(() => undefined));
            }
          }
          await Promise.all(removals);
          const sourceModules = server.moduleGraph.getModulesByFile(file);
          if (sourceModules !== undefined) {
            for (const module of sourceModules) {
              server.moduleGraph.invalidateModule(module);
            }
          }
          state.documentFiles.delete(file);
        }),
      );
    },
    invalidate: (artifacts) => invalidateArtifacts(server, artifacts),
    send: (payload) => server.ws.send(payload),
  });
}

/**
 * Re-runs codegen for the watcher's batch and reports the artifacts whose content changed.
 *
 * The watcher reports absolute paths, and a change set is project-relative (`ExtractOptions.files`):
 * an absolute path matches no discovered file, so the change-set extraction would hold none of the
 * changed documents and the route composition would be planned from what the files said before.
 */
async function regenerate(
  state: PluginState,
  files: readonly string[],
): Promise<readonly ChangedArtifact[]> {
  const config = state.config;
  if (config === undefined) {
    return [];
  }
  let run: CodegenRun;
  try {
    run = await runCodegen({
      config,
      files: files.map((file) => toPosix(relative(config.projectDir, file))),
      cache: state.cache,
      ...(isVirtualMode(state) ? { memory: true } : {}),
    });
  } catch (error) {
    if (!(error instanceof CompileError)) {
      throw error;
    }
    reportCompileFailure(state, error);
    return [];
  }
  reportWarnings(state, run.result.diagnostics);
  await writeRouteFiles(state, run, config);
  reportRouteWarnings(state, run, run.result.diagnostics);
  const changed: ChangedArtifact[] = [];
  for (const artifact of run.result.artifacts) {
    const key = artifactKey(artifact.client, artifact.name);
    const rel = emittedArtifactPath(artifact.client, artifact.artifactFile);
    const freshText = run.result.files?.get(rel) ?? state.emittedFiles.get(rel);
    const nextContentHash = freshText === undefined ? artifact.hash : hashText(freshText);
    const prevContentHash = state.contentHashes.get(key);
    const prevWireHash = state.hashes.get(key);
    if (prevContentHash === nextContentHash && prevWireHash === artifact.hash) {
      continue;
    }
    changed.push({
      path: join(config.runtimeDir, rel),
      name: artifact.name,
      hash: artifact.hash,
      sourceFile: artifact.file,
      virtualId: toMemoryId(rel),
    });
  }
  applyRun(state, run, config);
  return changed;
}

/** Invalidates the module-graph nodes of the changed artifacts and their `.gql` sources. */
function invalidateArtifacts(server: DevServerLike, artifacts: readonly ChangedArtifact[]): void {
  for (const artifact of artifacts) {
    const modules = server.moduleGraph.getModulesByFile(artifact.path);
    if (modules !== undefined) {
      for (const module of modules) {
        server.moduleGraph.invalidateModule(module);
      }
    }
    if (artifact.sourceFile !== undefined) {
      const sourceModules = server.moduleGraph.getModulesByFile(artifact.sourceFile);
      if (sourceModules !== undefined) {
        for (const module of sourceModules) {
          server.moduleGraph.invalidateModule(module);
        }
      }
    }
    if (artifact.virtualId !== undefined) {
      const virtualModule = server.moduleGraph.getModuleById?.(artifact.virtualId);
      if (virtualModule !== undefined && virtualModule !== null) {
        server.moduleGraph.invalidateModule(virtualModule);
      }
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

/** Adds the artifact a rewritten document points at to the watch list. */
function watchArtifacts(
  state: PluginState,
  context: TransformContextLike,
  names: readonly string[],
): void {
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

/** `false` for a companion the compiler derived from a document, such as a fragment's refetch query. */
function isAuthored(record: ArtifactRecord, projectDir: string): boolean {
  if (record.source === undefined || record.file === undefined) {
    return true;
  }
  return resolve(record.file) === resolve(projectDir, record.source);
}

/** Builds the JS module for a `.gql`/`.graphql` file matching `@flamme-graphql/content-mapper`'s export surface. */
function buildDocumentModule(
  state: PluginState,
  records: readonly ArtifactRecord[],
  projectDir: string,
): string {
  const lines: string[] = [];
  const specOf = (record: ArtifactRecord): string => {
    const rel = emittedArtifactPath(record.client, record.artifactFile);
    return isVirtualMode(state) && state.emittedFiles.has(rel)
      ? toMemoryId(rel)
      : artifactSpecifier(record);
  };
  const authored = records.filter((record) => isAuthored(record, projectDir));
  for (const record of authored) {
    const spec = specOf(record);
    lines.push(`export { default as ${record.name} } from '${spec}';`);
    const rel = emittedArtifactPath(record.client, record.artifactFile);
    const helpers = readinessHelpersOf(state.emittedFiles.get(rel));
    if (helpers.length > 0) {
      lines.push(`export { ${helpers.join(', ')} } from '${spec}';`);
    }
  }
  const operations = authored.filter((record) => record.kind !== 'fragment');
  const fragments = authored.filter((record) => record.kind === 'fragment');
  if (operations.length === 1 && operations[0] !== undefined) {
    lines.push(`export { default } from '${specOf(operations[0])}';`);
  } else if (operations.length === 0 && fragments.length === 1 && fragments[0] !== undefined) {
    lines.push(`export { default } from '${specOf(fragments[0])}';`);
  }
  return `${lines.join('\n')}\n`;
}

/** Serves a document file that reached the bundler as a module. */
function serveDocumentFile(
  state: PluginState,
  context: TransformContextLike,
  file: string,
  config: ResolvedConfig,
): TransformOutput {
  const records = state.index.allByFile(file);
  if (records.length === 0) {
    return isSchemaFile(config, file) ? { code: 'export {};\n', map: null } : null;
  }
  if (!isVirtualMode(state)) {
    watchArtifacts(
      state,
      context,
      records.map((record) => record.name),
    );
  }
  return { code: buildDocumentModule(state, records, config.projectDir), map: null };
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
    ...new Set(
      scanned.candidates.map((candidate) => documentNameOf(candidate.text) ?? '(unparsable)'),
    ),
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
 * `graphql()` tags and `.gql` import specifiers.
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
  const record = state.recordModules.get(file);
  const rewritten = rewriteFile(code, {
    filename: id.split('?')[0] ?? `${file}.ts`,
    relativePath,
    index: state.index,
    documentExtensions: documentExtensionsOf(config.routing),
    preserveDocumentImports: isVirtualMode(state),
    ...recordOptions(record),
  });
  const documents = rewritten.documents.map((document) => document.name);
  if (record !== undefined) {
    documents.push(record.document);
  }
  const out = rewritten.code;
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
    await ensureLazyPrepared(state);
    return secondaryTransform(state, context, code, id, compiled);
  }
  const { file, query } = splitId(id);
  if (query !== undefined && query.length > 0) {
    return null;
  }
  if (state.config === undefined) {
    return null;
  }
  if (hasDocumentExtension(file, documentExtensionsOf(state.config.routing))) {
    await ensureLazyPrepared(state);
    return serveDocumentFile(state, context, file, state.config);
  }
  if (!/\.(vue|ts|tsx|js|jsx|mts|mjs|cts)$/.test(file)) {
    return null;
  }
  await ensureLazyPrepared(state);
  const relativePath = toPosix(relative(state.config.projectDir, file));
  const record = state.recordModules.get(file);
  let result: ReturnType<typeof rewriteFile>;
  try {
    result = rewriteFile(code, {
      filename: file,
      relativePath,
      index: state.index,
      documentExtensions: documentExtensionsOf(state.config.routing),
      preserveDocumentImports: isVirtualMode(state),
      ...recordOptions(record),
      analyze: (source, filename) => state.analyzer.analyze(source, filename),
    });
  } catch {
    return null;
  }
  if (!result.changed) {
    return null;
  }
  watchArtifacts(state, context, [
    ...result.documents.map((document) => document.name),
    ...(record === undefined ? [] : [record.document]),
  ]);
  return { code: result.code, map: result.map === undefined ? null : viteMap(result.map, file) };
}

/**
 * What a route component's record adds to its rewrite: the typed `usePageQuery()` import, for a
 * record that has a document of its own, and the loader exports of a Nuxt page.
 */
function recordOptions(
  record: RecordModuleLike | undefined,
): Pick<Parameters<typeof rewriteFile>[1], 'pageQueryRecord' | 'pageExports'> {
  if (record === undefined) {
    return {};
  }
  return {
    ...(record.document === '' ? {} : { pageQueryRecord: record.specifier }),
    ...(record.exports === undefined
      ? {}
      : { pageExports: { specifier: record.specifier, names: record.exports } }),
  };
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

/** Throws `FLM1076` when `importer` imports a fragment `.gql` file owned by another component. */
export function assertFragmentOwnershipImport(
  state: PluginState,
  targetFile: string,
  importer: string,
): void {
  if (state.config === undefined || importer.startsWith('\0')) {
    return;
  }
  const cleanTarget = targetFile.split('?', 1)[0] ?? targetFile;
  if (!hasDocumentExtension(cleanTarget, documentExtensionsOf(state.config.routing))) {
    return;
  }
  const cleanImporter = importer.split('?', 1)[0] ?? importer;
  const resolvedTarget = resolve(cleanTarget);
  for (const record of state.index.allByFile(resolvedTarget)) {
    if (record.kind !== 'fragment') {
      continue;
    }
    const violation = fragmentImportViolation({
      projectDir: state.config.projectDir,
      fragmentName: record.name,
      fragmentFile: resolvedTarget,
      importer: cleanImporter,
      mode: state.config.fragmentOwnership,
    });
    if (violation !== undefined) {
      throw new Error(violation);
    }
  }
}

/** `true` when `id` ends with one of the project's configured GraphQL document extensions. */
export function isDocumentImportId(state: PluginState, id: string): boolean {
  if (state.config === undefined) {
    return false;
  }
  const cleanId = id.split('?', 1)[0] ?? id;
  return hasDocumentExtension(cleanId, documentExtensionsOf(state.config.routing));
}

/** Resolves virtual Flamme ids and in-memory generated modules without touching disk `.gql` imports. */
function resolveVirtualOrMemoryId(
  state: PluginState,
  id: string,
  importer?: string,
): string | null {
  if (id === MANIFEST_VIRTUAL_ID) {
    return MANIFEST_RESOLVED_ID;
  }
  if (
    id === ROUTES_VIRTUAL_ID ||
    flammeRuntimeSubpath(id, knownRuntimeDirs(state)) === 'auto-routes'
  ) {
    return ROUTES_RESOLVED_ID;
  }
  if (id === RUNTIME_VIRTUAL_ID) {
    return RUNTIME_RESOLVED_ID;
  }
  if (id === PUBLIC_ROUTES_VIRTUAL_ID) {
    return PUBLIC_ROUTES_RESOLVED_ID;
  }
  if (id.startsWith(MEMORY_PREFIX)) {
    return id;
  }
  if (
    isVirtualMode(state) ||
    importer === RUNTIME_RESOLVED_ID ||
    importer === PUBLIC_ROUTES_RESOLVED_ID ||
    importer === ROUTES_RESOLVED_ID ||
    (importer !== undefined && importer.startsWith(MEMORY_PREFIX))
  ) {
    return resolveMemorySpecifier(
      id,
      importer,
      state.config?.runtimeDir,
      state.emittedFiles,
      state.injectedRuntimeDir === undefined ? [] : [state.injectedRuntimeDir],
    );
  }
  return null;
}

/** The `resolveId` hook: virtual modules, in-memory artifacts, routes, and fragment ownership checks. */
export function runResolveId(state: PluginState, id: string, importer?: string): string | null {
  if (
    importer !== undefined &&
    !importer.startsWith('\0') &&
    state.config !== undefined &&
    (id.startsWith('.') || id.startsWith('/'))
  ) {
    const cleanId = id.split('?', 1)[0] ?? id;
    if (hasDocumentExtension(cleanId, documentExtensionsOf(state.config.routing))) {
      const cleanImporter = importer.split('?', 1)[0] ?? importer;
      const targetFile = id.startsWith('/')
        ? resolve(cleanId)
        : resolve(dirname(cleanImporter), cleanId);
      assertFragmentOwnershipImport(state, targetFile, cleanImporter);
    }
  }
  return resolveVirtualOrMemoryId(state, id, importer);
}

/** The generated `auto-routes.ts` path, or `undefined` before the config is resolved. */
function runRoutesFile(state: PluginState): string | undefined {
  const config = state.config;
  return config === undefined ? undefined : join(config.runtimeDir, ROUTES_SHIM_FILE);
}

/** The inlined `manifest.json` module (dev only, §10.2 `load`). */
async function manifestModule(state: PluginState): Promise<string | null> {
  if (isVirtualMode(state)) {
    const inMemory = state.emittedFiles.get('manifest.json');
    return inMemory === undefined ? 'export default null' : `export default ${inMemory}`;
  }
  const config = state.config;
  if (config === undefined) {
    return null;
  }
  const text = await readFile(join(config.runtimeDir, 'manifest.json'), 'utf8').catch(
    () => undefined,
  );
  return text === undefined ? 'export default null' : `export default ${text}`;
}

/** Loads a generated file from memory first, falling back to `runtimeDir` on disk. */
async function loadGeneratedModule(state: PluginState, relPath: string): Promise<string | null> {
  const inMemory = state.emittedFiles.get(relPath);
  if (inMemory !== undefined) {
    return inMemory;
  }
  const config = state.config;
  if (config === undefined) {
    return null;
  }
  return readFile(join(config.runtimeDir, relPath), 'utf8').catch(() => null);
}

type ViteTransformFn<Options> = (
  source: string,
  file: string,
  options: Options,
) => Promise<{ readonly code: string }>;

function isViteTransformFn<Options>(value: unknown): value is ViteTransformFn<Options> {
  return typeof value === 'function';
}

/** Strips TypeScript syntax from in-memory virtual modules so Vite dev and SSR can execute them directly. */
async function compileVirtualTs(code: string | null, filename: string): Promise<string | null> {
  if (code === null || !filename.endsWith('.ts')) {
    return code;
  }
  const vite: unknown = await import('vite');
  if (typeof vite === 'object' && vite !== null) {
    const oxc: unknown =
      'transformWithOxc' in vite ? Reflect.get(vite, 'transformWithOxc') : undefined;
    if (isViteTransformFn<{ readonly lang: 'ts' }>(oxc)) {
      return (await oxc(code, filename, { lang: 'ts' })).code;
    }
    const esbuild: unknown =
      'transformWithEsbuild' in vite ? Reflect.get(vite, 'transformWithEsbuild') : undefined;
    if (isViteTransformFn<{ readonly loader: 'ts' }>(esbuild)) {
      return (await esbuild(code, filename, { loader: 'ts' })).code;
    }
  }
  throw new Error(
    '@flamme-graphql/vite requires Vite 7 (transformWithEsbuild) or Vite 8 (transformWithOxc) to compile virtual TypeScript modules.',
  );
}

/** Return shape of {@link runLoad}, carrying `moduleSideEffects: false` on virtual artifact modules. */
export type LoadOutput =
  | string
  | {
      readonly code: string;
      readonly map: null;
      readonly moduleSideEffects: false;
    }
  | null;

/** The `load` hook: virtual modules, `.gql` document re-exports, and the manifest module. */
export async function runLoad(
  state: PluginState,
  context: TransformContextLike,
  id: string,
): Promise<LoadOutput> {
  if (needsPreparedModules(state, id)) {
    await ensureLazyPrepared(state);
  }
  if (id === MANIFEST_RESOLVED_ID) {
    return manifestModule(state);
  }
  if (id === RUNTIME_RESOLVED_ID) {
    return compileVirtualTs(
      await loadGeneratedModule(state, 'runtime/index.ts'),
      'runtime/index.ts',
    );
  }
  if (id === PUBLIC_ROUTES_RESOLVED_ID) {
    let source = await loadGeneratedModule(state, 'routes.ts');
    if (source === null) {
      await ensureRoutes(state, true);
      source = await loadGeneratedModule(state, 'routes.ts');
    }
    return compileVirtualTs(source, 'routes.ts');
  }
  if (id === ROUTES_RESOLVED_ID) {
    if (isVirtualMode(state)) {
      let source = state.emittedFiles.get(ROUTES_SHIM_FILE) ?? null;
      if (source === null) {
        await ensureRoutes(state, true);
        source = state.emittedFiles.get(ROUTES_SHIM_FILE) ?? null;
      }
      return compileVirtualTs(source, ROUTES_SHIM_FILE);
    }
    const file = runRoutesFile(state);
    if (file === undefined) {
      return null;
    }
    let source = await readFile(file, 'utf8').catch(() => null);
    if (source === null) {
      await ensureRoutes(state, true);
      source = await readFile(file, 'utf8').catch(() => null);
    }
    return compileVirtualTs(source, ROUTES_SHIM_FILE);
  }
  const memoryRel = fromMemoryId(id);
  if (memoryRel !== undefined) {
    const code = await compileVirtualTs(state.emittedFiles.get(memoryRel) ?? null, memoryRel);
    if (code === null) {
      return null;
    }
    if (isSideEffectFreeMemoryModule(memoryRel)) {
      return { code, map: null, moduleSideEffects: false };
    }
    return code;
  }
  const { file, query } = splitId(id);
  if (
    (query === undefined || query.length === 0) &&
    state.config !== undefined &&
    hasDocumentExtension(file, documentExtensionsOf(state.config.routing))
  ) {
    const records = state.index.allByFile(file);
    if (records.length > 0) {
      if (!isVirtualMode(state)) {
        watchArtifacts(
          state,
          context,
          records.map((record) => record.name),
        );
      }
      return buildDocumentModule(state, records, state.config.projectDir);
    }
    if (isSchemaFile(state.config, file)) {
      return 'export {};\n';
    }
  }
  return null;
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
  runner.enqueue({ file: event.file, type: event.type });
  const extensions = state.config === undefined ? [] : documentExtensionsOf(state.config.routing);
  return hasDocumentExtension(event.file, extensions) ? [] : undefined;
}

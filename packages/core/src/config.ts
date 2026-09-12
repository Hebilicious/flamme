/**
 * Configuration loading and resolution (`spec/spec.md` §4.1): the config file,
 * its defaults, validation, and the plugin `config` hook seam.
 */

import { existsSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import type { CachePolicy } from './contract.js';
import { ConfigError, errorMessage } from './diagnostics.js';
import type { Diagnostic } from './diagnostics.js';

export { ConfigError };
import { matchesAny } from './glob.js';
import type { SchemaIndex } from './schema.js';
import { toPosix } from './offsets.js';

/** Custom scalar mapping. `type` is the TS type; `module` emits an import. */
export interface ScalarConfig {
  /** TypeScript type of a parsed value. */
  readonly type: string;
  /** Module to import `type` from (e.g. `decimal.js`). */
  readonly module?: string;
  /** Import as a default export. */
  readonly default?: boolean;
}

/** Per-type cache-key configuration. */
export interface TypeConfig {
  /** Fields that make up the record id, in order. */
  readonly keys?: readonly string[];
}

/** Where a plugin reports a diagnostic. Implemented by the pipeline; a plugin never throws one. */
export interface DiagnosticSink {
  /** Records one diagnostic. */
  report(diagnostic: Diagnostic): void;
}

/** What `beforeEmit`/`afterEmit` receive: the resolved config, the documents and the output tree. */
export interface EmitContext {
  readonly config: ResolvedConfig;
  readonly documents: readonly unknown[];
  readonly runtimeDir: string;
  readonly written: readonly string[];
}

/** Compiler plugin hooks. Node-only; every hook is optional (§4.1.2). */
export interface CompilerPlugin {
  /** Plugin name, used in diagnostics and debug output. */
  readonly name: string;
  /** May return a modified config; `undefined` keeps the current one. */
  config?(config: HoudiniVueConfig): HoudiniVueConfig | undefined;
  /** Observes or replaces the schema index before compilation. */
  schema?(schema: SchemaIndex, projectDir: string): void;
  /** May add documents; called once after extraction. */
  afterExtract?(documents: readonly unknown[], projectDir: string): void;
  /** Per-document validation; reports diagnostics through the sink. */
  validate?(document: unknown, diagnostics: DiagnosticSink): void;
  /** Runs before the generated tree is written. */
  beforeEmit?(context: EmitContext): void;
  /** Runs after the generated tree is written. */
  afterEmit?(context: EmitContext): void;
}

/** The user-facing config, exactly the shape `defineConfig` accepts (§4.1). */
export interface HoudiniVueConfig {
  /** Path to an SDL file. Relative to `projectDir`. Takes precedence over `url`/`schema`. */
  readonly schemaPath?: string;
  /** Introspection JSON file path, an introspection object, or an in-memory SDL string. */
  readonly schema?: string | Readonly<Record<string, unknown>>;
  /** Endpoint to introspect when no schema file exists. `/graphql` for the PoC fixture. */
  readonly url?: string;
  /** Headers sent with an introspection request. */
  readonly headers?: Readonly<Record<string, string>>;
  /** Glob(s) to discover documents in. */
  readonly include?: readonly string[];
  /** Globs excluded from discovery. */
  readonly exclude?: readonly string[];
  /** App root. Defaults to the config file's directory. */
  readonly projectDir?: string;
  /** Generated directory. Defaults to `<projectDir>/.houdini-vue`. */
  readonly runtimeDir?: string;
  /** Custom scalar mapping. */
  readonly scalars?: Readonly<Record<string, ScalarConfig>>;
  /** Per-type cache-key configuration. */
  readonly types?: Readonly<Record<string, TypeConfig>>;
  /** Fallback key fields for every type. Default `['id']`. */
  readonly defaultKeys?: readonly string[];
  /** Cache policy baked into every query artifact. */
  readonly defaultCachePolicy?: CachePolicy;
  /** `partial` baked into every query artifact. */
  readonly defaultPartial?: boolean;
  /** `mode` for a bare `@paginate`. */
  readonly defaultPaginateMode?: 'SinglePage' | 'Infinite';
  /** Position of a generated list insert without `@prepend`/`@append`. */
  readonly defaultListPosition?: 'first' | 'last';
  /** Target of a generated list operation without `@listTarget`. */
  readonly defaultListTarget?: 'all' | 'single';
  /** Project-wide fragment masking default. */
  readonly defaultFragmentMasking?: 'enable' | 'disable';
  /** Verbosity of the compiler's own reporting. */
  readonly logLevel?: 'error' | 'warn' | 'info' | 'debug';
  /** Compiler plugin hooks. Node-only; see §4.1.2. */
  readonly plugins?: readonly CompilerPlugin[];
}

/** What `loadConfig` returns: every option resolved, no `undefined` left. */
export interface ResolvedConfig extends HoudiniVueConfig {
  readonly projectDir: string;
  readonly runtimeDir: string;
  readonly include: readonly string[];
  readonly exclude: readonly string[];
  readonly types: Readonly<Record<string, TypeConfig>>;
  readonly defaultKeys: readonly string[];
  readonly defaultCachePolicy: CachePolicy;
  readonly defaultPartial: boolean;
  readonly defaultPaginateMode: 'SinglePage' | 'Infinite';
  readonly defaultListPosition: 'first' | 'last';
  readonly defaultListTarget: 'all' | 'single';
  readonly defaultFragmentMasking: 'enable' | 'disable';
  readonly scalars: Readonly<Record<string, ScalarConfig>>;
  readonly logLevel: 'error' | 'warn' | 'info' | 'debug';
  readonly plugins: readonly CompilerPlugin[];
}

/** Config file names searched in `projectDir`, in order. */
export const CONFIG_FILE_NAMES = ['houdini-vue.config.ts', 'graphql.config.ts'] as const;

/** Default discovery globs: named extensions so a stray `README.md` is never scanned. */
export const DEFAULT_INCLUDE = ['src/**/*.{vue,ts,tsx,graphql,gql}'] as const;

/** Default excludes; `<runtimeDir>` is substituted with the resolved directory name. */
export const DEFAULT_EXCLUDE = ['**/*.d.ts', '**/node_modules/**', '<runtimeDir>/**'] as const;

/** Default generated directory name, relative to `projectDir`. */
export const DEFAULT_RUNTIME_DIR = '.houdini-vue';

/** Built-in scalar mapping; `config.scalars` entries take precedence (§4.1). */
export const BUILT_IN_SCALARS: Readonly<Record<string, string>> = {
  String: 'string',
  ID: 'string',
  Int: 'number',
  Float: 'number',
  Boolean: 'boolean',
};

/** True for a plain object, which is all a config default export has to be. */
function isConfigObject(value: unknown): value is HoudiniVueConfig {
  return typeof value === 'object' && value !== null;
}

/** True for a thenable (a Promise default export), which is rejected as a config (A22). */
function isPromiseLike(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || !('then' in value)) {
    return false;
  }
  return typeof value.then === 'function';
}

/** Identity helper that gives the config file full type checking and completion. */
export function defineConfig(config: HoudiniVueConfig): HoudiniVueConfig {
  return config;
}

function assertStringArray(value: unknown, option: string): void {
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string')) {
    throw new ConfigError('HV2001', `"${option}" must be an array of strings.`);
  }
}

function assertOneOf(value: unknown, option: string, allowed: readonly string[]): void {
  if (typeof value !== 'string' || !allowed.includes(value)) {
    throw new ConfigError('HV2001', `"${option}" must be one of ${allowed.join(', ')}.`);
  }
}

/**
 * Fills in every default and validates the result. Throws `ConfigError` with
 * `HV2001` for an invalid option; the schema itself is not touched here.
 */
export function resolveConfig(config: HoudiniVueConfig, projectDir: string): ResolvedConfig {
  if (typeof projectDir !== 'string' || projectDir.length === 0) {
    throw new ConfigError('HV2001', 'A project directory is required to resolve the config.');
  }
  const root = resolve(projectDir);

  for (const option of ['schemaPath', 'url', 'projectDir', 'runtimeDir'] as const) {
    const value = config[option];
    if (value !== undefined && typeof value !== 'string') {
      throw new ConfigError('HV2001', `"${option}" must be a string.`);
    }
  }
  if (
    config.schema !== undefined &&
    typeof config.schema !== 'string' &&
    (typeof config.schema !== 'object' || config.schema === null)
  ) {
    throw new ConfigError('HV2001', '"schema" must be a string or an introspection object.');
  }
  if (config.include !== undefined) {
    assertStringArray(config.include, 'include');
  }
  if (config.exclude !== undefined) {
    assertStringArray(config.exclude, 'exclude');
  }
  if (config.defaultKeys !== undefined) {
    assertStringArray(config.defaultKeys, 'defaultKeys');
  }
  if (config.headers !== undefined && typeof config.headers !== 'object') {
    throw new ConfigError('HV2001', '"headers" must be an object of strings.');
  }
  if (config.headers !== undefined) {
    for (const [name, value] of Object.entries(config.headers)) {
      if (typeof value !== 'string') {
        throw new ConfigError('HV2001', `"headers.${name}" must be a string.`);
      }
    }
  }
  if (config.scalars !== undefined) {
    for (const [name, scalar] of Object.entries(config.scalars)) {
      if (typeof scalar !== 'object' || scalar === null || typeof scalar.type !== 'string') {
        throw new ConfigError('HV2001', `"scalars.${name}" must be an object with a "type" string.`);
      }
      if (scalar.module !== undefined && typeof scalar.module !== 'string') {
        throw new ConfigError('HV2001', `"scalars.${name}.module" must be a string.`);
      }
    }
  }
  if (config.types !== undefined) {
    for (const [name, type] of Object.entries(config.types)) {
      if (typeof type !== 'object' || type === null) {
        throw new ConfigError('HV2001', `"types.${name}" must be an object.`);
      }
      if (type.keys !== undefined) {
        assertStringArray(type.keys, `types.${name}.keys`);
      }
    }
  }
  if (config.defaultCachePolicy !== undefined) {
    assertOneOf(config.defaultCachePolicy, 'defaultCachePolicy', [
      'CacheOrNetwork',
      'NetworkOnly',
      'CacheAndNetwork',
      'CacheOnly',
    ]);
  }
  if (config.defaultPaginateMode !== undefined) {
    assertOneOf(config.defaultPaginateMode, 'defaultPaginateMode', ['SinglePage', 'Infinite']);
  }
  if (config.defaultListPosition !== undefined) {
    assertOneOf(config.defaultListPosition, 'defaultListPosition', ['first', 'last']);
  }
  if (config.defaultListTarget !== undefined) {
    assertOneOf(config.defaultListTarget, 'defaultListTarget', ['all', 'single']);
  }
  if (config.defaultFragmentMasking !== undefined) {
    assertOneOf(config.defaultFragmentMasking, 'defaultFragmentMasking', ['enable', 'disable']);
  }
  if (config.logLevel !== undefined) {
    assertOneOf(config.logLevel, 'logLevel', ['error', 'warn', 'info', 'debug']);
  }
  if (config.plugins !== undefined && !Array.isArray(config.plugins)) {
    throw new ConfigError('HV2001', '"plugins" must be an array of plugin objects.');
  }

  const runtimeDirOption = config.runtimeDir ?? DEFAULT_RUNTIME_DIR;
  const runtimeDir = isAbsolute(runtimeDirOption)
    ? runtimeDirOption
    : resolve(root, runtimeDirOption);
  const runtimeDirName = toPosix(relative(root, runtimeDir)) || DEFAULT_RUNTIME_DIR;

  const include = config.include ?? DEFAULT_INCLUDE;
  // A `runtimeDir` inside `include` is self-defeating: `DEFAULT_EXCLUDE` hides it
  // from discovery, so every document under it is invisible, while the emitter
  // still writes the barrel over the user's own file (A21). Reject it loudly.
  if (!isAbsolute(runtimeDirOption) && overlapsInclude(include, runtimeDirName)) {
    throw new ConfigError(
      'HV2001',
      `"runtimeDir" (${runtimeDirName}) is inside "include"; move it outside the sources or fix the include globs.`,
    );
  }
  const exclude = (config.exclude ?? DEFAULT_EXCLUDE).map((pattern) =>
    pattern.replaceAll('<runtimeDir>', runtimeDirName),
  );

  let schemaPath = config.schemaPath;
  if (schemaPath === undefined && config.schema === undefined && config.url === undefined) {
    // Houdini's convention-based fallback: `./schema.graphql` when it exists.
    if (existsSync(join(root, 'schema.graphql'))) {
      schemaPath = './schema.graphql';
    } else {
      throw new ConfigError(
        'HV2001',
        'No schema source: set one of "schemaPath", "schema" or "url" in houdini-vue.config.ts.',
      );
    }
  }

  return {
    ...config,
    ...(schemaPath === undefined ? {} : { schemaPath }),
    projectDir: root,
    runtimeDir,
    include,
    exclude,
    scalars: config.scalars ?? {},
    types: config.types ?? {},
    defaultKeys: config.defaultKeys ?? ['id'],
    defaultCachePolicy: config.defaultCachePolicy ?? 'CacheOrNetwork',
    defaultPartial: config.defaultPartial ?? false,
    defaultPaginateMode: config.defaultPaginateMode ?? 'SinglePage',
    defaultListPosition: config.defaultListPosition ?? 'last',
    defaultListTarget: config.defaultListTarget ?? 'single',
    defaultFragmentMasking: config.defaultFragmentMasking ?? 'enable',
    logLevel: config.logLevel ?? 'info',
    plugins: config.plugins ?? [],
  };
}

/** True when any include glob could match a source file inside `directory`. */
function overlapsInclude(include: readonly string[], directory: string): boolean {
  if (directory === '.' || directory.length === 0) {
    return true;
  }
  const probes = ['', '/probe.ts', '/probe.gql', '/probe.graphql', '/probe.vue', '/probe.js'];
  return include.some((pattern) =>
    probes.some((probe) => matchesAny([pattern], `${directory}${probe}`)),
  );
}

/** The generated directory as a project-relative posix path (`.houdini-vue`). */
export function runtimeDirRelative(config: ResolvedConfig): string {
  return toPosix(relative(config.projectDir, config.runtimeDir)) || DEFAULT_RUNTIME_DIR;
}

/** Returns the absolute path of the first config file that exists, if any. */
export function findConfigFile(projectDir: string, configFile?: string): string | undefined {
  const root = resolve(projectDir);
  if (configFile !== undefined) {
    const absolute = isAbsolute(configFile) ? configFile : resolve(root, configFile);
    return existsSync(absolute) ? absolute : undefined;
  }
  for (const name of CONFIG_FILE_NAMES) {
    const candidate = join(root, name);
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

/** Options for `loadConfig`; `configFile` overrides the search. */
export interface LoadConfigOptions {
  /** Explicit config file path (absolute or relative to `projectDir`). */
  readonly configFile?: string;
  /** Overrides merged over the file's config, as in `HoudiniVuePluginOptions.config`. */
  readonly overrides?: HoudiniVueConfig;
  /** Directory used when there is no config file at all. Defaults to `projectDir`. */
  readonly fallback?: HoudiniVueConfig;
}

/**
 * Loads `houdini-vue.config.ts` (or `graphql.config.ts`) from `projectDir`,
 * runs every plugin `config` hook in order and resolves the result. The `.ts`
 * file is imported directly: Node 22.18+ strips the types.
 */
export async function loadConfig(
  projectDir: string,
  options: LoadConfigOptions = {},
): Promise<ResolvedConfig> {
  const root = resolve(projectDir);
  const file = findConfigFile(root, options.configFile);
  let config: HoudiniVueConfig = options.fallback ?? {};
  if (file !== undefined) {
    try {
      const loaded: unknown = await import(pathToFileURL(file).href);
      const exported: unknown = Reflect.get(Object(loaded), 'default');
      if (isPromiseLike(exported)) {
        throw new ConfigError(
          'HV2004',
          `"${toPosix(file)}" exports a Promise; export the config object itself (an async config is not awaited, so every option would silently fall back to its default).`,
        );
      }
      if (!isConfigObject(exported)) {
        throw new ConfigError('HV2004', `"${toPosix(file)}" has no default export.`);
      }
      config = exported;
    } catch (error) {
      if (error instanceof ConfigError) {
        throw error;
      }
      throw new ConfigError('HV2004', `Cannot load "${toPosix(file)}": ${errorMessage(error)}`);
    }
  } else if (options.fallback === undefined) {
    throw new ConfigError(
      'HV2004',
      `No ${CONFIG_FILE_NAMES.join(' or ')} found in "${toPosix(root)}".`,
    );
  }
  if (options.overrides !== undefined) {
    config = { ...config, ...options.overrides };
  }
  for (const plugin of config.plugins ?? []) {
    const next = plugin.config?.(config);
    if (next !== undefined) {
      config = next;
    }
  }
  const directory = isAbsolute(projectDir) ? resolve(projectDir) : resolve(dirname(file ?? root));
  return resolveConfig(config, directory);
}

/**
 * Configuration loading and resolution (`spec/spec.md` §4.1): the config file,
 * its defaults, validation, and the plugin `config` hook seam.
 */

import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import type { CachePolicy } from './contract.js';
import { ConfigError, errorMessage, formatDiagnostic, type Diagnostic } from './diagnostics.js';
import { orderByEnforce, pluginFailureDiagnostic, type CompilerPlugin } from './plugins/host.js';
import {
  DEFAULT_LAYOUT_DOCUMENT_FILE,
  DEFAULT_PAGE_DOCUMENT_FILE,
  LAYOUT_MODULE_FILE,
  PAGE_MODULE_FILE,
} from './page-module.js';

export { ConfigError };
/**
 * The plugin contract lives in the host (`./plugins/host.ts`); it is re-exported
 * here because `FlammeConfig.plugins` is where a config file meets it.
 */
export type { CompilerPlugin, DiagnosticSink, EmitContext } from './plugins/host.js';
import { matchesAny } from './glob.js';
import { type FragmentOwnershipMode } from './fragment-ownership.js';
import { toPosix } from './offsets.js';

/** Bivariant scalar codec hook so typed functions like `(value: Date) => string` assign directly. */
export type ScalarCodecFn = {
  bivarianceHack(value: unknown): unknown;
}['bivarianceHack'];

/** Custom scalar mapping. `type` is the TS type; `module` emits an import; `marshal`/`unmarshal` run at runtime. */
export interface ScalarConfig {
  /** TypeScript type of a parsed value. */
  readonly type: string;
  /** Module to import `type` from (e.g. `decimal.js`). */
  readonly module?: string;
  /** Import as a default export. */
  readonly default?: boolean;
  /** Outbound variable marshaller: converts a runtime JS value into its GraphQL wire value. */
  readonly marshal?: ScalarCodecFn;
  /** Inbound response unmarshaller: converts a GraphQL wire value into its runtime JS value. */
  readonly unmarshal?: ScalarCodecFn;
}

/**
 * Per-type root query resolution for `@paginate`, `@refetchable`, missing-field recovery, and
 * client-mode `@defer` on schemas without Relay's `Query.node(id: ID!)`.
 */
export interface ResolveQueryConfig {
  /** Root `Query` field name that resolves one record of this type (e.g. `'user'` or `'product'`). */
  readonly field: string;
  /** Argument name on that root `Query` field. Defaults to `key` or the type's configured key field. */
  readonly arg?: string;
  /** Key field on the type read from cache. Defaults to the type's first configured key field (`'id'`). */
  readonly key?: string;
  /** Optional list-returning root `Query` field for bulk resolution (e.g. `'moves'` or `'abilities'`). */
  readonly batchField?: string;
  /** Argument name on `batchField` accepting a list of keys (e.g. `'slugs'`). Defaults to `'ids'` when `batchField` is set. */
  readonly batchArg?: string;
}

/** Per-type cache-key, embedded-merge, and entity-resolution configuration. */
export interface TypeConfig {
  /** Fields that make up the record id, in order. */
  readonly keys?: readonly string[];
  /**
   * Opts an unkeyed embedded value object into field-level merging across overlapping selections
   * without emitting a selection-mismatch warning. Cannot be combined with non-empty `keys`.
   */
  readonly merge?: boolean;
  /**
   * Root `Query` field that resolves one record of this type on schemas without `Query.node(id: ID!)`.
   * Accepts a root field name (`'user'`) or `{ field, arg?, key? }`.
   */
  readonly resolveQuery?: string | ResolveQueryConfig;
}

/**
 * One GraphQL service of a multi-client project (`spec/spec.md` §4.10).
 *
 * A client owns a schema, the globs that decide which documents are written against it, and the
 * endpoint those documents are sent to. It is the build-time half of the two-endpoint design: the
 * runtime half is `createFlamme({ clients })`, and the generated client names couple the two.
 *
 * The per-client surface deliberately mirrors the project's own schema/glob options. Everything a
 * client cannot own (the project root, the generated directory, the plugin list, the cache defaults
 * and the routing convention) stays at the top level, so the config keeps one meaning per option.
 */
export interface ClientConfig {
  /** Path, glob pattern, or list of paths/globs to SDL files, relative to `projectDir`. */
  readonly schemaPath?: string | readonly string[];
  /** Introspection JSON file path, an introspection object, a `GraphQLSchema` instance, or an in-memory SDL string. */
  readonly schema?: string | object;
  /** Endpoint to introspect when no schema file exists. */
  readonly url?: string;
  /** Headers sent with an introspection request. */
  readonly headers?: Readonly<Record<string, string>>;
  /**
   * Globs that decide which files this client owns. Required when the project declares more than
   * one client: a file that matches two clients, or none, is a diagnostic (`FLM2006`/`FLM2007`),
   * so an omission is never silently resolved in someone's favour.
   */
  readonly include?: readonly string[];
  /** Globs excluded from this client's discovery. */
  readonly exclude?: readonly string[];
  /** Custom scalar mapping for this client's schema. */
  readonly scalars?: Readonly<Record<string, ScalarConfig>>;
  /** Per-type cache-key configuration for this client's schema. */
  readonly types?: Readonly<Record<string, TypeConfig>>;
  /** How `@defer` fragment spreads are executed: `'server'` (incremental delivery) or `'client'` (refetch companion). */
  readonly defer?: 'server' | 'client';
}

/** A `clients` entry with its name and every default applied. */
export interface ResolvedClientConfig extends ClientConfig {
  /** The key in `clients`; also the generated barrel name (`$flamme/<name>`). */
  readonly name: string;
  /** The client's resolved discovery globs. */
  readonly include: readonly string[];
  /** The client's resolved exclude globs. */
  readonly exclude: readonly string[];
  readonly scalars: Readonly<Record<string, ScalarConfig>>;
  readonly types: Readonly<Record<string, TypeConfig>>;
  readonly defer: 'server' | 'client';
}

/**
 * Filesystem routing conventions (`research/routing-report.md`, REQ-1).
 *
 * `src/pages/**` is the route table; this is the only knob the convention needs. It is declared
 * structurally here rather than imported from `@flamme-graphql/router`, because the compiler must not
 * depend on a runtime package: the router's `FlammeRoutingConfig` is assignable to this shape, so a
 * config file can be typed with either.
 *
 * **The convention also owns its page-query surfaces.** A page's `+page.gql` and `+page.ts` (and a
 * layout's `+layout.gql` and `+layout.ts`) are compiler inputs by convention, so `resolveConfig`
 * adds one recursive glob per surface file name under `pagesDir` to the resolved `include` (see
 * `withRoutingDocuments`).
 * A project whose own `include` globs are narrow (for example only `.vue` files) therefore still
 * compiles the document that its page’s loader comes from, without listing it by hand.
 * The retired named-document spelling is not among those surfaces; the route planner reports it as
 * `FLM3007` from its own walk of the pages directory.
 */
export interface RoutingConfig {
  /** Directory that holds the pages, relative to `projectDir`. Default `src/pages`. */
  readonly pagesDir?: string;
  /** Directory that holds Nuxt layouts, relative to `projectDir` (defaults beside `pagesDir`). */
  readonly layoutsDir?: string;
  /** The colocated query document next to a page. Default `+page.gql`. */
  readonly documentFile?: string;
  /** The colocated query document next to a `+layout.vue`. Default `+layout.gql`. */
  readonly layoutDocumentFile?: string;
  /**
   * Every file extension the compiler treats as a GraphQL document: `.gql` and `.graphql` by
   * default. The extension decides four things that have to agree, and this is the one knob they
   * all read:
   *
   * - the **discovery globs** (`include` defaults to `src/**\/*.{vue,ts,tsx,gql,graphql}`, built
   *   from this list);
   * - **extraction**: a file with one of these extensions is a document, whole-file;
   * - the **route document names**: `documentFile`/`layoutDocumentFile` contribute their stem, and
   *   each configured extension makes a name (`+page.gql` → `+page.gql` and `+page.graphql`), so a
   *   page may write its query to whichever extension the project allows;
   * - the **ambient declarations** `ambient.d.ts` writes, one `declare module` per standalone
   *   document file keyed by its actual source filename (`<star>/<basename>`, exporting both the
   *   named and default document handles for operations and fragments);
   * - the **import rewrite**: an `import Doc from './Doc<ext>'` is an artifact import.
   *
   * An entry may be written with or without its leading dot (`'graphql'` and `'.graphql'` are the
   * same extension); the resolved config carries the dotted, lowercased form. Narrowing the list
   * (for example `['.gql']`) makes the other extensions ordinary source files again.
   */
  readonly documentExtensions?: readonly string[];
  /**
   * Which surface a page's query comes from when it declares more than one:
   * `auto` (the default) prefers the colocated document file, `colocated` and
   * `page-module` pick that surface explicitly.
   */
  readonly document?: 'auto' | 'colocated' | 'page-module';
  /**
   * Whether a navigation issues one composed request or one request per document
   * (`research/route-composition-design.md`).
   *
   * - `route` (the default) merges each route record's own primary query with every ancestor
   *   record's into one composed operation, so a layout, a page and a route group cost one request.
   * - `document` keeps one loader per document, byte for byte, which is the escape hatch for a
   *   project with a frozen server-side operation allowlist.
   *
   * A record whose participants cannot be merged (a response-key clash, a variable type clash, a
   * duplicate `@defer` label, a conflicting `@dedupe`) falls back to the per-document topology with
   * a warning whatever this option says.
   */
  readonly compose?: 'route' | 'document';
  /**
   * Whether a generated route's loaders hold the navigation (`await`, the default) or are
   * **background**: the guard commits the navigation and the page renders its own pending state
   * while the read is on the wire (`@flamme-graphql/router`'s `QueryLoaderOptions.background`).
   *
   * A server render cannot paint a pending state, so the option is ignored on the server: the guard
   * awaits a background loader there whatever this says.
   */
  readonly loaders?: 'await' | 'background';
  /**
   * Whose file conventions the pages directory follows.
   *
   * - `flamme` (the default) is Flamme's own route table: `+layout.vue`, `+page.vue`, a page's
   *   `+page.gql`, and the `$flamme/routes` module `createFlammeRouter()` installs.
   * - `nuxt` is a Nuxt `pages/` directory, whose route table Nuxt owns: a page `quotes/[id].vue`
   *   declares its query in the document beside it (`quotes/[id].gql`), a page nests under the page
   *   named after its directory (`quotes.vue` wraps `quotes/*.vue`), and the generator writes one
   *   loader module per page, which the page component exports for vue-router's `DataLoaderPlugin`.
   *   `@flamme-graphql/nuxt` sets it, together with `pagesDir`.
   */
  readonly convention?: 'flamme' | 'nuxt';
  /**
   * Per-route param renames, keyed by the route's path pattern: `{ '/pokemon/:id': { pokemonId:
   * 'id' } }` reads `params.pokemonId` into `$id`. The convention (a param named like the variable)
   * covers everything else.
   */
  readonly params?: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

/**
 * Client cache mode (`FLM-317`).
 *
 * - `'normalized'` (default): full normalized entity cache, fragments, pagination, lists,
 *   `@required`, `@defer`, subscriptions, and automatic capability pruning.
 * - `'document'`: thin document-level cache backed by `@flamme-graphql/vue/document` via
 *   `$flamme/vue`, rejecting normalized-only GraphQL features at compile time (`FLM1083`).
 */
export type CacheMode = 'normalized' | 'document';

/** The user-facing config, exactly the shape `defineConfig` accepts (§4.1). */
export interface FlammeConfig {
  /** Path, glob pattern, or list of paths/globs to SDL files, relative to `projectDir`. Takes precedence over `url`/`schema`. */
  readonly schemaPath?: string | readonly string[];
  /** Introspection JSON file path, an introspection object, a `GraphQLSchema` instance, or an in-memory SDL string. */
  readonly schema?: string | object;
  /** Endpoint to introspect when no schema file exists. `/graphql` for the PoC fixture. */
  readonly url?: string;
  /** Headers sent with an introspection request. */
  readonly headers?: Readonly<Record<string, string>>;
  /** Glob(s) to discover documents in. */
  readonly include?: readonly string[];
  /** Globs excluded from discovery. */
  readonly exclude?: readonly string[];
  /**
   * Two or more GraphQL services in one app (`spec/spec.md` §4.10): name → its schema source and
   * the globs that decide which documents belong to it.
   *
   * A document belongs to exactly one client at build time, which is what makes its validation, its
   * types and its cache keys unambiguous. A file that matches two clients, or none, is a diagnostic
   * (`FLM2006`/`FLM2007`). `clients` and the top-level `schemaPath`/`schema`/`url`/`headers`/
   * `include`/`exclude`/`scalars`/`types` are mutually exclusive: with `clients`, every one of those
   * decisions is per client.
   */
  readonly clients?: Readonly<Record<string, ClientConfig>>;
  /** App root. Defaults to the config file's directory. */
  readonly projectDir?: string;
  /** Generated directory. Defaults to `<projectDir>/.flamme`. */
  readonly runtimeDir?: string;
  /** Custom scalar mapping. */
  readonly scalars?: Readonly<Record<string, ScalarConfig>>;
  /** Per-type cache-key configuration. */
  readonly types?: Readonly<Record<string, TypeConfig>>;
  /** Fallback key fields for every type. Default `['id']`. */
  readonly defaultKeys?: readonly string[];
  /**
   * Cache implementation wired into the generated `$flamme/vue` entry (`'normalized'` by default,
   * or `'document'` for a lightweight document-level cache that rejects normalized-only features
   * with `FLM1083`).
   */
  readonly cacheMode?: CacheMode;
  /** Cache policy baked into every query artifact. */
  readonly defaultCachePolicy?: CachePolicy;
  /** `mode` for a bare `@paginate`; `Infinite`, matching Houdini. */
  readonly defaultPaginateMode?: 'SinglePage' | 'Infinite';
  /** Position of a generated list insert without `@prepend`/`@append`. */
  readonly defaultListPosition?: 'first' | 'last';
  /** Target of a generated list operation without `@listTarget`. */
  readonly defaultListTarget?: 'all' | 'single';
  /** Project-wide fragment masking default. */
  readonly defaultFragmentMasking?: 'enable' | 'disable';
  /**
   * Enforces 1:1 fragment-to-component ownership (`FLM1075`/`FLM1076`).
   *
   * - `'auto'` (default): enforces ownership whenever the project contains `.vue` components.
   * - `'component'`: always requires every fragment `.gql` file to sit beside its owning `.vue`.
   * - `'off'`: disables Vue component ownership checks.
   */
  readonly fragmentOwnership?: FragmentOwnershipMode;
  /** Print eligible leaf fragment fields directly in operations, preserving the masked selection. */
  readonly inlineLeafFragments?: boolean;
  /**
   * How `@defer` fragment spreads are executed: `'server'` (default, incremental delivery) or
   * `'client'` (compiler strips `@defer` spreads from the wire operation and fetches them via
   * refetch companions on the client).
   */
  readonly defer?: 'server' | 'client';
  /**
   * Filesystem routing conventions (`research/routing-report.md`): the pages directory, the
   * colocated document name and the per-route param renames. Read by the generator, validated here.
   */
  readonly routing?: RoutingConfig;
  /** Verbosity of the compiler's own reporting. */
  readonly logLevel?: 'error' | 'warn' | 'info' | 'debug';
  /** Compiler plugin hooks. Node-only; see `./plugins/host.ts` and §4.1.2. */
  readonly plugins?: readonly CompilerPlugin[];
}

/** What `loadConfig` returns: every option resolved, no `undefined` left. */
export interface ResolvedConfig extends FlammeConfig {
  readonly projectDir: string;
  readonly runtimeDir: string;
  readonly include: readonly string[];
  readonly exclude: readonly string[];
  readonly types: Readonly<Record<string, TypeConfig>>;
  readonly defaultKeys: readonly string[];
  readonly cacheMode: CacheMode;
  readonly defaultCachePolicy: CachePolicy;
  readonly defaultPaginateMode: 'SinglePage' | 'Infinite';
  readonly defaultListPosition: 'first' | 'last';
  readonly defaultListTarget: 'all' | 'single';
  readonly defaultFragmentMasking: 'enable' | 'disable';
  readonly fragmentOwnership: FragmentOwnershipMode;
  readonly inlineLeafFragments: boolean;
  readonly defer: 'server' | 'client';
  readonly scalars: Readonly<Record<string, ScalarConfig>>;
  readonly logLevel: 'error' | 'warn' | 'info' | 'debug';
  readonly plugins: readonly CompilerPlugin[];
  /**
   * The resolved `clients`, in declaration order. Absent for a single-schema project, whose
   * generated tree keeps the shape it has always had (`spec/spec.md` §4.10).
   */
  readonly clients?: Readonly<Record<string, ResolvedClientConfig>>;
  /**
   * The client this config describes, when it is a per-client projection produced by
   * {@link clientConfig}. Every driver that compiles one client reads it: the native request bakes
   * it into the artifact literals, and the tree the driver writes is nested under that name.
   */
  readonly clientName?: string;
}

/** Config file names searched in `projectDir`, in order. */
export const CONFIG_FILE_NAMES = ['flamme.config.ts', 'graphql.config.ts'] as const;

/** The document extensions a project gets without configuring any. */
export const DEFAULT_DOCUMENT_EXTENSIONS = ['.gql', '.graphql'] as const;

/**
 * Default discovery globs: named extensions so a stray `README.md` is never scanned.
 *
 * `resolveConfig` rebuilds the document half of the brace from `routing.documentExtensions`; this
 * constant is what a caller with no resolved config falls back to (the Vite plugin's HMR ownership
 * rule, a package that has not loaded a config file).
 */
export const DEFAULT_INCLUDE = ['src/**/*.{gql,graphql,vue}'] as const;

/** Default excludes; `<runtimeDir>` is substituted with the resolved directory name. */
export const DEFAULT_EXCLUDE = ['**/*.d.ts', '**/node_modules/**', '<runtimeDir>/**'] as const;

/** Default generated directory name, relative to `projectDir`. */
export const DEFAULT_RUNTIME_DIR = '.flamme';

/** Built-in scalar mapping; `config.scalars` entries take precedence (§4.1). */
export const BUILT_IN_SCALARS: Readonly<Record<string, string>> = {
  String: 'string',
  ID: 'string',
  Int: 'number',
  Float: 'number',
  Boolean: 'boolean',
};

/** True for a plain object, which is all a config default export has to be. */
function isConfigObject(value: unknown): value is FlammeConfig {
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
export function defineConfig(config: FlammeConfig): FlammeConfig {
  return config;
}

/**
 * Every document extension in effect, from a resolved or unresolved `routing` object.
 *
 * A routing object that names no extensions gets {@link DEFAULT_DOCUMENT_EXTENSIONS}; an empty list
 * is a config error (`resolveConfig` rejects it), so a caller that reads this directly never has to
 * decide what "no extensions" would mean.
 */
export function documentExtensionsOf(routing: unknown): readonly string[] {
  const record = typeof routing === 'object' && routing !== null ? routing : {};
  const value: unknown = Reflect.get(record, 'documentExtensions');
  if (!Array.isArray(value)) {
    return DEFAULT_DOCUMENT_EXTENSIONS;
  }
  const normalized = value
    .filter((entry): entry is string => typeof entry === 'string')
    .map(normalizeDocumentExtension)
    .filter((entry): entry is string => entry !== undefined);
  return normalized.length === 0 ? DEFAULT_DOCUMENT_EXTENSIONS : [...new Set(normalized)];
}

/** One extension in its canonical spelling: lowercased and dotted (`gql` → `.gql`). */
function normalizeDocumentExtension(value: string): string | undefined {
  const trimmed = value.trim().toLowerCase();
  const dotted = trimmed.startsWith('.') ? trimmed : `.${trimmed}`;
  return /^\.[a-z0-9]+$/u.test(dotted) ? dotted : undefined;
}

/**
 * The document file names one routing role accepts, in the order they are tried.
 *
 * `documentFile`/`layoutDocumentFile` name the file and its extension supplies the stem
 * (`+page.gql` → `+page`); every configured extension then spells one name (`+page.gql` and
 * `+page.graphql`). A project that sets a document file whose extension is not configured still
 * gets its stem, with the configured extensions.
 */
export function documentFileNames(routing: unknown, role: 'page' | 'layout'): readonly string[] {
  const record = typeof routing === 'object' && routing !== null ? routing : {};
  const configured: unknown = Reflect.get(
    record,
    role === 'page' ? 'documentFile' : 'layoutDocumentFile',
  );
  const fallback = role === 'page' ? DEFAULT_PAGE_DOCUMENT_FILE : DEFAULT_LAYOUT_DOCUMENT_FILE;
  const name =
    typeof configured === 'string' && configured.length > 0 && !configured.includes('/')
      ? configured
      : fallback;
  const at = name.lastIndexOf('.');
  const stem = at > 0 ? name.slice(0, at) : name;
  return documentExtensionsOf(record).map((extension) => `${stem}${extension}`);
}

/** `true` when `path`'s extension is one of the configured document extensions. */
export function hasDocumentExtension(path: string, extensions: readonly string[]): boolean {
  const lower = path.toLowerCase();
  return extensions.some((extension) => lower.endsWith(extension));
}

function assertNonEmptyString(value: unknown, option: string): void {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ConfigError('FLM2001', `"${option}" must be a non-empty string.`);
  }
}

/** Validates `schemaPath`: a string or a non-empty array of strings. */
function assertSchemaPath(value: unknown, label: string): void {
  if (typeof value === 'string') {
    return;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) {
      throw new ConfigError('FLM2001', `"${label}" must be a non-empty array of strings.`);
    }
    for (const item of value) {
      if (typeof item !== 'string') {
        throw new ConfigError('FLM2001', `"${label}" must be a string or an array of strings.`);
      }
    }
    return;
  }
  throw new ConfigError('FLM2001', `"${label}" must be a string or an array of strings.`);
}

/** Formats a single or multi-file `schemaPath` for diagnostic locations. */
export function formatSchemaPath(
  schemaPath: string | readonly string[] | undefined,
): string | undefined {
  if (schemaPath === undefined) {
    return undefined;
  }
  return typeof schemaPath === 'string' ? schemaPath : schemaPath.join(', ');
}

function assertStringArray(value: unknown, option: string): void {
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string')) {
    throw new ConfigError('FLM2001', `"${option}" must be an array of strings.`);
  }
}
function assertTypes(types: Readonly<Record<string, TypeConfig>>, prefix: string): void {
  for (const [name, type] of Object.entries(types)) {
    if (typeof type !== 'object' || type === null) {
      throw new ConfigError('FLM2001', `"${prefix}.${name}" must be an object.`);
    }
    if (type.keys !== undefined) {
      assertStringArray(type.keys, `${prefix}.${name}.keys`);
    }
    if (type.merge !== undefined && typeof type.merge !== 'boolean') {
      throw new ConfigError('FLM2001', `"${prefix}.${name}.merge" must be a boolean.`);
    }
    if (type.merge === true && type.keys !== undefined && type.keys.length > 0) {
      throw new ConfigError(
        'FLM2001',
        `"${prefix}.${name}.merge" cannot be true when "keys" is non-empty: keyed types already normalize and merge by record id.`,
      );
    }
    if (type.resolveQuery !== undefined) {
      if (typeof type.resolveQuery === 'string') {
        assertNonEmptyString(type.resolveQuery, `${prefix}.${name}.resolveQuery`);
      } else if (typeof type.resolveQuery === 'object' && type.resolveQuery !== null) {
        assertNonEmptyString(type.resolveQuery.field, `${prefix}.${name}.resolveQuery.field`);
        if (type.resolveQuery.arg !== undefined) {
          assertNonEmptyString(type.resolveQuery.arg, `${prefix}.${name}.resolveQuery.arg`);
        }
        if (type.resolveQuery.key !== undefined) {
          assertNonEmptyString(type.resolveQuery.key, `${prefix}.${name}.resolveQuery.key`);
        }
        if (type.resolveQuery.batchField !== undefined) {
          assertNonEmptyString(
            type.resolveQuery.batchField,
            `${prefix}.${name}.resolveQuery.batchField`,
          );
        }
        if (type.resolveQuery.batchArg !== undefined) {
          assertNonEmptyString(
            type.resolveQuery.batchArg,
            `${prefix}.${name}.resolveQuery.batchArg`,
          );
          if (type.resolveQuery.batchField === undefined) {
            throw new ConfigError(
              'FLM2001',
              `"${prefix}.${name}.resolveQuery.batchArg" requires "batchField".`,
            );
          }
        }
      } else {
        throw new ConfigError(
          'FLM2001',
          `"${prefix}.${name}.resolveQuery" must be a Query field name string or { field, arg?, key?, batchField?, batchArg? }.`,
        );
      }
    }
  }
}

function assertOneOf(value: unknown, option: string, allowed: readonly string[]): void {
  if (typeof value !== 'string' || !allowed.includes(value)) {
    throw new ConfigError('FLM2001', `"${option}" must be one of ${allowed.join(', ')}.`);
  }
}

/**
 * Fills in every default and validates the result. Throws `ConfigError` with
 * `FLM2001` for an invalid option; the schema itself is not touched here.
 */
export function resolveConfig(config: FlammeConfig, projectDir: string): ResolvedConfig {
  if (typeof projectDir !== 'string' || projectDir.length === 0) {
    throw new ConfigError('FLM2001', 'A project directory is required to resolve the config.');
  }
  const baseRoot = resolve(projectDir);

  if (config.schemaPath !== undefined) {
    assertSchemaPath(config.schemaPath, 'schemaPath');
  }
  for (const option of ['url', 'projectDir', 'runtimeDir'] as const) {
    const value = config[option];
    if (value !== undefined && typeof value !== 'string') {
      throw new ConfigError('FLM2001', `"${option}" must be a string.`);
    }
  }
  if (config.projectDir !== undefined && config.projectDir.trim().length === 0) {
    throw new ConfigError('FLM2001', '"projectDir" must be a non-empty string.');
  }
  const root = config.projectDir !== undefined ? resolve(baseRoot, config.projectDir) : baseRoot;
  if (
    config.schema !== undefined &&
    typeof config.schema !== 'string' &&
    (typeof config.schema !== 'object' || config.schema === null)
  ) {
    throw new ConfigError('FLM2001', '"schema" must be a string or an introspection object.');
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
    throw new ConfigError('FLM2001', '"headers" must be an object of strings.');
  }
  if (config.headers !== undefined) {
    for (const [name, value] of Object.entries(config.headers)) {
      if (typeof value !== 'string') {
        throw new ConfigError('FLM2001', `"headers.${name}" must be a string.`);
      }
    }
  }
  if (config.scalars !== undefined) {
    for (const [name, scalar] of Object.entries(config.scalars)) {
      if (typeof scalar !== 'object' || scalar === null || typeof scalar.type !== 'string') {
        throw new ConfigError(
          'FLM2001',
          `"scalars.${name}" must be an object with a "type" string.`,
        );
      }
      if (scalar.module !== undefined && typeof scalar.module !== 'string') {
        throw new ConfigError('FLM2001', `"scalars.${name}.module" must be a string.`);
      }
      if (scalar.marshal !== undefined && typeof scalar.marshal !== 'function') {
        throw new ConfigError('FLM2001', `"scalars.${name}.marshal" must be a function.`);
      }
      if (scalar.unmarshal !== undefined && typeof scalar.unmarshal !== 'function') {
        throw new ConfigError('FLM2001', `"scalars.${name}.unmarshal" must be a function.`);
      }
    }
  }
  if (config.types !== undefined) {
    assertTypes(config.types, 'types');
  }
  if (config.cacheMode !== undefined) {
    assertOneOf(config.cacheMode, 'cacheMode', ['normalized', 'document']);
  }
  if (config.defaultCachePolicy !== undefined) {
    assertOneOf(config.defaultCachePolicy, 'defaultCachePolicy', [
      'CacheOrNetwork',
      'NetworkOnly',
      'CacheAndNetwork',
      'CacheOnly',
    ]);
  }
  if (Reflect.get(config, 'defaultPartial') !== undefined) {
    throw new ConfigError(
      'FLM2001',
      '"defaultPartial" was removed from flamme.config; mark individual queries or fragments with @partial instead.',
    );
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
  if (config.fragmentOwnership !== undefined) {
    assertOneOf(config.fragmentOwnership, 'fragmentOwnership', ['auto', 'component', 'off']);
  }
  if (config.inlineLeafFragments !== undefined && typeof config.inlineLeafFragments !== 'boolean') {
    throw new ConfigError('FLM2001', '"inlineLeafFragments" must be a boolean.');
  }
  if (config.logLevel !== undefined) {
    assertOneOf(config.logLevel, 'logLevel', ['error', 'warn', 'info', 'debug']);
  }
  if (config.plugins !== undefined && !Array.isArray(config.plugins)) {
    throw new ConfigError('FLM2001', '"plugins" must be an array of plugin objects.');
  }
  if (config.defer !== undefined) {
    assertOneOf(config.defer, 'defer', ['server', 'client']);
  }
  if (config.routing !== undefined) {
    assertRouting(config.routing);
  }

  const runtimeDirOption = config.runtimeDir ?? DEFAULT_RUNTIME_DIR;
  const runtimeDir = isAbsolute(runtimeDirOption)
    ? runtimeDirOption
    : resolve(root, runtimeDirOption);
  const runtimeDirName = toPosix(relative(root, runtimeDir)) || DEFAULT_RUNTIME_DIR;

  const routing = resolveRouting(config.routing);
  const extensions = documentExtensionsOf(routing);
  const { clients: declaredClients, ...project } = config;
  if (declaredClients !== undefined) {
    if (config.cacheMode === 'document') {
      throw new ConfigError(
        'FLM2001',
        '"cacheMode: \'document\'" cannot be combined with multi-client "clients"; remove "cacheMode: \'document\'" to use the normalized client.',
      );
    }
    assertMultiClientOptions(config);
    const scalars = config.scalars ?? {};
    const types = config.types ?? {};
    const defaultClientInclude = config.include ?? defaultInclude(extensions);
    const clients = resolveClients(declaredClients, {
      root,
      runtimeDirName,
      extensions,
      defaultInclude: defaultClientInclude,
      routing,
      scalars,
      types,
      defer: config.defer ?? 'server',
    });
    const include = [...new Set(Object.values(clients).flatMap((client) => client.include))];
    const exclude = [...new Set(Object.values(clients).flatMap((client) => client.exclude))];
    rejectRuntimeDirInInclude(include, runtimeDirName, extensions, isAbsolute(runtimeDirOption));
    return {
      ...project,
      projectDir: root,
      runtimeDir,
      routing,
      include,
      exclude,
      scalars,
      types,
      clients,
      defaultKeys: config.defaultKeys ?? ['id'],
      cacheMode: config.cacheMode ?? 'normalized',
      defaultCachePolicy: config.defaultCachePolicy ?? 'CacheOrNetwork',
      defaultPaginateMode: config.defaultPaginateMode ?? 'Infinite',
      defaultListPosition: config.defaultListPosition ?? 'last',
      defaultListTarget: config.defaultListTarget ?? 'single',
      defaultFragmentMasking: config.defaultFragmentMasking ?? 'enable',
      fragmentOwnership: config.fragmentOwnership ?? 'auto',
      inlineLeafFragments: config.inlineLeafFragments ?? false,
      defer: config.defer ?? 'server',
      logLevel: config.logLevel ?? 'info',
      plugins: config.plugins ?? [],
    };
  }

  const include = withRoutingDocuments(config.include ?? defaultInclude(extensions), routing);
  rejectRuntimeDirInInclude(
    config.include ?? defaultInclude(extensions),
    runtimeDirName,
    extensions,
    isAbsolute(runtimeDirOption),
  );
  const exclude = (config.exclude ?? DEFAULT_EXCLUDE).map((pattern) =>
    pattern.replaceAll('<runtimeDir>', runtimeDirName),
  );

  let schemaPath = config.schemaPath;
  if (schemaPath === undefined && config.schema === undefined && config.url === undefined) {
    if (existsSync(join(root, 'schema.graphql'))) {
      schemaPath = './schema.graphql';
    } else {
      throw new ConfigError(
        'FLM2001',
        'No schema source: set one of "schemaPath", "schema" or "url" in flamme.config.ts.',
      );
    }
  }

  return {
    ...project,
    ...(schemaPath === undefined ? {} : { schemaPath }),
    projectDir: root,
    runtimeDir,
    routing,
    include,
    exclude,
    scalars: config.scalars ?? {},
    types: config.types ?? {},
    defaultKeys: config.defaultKeys ?? ['id'],
    cacheMode: config.cacheMode ?? 'normalized',
    defaultCachePolicy: config.defaultCachePolicy ?? 'CacheOrNetwork',
    defaultPaginateMode: config.defaultPaginateMode ?? 'Infinite',
    defaultListPosition: config.defaultListPosition ?? 'last',
    defaultListTarget: config.defaultListTarget ?? 'single',
    defaultFragmentMasking: config.defaultFragmentMasking ?? 'enable',
    fragmentOwnership: config.fragmentOwnership ?? 'auto',
    inlineLeafFragments: config.inlineLeafFragments ?? false,
    defer: config.defer ?? 'server',
    logLevel: config.logLevel ?? 'info',
    plugins: config.plugins ?? [],
  };
}

/**
 * Every resolved client, in declaration order; empty for a single-schema project.
 *
 * The generated client names, the runtime registry and every per-client driver read this, so the
 * config is the one place a client's identity comes from (`spec/spec.md` §4.10).
 */
export function clientsOf(config: ResolvedConfig): readonly ResolvedClientConfig[] {
  return Object.values(config.clients ?? {});
}

/** `true` when the project declares more than one client (`config.clients` is present). */
export function isMultiClient(config: ResolvedConfig): boolean {
  return config.clients !== undefined;
}

/**
 * The config one client's native compile reads: its schema source, its globs, its scalar and type
 * overrides, and a `runtimeDir` nested one level under the project's generated directory.
 *
 * Nesting the generated directory is what keeps two clients' trees apart: `$flamme/<name>` resolves
 * through the same wildcard alias the single-schema tree uses, the per-client manifest and persisted
 * manifest sit beside the client's artifacts, and the Rust compiler's own "is this artifact module
 * on disk" probe (`session.rs`) looks in exactly the directory the driver writes to.
 */
export function clientConfig(config: ResolvedConfig, name: string): ResolvedConfig {
  const client = config.clients?.[name];
  if (client === undefined) {
    throw new ConfigError(
      'FLM2001',
      `"${name}" is not one of the project's clients (${Object.keys(config.clients ?? {}).join(', ') || 'none'}).`,
    );
  }
  const { clients: _project, ...project } = config;
  return {
    ...project,
    ...(client.schemaPath === undefined ? {} : { schemaPath: client.schemaPath }),
    ...(client.schema === undefined ? {} : { schema: client.schema }),
    ...(client.url === undefined ? {} : { url: client.url }),
    ...(client.headers === undefined ? {} : { headers: client.headers }),
    include: client.include,
    exclude: client.exclude,
    scalars: client.scalars,
    types: client.types,
    defer: client.defer,
    runtimeDir: join(config.runtimeDir, name),
    clientName: name,
  };
}

/** The generated directory of one client, relative to `projectDir` (`.flamme/shop`). */
export function clientRuntimeDirName(config: ResolvedConfig, name: string): string {
  return toPosix(relative(config.projectDir, join(config.runtimeDir, name)));
}

/**
 * Rejects a `runtimeDir` that overlaps discovery globs, in one place for both config shapes.
 *
 * `absolute` is the caller's answer to "is the generated directory configured as an absolute path?":
 * an absolute directory is outside the project by construction, and a client's generated directory is
 * always the project's own directory plus the client name.
 */
function rejectRuntimeDirInInclude(
  include: readonly string[],
  runtimeDirName: string,
  extensions: readonly string[],
  absolute: boolean,
): void {
  if (!absolute && overlapsInclude(include, runtimeDirName, extensions)) {
    throw new ConfigError(
      'FLM2001',
      `"runtimeDir" (${runtimeDirName}) is inside "include"; move it outside the sources or fix the include globs.`,
    );
  }
}

/**
 * Rejects the combinations `clients` cannot express, before anything is resolved.
 *
 * `clients` and the top-level schema/glob options are mutually exclusive: with two schemas, a bare
 * `include` has no client to belong to, and silently ignoring it would leave documents unowned. The
 * per-client options are validated with the same rules the top-level ones get, and each client must
 * be able to answer "which schema are my documents written against".
 */
function assertMultiClientOptions(config: FlammeConfig): void {
  const clients = config.clients;
  if (typeof clients !== 'object' || clients === null || Array.isArray(clients)) {
    throw new ConfigError('FLM2001', '"clients" must be an object of client configs.');
  }
  const names = Object.keys(clients);
  if (names.length === 0) {
    throw new ConfigError('FLM2001', '"clients" must declare at least one client.');
  }
  const exclusive = [
    'schemaPath',
    'schema',
    'url',
    'headers',
    'include',
    'exclude',
    'scalars',
    'types',
  ] as const;
  for (const option of exclusive) {
    if (config[option] !== undefined) {
      throw new ConfigError(
        'FLM2001',
        `"${option}" cannot be combined with "clients": move it into each client, because a project with two schemas has one "${option}" per client.`,
      );
    }
  }
  for (const name of names) {
    if (!/^[A-Za-z][A-Za-z0-9_]*$/u.test(name)) {
      throw new ConfigError(
        'FLM2001',
        `The client name ${JSON.stringify(name)} must be a TypeScript identifier: it names the generated barrel ("$flamme/${name}") and a key of the runtime's client record.`,
      );
    }
    if (name === 'vue') {
      throw new ConfigError(
        'FLM2001',
        'The client name "vue" is reserved for the generated "$flamme/vue" bindings entry; rename this client in flamme.config.ts.',
      );
    }
    const client = clients[name];
    if (typeof client !== 'object' || client === null || Array.isArray(client)) {
      throw new ConfigError('FLM2001', `"clients.${name}" must be an object.`);
    }
    const clientSchemaPath: unknown = Reflect.get(client, 'schemaPath');
    if (clientSchemaPath !== undefined) {
      assertSchemaPath(clientSchemaPath, `clients.${name}.schemaPath`);
    }
    const clientUrl: unknown = Reflect.get(client, 'url');
    if (clientUrl !== undefined && typeof clientUrl !== 'string') {
      throw new ConfigError('FLM2001', `"clients.${name}.url" must be a string.`);
    }
    const schema: unknown = Reflect.get(client, 'schema');
    if (
      schema !== undefined &&
      typeof schema !== 'string' &&
      (typeof schema !== 'object' || schema === null)
    ) {
      throw new ConfigError(
        'FLM2001',
        `"clients.${name}.schema" must be a string or an introspection object.`,
      );
    }
    for (const option of ['include', 'exclude'] as const) {
      const value: unknown = Reflect.get(client, option);
      if (value !== undefined && !Array.isArray(value)) {
        throw new ConfigError(
          'FLM2001',
          `"clients.${name}.${option}" must be an array of strings.`,
        );
      }
      if (Array.isArray(value) && value.some((entry) => typeof entry !== 'string')) {
        throw new ConfigError(
          'FLM2001',
          `"clients.${name}.${option}" must be an array of strings.`,
        );
      }
    }
    const headers: unknown = Reflect.get(client, 'headers');
    if (headers !== undefined) {
      if (typeof headers !== 'object' || headers === null) {
        throw new ConfigError('FLM2001', `"clients.${name}.headers" must be an object of strings.`);
      }
      for (const [header, value] of Object.entries(headers)) {
        if (typeof value !== 'string') {
          throw new ConfigError('FLM2001', `"clients.${name}.headers.${header}" must be a string.`);
        }
      }
    }
    if (names.length > 1 && Reflect.get(client, 'include') === undefined) {
      throw new ConfigError(
        'FLM2001',
        `"clients.${name}.include" is required: with more than one client, ownership is decided by the globs, and a file that matches two clients or none is a diagnostic (FLM2006/FLM2007).`,
      );
    }
  }
}

/** The context {@link resolveClients} needs from the project-level resolution. */
interface ResolveClientsInput {
  readonly root: string;
  readonly runtimeDirName: string;
  readonly extensions: readonly string[];
  readonly defaultInclude: readonly string[];
  readonly routing: RoutingConfig;
  readonly scalars: Readonly<Record<string, ScalarConfig>>;
  readonly types: Readonly<Record<string, TypeConfig>>;
  readonly defer: 'server' | 'client';
}

/** One resolved client per declaration, in declaration order. */
function resolveClients(
  clients: Readonly<Record<string, ClientConfig>>,
  input: ResolveClientsInput,
): Readonly<Record<string, ResolvedClientConfig>> {
  const names = Object.keys(clients);
  const single = names.length === 1;
  const resolved: Record<string, ResolvedClientConfig> = {};
  for (const name of names) {
    const client = clients[name]!;
    const configured = client.include ?? input.defaultInclude;
    const include = single ? withRoutingDocuments(configured, input.routing) : configured;
    const exclude = (client.exclude ?? DEFAULT_EXCLUDE).map((pattern) =>
      pattern.replaceAll('<runtimeDir>', input.runtimeDirName),
    );
    rejectRuntimeDirInInclude(include, input.runtimeDirName, input.extensions, false);
    const conventionSchema =
      single && existsSync(join(input.root, 'schema.graphql')) ? './schema.graphql' : undefined;
    const hasSchemaSource =
      client.schemaPath !== undefined || client.schema !== undefined || client.url !== undefined;
    if (!hasSchemaSource && conventionSchema === undefined) {
      throw new ConfigError(
        'FLM2001',
        `No schema source for client "${name}": set one of "schemaPath", "schema" or "url" in "clients.${name}".`,
      );
    }
    if (client.defer !== undefined) {
      assertOneOf(client.defer, `clients.${name}.defer`, ['server', 'client']);
    }
    if (client.types !== undefined) {
      assertTypes(client.types, `clients.${name}.types`);
    }
    resolved[name] = {
      ...client,
      name,
      include,
      exclude,
      scalars: client.scalars ?? input.scalars,
      types: client.types ?? input.types,
      defer: client.defer ?? input.defer,
      ...(client.schemaPath === undefined && conventionSchema !== undefined
        ? { schemaPath: conventionSchema }
        : {}),
    };
  }
  return resolved;
}

/**
 * Validates `routing`: an object with a non-empty `pagesDir`, a non-empty `documentFile`, a known
 * `document` choice and string-to-string `params` entries. The plugin re-resolves the same shape
 * defensively (a config file may be loaded by an older compiler), but a typo fails here first.
 */
function assertRouting(value: unknown): void {
  if (typeof value !== 'object' || value === null) {
    throw new ConfigError('FLM2001', '"routing" must be an object.');
  }
  for (const option of ['pagesDir', 'layoutsDir', 'documentFile', 'layoutDocumentFile'] as const) {
    const entry = Reflect.get(value, option);
    if (entry !== undefined && (typeof entry !== 'string' || entry.length === 0)) {
      throw new ConfigError('FLM2001', `"routing.${option}" must be a non-empty string.`);
    }
  }
  const document = Reflect.get(value, 'document');
  if (document !== undefined) {
    assertOneOf(document, 'routing.document', ['auto', 'colocated', 'page-module']);
  }
  const compose = Reflect.get(value, 'compose');
  if (compose !== undefined) {
    assertOneOf(compose, 'routing.compose', ['route', 'document']);
  }
  const loaders = Reflect.get(value, 'loaders');
  if (loaders !== undefined) {
    assertOneOf(loaders, 'routing.loaders', ['await', 'background']);
  }
  const convention = Reflect.get(value, 'convention');
  if (convention !== undefined) {
    assertOneOf(convention, 'routing.convention', ['flamme', 'nuxt']);
  }
  const extensions = Reflect.get(value, 'documentExtensions');
  if (extensions !== undefined) {
    if (!Array.isArray(extensions) || extensions.length === 0) {
      throw new ConfigError(
        'FLM2001',
        '"routing.documentExtensions" must be a non-empty array of extensions (for example [".gql", ".graphql"]).',
      );
    }
    for (const entry of extensions) {
      if (typeof entry !== 'string' || normalizeDocumentExtension(entry) === undefined) {
        throw new ConfigError(
          'FLM2001',
          `"routing.documentExtensions" entry ${JSON.stringify(entry)} is not a file extension (".gql", ".graphql", "gql").`,
        );
      }
    }
  }
  const params = Reflect.get(value, 'params');
  if (params === undefined) {
    return;
  }
  if (typeof params !== 'object' || params === null || Array.isArray(params)) {
    throw new ConfigError('FLM2001', '"routing.params" must be an object of rename maps.');
  }
  for (const [path, renames] of Object.entries(params)) {
    if (typeof renames !== 'object' || renames === null || Array.isArray(renames)) {
      throw new ConfigError('FLM2001', `"routing.params.${path}" must be an object.`);
    }
    for (const [param, variable] of Object.entries(renames)) {
      if (typeof variable !== 'string' || variable.length === 0) {
        throw new ConfigError(
          'FLM2001',
          `"routing.params.${path}.${param}" must be the GraphQL variable name (a string).`,
        );
      }
    }
  }
}

/** The default pages directory; mirrors `@flamme-graphql/router/codegen`'s `DEFAULT_PAGES_DIR`. */
const DEFAULT_ROUTING_PAGES_DIR = 'src/pages';

/** The default Nuxt layouts directory derived beside `pagesDir` (`app/pages` → `app/layouts`). */
export function defaultNuxtLayoutsDir(pagesDir: string): string | undefined {
  const normalized = relativeDirectory(pagesDir);
  if (normalized === undefined) {
    return undefined;
  }
  const slash = normalized.lastIndexOf('/');
  return slash === -1 ? 'layouts' : `${normalized.slice(0, slash)}/layouts`;
}

function resolveRouting(routing: RoutingConfig | undefined): RoutingConfig {
  const configured = typeof routing === 'object' && routing !== null ? routing : {};
  const pagesDir = configured.pagesDir ?? DEFAULT_ROUTING_PAGES_DIR;
  const convention = configured.convention ?? 'flamme';
  const layoutsDir =
    configured.layoutsDir ?? (convention === 'nuxt' ? defaultNuxtLayoutsDir(pagesDir) : undefined);
  return {
    pagesDir,
    ...(layoutsDir === undefined ? {} : { layoutsDir }),
    documentFile: configured.documentFile ?? DEFAULT_PAGE_DOCUMENT_FILE,
    layoutDocumentFile: configured.layoutDocumentFile ?? DEFAULT_LAYOUT_DOCUMENT_FILE,
    documentExtensions: documentExtensionsOf(configured),
    document: configured.document ?? 'auto',
    compose: configured.compose ?? 'route',
    loaders: configured.loaders ?? 'await',
    convention,
    params: configured.params ?? {},
  };
}

/** The default discovery globs for a project that configured none, from its document extensions. */
export function defaultInclude(extensions: readonly string[]): readonly string[] {
  const documents = [
    ...new Set([...extensions.map((extension) => extension.slice(1)), 'vue']),
  ].toSorted();
  return [`src/**/*.{${documents.join(',')}}`];
}

/**
 * Adds the routing convention's colocated documents to the project's `include` globs.
 *
 * A page's `+page.<ext>`/`+page.ts` and a layout's `+layout.<ext>`/`+layout.ts` are inputs because
 * of where they sit, not because a glob names them; a project that narrows `include` to `.vue`
 * files would otherwise get a page whose query silently never compiles (the generator would find no
 * artifact, and an import of the document would be `FLM1017`). One glob is added per configured
 * document extension, so `+page.gql` and `+page.graphql` are both claimed.
 *
 * The retired named-document spelling (`+page.<handle>.gql`) is deliberately **not** an input: this
 * version no longer supports it. The route planner reads the pages directory itself and reports
 * `FLM3007` for such a file, which does not need the compiler to have compiled it.
 *
 * A `pagesDir` that escapes the project, or a document name that is a path rather than a file name,
 * adds nothing: the convention only claims what it can name.
 */
function withRoutingDocuments(
  include: readonly string[],
  routing: RoutingConfig,
): readonly string[] {
  const pagesDir = relativeDirectory(routing.pagesDir ?? DEFAULT_ROUTING_PAGES_DIR);
  if (pagesDir === undefined) {
    return include;
  }
  if (routing.convention === 'nuxt') {
    const extensions = documentExtensionsOf(routing);
    const layoutsDir = relativeDirectory(
      routing.layoutsDir ?? defaultNuxtLayoutsDir(pagesDir) ?? '',
    );
    return [
      ...new Set([
        ...include,
        ...extensions.map((extension) => `${pagesDir}/**/*.page${extension}`),
        `${pagesDir}/**/*.page.ts`,
        ...(layoutsDir === undefined
          ? []
          : [
              ...extensions.map((extension) => `${layoutsDir}/**/*.layout${extension}`),
              `${layoutsDir}/**/*.layout.ts`,
            ]),
      ]),
    ];
  }
  const names = [
    ...documentFileNames(routing, 'page'),
    ...documentFileNames(routing, 'layout'),
    PAGE_MODULE_FILE,
    LAYOUT_MODULE_FILE,
  ].filter((name): name is string => typeof name === 'string');
  const documents = names
    .map((name) => fileName(name))
    .filter((name): name is string => name !== undefined);
  return [...new Set([...include, ...documents.map((name) => `${pagesDir}/**/${name}`)])];
}

/** A project-relative directory glob prefix, or `undefined` for an empty or escaping path. */
function relativeDirectory(value: string): string | undefined {
  const normalized = toPosix(value.trim()).replace(/^\.\//u, '').replace(/\/+$/u, '');
  if (normalized.length === 0 || normalized.startsWith('/') || normalized.startsWith('..')) {
    return undefined;
  }
  return normalized;
}

/** A document file name, or `undefined` when the value names a path instead of a file. */
function fileName(value: string): string | undefined {
  const name = value.trim();
  return name.length === 0 || name.includes('/') ? undefined : name;
}

/** True when any include glob could match a source file inside `directory`. */
function overlapsInclude(
  include: readonly string[],
  directory: string,
  extensions: readonly string[] = DEFAULT_DOCUMENT_EXTENSIONS,
): boolean {
  if (directory === '.' || directory.length === 0) {
    return true;
  }
  const probes = [
    '',
    '/probe.ts',
    '/probe.vue',
    '/probe.js',
    ...extensions.map((extension) => `/probe${extension}`),
  ];
  return include.some((pattern) =>
    probes.some((probe) => matchesAny([pattern], `${directory}${probe}`)),
  );
}

/** The generated directory as a project-relative posix path (`.flamme`). */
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
  /** Overrides merged over the file's config, as in `FlammePluginOptions.config`. */
  readonly overrides?: FlammeConfig;
  /** Directory used when there is no config file at all. Defaults to `projectDir`. */
  readonly fallback?: FlammeConfig;
  /**
   * Plugins appended to the config file's own `plugins` before the `config`
   * hooks run. This is the seam a host that owns a plugin list uses: the Vite
   * plugin passes the compiler plugins its `plugins` option contributed.
   */
  readonly extraPlugins?: readonly CompilerPlugin[];
  /**
   * The array a `config` hook failure is reported into. With a sink, a throwing
   * or rejecting hook becomes an `FLM2005` diagnostic there, the remaining hooks
   * still run, and the caller fails the run the way it fails for any other error
   * diagnostic. Without one the same failure is thrown as a `ConfigError` after
   * every hook has had its turn.
   */
  readonly diagnostics?: Diagnostic[];
}

/**
 * Loads `flamme.config.ts` (or `graphql.config.ts`) from `projectDir`,
 * runs every plugin `config` hook in order and resolves the result. The `.ts`
 * file is imported directly: Node 22.18+ strips the types.
 */
export async function loadConfig(
  projectDir: string,
  options: LoadConfigOptions = {},
): Promise<ResolvedConfig> {
  const root = resolve(projectDir);
  const file = findConfigFile(root, options.configFile);
  let config: FlammeConfig = options.fallback ?? {};
  if (file !== undefined) {
    try {
      const exported: unknown = file.endsWith('.json')
        ? JSON.parse(await readFile(file, 'utf8'))
        : Reflect.get(Object(await import(pathToFileURL(file).href)), 'default');
      if (isPromiseLike(exported)) {
        throw new ConfigError(
          'FLM2004',
          `"${toPosix(file)}" exports a Promise; export the config object itself (an async config is not awaited, so every option would silently fall back to its default).`,
        );
      }
      if (!isConfigObject(exported)) {
        throw new ConfigError('FLM2004', `"${toPosix(file)}" has no default export.`);
      }
      config = exported;
    } catch (error) {
      if (error instanceof ConfigError) {
        throw error;
      }
      throw new ConfigError('FLM2004', `Cannot load "${toPosix(file)}": ${errorMessage(error)}`);
    }
  } else if (options.fallback === undefined) {
    throw new ConfigError(
      'FLM2004',
      `No ${CONFIG_FILE_NAMES.join(' or ')} found in "${toPosix(root)}".`,
    );
  }
  if (options.overrides !== undefined) {
    config = { ...config, ...options.overrides };
  }
  if (options.extraPlugins !== undefined && options.extraPlugins.length > 0) {
    config = { ...config, plugins: [...(config.plugins ?? []), ...options.extraPlugins] };
  }
  const failures: Diagnostic[] = [];
  for (const plugin of orderByEnforce(config.plugins ?? [])) {
    try {
      // oxlint-disable-next-line eslint/no-await-in-loop -- plugin hooks are ordered by contract
      const next = await plugin.config?.(config);
      if (next !== undefined) {
        config = next;
      }
    } catch (error) {
      failures.push(pluginFailureDiagnostic(plugin, 'config', error));
    }
  }
  if (failures.length > 0) {
    if (options.diagnostics === undefined) {
      throw new ConfigError('FLM2005', failures.map(formatDiagnostic).join('\n'));
    }
    options.diagnostics.push(...failures);
  }
  const directory = file !== undefined ? resolve(dirname(file)) : root;
  return resolveConfig(config, directory);
}

/**
 * Compiler-detected and source-scanned project runtime capability flags (`FLM-316`, `FLM-319`).
 *
 * Parses the `runtimeCapabilities` manifest emitted into `.flamme/runtime/index.ts`, merges
 * per-client manifests in multi-client projects, and scans project source files and `package.json`
 * for runtime-only capabilities so `@flamme-graphql/vite` and `flamme inspect --capabilities`
 * share one authoritative detection and attribution model.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { parseSync } from 'oxc-parser';

import type { ResolvedConfig } from './config.js';
import { walkFiles } from './glob.js';
import { analyzeVueSfc } from './sfc.js';

/** The 16 runtime capabilities detected statically from GraphQL documents and `flamme.config.ts`. */
export interface ProjectRuntimeCapabilities {
  readonly abstract: boolean;
  readonly defer: boolean;
  readonly directives: boolean;
  readonly embeddedMerge: boolean;
  readonly fragmentAliases: boolean;
  readonly fragments: boolean;
  readonly lists: boolean;
  readonly loading: boolean;
  readonly multiClient: boolean;
  readonly optimistic: boolean;
  readonly paginate: boolean;
  readonly refetch: boolean;
  readonly required: boolean;
  readonly scalars: boolean;
  readonly subscriptions: boolean;
  readonly uploads: boolean;
}

/** Complete set of 22 runtime capability flags foldable via `FLAMME_CAP_*` in browser builds. */
export interface BuildRuntimeCapabilities extends ProjectRuntimeCapabilities {
  /** SSR snapshot / hydration / streaming serialization (`serialize`, `hydrate`, `applyStreamDelta`). */
  readonly snapshot: boolean;
  /** Window focus / reconnect refetch capability (`refetchOnFocus`, `refetchOnWindowFocus`, `refetchOnReconnect`). */
  readonly windowRefetch: boolean;
  /** Query polling capability (`pollInterval` on `useQuery`). */
  readonly polling: boolean;
  /** Automatic Persisted Queries transport retry & GET query support (`persistedQueries`). */
  readonly apq: boolean;
  /** Local-first store hooks in `@flamme-graphql/vue` (`createFlamme({ local })`, `useMutation` local queue). */
  readonly local: boolean;
  /** Optimistic mutation overlay layers (`mutate({ optimistic })`, `cache.createLayer`, `@optimisticKey`, local-first). */
  readonly optimisticLayers: boolean;
}

/** First-cause attribution explaining why one runtime capability is enabled in a project. */
export interface CapabilityAttribution {
  /** Where the capability was detected (`compiler`, `config`, `source`, or `dependency`). */
  readonly source: 'compiler' | 'config' | 'source' | 'dependency';
  /** Project-relative file path that triggered the capability. */
  readonly file: string;
  /** GraphQL operation or fragment name when triggered by a compiled document. */
  readonly document?: string;
  /** Short human-readable trigger description (directive, option, or symbol). */
  readonly reason: string;
}

/** Baseline manifest with every optional compiler-detected capability disabled. */
export const EMPTY_PROJECT_RUNTIME_CAPABILITIES: ProjectRuntimeCapabilities = Object.freeze({
  abstract: false,
  defer: false,
  directives: false,
  embeddedMerge: false,
  fragmentAliases: false,
  fragments: false,
  lists: false,
  loading: false,
  multiClient: false,
  optimistic: false,
  paginate: false,
  refetch: false,
  required: false,
  scalars: false,
  subscriptions: false,
  uploads: false,
});

/** Ordered keys of {@link ProjectRuntimeCapabilities}, matching Rust emitter output. */
export const PROJECT_RUNTIME_CAPABILITY_KEYS: readonly (keyof ProjectRuntimeCapabilities)[] =
  Object.freeze([
    'abstract',
    'defer',
    'directives',
    'embeddedMerge',
    'fragmentAliases',
    'fragments',
    'lists',
    'loading',
    'multiClient',
    'optimistic',
    'paginate',
    'refetch',
    'required',
    'scalars',
    'subscriptions',
    'uploads',
  ]);

/** Canonical mapping from capability key to its `FLAMME_CAP_*` compile-time define name. */
export const RUNTIME_CAPABILITY_DEFINES: ReadonlyArray<
  readonly [keyof BuildRuntimeCapabilities, string]
> = Object.freeze([
  ['abstract', 'FLAMME_CAP_ABSTRACT'],
  ['apq', 'FLAMME_CAP_APQ'],
  ['defer', 'FLAMME_CAP_DEFER'],
  ['directives', 'FLAMME_CAP_DIRECTIVES'],
  ['embeddedMerge', 'FLAMME_CAP_EMBEDDED_MERGE'],
  ['fragmentAliases', 'FLAMME_CAP_FRAGMENT_ALIASES'],
  ['fragments', 'FLAMME_CAP_FRAGMENTS'],
  ['lists', 'FLAMME_CAP_LISTS'],
  ['loading', 'FLAMME_CAP_LOADING'],
  ['local', 'FLAMME_CAP_LOCAL'],
  ['multiClient', 'FLAMME_CAP_MULTI_CLIENT'],
  ['optimistic', 'FLAMME_CAP_OPTIMISTIC'],
  ['optimisticLayers', 'FLAMME_CAP_OPTIMISTIC_LAYERS'],
  ['paginate', 'FLAMME_CAP_PAGINATE'],
  ['polling', 'FLAMME_CAP_POLLING'],
  ['refetch', 'FLAMME_CAP_REFETCH'],
  ['required', 'FLAMME_CAP_REQUIRED'],
  ['scalars', 'FLAMME_CAP_SCALARS'],
  ['snapshot', 'FLAMME_CAP_SNAPSHOT'],
  ['subscriptions', 'FLAMME_CAP_SUBSCRIPTIONS'],
  ['uploads', 'FLAMME_CAP_UPLOADS'],
  ['windowRefetch', 'FLAMME_CAP_WINDOW_REFETCH'],
]);

const MANIFEST_RE = /export\s+const\s+runtimeCapabilities\s*=\s*\{([\s\S]*?)\}\s*as\s+const/u;

/**
 * Parses the `export const runtimeCapabilities = { ... } as const` manifest emitted by
 * `crates/flamme-core/src/emit.rs` into `runtime/index.ts`, or returns `undefined` if absent.
 */
export function parseRuntimeCapabilities(source: string): ProjectRuntimeCapabilities | undefined {
  const match = MANIFEST_RE.exec(source);
  if (match === null) {
    return undefined;
  }
  const body = match[1] ?? '';
  const values: Record<keyof ProjectRuntimeCapabilities, boolean> = {
    ...EMPTY_PROJECT_RUNTIME_CAPABILITIES,
  };
  let found = 0;
  for (const key of PROJECT_RUNTIME_CAPABILITY_KEYS) {
    const fieldRe = new RegExp(`\\b${key}\\s*:\\s*(true|false)\\b`, 'u');
    const fieldMatch = fieldRe.exec(body);
    if (fieldMatch !== null) {
      values[key] = fieldMatch[1] === 'true';
      found += 1;
    }
  }
  return found === PROJECT_RUNTIME_CAPABILITY_KEYS.length ? Object.freeze(values) : undefined;
}

/** Merges compiler-detected and source-scanned capability flags into the effective Vite build set. */
export function resolveEffectiveBuildCapabilities(
  compilerCaps: ProjectRuntimeCapabilities,
  sourceCaps: ScannedSourceCapabilities,
): BuildRuntimeCapabilities {
  return {
    ...compilerCaps,
    fragments: compilerCaps.fragments || sourceCaps.fragments,
    multiClient: compilerCaps.multiClient || sourceCaps.multiClient,
    snapshot: sourceCaps.snapshot,
    windowRefetch: sourceCaps.windowRefetch,
    polling: sourceCaps.polling,
    apq: sourceCaps.apq,
    local: sourceCaps.local,
    optimisticLayers: compilerCaps.optimistic || sourceCaps.local || sourceCaps.optimisticLayers,
  };
}

/** Merges multiple client capability manifests with logical OR so every client's features survive. */
export function mergeProjectRuntimeCapabilities(
  manifests: readonly ProjectRuntimeCapabilities[],
): ProjectRuntimeCapabilities {
  if (manifests.length === 0) {
    return EMPTY_PROJECT_RUNTIME_CAPABILITIES;
  }
  if (manifests.length === 1) {
    return manifests[0]!;
  }
  const merged: Record<keyof ProjectRuntimeCapabilities, boolean> = {
    ...EMPTY_PROJECT_RUNTIME_CAPABILITIES,
  };
  for (const manifest of manifests) {
    for (const key of PROJECT_RUNTIME_CAPABILITY_KEYS) {
      if (manifest[key]) {
        merged[key] = true;
      }
    }
  }
  return Object.freeze(merged);
}

const DECLARATION_FILE_RE = /\.d\.[cm]?ts$/u;
const HTML_COMMENT_RE = /<!--[\s\S]*?-->/gu;
const VUE_SCRIPT_BLOCK_RE = /<script\b([^>]*)>([\s\S]*?)<\/script>/giu;
const SCRIPT_LANG_RE = /\blang\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/iu;

function isStringLiteralSpecifier(raw: string, specifiers: ReadonlySet<string>): boolean {
  const trimmed = raw.trim();
  if (trimmed.length < 2) {
    return false;
  }
  const quote = trimmed[0];
  if ((quote !== "'" && quote !== '"' && quote !== '`') || trimmed.at(-1) !== quote) {
    return false;
  }
  const inner = trimmed.slice(1, -1);
  if (inner.includes(quote) || inner.includes('\\') || (quote === '`' && inner.includes('${'))) {
    return false;
  }
  return specifiers.has(inner);
}

function hasRuntimeModuleImportInScript(
  filename: string,
  script: string,
  specifiers: ReadonlySet<string>,
): boolean {
  const parsed = parseSync(filename, script);
  for (const imp of parsed.module.staticImports) {
    if (!specifiers.has(imp.moduleRequest.value)) {
      continue;
    }
    if (imp.entries.length === 0 || imp.entries.some((entry) => !entry.isType)) {
      return true;
    }
  }
  for (const exp of parsed.module.staticExports) {
    for (const entry of exp.entries) {
      const request = entry.moduleRequest?.value;
      if (request !== undefined && !entry.isType && specifiers.has(request)) {
        return true;
      }
    }
  }
  for (const dyn of parsed.module.dynamicImports) {
    const raw = script.slice(dyn.moduleRequest.start, dyn.moduleRequest.end);
    if (isStringLiteralSpecifier(raw, specifiers)) {
      return true;
    }
  }
  return false;
}

function mightContainSpecifier(source: string, specifiers: ReadonlySet<string>): boolean {
  if (source.includes('\\')) {
    return true;
  }
  for (const specifier of specifiers) {
    if (source.includes(specifier)) {
      return true;
    }
  }
  return false;
}

/**
 * Checks via `oxc-parser` whether a JS/TS/JSX/TSX/Vue source file contains a real runtime static
 * import, re-export, or literal dynamic `import(...)` targeting one of `specifiers` (ignoring
 * comments, strings, `.d.ts` files, `import type`, `export type`, `typeof import(...)`, and
 * concatenated dynamic import expressions).
 */
export function hasRuntimeModuleImport(
  relativePath: string,
  source: string,
  specifiers: ReadonlySet<string>,
): boolean {
  if (DECLARATION_FILE_RE.test(relativePath) || !mightContainSpecifier(source, specifiers)) {
    return false;
  }
  if (relativePath.endsWith('.vue')) {
    try {
      const analysis = analyzeVueSfc(source, relativePath);
      for (const block of analysis.scripts) {
        if (
          hasRuntimeModuleImportInScript(`${relativePath}.${block.lang}`, block.content, specifiers)
        ) {
          return true;
        }
      }
      return false;
    } catch {
      const withoutComments = source.replace(HTML_COMMENT_RE, '');
      for (const match of withoutComments.matchAll(VUE_SCRIPT_BLOCK_RE)) {
        const attrs = match[1] ?? '';
        const script = match[2] ?? '';
        const langMatch = SCRIPT_LANG_RE.exec(attrs);
        const lang = (langMatch?.[1] ?? langMatch?.[2] ?? langMatch?.[3] ?? 'js').toLowerCase();
        const ext = lang === 'ts' || lang === 'tsx' || lang === 'jsx' ? lang : 'js';
        if (hasRuntimeModuleImportInScript(`${relativePath}.${ext}`, script, specifiers)) {
          return true;
        }
      }
      return false;
    }
  }
  return hasRuntimeModuleImportInScript(relativePath, source, specifiers);
}

const SOURCE_SCAN_INCLUDE = ['**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs,vue}'] as const;
const SOURCE_SCAN_EXCLUDE = [
  '**/node_modules/**',
  '**/.git/**',
  '**/.flamme/**',
  '**/dist/**',
  '**/coverage/**',
] as const;

const VIRTUAL_RUNTIME_SPECIFIERS = new Set([
  'virtual:flamme/runtime',
  '$flamme',
  '$flamme/runtime',
  '$flamme/vue',
]);

const SNAPSHOT_USAGE_RE =
  /\b(?:hydrate|hydrateJSON|hydrateMissing|serialize|serializeJSON|serializeChanges|hasSerializedChanges|applyStreamDelta|applyStreamPatch|createSsrStream|trackSsrStreamList|snapshotCapability|createSSRApp|createLocalStore|createLocalFirst|createLocal|FLAMME_STATE|__FLAMME_STATE__)\b|@flamme-graphql\/(?:local|nuxt)\b|\blocal\s*:/u;
const WINDOW_REFETCH_USAGE_RE =
  /\b(?:refetchOnFocus|refetchOnWindowFocus|refetchOnReconnect|windowRefetchCapability)\b/u;
const POLLING_USAGE_RE = /\bpollInterval\b/u;
const APQ_USAGE_RE =
  /\b(?:persistedQueries|persistedQuery|preferGetForQueries|isPersistedQueryMiss)\b/u;
const LOCAL_USAGE_RE =
  /\b(?:createLocalFirst|createLocalStore|createLocal|LOCAL_KEY|localFirstKey)\b|@flamme-graphql\/local\b|\blocal\s*:/u;
const FRAGMENT_USAGE_RE =
  /\b(?:readFragment|writeFragment|subscribeFragment|fragmentStatus|subscribeFragmentStatus|useFragment|useRefetchableFragment|usePaginatedFragment|useDeferredFragment)\b/u;
const MULTI_CLIENT_USAGE_RE =
  /\b(?:FLAMME_CLIENTS_KEY|createClientResolver)\b|\bclients\s*:|\buseFlamme\s*\(\s*[^)\s]/u;
const OPTIMISTIC_LAYERS_USAGE_RE =
  /\b(?:optimistic|createLayer|clearLayer|resolveLayer|removeLayer)\b/u;

/** Source- and dependency-scanned runtime capability flags plus first-cause attributions. */
export interface ScannedSourceCapabilities {
  readonly usesVirtualRuntime: boolean;
  readonly virtualRuntimeFile?: string;
  readonly snapshot: boolean;
  readonly windowRefetch: boolean;
  readonly polling: boolean;
  readonly apq: boolean;
  readonly local: boolean;
  readonly fragments: boolean;
  readonly multiClient: boolean;
  readonly optimisticLayers: boolean;
  readonly causes: Readonly<Partial<Record<keyof BuildRuntimeCapabilities, CapabilityAttribution>>>;
}

async function detectPackageDependencies(projectDir: string): Promise<{
  readonly hasNuxt: boolean;
  readonly hasLocal: boolean;
}> {
  const raw = await readFile(join(projectDir, 'package.json'), 'utf8').catch(() => undefined);
  if (raw === undefined) {
    return { hasNuxt: false, hasLocal: false };
  }
  let hasNuxt = false;
  let hasLocal = false;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      return { hasNuxt: false, hasLocal: false };
    }
    for (const field of ['dependencies', 'devDependencies', 'peerDependencies']) {
      const bag: unknown = Reflect.get(parsed, field);
      if (typeof bag === 'object' && bag !== null) {
        if ('@flamme-graphql/nuxt' in bag) {
          hasNuxt = true;
        }
        if ('@flamme-graphql/local' in bag) {
          hasLocal = true;
        }
      }
    }
  } catch {
    return { hasNuxt: false, hasLocal: false };
  }
  return { hasNuxt, hasLocal };
}

/**
 * Scans project source files and `package.json` for runtime-only capabilities (`snapshot`,
 * `windowRefetch`, `polling`, `apq`, `local`), source-level fallbacks (`fragments`,
 * `multiClient`), and `virtual:flamme/runtime` / `$flamme` imports with first-cause attribution.
 */
export async function scanProjectRuntimeCapabilities(
  config: ResolvedConfig,
): Promise<ScannedSourceCapabilities> {
  const deps = await detectPackageDependencies(config.projectDir);
  const causes: Partial<Record<keyof BuildRuntimeCapabilities, CapabilityAttribution>> = {};

  let usesVirtualRuntime = false;
  let virtualRuntimeFile: string | undefined;
  let snapshot = false;
  let windowRefetch = false;
  let polling = false;
  let apq = false;
  let local = false;
  let fragments = false;
  let multiClient = false;
  let optimisticLayers = false;

  if (deps.hasLocal) {
    local = true;
    causes.local = {
      source: 'dependency',
      file: 'package.json',
      reason: '@flamme-graphql/local dependency',
    };
    optimisticLayers = true;
    causes.optimisticLayers = {
      source: 'dependency',
      file: 'package.json',
      reason: '@flamme-graphql/local dependency',
    };
    snapshot = true;
    causes.snapshot = {
      source: 'dependency',
      file: 'package.json',
      reason: '@flamme-graphql/local dependency',
    };
  }
  if (deps.hasNuxt) {
    snapshot = true;
    causes.snapshot ??= {
      source: 'dependency',
      file: 'package.json',
      reason: '@flamme-graphql/nuxt dependency',
    };
  }

  const exclude = [...SOURCE_SCAN_EXCLUDE, ...config.exclude];
  const files = await walkFiles(
    config.projectDir,
    SOURCE_SCAN_INCLUDE,
    exclude,
    [],
    'flamme.config.ts',
  );
  const contents = await Promise.all(
    files.map((entry) =>
      readFile(entry.absolute, 'utf8')
        .then((text) => ({ relative: entry.relative, text }))
        .catch(() => undefined),
    ),
  );

  for (const item of contents) {
    if (item === undefined) {
      continue;
    }
    if (
      usesVirtualRuntime &&
      snapshot &&
      windowRefetch &&
      polling &&
      apq &&
      local &&
      fragments &&
      multiClient &&
      optimisticLayers
    ) {
      break;
    }
    if (
      !usesVirtualRuntime &&
      hasRuntimeModuleImport(item.relative, item.text, VIRTUAL_RUNTIME_SPECIFIERS)
    ) {
      usesVirtualRuntime = true;
      virtualRuntimeFile = item.relative;
    }
    if (!snapshot) {
      const match = SNAPSHOT_USAGE_RE.exec(item.text);
      if (match !== null) {
        snapshot = true;
        causes.snapshot = {
          source: 'source',
          file: item.relative,
          reason: `matched ${match[0].trim()}`,
        };
      }
    }
    if (!windowRefetch) {
      const match = WINDOW_REFETCH_USAGE_RE.exec(item.text);
      if (match !== null) {
        windowRefetch = true;
        causes.windowRefetch = {
          source: 'source',
          file: item.relative,
          reason: `matched ${match[0].trim()}`,
        };
      }
    }
    if (!polling) {
      const match = POLLING_USAGE_RE.exec(item.text);
      if (match !== null) {
        polling = true;
        causes.polling = {
          source: 'source',
          file: item.relative,
          reason: `matched ${match[0].trim()}`,
        };
      }
    }
    if (!apq) {
      const match = APQ_USAGE_RE.exec(item.text);
      if (match !== null) {
        apq = true;
        causes.apq = {
          source: 'source',
          file: item.relative,
          reason: `matched ${match[0].trim()}`,
        };
      }
    }
    if (!local) {
      const match = LOCAL_USAGE_RE.exec(item.text);
      if (match !== null) {
        local = true;
        causes.local = {
          source: 'source',
          file: item.relative,
          reason: `matched ${match[0].trim()}`,
        };
        if (!optimisticLayers) {
          optimisticLayers = true;
          causes.optimisticLayers = {
            source: 'source',
            file: item.relative,
            reason: `local-first store (${match[0].trim()})`,
          };
        }
      }
    }
    if (!optimisticLayers) {
      const match = OPTIMISTIC_LAYERS_USAGE_RE.exec(item.text);
      if (match !== null) {
        optimisticLayers = true;
        causes.optimisticLayers = {
          source: 'source',
          file: item.relative,
          reason: `matched ${match[0].trim()}`,
        };
      }
    }
    if (!fragments) {
      const match = FRAGMENT_USAGE_RE.exec(item.text);
      if (match !== null) {
        fragments = true;
        causes.fragments = {
          source: 'source',
          file: item.relative,
          reason: `matched ${match[0].trim()}`,
        };
      }
    }
    if (!multiClient) {
      const match = MULTI_CLIENT_USAGE_RE.exec(item.text);
      if (match !== null) {
        multiClient = true;
        causes.multiClient = {
          source: 'source',
          file: item.relative,
          reason: `matched ${match[0].trim()}`,
        };
      }
    }
  }

  return {
    usesVirtualRuntime,
    ...(virtualRuntimeFile === undefined ? {} : { virtualRuntimeFile }),
    snapshot,
    windowRefetch,
    polling,
    apq,
    local,
    fragments,
    multiClient,
    optimisticLayers,
    causes,
  };
}

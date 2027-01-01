/**
 * Browser production build capability detection and Vite `define` generation (`FLM-316`).
 *
 * Combines the compiler-detected `runtimeCapabilities` emitted into `.flamme/runtime/index.ts`
 * with a fast source scan for the three runtime-only capabilities (`snapshot`, `windowRefetch`,
 * `apq`) so Vite 7/8 statically eliminates unused `Client`/`Cache` subsystems in SPAs without any
 * manual user configuration.
 */

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  clientsOf,
  mergeProjectRuntimeCapabilities,
  parseRuntimeCapabilities,
  walkFiles,
  type ProjectRuntimeCapabilities,
  type ResolvedConfig,
} from '@flamme-graphql/core';

/** Complete set of runtime capability flags foldable via `FLAMME_CAP_*` in browser builds. */
export interface BuildRuntimeCapabilities extends ProjectRuntimeCapabilities {
  /** SSR snapshot / hydration / streaming serialization (`serialize`, `hydrate`, `applyStreamDelta`). */
  readonly snapshot: boolean;
  /** Window focus / reconnect refetch capability (`refetchOnWindowFocus`, `refetchOnReconnect`). */
  readonly windowRefetch: boolean;
  /** Automatic Persisted Queries transport retry & GET query support (`persistedQueries`). */
  readonly apq: boolean;
}

/** Per-capability override map, or `false` to disable automatic capability pruning. */
export type RuntimeCapabilitiesOption = false | Partial<BuildRuntimeCapabilities>;

const SOURCE_SCAN_INCLUDE = ['**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs,vue}'] as const;
const SOURCE_SCAN_EXCLUDE = [
  '**/node_modules/**',
  '**/.git/**',
  '**/.flamme/**',
  '**/dist/**',
  '**/coverage/**',
] as const;

const SNAPSHOT_USAGE_RE =
  /\b(?:hydrate|hydrateJSON|hydrateMissing|hydrateCache|hydrateCacheJSON|hydrateCacheMissing|serialize|serializeJSON|serializeChanges|hasSerializedChanges|serializeCache|serializeCacheJSON|serializeCacheChanges|hasSerializedCacheChanges|applyStreamDelta|applyStreamPatch|createSsrStream|trackSsrStreamList|snapshotCapability|createSSRApp|createLocalStore|createLocal|FLAMME_STATE|__FLAMME_STATE__)\b|@flamme-graphql\/(?:local|nuxt)\b|\blocal\s*:/u;
const VIRTUAL_RUNTIME_IMPORT_RE =
  /(?:^|[;\n])\s*import\s+(?!type\b)(?:[^;\n'"]+\s+from\s+)?['"](?:virtual:flamme\/runtime|\$flamme(?:\/runtime)?)['"]|\bimport\s*\(\s*['"](?:virtual:flamme\/runtime|\$flamme(?:\/runtime)?)['"]\s*\)/mu;
const DECLARATION_FILE_RE = /\.d\.[cm]?ts$/u;
const WINDOW_REFETCH_USAGE_RE =
  /\b(?:refetchOnFocus|refetchOnWindowFocus|refetchOnReconnect|windowRefetchCapability)\b/u;
const APQ_USAGE_RE =
  /\b(?:persistedQueries|persistedQuery|preferGetForQueries|isPersistedQueryMiss)\b/u;

const DEFINE_MAP: ReadonlyArray<readonly [keyof BuildRuntimeCapabilities, string]> = [
  ['snapshot', 'FLAMME_CAP_SNAPSHOT'],
  ['loading', 'FLAMME_CAP_LOADING'],
  ['defer', 'FLAMME_CAP_DEFER'],
  ['required', 'FLAMME_CAP_REQUIRED'],
  ['lists', 'FLAMME_CAP_LISTS'],
  ['paginate', 'FLAMME_CAP_PAGINATE'],
  ['optimistic', 'FLAMME_CAP_OPTIMISTIC'],
  ['scalars', 'FLAMME_CAP_SCALARS'],
  ['embeddedMerge', 'FLAMME_CAP_EMBEDDED_MERGE'],
  ['refetch', 'FLAMME_CAP_REFETCH'],
  ['subscriptions', 'FLAMME_CAP_SUBSCRIPTIONS'],
  ['windowRefetch', 'FLAMME_CAP_WINDOW_REFETCH'],
  ['uploads', 'FLAMME_CAP_UPLOADS'],
  ['apq', 'FLAMME_CAP_APQ'],
  ['fragmentAliases', 'FLAMME_CAP_FRAGMENT_ALIASES'],
  ['abstract', 'FLAMME_CAP_ABSTRACT'],
  ['directives', 'FLAMME_CAP_DIRECTIVES'],
];

/** Extracts and merges compiler-detected capability manifests from in-memory or disk runtime files. */
export async function collectCompilerCapabilities(
  config: ResolvedConfig,
  emittedFiles: ReadonlyMap<string, string>,
): Promise<ProjectRuntimeCapabilities | undefined> {
  const manifests: ProjectRuntimeCapabilities[] = [];
  for (const [relPath, content] of emittedFiles) {
    if (relPath === 'runtime/index.ts' || relPath.endsWith('/runtime/index.ts')) {
      const parsed = parseRuntimeCapabilities(content);
      if (parsed !== undefined) {
        manifests.push(parsed);
      }
    }
  }
  if (manifests.length > 0) {
    return mergeProjectRuntimeCapabilities(manifests);
  }
  const diskCandidates =
    config.clients === undefined
      ? [join(config.runtimeDir, 'runtime/index.ts')]
      : clientsOf(config).map((client) => join(config.runtimeDir, client.name, 'runtime/index.ts'));
  const diskContents = await Promise.all(
    diskCandidates.map((file) => readFile(file, 'utf8').catch(() => undefined)),
  );
  for (const content of diskContents) {
    if (content !== undefined) {
      const parsed = parseRuntimeCapabilities(content);
      if (parsed !== undefined) {
        manifests.push(parsed);
      }
    }
  }
  return manifests.length > 0 ? mergeProjectRuntimeCapabilities(manifests) : undefined;
}

/** Checks whether `package.json` depends on an integration package that hydrates internally. */
async function hasHydratingPackageDependency(projectDir: string): Promise<boolean> {
  const raw = await readFile(join(projectDir, 'package.json'), 'utf8').catch(() => undefined);
  if (raw === undefined) {
    return false;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      return false;
    }
    for (const field of ['dependencies', 'devDependencies', 'peerDependencies']) {
      const bag: unknown = Reflect.get(parsed, field);
      if (typeof bag === 'object' && bag !== null) {
        if ('@flamme-graphql/nuxt' in bag || '@flamme-graphql/local' in bag) {
          return true;
        }
      }
    }
  } catch {
    return false;
  }
  return false;
}

/** Scans project source files for runtime-only capability usage (`snapshot`, `windowRefetch`, `apq`) and `virtual:flamme/runtime` imports. */
async function detectSourceCapabilities(config: ResolvedConfig): Promise<{
  readonly usesVirtualRuntime: boolean;
  readonly snapshot: boolean;
  readonly windowRefetch: boolean;
  readonly apq: boolean;
}> {
  let usesVirtualRuntime = false;
  let snapshot = await hasHydratingPackageDependency(config.projectDir);
  let windowRefetch = false;
  let apq = false;
  const exclude = [...SOURCE_SCAN_EXCLUDE, ...config.exclude];
  const files = await walkFiles(
    config.projectDir,
    SOURCE_SCAN_INCLUDE,
    exclude,
    [],
    'flamme.config.ts',
  );
  for (const entry of files) {
    if (usesVirtualRuntime && snapshot && windowRefetch && apq) {
      break;
    }
    // oxlint-disable-next-line eslint/no-await-in-loop -- early-exit short-circuit scan
    const text = await readFile(entry.absolute, 'utf8').catch(() => undefined);
    if (text === undefined) {
      continue;
    }
    if (
      !usesVirtualRuntime &&
      !DECLARATION_FILE_RE.test(entry.relative) &&
      VIRTUAL_RUNTIME_IMPORT_RE.test(text)
    ) {
      usesVirtualRuntime = true;
    }
    if (!snapshot && SNAPSHOT_USAGE_RE.test(text)) {
      snapshot = true;
    }
    if (!windowRefetch && WINDOW_REFETCH_USAGE_RE.test(text)) {
      windowRefetch = true;
    }
    if (!apq && APQ_USAGE_RE.test(text)) {
      apq = true;
    }
  }
  return { usesVirtualRuntime, snapshot, windowRefetch, apq };
}

/** Resolves the effective `FLAMME_CAP_*` Vite `define` map for a browser production build. */
export async function resolveBuildCapabilityDefines(params: {
  readonly config: ResolvedConfig;
  readonly emittedFiles: ReadonlyMap<string, string>;
  readonly option: RuntimeCapabilitiesOption | undefined;
  readonly existingDefine: Readonly<Record<string, unknown>> | undefined;
}): Promise<Record<string, string>> {
  if (params.option === false) {
    return {};
  }
  const compilerCaps = await collectCompilerCapabilities(params.config, params.emittedFiles);
  if (compilerCaps === undefined) {
    return {};
  }
  const sourceCaps = await detectSourceCapabilities(params.config);
  if (!sourceCaps.usesVirtualRuntime && params.option === undefined) {
    return {};
  }
  const effective: BuildRuntimeCapabilities = {
    ...compilerCaps,
    snapshot: sourceCaps.snapshot,
    windowRefetch: sourceCaps.windowRefetch,
    apq: sourceCaps.apq,
    ...params.option,
  };
  const defines: Record<string, string> = {};
  for (const [key, defineName] of DEFINE_MAP) {
    if (params.existingDefine !== undefined && defineName in params.existingDefine) {
      continue;
    }
    defines[defineName] = effective[key] ? 'true' : 'false';
  }
  return defines;
}

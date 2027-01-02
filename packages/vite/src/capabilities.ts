/**
 * Browser production build capability detection and Vite `define` generation (`FLM-316`, `FLM-319`).
 *
 * Combines the compiler-detected `runtimeCapabilities` emitted into `.flamme/runtime/index.ts`
 * with the shared source/dependency scanner from `@flamme-graphql/core` so Vite 7/8 statically
 * eliminates unused `Client`/`Cache`/Vue subsystems in SPAs without any manual user configuration.
 */

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  RUNTIME_CAPABILITY_DEFINES,
  clientsOf,
  mergeProjectRuntimeCapabilities,
  parseRuntimeCapabilities,
  resolveEffectiveBuildCapabilities,
  scanProjectRuntimeCapabilities,
  type BuildRuntimeCapabilities,
  type ProjectRuntimeCapabilities,
  type ResolvedConfig,
} from '@flamme-graphql/core';

export type { BuildRuntimeCapabilities };

/** Per-capability override map, or `false` to disable automatic capability pruning. */
export type RuntimeCapabilitiesOption = false | Partial<BuildRuntimeCapabilities>;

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
  const sourceCaps = await scanProjectRuntimeCapabilities(params.config);
  if (!sourceCaps.usesVirtualRuntime && params.option === undefined) {
    return {};
  }
  const effective: BuildRuntimeCapabilities = {
    ...resolveEffectiveBuildCapabilities(compilerCaps, sourceCaps),
    ...params.option,
  };
  const defines: Record<string, string> = {};
  for (const [key, defineName] of RUNTIME_CAPABILITY_DEFINES) {
    if (params.existingDefine !== undefined && defineName in params.existingDefine) {
      continue;
    }
    defines[defineName] = effective[key] ? 'true' : 'false';
  }
  return defines;
}

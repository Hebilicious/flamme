/**
 * Node ESM loader for direct `.gql`/`.graphql` imports without codegen on disk.
 *
 * Uses Node 22.15+'s synchronous `module.registerHooks` + `stripTypeScriptTypes` to compile a
 * project's GraphQL documents once in memory (`generate(config, { memory: true })`) and serve
 * `.gql`, `.graphql`, `virtual:flamme/runtime`, and `$flamme/*` imports directly from memory.
 */

import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { join, normalize, posix, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  CompileError,
  clientsOf,
  documentExtensionsOf,
  generate,
  hasDocumentExtension,
  hasErrors,
  loadConfig,
  type CompiledArtifact,
  type ResolvedConfig,
} from '@flamme-graphql/core';

const MEM_SCHEME = 'flamme-mem:///';

/** Options for {@link registerFlammeNodeLoader}. */
export interface NodeLoaderOptions {
  /** Project root directory containing `flamme.config.ts`. Defaults to `process.cwd()`. */
  readonly projectDir?: string;
  /** Explicit path to the Flamme config file. */
  readonly configFile?: string;
  /** Pre-resolved config (skips `loadConfig` when supplied). */
  readonly config?: ResolvedConfig;
}

/** Handle returned by {@link registerFlammeNodeLoader}. */
export interface FlammeNodeLoader {
  /** Unregisters the Node module hooks. */
  deregister(): void;
  /** Every compiled artifact in the project. */
  readonly artifacts: readonly CompiledArtifact[];
  /** Every in-memory emitted module keyed by `runtimeDir`-relative path. */
  readonly files: ReadonlyMap<string, string>;
}

function matchMemoryPath(
  candidate: string,
  files: ReadonlyMap<string, string>,
): string | undefined {
  const clean = candidate.replace(/^\/+/, '');
  if (files.has(clean)) {
    return clean;
  }
  if (clean.endsWith('.js') && files.has(`${clean.slice(0, -3)}.ts`)) {
    return `${clean.slice(0, -3)}.ts`;
  }
  if (clean.endsWith('.mjs') && files.has(`${clean.slice(0, -4)}.ts`)) {
    return `${clean.slice(0, -4)}.ts`;
  }
  if (files.has(`${clean}.ts`)) {
    return `${clean}.ts`;
  }
  if (files.has(`${clean}/index.ts`)) {
    return `${clean}/index.ts`;
  }
  return undefined;
}

function readinessHelpers(moduleText: string | undefined): readonly string[] {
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

function schemaFilesOf(config: ResolvedConfig): Set<string> {
  const out = new Set<string>();
  const add = (raw: string | readonly string[] | undefined): void => {
    if (raw === undefined) {
      return;
    }
    const entries = typeof raw === 'string' ? [raw] : raw;
    for (const entry of entries) {
      if (
        !/^\s*(schema|type|interface|union|enum|input|scalar|directive|extend)\b/mu.test(entry) &&
        !/[*?{]/u.test(entry) &&
        !entry.startsWith('!')
      ) {
        out.add(normalize(resolve(config.projectDir, entry)));
      }
    }
  };
  add(config.schemaPath);
  if (typeof config.schema === 'string') {
    add(config.schema);
  }
  for (const client of clientsOf(config)) {
    add(client.schemaPath);
    if (typeof client.schema === 'string') {
      add(client.schema);
    }
  }
  return out;
}

function artifactRelPath(artifact: CompiledArtifact): string {
  return artifact.client === undefined
    ? artifact.artifactFile
    : `${artifact.client}/${artifact.artifactFile}`;
}

function buildDocumentModule(
  artifacts: readonly CompiledArtifact[],
  files: ReadonlyMap<string, string>,
): string {
  const lines: string[] = [];
  for (const artifact of artifacts) {
    const rel = artifactRelPath(artifact);
    const spec = `${MEM_SCHEME}${rel}`;
    lines.push(`export { default as ${artifact.name} } from '${spec}';`);
    const helpers = readinessHelpers(files.get(rel));
    if (helpers.length > 0) {
      lines.push(`export { ${helpers.join(', ')} } from '${spec}';`);
    }
  }
  const ops = artifacts.filter((artifact) => artifact.kind !== 'fragment');
  const frags = artifacts.filter((artifact) => artifact.kind === 'fragment');
  if (ops.length === 1 && ops[0] !== undefined) {
    lines.push(`export { default } from '${MEM_SCHEME}${artifactRelPath(ops[0])}';`);
  } else if (ops.length === 0 && frags.length === 1 && frags[0] !== undefined) {
    lines.push(`export { default } from '${MEM_SCHEME}${artifactRelPath(frags[0])}';`);
  }
  return `${lines.join('\n')}\n`;
}

/** Pure synchronous resolve/load hooks installed by {@link registerFlammeNodeLoader}. */
export interface FlammeNodeLoaderHooks {
  resolve<C extends { readonly parentURL?: string | undefined }>(
    specifier: string,
    context: C,
    nextResolve: (specifier: string, context: C) => unknown,
  ): unknown;
  load<C extends object>(
    url: string,
    context: C,
    nextLoad: (url: string, context: C) => unknown,
  ): unknown;
}

/** Builds synchronous Node `registerHooks` callbacks over an in-memory compile result. */
export function createNodeLoaderHooks(
  config: ResolvedConfig,
  artifacts: readonly CompiledArtifact[],
  files: ReadonlyMap<string, string>,
): FlammeNodeLoaderHooks {
  const extensions = documentExtensionsOf(config.routing);
  const schemaFiles = schemaFilesOf(config);
  const projectAnchorUrl = pathToFileURL(join(config.projectDir, 'package.json')).href;
  const byFile = new Map<string, CompiledArtifact[]>();
  for (const artifact of artifacts) {
    const abs = normalize(artifact.file);
    const list = byFile.get(abs) ?? [];
    list.push(artifact);
    byFile.set(abs, list);
  }

  return {
    resolve(specifier, context, nextResolve) {
      if (specifier.startsWith(MEM_SCHEME)) {
        return { url: specifier, shortCircuit: true };
      }
      if (specifier === 'virtual:flamme/runtime') {
        const found = matchMemoryPath('runtime/index.ts', files);
        if (found !== undefined) {
          return { url: `${MEM_SCHEME}${found}`, shortCircuit: true };
        }
      }
      if (specifier.startsWith('$flamme/')) {
        const found = matchMemoryPath(specifier.slice('$flamme/'.length), files);
        if (found !== undefined) {
          return { url: `${MEM_SCHEME}${found}`, shortCircuit: true };
        }
      }
      if (context.parentURL !== undefined && context.parentURL.startsWith(MEM_SCHEME)) {
        if (specifier.startsWith('.')) {
          const importerRel = context.parentURL.slice(MEM_SCHEME.length);
          const dir = posix.dirname(importerRel);
          const joined = posix.normalize(dir === '.' ? specifier : `${dir}/${specifier}`);
          const found = matchMemoryPath(joined, files);
          if (found !== undefined) {
            return { url: `${MEM_SCHEME}${found}`, shortCircuit: true };
          }
        }
        return nextResolve(specifier, { ...context, parentURL: projectAnchorUrl });
      }
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (url.startsWith(MEM_SCHEME)) {
        const rel = url.slice(MEM_SCHEME.length);
        const tsSource = files.get(rel);
        if (tsSource !== undefined) {
          const jsSource = stripTypeScriptTypes(tsSource, { mode: 'strip' });
          return { format: 'module', source: jsSource, shortCircuit: true };
        }
      }
      if (url.startsWith('file://')) {
        const filePath = normalize(fileURLToPath(url));
        if (hasDocumentExtension(filePath, extensions)) {
          const records = byFile.get(filePath);
          if (records !== undefined && records.length > 0) {
            return {
              format: 'module',
              source: buildDocumentModule(records, files),
              shortCircuit: true,
            };
          }
          if (schemaFiles.has(filePath)) {
            return { format: 'module', source: 'export {};\n', shortCircuit: true };
          }
        }
      }
      return nextLoad(url, context);
    },
  };
}

/**
 * Compiles a Flamme project once in memory and registers synchronous Node ESM hooks so `.gql`,
 * `.graphql`, `virtual:flamme/runtime`, and `$flamme/*` modules can be imported directly without
 * generating a `.flamme/` directory on disk.
 */
export async function registerFlammeNodeLoader(
  options: NodeLoaderOptions = {},
): Promise<FlammeNodeLoader> {
  const projectDir = resolve(options.projectDir ?? process.cwd());
  const config =
    options.config ??
    (await loadConfig(
      projectDir,
      options.configFile === undefined ? {} : { configFile: options.configFile },
    ));
  const result = await generate(config, { memory: true });
  if (hasErrors(result.diagnostics)) {
    throw new CompileError(result.diagnostics);
  }
  const files = result.files ?? new Map<string, string>();
  const hooksImpl = createNodeLoaderHooks(config, result.artifacts, files);

  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- matches Node ResolveFnOutput
      return hooksImpl.resolve(specifier, context, nextResolve) as ReturnType<typeof nextResolve>;
    },
    load(url, context, nextLoad) {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- matches Node LoadFnOutput
      return hooksImpl.load(url, context, nextLoad) as ReturnType<typeof nextLoad>;
    },
  });

  return {
    deregister() {
      hooks.deregister();
    },
    artifacts: result.artifacts,
    files,
  };
}

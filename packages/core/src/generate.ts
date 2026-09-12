/**
 * The generation driver both the CLI and the Vite plugin call (`spec/spec.md`
 * §4, §10.1): extract → validate → IR → emit, deterministic, with stale-artifact
 * deletion and a check mode that writes nothing.
 */

import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';

import { loadConfig, resolveConfig, type HoudiniVueConfig, type ResolvedConfig } from './config.js';
import {
  CompileError,
  createDiagnostic,
  errorMessage,
  hasErrors,
  type Diagnostic,
} from './diagnostics.js';
import { emitTree } from './emit.js';
import { extractProject, type ExtractOptions, type ExtractResult, type RawDocument } from './extract.js';
import { buildIr, type IrDocument } from './ir.js';
import { toPosix } from './offsets.js';
import { loadSchema, type SchemaIndex } from './schema.js';
import { prepareProject, validateProject } from './validate.js';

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
  readonly paginated: readonly (readonly string[])[];
  readonly lists: readonly string[];
}

/** What `compileProject` and `generate` return. */
export interface CodegenResult {
  readonly artifacts: readonly CompiledArtifact[];
  readonly diagnostics: readonly Diagnostic[];
  /** Files written by this run, relative to `runtimeDir`; empty in check mode. */
  readonly written: readonly string[];
}

/** Options shared by the drivers. */
export interface GenerateOptions {
  /** Restricts extraction to these project-relative posix paths (incremental rebuild). */
  readonly files?: readonly string[];
  /** `false` is check mode: nothing is written or deleted. Default `true`. */
  readonly update?: boolean;
  /** Alias for `update: false`. */
  readonly check?: boolean;
}

interface RunResult {
  readonly config: ResolvedConfig;
  readonly schema: SchemaIndex | undefined;
  readonly extracted: ExtractResult | undefined;
  readonly documents: readonly IrDocument[];
  readonly diagnostics: readonly Diagnostic[];
}

function toArtifact(document: IrDocument): CompiledArtifact {
  return {
    name: document.name,
    kind: document.kind,
    hash: document.hash,
    raw: document.raw,
    file: document.file,
    source: document.source,
    artifactFile: `artifacts/${document.name}.ts`,
    paginated: document.paginated,
    lists: document.lists,
  };
}

/** Runs extraction, validation and IR building; never writes anything. */
async function run(config: ResolvedConfig, options: GenerateOptions): Promise<RunResult> {
  const diagnostics: Diagnostic[] = [];
  let schema: SchemaIndex;
  try {
    schema = await loadSchema(config, {
      scalars: config.scalars,
      types: config.types,
      defaultKeys: config.defaultKeys,
    });
  } catch (error) {
    diagnostics.push(
      createDiagnostic({
        code: 'HV2002',
        severity: 'error',
        message: errorMessage(error),
        location: { file: 'houdini-vue.config.ts', line: 1, column: 1, length: 1 },
      }),
    );
    return { config, schema: undefined, extracted: undefined, documents: [], diagnostics };
  }
  diagnostics.push(...schema.diagnostics);
  for (const plugin of config.plugins) {
    plugin.schema?.(schema, config.projectDir);
  }

  const extractOptions: ExtractOptions = options.files === undefined ? {} : { files: options.files };
  const extracted = await extractProject(config, extractOptions);
  diagnostics.push(...extracted.diagnostics);
  const rawDocuments: RawDocument[] = [...extracted.documents];
  for (const plugin of config.plugins) {
    plugin.afterExtract?.(rawDocuments, config.projectDir);
  }

  const prepared = prepareProject({ config, schema, documents: rawDocuments });
  diagnostics.push(...prepared.diagnostics);
  const validation = validateProject({
    config,
    schema,
    documents: rawDocuments,
    imports: extracted.imports,
    importedNames: extracted.importedNames,
    index: prepared.index,
  });
  diagnostics.push(...validation);

  let documents: readonly IrDocument[] = [];
  if (!hasErrors(diagnostics)) {
    const index = prepared.index;
    documents = rawDocuments.map((document) => buildIr(document, index, schema, config));
    // The plugin `validate` hook runs per document and reports through a sink.
    for (const document of documents) {
      for (const plugin of config.plugins) {
        plugin.validate?.(document, { report: (entry) => diagnostics.push(entry) });
      }
    }
  }
  return { config, schema, extracted, documents, diagnostics };
}

/**
 * Compiles a resolved config without writing: extraction, validation and IR,
 * throwing `CompileError` when an error diagnostic exists (§4.9).
 */
export async function compileProject(
  config: ResolvedConfig,
  options: GenerateOptions = {},
): Promise<CodegenResult> {
  const result = await run(config, options);
  if (hasErrors(result.diagnostics)) {
    throw new CompileError(result.diagnostics);
  }
  return {
    artifacts: result.documents.map(toArtifact),
    diagnostics: result.diagnostics,
    written: [],
  };
}

/** Writes the generated tree atomically, skipping unchanged files and deleting stale artifacts. */
export async function emitProject(
  result: RunResult,
  options: GenerateOptions = {},
): Promise<readonly string[]> {
  if (result.schema === undefined) {
    return [];
  }
  const files = emitTree(result.documents, result.schema, result.config);
  const entries = [...files].toSorted((a, b) => a[0].localeCompare(b[0]));
  const outcomes = await Promise.all(
    entries.map(async ([file, content]): Promise<string | undefined> => {
      const absolute = join(result.config.runtimeDir, file);
      await mkdir(dirname(absolute), { recursive: true });
      const existing = await readFile(absolute, 'utf8').catch(() => undefined);
      if (existing === content) {
        return undefined;
      }
      const temporary = `${absolute}.tmp`;
      await writeFile(temporary, content, 'utf8');
      await rename(temporary, absolute);
      return file;
    }),
  );
  const written = outcomes.filter((entry): entry is string => entry !== undefined);
  await removeStaleArtifacts(result.config, new Set(result.documents.map((entry) => entry.name)));
  void options;
  return written;
}

async function removeStaleArtifacts(config: ResolvedConfig, keep: ReadonlySet<string>): Promise<void> {
  const directory = join(config.runtimeDir, 'artifacts');
  const entries = await readdir(directory).catch(() => [] as string[]);
  const stale = entries.filter((entry) => {
    if (!entry.endsWith('.ts') && !entry.endsWith('.ts.tmp')) {
      return false;
    }
    return !keep.has(entry.replace(/\.ts(\.tmp)?$/, ''));
  });
  await Promise.all(stale.map((entry) => rm(join(directory, entry), { force: true })));
}

/**
 * The one entry point: resolves the config (`projectDir` or a loaded config),
 * compiles, and writes the tree unless `check`/`update: false`.
 */
export async function generate(
  projectDirOrConfig: string | ResolvedConfig | HoudiniVueConfig,
  options: GenerateOptions = {},
): Promise<CodegenResult> {
  const config =
    typeof projectDirOrConfig === 'string'
      ? await loadConfig(projectDirOrConfig)
      : isResolvedConfig(projectDirOrConfig)
        ? projectDirOrConfig
        : resolveConfig(projectDirOrConfig, projectDirOrConfig.projectDir ?? process.cwd());

  const result = await run(config, options);
  const check = options.check === true || options.update === false;
  if (hasErrors(result.diagnostics) || check) {
    for (const plugin of config.plugins) {
      plugin.beforeEmit?.({
        config,
        documents: result.documents,
        runtimeDir: config.runtimeDir,
        written: [],
      });
    }
    return {
      artifacts: result.documents.map(toArtifact),
      diagnostics: result.diagnostics,
      written: [],
    };
  }

  const context = {
    config,
    documents: result.documents,
    runtimeDir: config.runtimeDir,
    written: [] as readonly string[],
  };
  for (const plugin of config.plugins) {
    plugin.beforeEmit?.(context);
  }
  const written = await emitProject(result, options);
  for (const plugin of config.plugins) {
    plugin.afterEmit?.({ ...context, written });
  }
  return {
    artifacts: result.documents.map(toArtifact),
    diagnostics: result.diagnostics,
    written,
  };
}

/** True when a config object has already been through `resolveConfig`. */
function isResolvedConfig(value: HoudiniVueConfig | ResolvedConfig): value is ResolvedConfig {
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

export { CompileError };

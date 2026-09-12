/**
 * The generation driver both the CLI and the Vite plugin call (`spec/spec.md`
 * §4, §10.1): extract → validate → IR → emit, deterministic, with stale-artifact
 * deletion and a check mode that writes nothing.
 */

import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';

import { loadConfig, resolveConfig, type FlammeConfig, type ResolvedConfig } from './config.js';
import {
  CompileError,
  EmitError,
  createDiagnostic,
  errorMessage,
  hasErrors,
  type Diagnostic,
} from './diagnostics.js';
import { emitTree } from './emit.js';
import { extractProject, type ExtractResult, type RawDocument } from './extract.js';
import { buildIr, type IrDocument } from './ir.js';
import { compareNames } from './naming.js';
import { toPosix } from './offsets.js';
import { PERSISTED_MANIFEST_FILE, persistedManifestDiagnostic } from './persisted.js';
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
   * Persisted queries (`research/answers-report.md` Q4): write
   * `<runtimeDir>/persisted.json` and register it in `manifest.json`. In check
   * mode nothing is written and a missing or stale manifest is reported as
   * `FLM1025`, which is what lets CI enforce the committed file. Default `false`:
   * a plain run produces exactly the tree it produced before this option existed.
   */
  readonly persisted?: boolean;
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
async function run(config: ResolvedConfig): Promise<RunResult> {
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
        code: 'FLM2002',
        severity: 'error',
        message: errorMessage(error),
        location: { file: 'flamme.config.ts', line: 1, column: 1, length: 1 },
      }),
    );
    return { config, schema: undefined, extracted: undefined, documents: [], diagnostics };
  }
  diagnostics.push(...schema.diagnostics);
  for (const plugin of config.plugins) {
    plugin.schema?.(schema, config.projectDir);
  }

  // A partial run (`files:`) must still resolve the **complete** document set: the
  // generated tree is one index/barrel/manifest over every document, so compiling a
  // batch alone would rewrite those files from the batch and delete every other
  // artifact. `files` therefore selects which sources triggered this run, while the
  // emitted tree always describes the whole project (a file that disappeared from
  // disk is not discovered and its artifact is stale, which is the only deletion).
  const extracted = await extractProject(config, {});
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
  void options;
  const result = await run(config);
  if (hasErrors(result.diagnostics)) {
    throw new CompileError(result.diagnostics);
  }
  return {
    artifacts: result.documents.map(toArtifact),
    diagnostics: result.diagnostics,
    written: [],
  };
}

/**
 * Compiles a resolved config and returns the full IR (documents, their
 * selections and the schema index) plus every diagnostic; writes nothing and
 * never throws, so a read-only driver can report the same diagnostics `check`
 * does. This is the seam `flamme explain` and `flamme refs` read.
 */
export async function compileDocuments(config: ResolvedConfig): Promise<CompiledProject> {
  const result = await run(config);
  return { documents: result.documents, diagnostics: result.diagnostics, schema: result.schema };
}

/** Writes the generated tree atomically, skipping unchanged files and deleting stale artifacts. */
export async function emitProject(
  result: RunResult,
  options: GenerateOptions = {},
): Promise<readonly string[]> {
  if (result.schema === undefined) {
    return [];
  }
  const files = emitTree(result.documents, result.schema, result.config, {
    persisted: options.persisted === true,
  });
  const entries = [...files].toSorted((a, b) => compareNames(a[0], b[0]));
  const written: string[] = [];
  let counter = 0;
  try {
    const outcomes = await Promise.all(
      entries.map(async ([file, content]): Promise<string | undefined> => {
        const absolute = join(result.config.runtimeDir, file);
        await mkdir(dirname(absolute), { recursive: true });
        const existing = await readFile(absolute, 'utf8').catch(() => undefined);
        if (existing === content) {
          return undefined;
        }
        // A per-process temp name, so two concurrent `generate` runs cannot rename
        // each other's temporary out from under themselves (E2).
        counter += 1;
        const temporary = `${absolute}.${process.pid}-${counter}.tmp`;
        try {
          await writeFile(temporary, content, 'utf8');
          await rename(temporary, absolute);
        } catch (error) {
          await rm(temporary, { force: true }).catch(() => undefined);
          throw new EmitError(`cannot write ${file}: ${errorMessage(error)}`);
        }
        return file;
      }),
    );
    written.push(...outcomes.filter((entry): entry is string => entry !== undefined));
  } catch (error) {
    // No partial tree: a failure removes everything this run already wrote, so a
    // read-only or full disk leaves the previous generation intact (A23).
    await Promise.all(written.map((file) => rm(join(result.config.runtimeDir, file), { force: true })));
    throw error instanceof EmitError ? error : new EmitError(errorMessage(error));
  }
  await removeStaleArtifacts(result.config, new Set(result.documents.map((entry) => entry.name)));
  void options;
  return written;
}

/**
 * Deletes artifact files whose document is gone, plus `.tmp` litter. A temporary
 * whose base name is still live is kept only while the process that created it is
 * alive: a crashed run must not leave a permanent `.tmp` beside a live artifact (A24).
 */
async function removeStaleArtifacts(config: ResolvedConfig, keep: ReadonlySet<string>): Promise<void> {
  const directory = join(config.runtimeDir, 'artifacts');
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
  const config =
    typeof projectDirOrConfig === 'string'
      ? await loadConfig(projectDirOrConfig)
      : isResolvedConfig(projectDirOrConfig)
        ? projectDirOrConfig
        : resolveConfig(projectDirOrConfig, projectDirOrConfig.projectDir ?? process.cwd());

  const result = await run(config);
  const check = options.check === true || options.update === false;
  if (hasErrors(result.diagnostics) || check) {
    // Check mode is read-only, so the persisted manifest is compared with what a
    // generate would write (`--persisted` on `flamme check` is the CI gate). A
    // project that does not compile keeps its ordinary diagnostics only.
    const diagnostics =
      check && options.persisted === true && !hasErrors(result.diagnostics)
        ? [
            ...result.diagnostics,
            ...(await persistedManifestCheck(
              config,
              result.documents,
            )),
          ]
        : result.diagnostics;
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
      diagnostics,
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
  let written: readonly string[];
  try {
    written = await emitProject(result, options);
  } catch (error) {
    // A write failure is a diagnostic, not an unhandled rejection with a raw Node
    // stack, and `emitProject` has already rolled back what it wrote (A23).
    const code = error instanceof EmitError ? error.code : 'FLM2003';
    return {
      artifacts: result.documents.map(toArtifact),
      diagnostics: [
        ...result.diagnostics,
        createDiagnostic({
          code,
          severity: 'error',
          message: errorMessage(error),
          location: { file: 'flamme.config.ts', line: 1, column: 1, length: 1 },
        }),
      ],
      written: [],
    };
  }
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

/**
 * The `FLM1025` diagnostic for a committed persisted manifest that is missing or
 * no longer matches the compiled documents; empty when the file is current.
 */
async function persistedManifestCheck(
  config: ResolvedConfig,
  documents: readonly IrDocument[],
): Promise<readonly Diagnostic[]> {
  const path = join(config.runtimeDir, PERSISTED_MANIFEST_FILE);
  const committed = await readFile(path, 'utf8').catch(() => undefined);
  const diagnostic = persistedManifestDiagnostic(
    documents,
    relativePath(config, path),
    committed,
  );
  return diagnostic === undefined ? [] : [diagnostic];
}

/** Formats a project-relative path for diagnostics; kept here for the CLI slice. */
export function relativePath(config: ResolvedConfig, absolute: string): string {
  return toPosix(relative(config.projectDir, absolute));
}

export { CompileError, EmitError };

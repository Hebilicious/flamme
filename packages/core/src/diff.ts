/**
 * Operations diff and cardinality regression analysis (`flamme diff` / `operations.diff`).
 *
 * Compares current compiled workspace operations against a git merge-base by reading
 * base `persisted.json` when committed or compiling base source files in memory via
 * the Rust compiler — without modifying the working tree, executing historical config,
 * or requiring a second committed snapshot file.
 */

import { execFile } from 'node:child_process';
import { isAbsolute, relative, resolve } from 'node:path';
import { promisify } from 'node:util';

import type { DocumentCardinality } from './cardinality.js';
import { ConfigError, isMultiClient, runtimeDirRelative, type ResolvedConfig } from './config.js';
import type { ArtifactKind } from './contract.js';
import {
  CompileError,
  GitError,
  SchemaError,
  errorMessage,
  sortDiagnostics,
  type Diagnostic,
} from './diagnostics.js';
import { compileDocuments } from './generate.js';
import { matchesAny } from './glob.js';
import { loadNativeModule, missingCompilerMessage, type NativeModule } from './native.js';
import { toPosix } from './offsets.js';
import { nativeConfig } from './rust-backend.js';
import { matchesSchemaPath, readSchemaSourceForCompiler } from './schema.js';

const execFileAsync = promisify(execFile);

const DEFAULT_BASE_REFS = ['origin/main', 'main', 'origin/master', 'master'] as const;

/** Threshold controlling when `analyzeOperationsDiff` returns `ok: false`. */
export type DiffFailOn = 'none' | 'regression' | 'unbounded' | 'removed' | 'any';

/** How base-revision operations were obtained. */
export type DiffBaseSource = 'persisted' | 'compiled';

/** Change status of one operation in an operations diff. */
export type DiffOperationStatus = 'added' | 'removed' | 'changed';

/** One added, removed, or changed operation reported by {@link analyzeOperationsDiff}. */
export interface DiffOperationEntry {
  readonly name: string;
  readonly kind: ArtifactKind;
  readonly status: DiffOperationStatus;
  readonly beforeCardinality?: DocumentCardinality;
  readonly afterCardinality?: DocumentCardinality;
  readonly regression?: string;
}

/** Aggregate counts for one operations diff run. */
export interface OperationsDiffSummary {
  readonly added: number;
  readonly removed: number;
  readonly changed: number;
  readonly unchanged: number;
  readonly renamed: number;
  readonly regressions: number;
  readonly unbounded: number;
}

/** Options accepted by {@link analyzeOperationsDiff}. */
export interface OperationsDiffOptions {
  /** Git base ref to compare against (defaults to `origin/main` / `main` / `origin/master` / `master`). */
  readonly base?: string | undefined;
  /** When `true`, include a PR-comment-ready Markdown summary table. */
  readonly markdown?: boolean | undefined;
  /** Failure threshold that produces `ok: false`. Defaults to `'none'`. */
  readonly failOn?: DiffFailOn | undefined;
  /** Explicit client label when already scoped to one client. */
  readonly client?: string | undefined;
}

/** Result returned by {@link analyzeOperationsDiff}. */
export interface OperationsDiffReport {
  readonly ok: boolean;
  readonly baseRef: string;
  readonly mergeBase: string;
  readonly baseSource: DiffBaseSource;
  readonly failOn: DiffFailOn;
  readonly client?: string;
  readonly summary: OperationsDiffSummary;
  readonly operations: readonly DiffOperationEntry[];
  readonly markdown?: string;
  readonly diagnostics: readonly Diagnostic[];
}

type NativeDiffResponse = Omit<OperationsDiffReport, 'diagnostics'>;

interface NativeCompileSubset {
  readonly artifacts?: readonly {
    readonly name: string;
    readonly kind: ArtifactKind;
    readonly raw: string;
  }[];
  readonly diagnostics?: readonly Diagnostic[];
}

interface RawOpEntry {
  readonly name: string;
  readonly raw: string;
}

/** Runs a read-only git command inside `cwd` and returns stdout, or `undefined` on failure. */
async function tryGit(cwd: string, args: readonly string[]): Promise<string | undefined> {
  try {
    const { stdout } = await execFileAsync('git', [...args], {
      cwd,
      maxBuffer: 32 * 1024 * 1024,
    });
    return stdout;
  } catch {
    return undefined;
  }
}

/** Resolves the git repository root, base ref name, and merge-base commit SHA. */
async function resolveGitBase(
  projectDir: string,
  requestedBase: string | undefined,
): Promise<{
  readonly repoRoot: string;
  readonly baseRef: string;
  readonly mergeBase: string;
}> {
  const topLevel = await tryGit(projectDir, ['rev-parse', '--show-toplevel']);
  if (topLevel === undefined || topLevel.trim() === '') {
    throw new GitError(`"${toPosix(projectDir)}" is not inside a git repository.`);
  }
  const repoRoot = topLevel.trim();

  let baseRef: string | undefined;
  if (requestedBase !== undefined) {
    const verified = await tryGit(repoRoot, [
      'rev-parse',
      '--verify',
      '--end-of-options',
      `${requestedBase}^{commit}`,
    ]);
    if (verified === undefined) {
      throw new GitError(`Git base ref "${requestedBase}" does not exist or is not a commit.`);
    }
    baseRef = requestedBase;
  } else {
    const checks = await Promise.all(
      DEFAULT_BASE_REFS.map(async (candidate) => {
        const verified = await tryGit(repoRoot, [
          'rev-parse',
          '--verify',
          '--end-of-options',
          `${candidate}^{commit}`,
        ]);
        return verified === undefined ? undefined : candidate;
      }),
    );
    baseRef = checks.find((entry) => entry !== undefined);
    if (baseRef === undefined) {
      throw new GitError(
        `Could not resolve a default base ref (${DEFAULT_BASE_REFS.join(', ')}); pass --base <ref>.`,
      );
    }
  }

  const mergeBaseRaw = await tryGit(repoRoot, ['merge-base', baseRef, 'HEAD']);
  if (mergeBaseRaw === undefined || mergeBaseRaw.trim() === '') {
    throw new GitError(`Cannot compute git merge-base between "${baseRef}" and HEAD.`);
  }
  return { repoRoot, baseRef, mergeBase: mergeBaseRaw.trim() };
}

/** Converts a project-relative or absolute path to a repo-relative POSIX path, or `undefined` if outside `repoRoot`. */
function toRepoRelative(
  repoRoot: string,
  projectDir: string,
  targetPath: string,
): string | undefined {
  const abs = isAbsolute(targetPath) ? targetPath : resolve(projectDir, targetPath);
  const rel = toPosix(relative(repoRoot, abs));
  if (rel.startsWith('..') || rel === '') {
    return undefined;
  }
  return rel;
}

/** Parses operations from a `persisted.json` manifest string. */
function parsePersistedOperations(text: string): readonly RawOpEntry[] | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return undefined;
  }
  const ops: unknown = Reflect.get(parsed, 'operations');
  if (!Array.isArray(ops)) {
    return undefined;
  }
  const entries: RawOpEntry[] = [];
  for (const entry of ops) {
    if (typeof entry !== 'object' || entry === null) {
      return undefined;
    }
    const name: unknown = Reflect.get(entry, 'name');
    const body: unknown = Reflect.get(entry, 'body');
    if (typeof name !== 'string' || typeof body !== 'string' || name.length === 0) {
      return undefined;
    }
    entries.push({ name, raw: body });
  }
  return entries;
}

/** Loads the base schema SDL from `mergeBase` when configured as a tracked file, falling back to `fallbackSdl`. */
async function readBaseSchemaSdl(
  config: ResolvedConfig,
  repoRoot: string,
  mergeBase: string,
  fallbackSdl: string,
): Promise<string> {
  const candidatePath =
    config.schemaPath ??
    (typeof config.schema === 'string' &&
    !/^\s*(schema|type|interface|union|enum|input|scalar|directive|extend)\b/m.test(config.schema)
      ? config.schema
      : undefined);
  if (candidatePath === undefined) {
    return fallbackSdl;
  }
  const treeOut = await tryGit(repoRoot, ['ls-tree', '-r', '--name-only', mergeBase]);
  if (treeOut === undefined) {
    return fallbackSdl;
  }
  const matchedRels = treeOut
    .split('\n')
    .map((line) => line.trim())
    .filter(
      (repoRel) =>
        repoRel.length > 0 &&
        matchesSchemaPath(config.projectDir, candidatePath, resolve(repoRoot, repoRel)),
    )
    .toSorted();
  if (matchedRels.length === 0) {
    return fallbackSdl;
  }
  const fetched = await Promise.all(
    matchedRels.map((repoRel) => tryGit(repoRoot, ['show', `${mergeBase}:${repoRel}`])),
  );
  const baseTexts = fetched.filter((text): text is string => text !== undefined);
  if (baseTexts.length !== matchedRels.length) {
    return fallbackSdl;
  }
  if (baseTexts.length === 1 && baseTexts[0]!.trimStart().startsWith('{')) {
    try {
      const converted = await readSchemaSourceForCompiler({
        projectDir: config.projectDir,
        schema: JSON.parse(baseTexts[0]!),
      });
      return converted.sdl;
    } catch {
      return fallbackSdl;
    }
  }
  return baseTexts.join('\n\n');
}

/** Compiles base-revision source files in memory using the Rust compiler without touching disk. */
async function compileBaseOperationsInMemory(
  native: NativeModule,
  config: ResolvedConfig,
  repoRoot: string,
  mergeBase: string,
  baseSchemaSdl: string,
): Promise<readonly RawOpEntry[]> {
  const projectRel = toPosix(relative(repoRoot, config.projectDir));
  const prefix = projectRel === '' || projectRel === '.' ? '' : `${projectRel}/`;
  const lsArgs =
    prefix === ''
      ? ['ls-tree', '-r', '-z', '--name-only', mergeBase]
      : ['ls-tree', '-r', '-z', '--name-only', mergeBase, '--', projectRel];
  const rawTree = await tryGit(repoRoot, lsArgs);
  if (rawTree === undefined) {
    throw new GitError(`Cannot list tracked files at merge-base "${mergeBase}".`);
  }
  const trackedRepoPaths = rawTree.split('\0').filter((entry) => entry.length > 0);
  const matching: { readonly repoPath: string; readonly relPath: string }[] = [];
  for (const repoPath of trackedRepoPaths) {
    const relPath = prefix === '' ? repoPath : repoPath.slice(prefix.length);
    if (relPath.length === 0) {
      continue;
    }
    if (matchesAny(config.include, relPath) && !matchesAny(config.exclude, relPath)) {
      matching.push({ repoPath, relPath });
    }
  }
  if (matching.length === 0) {
    return [];
  }
  const files = await Promise.all(
    matching.map(async ({ repoPath, relPath }) => {
      const text = await tryGit(repoRoot, ['show', `${mergeBase}:${repoPath}`]);
      if (text === undefined) {
        throw new GitError(`Cannot read "${repoPath}" at merge-base "${mergeBase}".`);
      }
      return {
        relative: relPath,
        absolute: toPosix(resolve(config.projectDir, relPath)),
        text,
        size: Buffer.byteLength(text, 'utf8'),
        mtimeMs: 0,
      };
    }),
  );
  const request = {
    config: nativeConfig(config),
    schema: { sdl: baseSchemaSdl, file: '<base-schema>' },
    files,
    options: { check: true, persisted: false, includeIr: false, saveCache: false },
  };
  const response: NativeCompileSubset = JSON.parse(native.compile(JSON.stringify(request)));
  const baseErrors = (response.diagnostics ?? []).filter((d) => d.severity === 'error');
  if (baseErrors.length > 0) {
    throw new CompileError(baseErrors);
  }
  const artifacts = response.artifacts ?? [];
  return artifacts
    .filter((artifact) => artifact.kind !== 'fragment')
    .map((artifact) => ({ name: artifact.name, raw: artifact.raw }));
}

/**
 * Compares current compiled operations against a git merge-base (reading base
 * `persisted.json` when present, or compiling base files in memory via Rust `compile()`),
 * computing honest static list-cardinality regressions without writing files.
 */
export async function analyzeOperationsDiff(
  config: ResolvedConfig,
  options: OperationsDiffOptions = {},
): Promise<OperationsDiffReport> {
  if (isMultiClient(config)) {
    throw new ConfigError(
      'FLM2001',
      'flamme diff requires --client <name> in a multi-client project so operations compare against one schema.',
    );
  }
  const native = loadNativeModule();
  if (native === undefined || typeof native.analyzeDiff !== 'function') {
    throw new SchemaError(missingCompilerMessage());
  }

  const { repoRoot, baseRef, mergeBase } = await resolveGitBase(config.projectDir, options.base);
  const compiled = await compileDocuments(config);
  const diagnostics = sortDiagnostics(compiled.diagnostics);
  const currentSchemaSdl = compiled.schema?.sdl;
  if (currentSchemaSdl === undefined) {
    const schemaDiag = diagnostics.find((d) => d.code === 'FLM2002');
    throw new SchemaError(schemaDiag?.message ?? 'Cannot load workspace schema.');
  }

  const baseSchemaSdl = await readBaseSchemaSdl(config, repoRoot, mergeBase, currentSchemaSdl);

  const persistedRel = `${runtimeDirRelative(config)}/persisted.json`;
  const persistedRepoRel = toRepoRelative(repoRoot, config.projectDir, persistedRel);
  const persistedText =
    persistedRepoRel === undefined
      ? undefined
      : await tryGit(repoRoot, ['show', `${mergeBase}:${persistedRepoRel}`]);

  let baseSource: DiffBaseSource;
  let baseOperations: readonly RawOpEntry[];
  if (persistedText !== undefined) {
    const persistedOps = parsePersistedOperations(persistedText);
    if (persistedOps === undefined) {
      throw new GitError(
        `Malformed base persisted manifest "${persistedRel}" at merge-base "${mergeBase}".`,
      );
    }
    baseSource = 'persisted';
    baseOperations = persistedOps;
  } else {
    baseSource = 'compiled';
    baseOperations = await compileBaseOperationsInMemory(
      native,
      config,
      repoRoot,
      mergeBase,
      baseSchemaSdl,
    );
  }

  const currentOperations: RawOpEntry[] = compiled.documents
    .filter(
      (doc) =>
        doc.kind !== 'fragment' &&
        (baseSource === 'persisted' || doc.document.surface !== 'composed'),
    )
    .map((doc) => ({ name: doc.name, raw: doc.raw }));

  const request = {
    baseRef,
    mergeBase,
    baseSource,
    baseSchemaSdl,
    currentSchemaSdl,
    baseOperations,
    currentOperations,
    failOn: options.failOn ?? 'none',
    markdown: options.markdown === true,
    ...(options.client === undefined ? {} : { client: options.client }),
  };

  let response: NativeDiffResponse;
  try {
    response = JSON.parse(native.analyzeDiff(JSON.stringify(request)));
  } catch (error) {
    throw new SchemaError(errorMessage(error));
  }

  return { ...response, diagnostics };
}

/**
 * `project.fix` (`flamme fix`): applies proven-safe, AST-span-backed diagnostic
 * quick fixes atomically with overlap rejection, stale-file checks, and rollback.
 */

import { readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

import { fail, ok, type Result } from '@acid-cat/core-ts';
import {
  CompileError,
  generate,
  toPosix,
  type Diagnostic as CoreDiagnostic,
  type ResolvedConfig,
  type TextFixEdit,
} from '@flamme-graphql/core';

import type {
  AppliedFix,
  FailureConfigError,
  FailureFixConflictError,
  FailureSchemaError,
  ProjectFixInput,
  ProjectFixOutput,
} from '../acidcatgen/catalog.js';
import { clientScopeOf } from '../client-scope.js';
import { mapConfigOrSchemaError } from '../errors.js';
import { loadProjectConfig } from './project.js';
import { jsonDiagnostics } from './report.js';

/** Rejection raised when planned fixes overlap, go stale, escape the project, or fail mid-write. */
export class FixConflictError extends Error {
  readonly code = 'FLM2015' as const;

  constructor(message: string) {
    super(message);
    this.name = 'FixConflictError';
  }
}

/** Injectable filesystem operations used for atomic write-and-rollback tests. */
export interface FixFileSystem {
  readonly readFile: (path: string) => Promise<string>;
  readonly writeAtomic: (path: string, content: string, sequence: number) => Promise<void>;
  readonly realpath?: (path: string) => Promise<string>;
}

const defaultFixFs: FixFileSystem = {
  readFile: (path) => readFile(path, 'utf8'),
  realpath: (path) => realpath(path),
  writeAtomic: async (path, content, sequence) => {
    const tmpPath = join(dirname(path), `.flamme-fix.${process.pid}.${sequence}.tmp`);
    try {
      await writeFile(tmpPath, content, 'utf8');
      await rename(tmpPath, path);
    } catch (error) {
      await unlink(tmpPath).catch(() => undefined);
      throw error;
    }
  },
};

/** Computes zero-based UTF-16 `(line, column)` at `offset` inside `text`. */
function lineColumnAtUtf16(
  text: string,
  offset: number,
): { readonly line: number; readonly column: number } {
  let line = 0;
  let lineStart = 0;
  for (let i = 0; i < offset; i += 1) {
    const ch = text.charCodeAt(i);
    if (ch === 13) {
      if (i + 1 < offset && text.charCodeAt(i + 1) === 10) {
        i += 1;
      }
      line += 1;
      lineStart = i + 1;
    } else if (ch === 10) {
      line += 1;
      lineStart = i + 1;
    }
  }
  return { line, column: offset - lineStart };
}

/** True when `rel` escapes its base directory. */
function escapesRoot(rel: string): boolean {
  return rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel);
}

/** Resolves `file` inside `projectDir` and refuses lexical or symlink escapes outside the project root. */
async function resolveSafeProjectFile(
  projectDir: string,
  file: string,
  resolveRealpath: ((path: string) => Promise<string>) | undefined,
): Promise<string> {
  const root = resolve(projectDir);
  const abs = isAbsolute(file) ? resolve(file) : resolve(root, file);
  if (escapesRoot(relative(root, abs))) {
    throw new FixConflictError(`refusing to edit file outside projectDir: ${file}`);
  }
  if (resolveRealpath !== undefined) {
    const [realRoot, realTarget] = await Promise.all([
      resolveRealpath(root).catch(() => root),
      resolveRealpath(abs).catch(() => abs),
    ]);
    if (escapesRoot(relative(realRoot, realTarget))) {
      throw new FixConflictError(`refusing to edit symlink target outside projectDir: ${file}`);
    }
  }
  return abs;
}

/** Computes a deterministic deduplication key for one diagnostic fix. */
function fixSignature(diagnostic: CoreDiagnostic): string {
  const edits = diagnostic.fix?.edits ?? [];
  return JSON.stringify([
    diagnostic.code,
    diagnostic.fix?.title ?? '',
    edits.map((e) => [e.file, e.startOffset, e.endOffset, e.newText]),
  ]);
}

/** Validates, checks overlaps, and atomically applies diagnostic fixes with rollback on write failure. */
export async function applyDiagnosticFixes(
  projectDir: string,
  diagnostics: readonly CoreDiagnostic[],
  options: { readonly dryRun?: boolean; readonly fs?: FixFileSystem } = {},
): Promise<{
  readonly applied: AppliedFix[];
  readonly filesChanged: string[];
}> {
  const fsOps = options.fs ?? defaultFixFs;
  const seen = new Set<string>();
  const applied: AppliedFix[] = [];
  const editsByAbsPath = new Map<
    string,
    { readonly relativeFile: string; readonly edits: TextFixEdit[] }
  >();

  const acceptedDiagnostics: CoreDiagnostic[] = [];
  for (const diagnostic of diagnostics) {
    const fix = diagnostic.fix;
    if (fix === undefined || fix.edits.length === 0) {
      continue;
    }
    const sig = fixSignature(diagnostic);
    if (seen.has(sig)) {
      continue;
    }
    seen.add(sig);
    acceptedDiagnostics.push(diagnostic);
  }

  const resolvedEdits = await Promise.all(
    acceptedDiagnostics.flatMap((diagnostic) =>
      (diagnostic.fix?.edits ?? []).map(async (edit) => ({
        absPath: await resolveSafeProjectFile(projectDir, edit.file, fsOps.realpath),
        edit,
      })),
    ),
  );

  for (const { absPath, edit } of resolvedEdits) {
    const relFile = toPosix(relative(resolve(projectDir), absPath));
    const existing = editsByAbsPath.get(absPath);
    if (existing === undefined) {
      editsByAbsPath.set(absPath, { relativeFile: relFile, edits: [edit] });
    } else {
      existing.edits.push(edit);
    }
  }

  for (const diagnostic of acceptedDiagnostics) {
    const fix = diagnostic.fix;
    if (fix === undefined) {
      continue;
    }
    applied.push({
      code: diagnostic.code,
      title: fix.title,
      file: diagnostic.location.file,
      edits: fix.edits.map((edit) => ({
        file: edit.file,
        startLine: edit.startLine,
        startColumn: edit.startColumn,
        endLine: edit.endLine,
        endColumn: edit.endColumn,
        newText: edit.newText,
      })),
    });
  }

  if (applied.length === 0) {
    return { applied: [], filesChanged: [] };
  }

  const planned: Array<{
    readonly absPath: string;
    readonly relativeFile: string;
    readonly original: string;
    readonly updated: string;
  }> = [];

  const sortedPaths = [...editsByAbsPath.keys()].toSorted();
  const initialContents = await Promise.all(
    sortedPaths.map(async (absPath) => [absPath, await fsOps.readFile(absPath)] as const),
  );
  const contentByPath = new Map<string, string>(initialContents);

  for (const absPath of sortedPaths) {
    const entry = editsByAbsPath.get(absPath);
    const original = contentByPath.get(absPath);
    if (entry === undefined || original === undefined) {
      continue;
    }
    const sortedEdits = [...entry.edits].toSorted(
      (a, b) => a.startOffset - b.startOffset || a.endOffset - b.endOffset,
    );

    for (let i = 0; i < sortedEdits.length; i += 1) {
      const edit = sortedEdits[i];
      if (edit === undefined) {
        continue;
      }
      if (
        edit.startOffset < 0 ||
        edit.endOffset < edit.startOffset ||
        edit.endOffset > original.length
      ) {
        throw new FixConflictError(
          `stale edit out of bounds in ${entry.relativeFile} (${edit.startOffset}..${edit.endOffset}, length ${original.length})`,
        );
      }
      const startPos = lineColumnAtUtf16(original, edit.startOffset);
      const endPos = lineColumnAtUtf16(original, edit.endOffset);
      if (
        startPos.line !== edit.startLine ||
        startPos.column !== edit.startColumn ||
        endPos.line !== edit.endLine ||
        endPos.column !== edit.endColumn ||
        original.slice(edit.startOffset, edit.endOffset) !== edit.expectedText
      ) {
        throw new FixConflictError(
          `stale edit in ${entry.relativeFile}: file contents no longer match diagnostic span`,
        );
      }
      const prev = i > 0 ? sortedEdits[i - 1] : undefined;
      if (
        prev !== undefined &&
        (edit.startOffset < prev.endOffset ||
          (edit.startOffset === prev.startOffset && edit.endOffset === prev.endOffset))
      ) {
        throw new FixConflictError(
          `overlapping edits in ${entry.relativeFile} (${prev.startOffset}..${prev.endOffset} and ${edit.startOffset}..${edit.endOffset})`,
        );
      }
    }

    let updated = original;
    for (let i = sortedEdits.length - 1; i >= 0; i -= 1) {
      const edit = sortedEdits[i];
      if (edit === undefined) {
        continue;
      }
      updated = `${updated.slice(0, edit.startOffset)}${edit.newText}${updated.slice(edit.endOffset)}`;
    }

    if (updated !== original) {
      planned.push({
        absPath,
        relativeFile: entry.relativeFile,
        original,
        updated,
      });
    }
  }

  const filesChanged = planned.map((item) => item.relativeFile);
  if (options.dryRun === true || planned.length === 0) {
    return { applied, filesChanged };
  }

  const latestChecks = await Promise.all(
    planned.map(async (item) => ({
      item,
      latest: await fsOps.readFile(item.absPath),
    })),
  );
  for (const { item, latest } of latestChecks) {
    if (latest !== item.original) {
      throw new FixConflictError(
        `stale file detected before write: ${item.relativeFile} changed on disk`,
      );
    }
  }

  const written: Array<{ readonly absPath: string; readonly original: string }> = [];
  let seq = 0;
  const writeFrom = async (index: number): Promise<void> => {
    const item = planned[index];
    if (item === undefined) {
      return;
    }
    seq += 1;
    await fsOps.writeAtomic(item.absPath, item.updated, seq);
    written.push({ absPath: item.absPath, original: item.original });
    await writeFrom(index + 1);
  };
  try {
    await writeFrom(0);
  } catch (error) {
    const rollbackErrors: string[] = [];
    await Promise.all(
      written.map(async (entry, idx) => {
        try {
          await fsOps.writeAtomic(entry.absPath, entry.original, seq + idx + 1);
        } catch (rollbackError) {
          const detail =
            rollbackError instanceof Error ? rollbackError.message : String(rollbackError);
          rollbackErrors.push(`${entry.absPath}: ${detail}`);
        }
      }),
    );
    const reason = error instanceof Error ? error.message : String(error);
    if (rollbackErrors.length > 0) {
      throw new FixConflictError(
        `failed to apply fixes (${reason}); rollback also failed for ${rollbackErrors.join('; ')}`,
      );
    }
    throw new FixConflictError(`failed to apply fixes atomically (rolled back): ${reason}`);
  }

  return { applied, filesChanged };
}

/** Runs `generate(scope, { check: true })` and returns all diagnostics without throwing on `CompileError`. */
async function collectCheckDiagnostics(scope: ResolvedConfig): Promise<readonly CoreDiagnostic[]> {
  try {
    const result = await generate(scope, { check: true });
    return result.diagnostics;
  } catch (error) {
    if (error instanceof CompileError) {
      return error.diagnostics;
    }
    throw error;
  }
}

/** Runs `project.fix` (`flamme fix`) and returns its AcidCat outcome. */
export async function executeFix(
  cwd: string,
  input: ProjectFixInput,
): Promise<
  Result<ProjectFixOutput, FailureConfigError | FailureSchemaError | FailureFixConflictError>
> {
  try {
    const project = await loadProjectConfig(cwd, input.config);
    const scope = clientScopeOf(project, input.client);
    const initialDiagnostics = await collectCheckDiagnostics(scope);
    const dryRun = input.dryRun === true;
    const { applied, filesChanged } = await applyDiagnosticFixes(
      scope.projectDir,
      initialDiagnostics,
      { dryRun },
    );
    const finalDiagnostics =
      dryRun || filesChanged.length === 0
        ? initialDiagnostics
        : await collectCheckDiagnostics(scope);
    return ok({
      dryRun,
      applied,
      filesChanged,
      diagnostics: jsonDiagnostics(finalDiagnostics, project),
      ...(input.client === undefined ? {} : { client: input.client }),
    });
  } catch (error) {
    if (error instanceof FixConflictError) {
      return fail({
        _tag: 'FixConflictError',
        code: error.code,
        message: error.message,
      });
    }
    return fail(mapConfigOrSchemaError(error));
  }
}

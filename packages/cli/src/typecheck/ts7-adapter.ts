/**
 * Lazy optional-peer TypeScript 7.1+ adapter for `flamme typecheck`.
 *
 * Loads `typescript/async`, `typescript/ast`, and `typescript/ast/is` on demand
 * from the target workspace so pure-Rust commands stay completely free of a
 * runtime `typescript` dependency and TS 7.x IPC churn is isolated here.
 */

import { existsSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import type * as TsAst from 'typescript/ast';
import type * as TsAstIs from 'typescript/ast/is';
import type * as TsAsync from 'typescript/async';

import type { TsDiagnostic } from '../acidcatgen/catalog.js';

/** Loaded TypeScript 7.1+ module exports resolved dynamically from the workspace. */
export interface Ts7Modules {
  readonly asyncApi: typeof TsAsync;
  readonly ast: typeof TsAst;
  readonly astIs: typeof TsAstIs;
}

/** One configured project opened inside a shared TypeScript 7.1 session. */
export interface OpenedTsProject {
  readonly tsconfigPath: string;
  readonly relativeTsconfigPath: string;
  readonly project: TsAsync.Project;
  readonly hasVueContentMapper: boolean;
}

/** Shared TypeScript 7.1 API session reused for typechecking and unread-field analysis. */
export interface Ts7Session {
  readonly modules: Ts7Modules;
  readonly projects: readonly OpenedTsProject[];
  readonly hasVueContentMapper: boolean;
  collectDiagnostics(): Promise<readonly TsDiagnostic[]>;
  close(): Promise<void>;
}

/** Typed failure thrown when TypeScript 7.1+ cannot be loaded or initialized. */
export class TypeScriptUnavailableError extends Error {
  readonly code = 'FLM2016';

  constructor(message: string) {
    super(message);
    this.name = 'TypeScriptUnavailableError';
  }
}

interface ParsedTsConfigJson {
  readonly extends?: string | readonly string[];
  readonly files?: readonly string[];
  readonly references?: readonly { readonly path?: string }[];
  readonly contentMappers?: readonly { readonly package?: string }[];
}

function toPosixPath(filePath: string): string {
  return filePath.split('\\').join('/');
}

function stripJsonCommentsAndTrailingCommas(raw: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i];
    const next = raw[i + 1];
    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < raw.length && raw[i] !== '\n') {
        i += 1;
      }
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < raw.length && !(raw[i] === '*' && raw[i + 1] === '/')) {
        i += 1;
      }
      i += 2;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out.replaceAll(/,\s*([}\]])/gu, '$1');
}

function readTsConfigJson(tsconfigPath: string): ParsedTsConfigJson | undefined {
  try {
    const raw = readFileSync(tsconfigPath, 'utf8');
    const parsed: unknown = JSON.parse(stripJsonCommentsAndTrailingCommas(raw));
    if (typeof parsed !== 'object' || parsed === null) {
      return undefined;
    }
    const ext: unknown = Reflect.get(parsed, 'extends');
    const files: unknown = Reflect.get(parsed, 'files');
    const references: unknown = Reflect.get(parsed, 'references');
    const contentMappers: unknown = Reflect.get(parsed, 'contentMappers');
    return {
      ...(typeof ext === 'string' || Array.isArray(ext) ? { extends: ext } : {}),
      ...(Array.isArray(files) ? { files } : {}),
      ...(Array.isArray(references) ? { references } : {}),
      ...(Array.isArray(contentMappers) ? { contentMappers } : {}),
    };
  } catch {
    return undefined;
  }
}

function resolveTsConfigPath(baseDir: string, entry: string): string {
  const candidate = isAbsolute(entry) ? entry : resolve(baseDir, entry);
  if (existsSync(candidate) && statSync(candidate).isDirectory()) {
    return join(candidate, 'tsconfig.json');
  }
  if (existsSync(candidate)) {
    return candidate;
  }
  if (!candidate.endsWith('.json') && existsSync(`${candidate}.json`)) {
    return `${candidate}.json`;
  }
  return candidate;
}

function resolveExtendsPath(fromDir: string, specifier: string): string | undefined {
  if (specifier.startsWith('.') || isAbsolute(specifier)) {
    const candidate = resolveTsConfigPath(fromDir, specifier);
    return existsSync(candidate) ? candidate : undefined;
  }
  try {
    const req = createRequire(join(fromDir, 'package.json'));
    return req.resolve(specifier);
  } catch {
    return undefined;
  }
}

function configUsesVueContentMapper(
  tsconfigPath: string,
  visited: Set<string> = new Set(),
): boolean {
  const abs = resolve(tsconfigPath);
  if (visited.has(abs)) {
    return false;
  }
  visited.add(abs);
  const parsed = readTsConfigJson(abs);
  if (parsed === undefined) {
    return false;
  }
  if (
    Array.isArray(parsed.contentMappers) &&
    parsed.contentMappers.some(
      (mapper) =>
        typeof mapper === 'object' &&
        mapper !== null &&
        typeof mapper.package === 'string' &&
        mapper.package.includes('vue'),
    )
  ) {
    return true;
  }
  const extendsList =
    typeof parsed.extends === 'string'
      ? [parsed.extends]
      : Array.isArray(parsed.extends)
        ? parsed.extends
        : [];
  const dir = dirname(abs);
  for (const ext of extendsList) {
    if (typeof ext !== 'string') {
      continue;
    }
    const target = resolveExtendsPath(dir, ext);
    if (target !== undefined && configUsesVueContentMapper(target, visited)) {
      return true;
    }
  }
  return false;
}

/**
 * Resolves the requested tsconfig files (defaulting to `tsconfig.json` in `cwd`)
 * and recursively expands solution-style configs (`files: []` with `references`).
 */
export function resolveTsConfigProjects(
  cwd: string,
  requestedProjects?: readonly string[],
): readonly string[] {
  const roots =
    requestedProjects !== undefined && requestedProjects.length > 0
      ? requestedProjects.map((entry) => resolveTsConfigPath(cwd, entry))
      : [resolve(cwd, 'tsconfig.json')];

  const expanded: string[] = [];
  const seen = new Set<string>();

  const visit = (tsconfigPath: string): void => {
    const abs = resolve(tsconfigPath);
    if (seen.has(abs)) {
      return;
    }
    if (!existsSync(abs)) {
      throw new TypeScriptUnavailableError(
        `TypeScript config not found: ${toPosixPath(relative(cwd, abs) || abs)}`,
      );
    }
    seen.add(abs);
    const parsed = readTsConfigJson(abs);
    const isSolutionStyle =
      parsed !== undefined &&
      Array.isArray(parsed.files) &&
      parsed.files.length === 0 &&
      Array.isArray(parsed.references) &&
      parsed.references.length > 0;

    if (isSolutionStyle && parsed.references !== undefined) {
      const dir = dirname(abs);
      for (const ref of parsed.references) {
        if (typeof ref.path === 'string' && ref.path.length > 0) {
          visit(resolveTsConfigPath(dir, ref.path));
        }
      }
      return;
    }
    expanded.push(abs);
  };

  for (const root of roots) {
    visit(root);
  }
  return expanded;
}

function isTsAsyncModule(value: unknown): value is typeof TsAsync {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'API') === 'function' &&
    typeof Reflect.get(value, 'DiagnosticCategory') === 'object'
  );
}

function isTsAstModule(value: unknown): value is typeof TsAst {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'SyntaxKind') === 'object'
  );
}

function isTsAstIsModule(value: unknown): value is typeof TsAstIs {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'isTypeAliasDeclaration') === 'function'
  );
}

async function importFromWorkspace(cwd: string, specifier: string): Promise<unknown> {
  try {
    const req = createRequire(join(cwd, 'package.json'));
    const resolvedPath = req.resolve(specifier);
    return await import(pathToFileURL(resolvedPath).href);
  } catch {
    return await import(specifier);
  }
}

/** Dynamically loads `typescript/async`, `typescript/ast`, and `typescript/ast/is` from `cwd`. */
export async function loadTs7Modules(cwd: string): Promise<Ts7Modules> {
  try {
    const [asyncApi, ast, astIs] = await Promise.all([
      importFromWorkspace(cwd, 'typescript/async'),
      importFromWorkspace(cwd, 'typescript/ast'),
      importFromWorkspace(cwd, 'typescript/ast/is'),
    ]);
    if (!isTsAsyncModule(asyncApi) || !isTsAstModule(ast) || !isTsAstIsModule(astIs)) {
      throw new Error('typescript/async, typescript/ast, or typescript/ast/is exports are missing');
    }
    return { asyncApi, ast, astIs };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new TypeScriptUnavailableError(
      `TypeScript 7.1+ ("typescript/async") is required for flamme typecheck: ${detail}`,
    );
  }
}

function mapCategory(
  category: TsAsync.DiagnosticCategory,
  diagnosticCategory: typeof TsAsync.DiagnosticCategory,
): TsDiagnostic['category'] {
  if (category === diagnosticCategory.Error) {
    return 'error';
  }
  if (category === diagnosticCategory.Warning) {
    return 'warning';
  }
  if (category === diagnosticCategory.Suggestion) {
    return 'suggestion';
  }
  return 'message';
}

type RawTsDiagnostic = Awaited<ReturnType<TsAsync.Program['getSemanticDiagnostics']>>[number];

function flattenDiagnosticText(
  text: string,
  chain: readonly RawTsDiagnostic[] | undefined,
  indent = 0,
): string {
  const lines: string[] = [];
  if (text.length > 0) {
    lines.push(`${'  '.repeat(indent)}${text}`);
  }
  if (chain !== undefined) {
    for (const child of chain) {
      lines.push(flattenDiagnosticText(child.text, child.messageChain, indent + 1));
    }
  }
  return lines.join('\n');
}

function toTsDiagnostic(
  cwd: string,
  relativeTsconfigPath: string,
  raw: RawTsDiagnostic,
  diagnosticCategory: typeof TsAsync.DiagnosticCategory,
): TsDiagnostic {
  const file =
    raw.fileName !== undefined && raw.fileName.length > 0
      ? toPosixPath(relative(cwd, raw.fileName) || raw.fileName)
      : undefined;
  const line = raw.startPosition === undefined ? undefined : raw.startPosition.line + 1;
  const column = raw.startPosition === undefined ? undefined : raw.startPosition.character + 1;
  return {
    code: raw.code,
    category: mapCategory(raw.category, diagnosticCategory),
    source: raw.source !== undefined && raw.source.length > 0 ? raw.source : 'TS',
    message: flattenDiagnosticText(raw.text, raw.messageChain),
    ...(file === undefined ? {} : { file }),
    ...(line === undefined ? {} : { line }),
    ...(column === undefined ? {} : { column }),
    project: relativeTsconfigPath,
  };
}

/** Opens one shared TypeScript 7.1 `API` session for the resolved configured projects. */
export async function openTs7Session(
  cwd: string,
  requestedProjects?: readonly string[],
): Promise<Ts7Session> {
  const modules = await loadTs7Modules(cwd);
  const tsconfigPaths = resolveTsConfigProjects(cwd, requestedProjects);
  const api = new modules.asyncApi.API({ cwd, runExternalCode: true });

  try {
    const snapshot = await api.createSnapshot({ openProjects: [...tsconfigPaths] });
    const opened: OpenedTsProject[] = [];
    for (const tsconfigPath of tsconfigPaths) {
      const project = snapshot.getConfiguredProject(tsconfigPath);
      if (project === undefined) {
        throw new TypeScriptUnavailableError(
          `TypeScript 7.1 did not open configured project: ${toPosixPath(relative(cwd, tsconfigPath) || tsconfigPath)}`,
        );
      }
      opened.push({
        tsconfigPath,
        relativeTsconfigPath: toPosixPath(relative(cwd, tsconfigPath) || 'tsconfig.json'),
        project,
        hasVueContentMapper: configUsesVueContentMapper(tsconfigPath),
      });
    }

    const hasVueContentMapper = opened.some((entry) => entry.hasVueContentMapper);

    return {
      modules,
      projects: opened,
      hasVueContentMapper,
      collectDiagnostics: async () => {
        const seenKeys = new Set<string>();
        const collected: TsDiagnostic[] = [];
        const perProject = await Promise.all(
          opened.map(async (entry) => {
            const { program } = entry.project;
            const batches = await Promise.all([
              program.getConfigFileParsingDiagnostics(),
              program.getProgramDiagnostics(),
              program.getSyntacticDiagnostics(),
              program.getBindDiagnostics(),
              program.getSemanticDiagnostics(),
              program.getGlobalDiagnostics(),
            ]);
            return { entry, batches };
          }),
        );
        for (const { entry, batches } of perProject) {
          for (const batch of batches) {
            for (const raw of batch) {
              const diag = toTsDiagnostic(
                cwd,
                entry.relativeTsconfigPath,
                raw,
                modules.asyncApi.DiagnosticCategory,
              );
              const dedupeKey = `${diag.project ?? ''}:${diag.file ?? ''}:${String(diag.line ?? 0)}:${String(diag.column ?? 0)}:${String(diag.code)}:${diag.message}`;
              if (!seenKeys.has(dedupeKey)) {
                seenKeys.add(dedupeKey);
                collected.push(diag);
              }
            }
          }
        }
        return collected.toSorted((a, b) => {
          const fileCmp = (a.file ?? '').localeCompare(b.file ?? '');
          if (fileCmp !== 0) {
            return fileCmp;
          }
          const lineCmp = (a.line ?? 0) - (b.line ?? 0);
          if (lineCmp !== 0) {
            return lineCmp;
          }
          const colCmp = (a.column ?? 0) - (b.column ?? 0);
          if (colCmp !== 0) {
            return colCmp;
          }
          return a.code - b.code;
        });
      },
      close: async () => {
        await api.close();
      },
    };
  } catch (error) {
    await api.close();
    throw error;
  }
}

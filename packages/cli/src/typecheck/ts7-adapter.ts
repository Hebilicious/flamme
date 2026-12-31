/**
 * Lazy workspace-resolved TypeScript 7.1+ adapter for `flamme typecheck`.
 *
 * Loads `typescript/async`, `typescript/ast`, and `typescript/ast/is` on demand
 * strictly from the target workspace so pure-Rust commands stay free of a runtime
 * `typescript` dependency and TS 5.x/6.x workspaces never pick up an unrelated
 * `typescript@7.1` from an ancestor directory or the CLI's own module graph.
 */

import { existsSync, globSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, isAbsolute, join, posix, relative, resolve } from 'node:path';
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
  readonly include?: readonly string[];
  readonly exclude?: readonly string[];
  readonly references?: readonly { readonly path?: string }[];
  readonly contentMappers?: readonly { readonly package?: string }[];
  readonly compilerOptions?: { readonly noEmit?: boolean };
}

const WORKSPACE_BOUNDARY_FILES = [
  '.git',
  'pnpm-workspace.yaml',
  'pnpm-lock.yaml',
  'package-lock.json',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
] as const;

const DEFAULT_VUE_EXCLUDES = [
  '**/node_modules/**',
  '**/.git/**',
  '**/dist/**',
  '**/.flamme/**',
  '**/.nuxt/**',
  '**/.output/**',
  '**/.vite/**',
  '**/.tmp/**',
  '**/coverage/**',
] as const;

async function settleAllOrThrow<T>(promises: readonly Promise<T>[]): Promise<T[]> {
  const settled = await Promise.allSettled(promises);
  const values: T[] = [];
  let firstRejected: { readonly reason: unknown } | undefined;
  for (const outcome of settled) {
    if (outcome.status === 'rejected') {
      firstRejected ??= { reason: outcome.reason };
    } else {
      values.push(outcome.value);
    }
  }
  if (firstRejected !== undefined) {
    throw firstRejected.reason;
  }
  return values;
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
    const include: unknown = Reflect.get(parsed, 'include');
    const exclude: unknown = Reflect.get(parsed, 'exclude');
    const references: unknown = Reflect.get(parsed, 'references');
    const contentMappers: unknown = Reflect.get(parsed, 'contentMappers');
    const rawCompilerOptions: unknown = Reflect.get(parsed, 'compilerOptions');
    const noEmit: unknown =
      typeof rawCompilerOptions === 'object' && rawCompilerOptions !== null
        ? Reflect.get(rawCompilerOptions, 'noEmit')
        : undefined;
    return {
      ...(typeof ext === 'string' || Array.isArray(ext) ? { extends: ext } : {}),
      ...(Array.isArray(files) ? { files } : {}),
      ...(Array.isArray(include) ? { include } : {}),
      ...(Array.isArray(exclude) ? { exclude } : {}),
      ...(Array.isArray(references) ? { references } : {}),
      ...(Array.isArray(contentMappers) ? { contentMappers } : {}),
      ...(typeof noEmit === 'boolean' ? { compilerOptions: { noEmit } } : {}),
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

function extendsEntries(parsed: ParsedTsConfigJson): readonly string[] {
  if (typeof parsed.extends === 'string') {
    return [parsed.extends];
  }
  if (Array.isArray(parsed.extends)) {
    return parsed.extends.filter((entry): entry is string => typeof entry === 'string');
  }
  return [];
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
  const dir = dirname(abs);
  for (const ext of extendsEntries(parsed)) {
    const target = resolveExtendsPath(dir, ext);
    if (target !== undefined && configUsesVueContentMapper(target, visited)) {
      return true;
    }
  }
  return false;
}

function resolveConfigNoEmit(
  tsconfigPath: string,
  visited: Set<string> = new Set(),
): boolean | undefined {
  const abs = resolve(tsconfigPath);
  if (visited.has(abs)) {
    return undefined;
  }
  visited.add(abs);
  const parsed = readTsConfigJson(abs);
  if (parsed === undefined) {
    return undefined;
  }
  if (typeof parsed.compilerOptions?.noEmit === 'boolean') {
    return parsed.compilerOptions.noEmit;
  }
  const dir = dirname(abs);
  for (const ext of [...extendsEntries(parsed)].toReversed()) {
    const target = resolveExtendsPath(dir, ext);
    if (target !== undefined) {
      const inherited = resolveConfigNoEmit(target, visited);
      if (inherited !== undefined) {
        return inherited;
      }
    }
  }
  return undefined;
}

function configHasNoEmit(tsconfigPath: string): boolean {
  return resolveConfigNoEmit(tsconfigPath) === true;
}

interface ConfigPatternList {
  readonly baseDir: string;
  readonly values: readonly string[];
}

function toStringList(list: readonly unknown[] | undefined): readonly string[] | undefined {
  return list === undefined
    ? undefined
    : list.filter((entry): entry is string => typeof entry === 'string');
}

function resolveInheritedPatternList(
  tsconfigPath: string,
  field: 'files' | 'include' | 'exclude',
  visited: Set<string> = new Set(),
): ConfigPatternList | undefined {
  const abs = resolve(tsconfigPath);
  if (visited.has(abs)) {
    return undefined;
  }
  visited.add(abs);
  const parsed = readTsConfigJson(abs);
  if (parsed === undefined) {
    return undefined;
  }
  const own = toStringList(parsed[field]);
  if (own !== undefined) {
    return { baseDir: dirname(abs), values: own };
  }
  const dir = dirname(abs);
  for (const ext of [...extendsEntries(parsed)].toReversed()) {
    const target = resolveExtendsPath(dir, ext);
    if (target !== undefined) {
      const inherited = resolveInheritedPatternList(target, field, visited);
      if (inherited !== undefined) {
        return inherited;
      }
    }
  }
  return undefined;
}

function toVueGlobPattern(entry: string): string | undefined {
  const clean = entry.replace(/^\.\//u, '').replace(/\/+$/u, '');
  if (clean.length === 0) {
    return undefined;
  }
  const lastSegment = clean.split('/').at(-1) ?? '';
  if (lastSegment.includes('.vue')) {
    return clean;
  }
  if (/\.[a-z0-9]+$/iu.test(lastSegment) && !lastSegment.endsWith('*')) {
    return undefined;
  }
  if (lastSegment === '**' || lastSegment === '*' || lastSegment.includes('*')) {
    return clean;
  }
  return `${clean}/**/*.vue`;
}

function configHasMatchingVueFiles(tsconfigPath: string): boolean {
  const files = resolveInheritedPatternList(tsconfigPath, 'files');
  const include = resolveInheritedPatternList(tsconfigPath, 'include');
  const exclude = resolveInheritedPatternList(tsconfigPath, 'exclude');

  if (files !== undefined) {
    for (const fileEntry of files.values) {
      if (fileEntry.endsWith('.vue') && existsSync(resolve(files.baseDir, fileEntry))) {
        return true;
      }
    }
  }

  const searchBaseDir = include?.baseDir ?? dirname(resolve(tsconfigPath));
  const rawPatterns =
    include !== undefined
      ? include.values
          .map(toVueGlobPattern)
          .filter((pattern): pattern is string => pattern !== undefined)
      : files === undefined
        ? ['**/*.vue']
        : [];
  if (rawPatterns.length === 0) {
    return false;
  }

  const normalizedConfigExcludes = (exclude?.values ?? []).map((entry) =>
    entry.replace(/^\.\//u, '').replace(/\/+$/u, ''),
  );
  const excludeBaseDir = exclude?.baseDir ?? searchBaseDir;

  try {
    const matches = globSync(rawPatterns, {
      cwd: searchBaseDir,
      exclude: (name) => {
        const rel = toPosixPath(name);
        return DEFAULT_VUE_EXCLUDES.some(
          (pattern) => posix.matchesGlob(rel, pattern) || posix.matchesGlob(`${rel}/`, pattern),
        );
      },
    });
    for (const match of matches) {
      if (!match.endsWith('.vue')) {
        continue;
      }
      if (normalizedConfigExcludes.length === 0) {
        return true;
      }
      const absMatch = resolve(searchBaseDir, match);
      const relFromExclude = toPosixPath(relative(excludeBaseDir, absMatch));
      const isExcluded =
        !relFromExclude.startsWith('../') &&
        normalizedConfigExcludes.some(
          (pattern) =>
            posix.matchesGlob(relFromExclude, pattern) ||
            posix.matchesGlob(relFromExclude, `${pattern}/**`),
        );
      if (!isExcluded) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

async function projectImportsVueFiles(
  project: TsAsync.Project,
  modules: Ts7Modules,
): Promise<boolean> {
  const { ast, astIs } = modules;
  const rootFiles = project.program.getRootFileNames().filter((rootFile) => {
    const normalized = toPosixPath(rootFile);
    return !normalized.includes('/node_modules/') && !normalized.endsWith('.d.ts');
  });
  const sourceFiles = await settleAllOrThrow(
    rootFiles.map((rootFile) => project.program.getSourceFile(rootFile)),
  );
  for (const sf of sourceFiles) {
    if (sf === undefined) {
      continue;
    }
    let importsVue = false;
    const visit = (node: TsAst.Node): void => {
      if (importsVue) {
        return;
      }
      if (
        (astIs.isImportDeclaration(node) || astIs.isExportDeclaration(node)) &&
        node.moduleSpecifier !== undefined &&
        astIs.isStringLiteral(node.moduleSpecifier) &&
        node.moduleSpecifier.text.endsWith('.vue')
      ) {
        importsVue = true;
        return;
      }
      if (
        astIs.isCallExpression(node) &&
        node.expression.kind === ast.SyntaxKind.ImportKeyword &&
        node.arguments.length > 0
      ) {
        const firstArg = node.arguments[0];
        if (
          firstArg !== undefined &&
          astIs.isStringLiteral(firstArg) &&
          firstArg.text.endsWith('.vue')
        ) {
          importsVue = true;
          return;
        }
      }
      node.forEachChild((child) => {
        visit(child);
        return undefined;
      });
    };
    visit(sf);
    if (importsVue) {
      return true;
    }
  }
  return false;
}

/**
 * Resolves the requested tsconfig files (defaulting to `tsconfig.json` in `cwd`)
 * and recursively expands solution-style configs (`files: []` with `references`).
 */
function resolveTsConfigProjects(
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

function readPnpmWorkspacePatterns(filePath: string): readonly string[] {
  try {
    const lines = readFileSync(filePath, 'utf8').split(/\r?\n/u);
    const patterns: string[] = [];
    let inPackages = false;
    for (const line of lines) {
      if (/^packages\s*:/u.test(line)) {
        inPackages = true;
        continue;
      }
      if (!inPackages) {
        continue;
      }
      if (/^\S/u.test(line) && !line.trimStart().startsWith('#')) {
        break;
      }
      const match = /^\s*-\s*['"]?([^'"#]+?)['"]?\s*(?:#.*)?$/u.exec(line);
      const pattern = match?.[1]?.trim();
      if (pattern !== undefined && pattern.length > 0) {
        patterns.push(pattern);
      }
    }
    return patterns;
  } catch {
    return [];
  }
}

function readWorkspacePatterns(dir: string): readonly string[] | undefined {
  const pnpmWorkspace = join(dir, 'pnpm-workspace.yaml');
  if (existsSync(pnpmWorkspace)) {
    return readPnpmWorkspacePatterns(pnpmWorkspace);
  }
  const pkgPath = join(dir, 'package.json');
  if (!existsSync(pkgPath)) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(readFileSync(pkgPath, 'utf8'));
    if (typeof parsed !== 'object' || parsed === null) {
      return undefined;
    }
    const workspaces: unknown = Reflect.get(parsed, 'workspaces');
    const rawList: unknown = Array.isArray(workspaces)
      ? workspaces
      : typeof workspaces === 'object' && workspaces !== null
        ? Reflect.get(workspaces, 'packages')
        : undefined;
    if (!Array.isArray(rawList)) {
      return undefined;
    }
    return rawList.filter(
      (entry): entry is string => typeof entry === 'string' && entry.length > 0,
    );
  } catch {
    return undefined;
  }
}

function workspaceContainsPackage(workspaceDir: string, packageDir: string): boolean {
  const patterns = readWorkspacePatterns(workspaceDir);
  if (patterns === undefined || patterns.length === 0) {
    return false;
  }
  const rel = toPosixPath(relative(workspaceDir, packageDir));
  if (rel.length === 0 || rel === '..' || rel.startsWith('../')) {
    return false;
  }

  let matched = false;
  for (const raw of patterns) {
    const negated = raw.startsWith('!');
    const clean = (negated ? raw.slice(1) : raw).replace(/^\.\//u, '').replace(/\/+$/u, '');
    if (clean.length === 0) {
      continue;
    }
    if (posix.matchesGlob(rel, clean)) {
      matched = !negated;
    }
  }
  return matched;
}

function isWorkspaceBoundary(dir: string): boolean {
  return WORKSPACE_BOUNDARY_FILES.some((marker) => existsSync(join(dir, marker)));
}

function findWorkspaceTypeScriptDir(cwd: string): string | undefined {
  let dir = resolve(cwd);
  let nearestPackageDir: string | undefined;

  while (true) {
    const allowAtDir =
      nearestPackageDir === undefined || workspaceContainsPackage(dir, nearestPackageDir);
    if (allowAtDir) {
      const candidate = join(dir, 'node_modules', 'typescript');
      if (existsSync(join(candidate, 'package.json'))) {
        return candidate;
      }
    }

    if (isWorkspaceBoundary(dir)) {
      return undefined;
    }
    if (nearestPackageDir === undefined && existsSync(join(dir, 'package.json'))) {
      nearestPackageDir = dir;
    }

    const parent = dirname(dir);
    if (parent === dir) {
      return undefined;
    }
    dir = parent;
  }
}

function extractExportTarget(entry: unknown): string | undefined {
  if (typeof entry === 'string') {
    return entry;
  }
  if (typeof entry !== 'object' || entry === null) {
    return undefined;
  }
  for (const condition of ['import', 'node', 'default']) {
    const nested = extractExportTarget(Reflect.get(entry, condition));
    if (nested !== undefined) {
      return nested;
    }
  }
  return undefined;
}

function resolveTypeScriptSubpath(
  tsPkgDir: string,
  pkgJson: object,
  subpath: string,
): string | undefined {
  const exportsField: unknown = Reflect.get(pkgJson, 'exports');
  if (typeof exportsField !== 'object' || exportsField === null) {
    return undefined;
  }
  const target = extractExportTarget(Reflect.get(exportsField, subpath));
  if (target === undefined) {
    return undefined;
  }
  const resolved = resolve(tsPkgDir, target);
  return existsSync(resolved) ? resolved : undefined;
}

/** Dynamically loads `typescript/async`, `typescript/ast`, and `typescript/ast/is` from `cwd`. */
async function loadTs7Modules(cwd: string): Promise<Ts7Modules> {
  const tsPkgDir = findWorkspaceTypeScriptDir(cwd);
  if (tsPkgDir === undefined) {
    throw new TypeScriptUnavailableError(
      'TypeScript 7.1+ ("typescript/async") is required for flamme typecheck: typescript is not installed in this workspace.',
    );
  }

  let pkgJson: unknown;
  try {
    pkgJson = JSON.parse(readFileSync(join(tsPkgDir, 'package.json'), 'utf8'));
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new TypeScriptUnavailableError(
      `TypeScript 7.1+ ("typescript/async") is required for flamme typecheck: failed to read workspace typescript/package.json (${detail}).`,
    );
  }

  if (typeof pkgJson !== 'object' || pkgJson === null) {
    throw new TypeScriptUnavailableError(
      'TypeScript 7.1+ ("typescript/async") is required for flamme typecheck: invalid workspace typescript/package.json.',
    );
  }

  const rawVersion: unknown = Reflect.get(pkgJson, 'version');
  const version = typeof rawVersion === 'string' && rawVersion.length > 0 ? rawVersion : 'unknown';

  const asyncEntry = resolveTypeScriptSubpath(tsPkgDir, pkgJson, './async');
  const astEntry = resolveTypeScriptSubpath(tsPkgDir, pkgJson, './ast');
  const astIsEntry = resolveTypeScriptSubpath(tsPkgDir, pkgJson, './ast/is');

  if (asyncEntry === undefined || astEntry === undefined || astIsEntry === undefined) {
    throw new TypeScriptUnavailableError(
      `TypeScript 7.1+ ("typescript/async") is required for flamme typecheck: workspace has TypeScript ${version}.`,
    );
  }

  try {
    const [asyncApi, ast, astIs] = await Promise.all([
      import(pathToFileURL(asyncEntry).href),
      import(pathToFileURL(astEntry).href),
      import(pathToFileURL(astIsEntry).href),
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

function replaceSyntheticConfigPath(
  text: string,
  openedPath: string,
  tsconfigPath: string,
): string {
  if (openedPath === tsconfigPath) {
    return text;
  }
  const normalizedOpened = toPosixPath(openedPath);
  const normalizedReal = toPosixPath(tsconfigPath);
  return text.replaceAll(openedPath, tsconfigPath).replaceAll(normalizedOpened, normalizedReal);
}

function toTsDiagnostic(
  cwd: string,
  relativeTsconfigPath: string,
  openedPath: string,
  tsconfigPath: string,
  raw: RawTsDiagnostic,
  diagnosticCategory: typeof TsAsync.DiagnosticCategory,
): TsDiagnostic {
  const rawFileName =
    raw.fileName !== undefined && raw.fileName.length > 0
      ? replaceSyntheticConfigPath(raw.fileName, openedPath, tsconfigPath)
      : undefined;
  const file =
    rawFileName !== undefined ? toPosixPath(relative(cwd, rawFileName) || rawFileName) : undefined;
  const line = raw.startPosition === undefined ? undefined : raw.startPosition.line + 1;
  const column = raw.startPosition === undefined ? undefined : raw.startPosition.character + 1;
  const message = replaceSyntheticConfigPath(
    flattenDiagnosticText(raw.text, raw.messageChain),
    openedPath,
    tsconfigPath,
  );
  return {
    code: raw.code,
    category: mapCategory(raw.category, diagnosticCategory),
    source: raw.source !== undefined && raw.source.length > 0 ? raw.source : 'TS',
    message,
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

  const projectPlans = tsconfigPaths.map((tsconfigPath, index) => {
    const parsed = readTsConfigJson(tsconfigPath);
    const hasVueContentMapper = configUsesVueContentMapper(tsconfigPath);
    const relativeTsconfigPath = toPosixPath(relative(cwd, tsconfigPath) || 'tsconfig.json');

    if (!hasVueContentMapper && configHasMatchingVueFiles(tsconfigPath)) {
      throw new TypeScriptUnavailableError(
        `No tsconfig in this run configures @vue/content-mapper (${relativeTsconfigPath} includes Vue files).`,
      );
    }

    if (parsed === undefined || configHasNoEmit(tsconfigPath)) {
      return {
        tsconfigPath,
        openedPath: tsconfigPath,
        relativeTsconfigPath,
        hasVueContentMapper,
        wrapperJson: undefined,
      };
    }

    const openedPath = join(
      dirname(tsconfigPath),
      `.flamme.typecheck.${String(index)}.tsconfig.json`,
    );
    const wrapperJson = JSON.stringify({
      extends: `./${basename(tsconfigPath)}`,
      compilerOptions: { noEmit: true },
      ...(parsed.references !== undefined ? { references: parsed.references } : {}),
    });

    return {
      tsconfigPath,
      openedPath,
      relativeTsconfigPath,
      hasVueContentMapper,
      wrapperJson,
    };
  });

  const layerFiles: Record<string, string> = {};
  for (const plan of projectPlans) {
    if (plan.wrapperJson !== undefined) {
      layerFiles[plan.openedPath] = plan.wrapperJson;
    }
  }
  const hasLayerFiles = Object.keys(layerFiles).length > 0;

  const api = new modules.asyncApi.API({ cwd, runExternalCode: true });

  try {
    const snapshot = await api.createSnapshot({
      openProjects: projectPlans.map((plan) => plan.openedPath),
      ...(hasLayerFiles ? { fileSystem: { kind: 'layer', files: layerFiles } } : {}),
    });

    const opened: (OpenedTsProject & { readonly openedPath: string })[] = [];
    for (const plan of projectPlans) {
      const project = snapshot.getConfiguredProject(plan.openedPath);
      if (project === undefined) {
        throw new TypeScriptUnavailableError(
          `TypeScript 7.1 did not open configured project: ${plan.relativeTsconfigPath}`,
        );
      }
      opened.push({
        tsconfigPath: plan.tsconfigPath,
        openedPath: plan.openedPath,
        relativeTsconfigPath: plan.relativeTsconfigPath,
        project,
        hasVueContentMapper: plan.hasVueContentMapper,
      });
    }

    const vueImportChecks = await settleAllOrThrow(
      opened.map(async (entry) => ({
        entry,
        importsVue: entry.hasVueContentMapper
          ? false
          : await projectImportsVueFiles(entry.project, modules),
      })),
    );
    const missingMapperImport = vueImportChecks.find((check) => check.importsVue);
    if (missingMapperImport !== undefined) {
      throw new TypeScriptUnavailableError(
        `No tsconfig in this run configures @vue/content-mapper (${missingMapperImport.entry.relativeTsconfigPath} imports Vue files).`,
      );
    }

    const hasVueContentMapper = opened.some((entry) => entry.hasVueContentMapper);

    return {
      modules,
      projects: opened,
      hasVueContentMapper,
      collectDiagnostics: async () => {
        const seenKeys = new Set<string>();
        const collected: TsDiagnostic[] = [];
        const perProject = await settleAllOrThrow(
          opened.map(async (entry) => {
            const { program } = entry.project;
            const batches = await settleAllOrThrow([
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
                entry.openedPath,
                entry.tsconfigPath,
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

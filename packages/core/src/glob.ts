/**
 * Minimal, deterministic glob matching and directory walking. The compiler's
 * discovery step needs `**`, `*`, `?` and `{a,b}` alternatives over posix
 * paths; a full glob engine is unnecessary and would make the file order
 * implementation-defined (`spec/spec.md` §4.2).
 */

import { type Dirent } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { join, relative as relativePath, resolve } from 'node:path';

import { compareNames } from './naming.js';
import { toPosix } from './offsets.js';
import { type Diagnostic } from './diagnostics.js';

/** Escapes every regular-expression metacharacter in `text`. */
function escapeRegExp(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Expands the first `{a,b}` group in `pattern` into one pattern per alternative.
 * Nested groups are not supported (the config schema does not use them).
 */
export function expandBraces(pattern: string): readonly string[] {
  const open = pattern.indexOf('{');
  if (open === -1) {
    return [pattern];
  }
  const close = pattern.indexOf('}', open);
  if (close === -1) {
    return [pattern];
  }
  const prefix = pattern.slice(0, open);
  const suffix = pattern.slice(close + 1);
  return pattern
    .slice(open + 1, close)
    .split(',')
    .flatMap((alternative) => expandBraces(`${prefix}${alternative}${suffix}`));
}

/**
 * Translates one expanded glob into a regular expression. `**\/` matches zero
 * or more directories, `*` and `?` never cross a `/`, everything else is
 * literal.
 */
export function globToRegExp(pattern: string): RegExp {
  let source = '';
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index] ?? '';
    if (char === '*') {
      const isDouble = pattern[index + 1] === '*';
      if (isDouble) {
        index += 1;
        if (pattern[index + 1] === '/') {
          index += 1;
          source += '(?:.*/)?';
        } else {
          source += '.*';
        }
      } else {
        source += '[^/]*';
      }
    } else if (char === '?') {
      source += '[^/]';
    } else {
      source += escapeRegExp(char);
    }
  }
  return new RegExp(`^${source}$`);
}

/** True when the posix path `path` matches the glob `pattern`. */
export function matchesGlob(pattern: string, path: string): boolean {
  const candidate = toPosix(path);
  if (pattern.startsWith('!')) {
    return !expandBraces(pattern.slice(1)).some((one) => globToRegExp(one).test(candidate));
  }
  return expandBraces(pattern).some((one) => globToRegExp(one).test(candidate));
}

interface CompiledPattern {
  readonly negated: boolean;
  readonly regexes: readonly RegExp[];
}

function compilePatterns(patterns: readonly string[]): readonly CompiledPattern[] {
  return patterns.map((pattern) => {
    const negated = pattern.startsWith('!');
    const raw = negated ? pattern.slice(1) : pattern;
    return {
      negated,
      regexes: expandBraces(raw).map((one) => globToRegExp(one)),
    };
  });
}

function matchesCompiled(patterns: readonly CompiledPattern[], candidate: string): boolean {
  let matched = false;
  for (const pattern of patterns) {
    if (pattern.negated) {
      if (matched && pattern.regexes.some((regex) => regex.test(candidate))) {
        matched = false;
      }
    } else if (!matched && pattern.regexes.some((regex) => regex.test(candidate))) {
      matched = true;
    }
  }
  return matched;
}

/** True when any pattern matches; negated patterns subtract from the set. */
export function matchesAny(patterns: readonly string[], path: string): boolean {
  return matchesCompiled(compilePatterns(patterns), toPosix(path));
}

/** A file discovered by the walk, as a project-relative posix path. */
export interface DiscoveredFile {
  /** Absolute path on disk. */
  readonly absolute: string;
  /** Posix path relative to the walk root. */
  readonly relative: string;
}

type SegmentMatcher =
  | { readonly kind: 'double' }
  | { readonly kind: 'literal'; readonly value: string }
  | { readonly kind: 'regex'; readonly regex: RegExp };

function compileSegmentMatchers(
  patterns: readonly string[],
): readonly (readonly SegmentMatcher[])[] {
  const compiled: (readonly SegmentMatcher[])[] = [];
  for (const raw of patterns) {
    if (raw.startsWith('!')) {
      continue;
    }
    for (const expanded of expandBraces(raw)) {
      const normalized = toPosix(expanded).replace(/^\.\//u, '');
      if (normalized.length === 0) {
        continue;
      }
      compiled.push(
        normalized.split('/').map((segment): SegmentMatcher => {
          if (segment.includes('**')) {
            return { kind: 'double' };
          }
          if (!segment.includes('*') && !segment.includes('?')) {
            return { kind: 'literal', value: segment };
          }
          return { kind: 'regex', regex: globToRegExp(segment) };
        }),
      );
    }
  }
  return compiled;
}

function shouldEnterDir(relDir: string, patterns: readonly (readonly SegmentMatcher[])[]): boolean {
  const normalized = toPosix(relDir).replace(/^\.\//u, '');
  if (normalized.length === 0 || normalized === '.') {
    return true;
  }
  const dirSegs = normalized.split('/');
  return patterns.some((patternSegs) => {
    for (let index = 0; index < dirSegs.length; index += 1) {
      const pSeg = patternSegs[index];
      if (pSeg === undefined) {
        return false;
      }
      if (pSeg.kind === 'double') {
        return true;
      }
      const dSeg = dirSegs[index] ?? '';
      if (pSeg.kind === 'literal' ? pSeg.value !== dSeg : !pSeg.regex.test(dSeg)) {
        return false;
      }
    }
    return dirSegs.length < patternSegs.length;
  });
}

/** Returns resolved walk bases for non-negated `../` patterns that traverse outside `root`. */
function externalWalkTargets(resolvedRoot: string, include: readonly string[]): readonly string[] {
  const targets = new Set<string>();
  for (const raw of include) {
    if (raw.startsWith('!')) {
      continue;
    }
    for (const expanded of expandBraces(raw)) {
      const normalized = toPosix(expanded);
      if (normalized !== '..' && !normalized.startsWith('../')) {
        continue;
      }
      const staticSegments: string[] = [];
      for (const segment of normalized.split('/')) {
        if (segment.includes('*') || segment.includes('?')) {
          break;
        }
        staticSegments.push(segment);
      }
      const candidate = resolve(resolvedRoot, staticSegments.join('/'));
      if (candidate !== resolvedRoot) {
        targets.add(candidate);
      }
    }
  }
  return [...targets].toSorted();
}

/**
 * Walks `root` depth-first (plus any sibling/parent bases referenced by `../` include globs),
 * returning files whose project-relative posix path matches `include` and not `exclude`, sorted
 * by that relative path. Symlinked directories are not followed, and unreadable directories are
 * reported rather than thrown so one broken folder cannot hide every document.
 */
export async function walkFiles(
  root: string,
  include: readonly string[],
  exclude: readonly string[],
  diagnostics: Diagnostic[] = [],
  reportFile: string = 'flamme.config.ts',
): Promise<readonly DiscoveredFile[]> {
  const resolvedRoot = resolve(root);
  const externalInclude = include.flatMap((pattern) =>
    pattern.startsWith('!')
      ? [pattern]
      : expandBraces(pattern).filter((expanded) => {
          const normalized = toPosix(expanded);
          return normalized === '..' || normalized.startsWith('../');
        }),
  );
  const inRootInclude = include.flatMap((pattern) =>
    pattern.startsWith('!')
      ? []
      : expandBraces(pattern).filter((expanded) => {
          const normalized = toPosix(expanded);
          return normalized !== '..' && !normalized.startsWith('../');
        }),
  );
  const inRootDirMatchers = compileSegmentMatchers(inRootInclude);
  const externalDirMatchers = compileSegmentMatchers(externalInclude);
  const compiledInclude = compilePatterns(include);
  const compiledExternalInclude = compilePatterns(externalInclude);
  const compiledExclude = compilePatterns(exclude);
  const canEnterChildDir = (absoluteChild: string): boolean => {
    const rel = toPosix(relativePath(resolvedRoot, absoluteChild));
    const isExternal = rel === '..' || rel.startsWith('../');
    return shouldEnterDir(rel, isExternal ? externalDirMatchers : inRootDirMatchers);
  };
  const visitedDirs = new Set<string>();
  const discoveredByAbsolute = new Map<string, DiscoveredFile>();

  const recordIfMatched = (absolute: string): void => {
    if (discoveredByAbsolute.has(absolute)) {
      return;
    }
    const rel = toPosix(relativePath(resolvedRoot, absolute));
    const isExternal = rel === '..' || rel.startsWith('../');
    const included = matchesCompiled(isExternal ? compiledExternalInclude : compiledInclude, rel);
    if (included && !matchesCompiled(compiledExclude, rel)) {
      discoveredByAbsolute.set(absolute, { absolute, relative: rel });
    }
  };

  const visit = async (directory: string): Promise<void> => {
    const normalizedDir = resolve(directory);
    if (visitedDirs.has(normalizedDir)) {
      return;
    }
    visitedDirs.add(normalizedDir);

    let entries: readonly Dirent[];
    try {
      entries = (await readdir(normalizedDir, { withFileTypes: true })).toSorted((a, b) =>
        a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
      );
    } catch {
      diagnostics.push({
        code: 'FLM2001',
        severity: 'error',
        message: `Cannot read directory "${toPosix(normalizedDir)}"`,
        location: { file: reportFile, line: 1, column: 1, length: 1 },
      });
      return;
    }

    const directories: string[] = [];
    const unknownEntries: string[] = [];
    const handleDir = (name: string, absolute: string): void => {
      if (name !== 'node_modules' && !name.startsWith('.') && canEnterChildDir(absolute)) {
        directories.push(absolute);
      }
    };

    for (const entry of entries) {
      const absolute = join(normalizedDir, entry.name);
      if (entry.isFile()) {
        recordIfMatched(absolute);
      } else if (entry.isDirectory()) {
        handleDir(entry.name, absolute);
      } else if (
        !entry.isSymbolicLink() &&
        !entry.isBlockDevice() &&
        !entry.isCharacterDevice() &&
        !entry.isFIFO() &&
        !entry.isSocket()
      ) {
        unknownEntries.push(entry.name);
      }
    }

    if (unknownEntries.length > 0) {
      const inspected = await Promise.all(
        unknownEntries.map(async (name) => ({
          name,
          absolute: join(normalizedDir, name),
          info: await lstat(join(normalizedDir, name)).catch(() => undefined),
        })),
      );
      for (const { name, absolute, info } of inspected) {
        if (info?.isFile() === true) {
          recordIfMatched(absolute);
        } else if (info?.isDirectory() === true) {
          handleDir(name, absolute);
        }
      }
    }

    await Promise.all(directories.map((child) => visit(child)));
  };

  await visit(resolvedRoot);

  const externals = externalWalkTargets(resolvedRoot, include);
  await Promise.all(
    externals.map(async (target) => {
      let info: Awaited<ReturnType<typeof lstat>>;
      try {
        info = await lstat(target);
      } catch (error) {
        const code: unknown =
          typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : undefined;
        if (code === 'ENOENT' || code === 'ENOTDIR') {
          return;
        }
        diagnostics.push({
          code: 'FLM2001',
          severity: 'error',
          message: `Cannot read directory "${toPosix(target)}"`,
          location: { file: reportFile, line: 1, column: 1, length: 1 },
        });
        return;
      }
      if (info.isFile()) {
        recordIfMatched(target);
      } else if (info.isDirectory()) {
        await visit(target);
      }
    }),
  );

  return [...discoveredByAbsolute.values()].toSorted((a, b) =>
    compareNames(a.relative, b.relative),
  );
}

/**
 * Minimal, deterministic glob matching and directory walking. The compiler's
 * discovery step needs `**`, `*`, `?` and `{a,b}` alternatives over posix
 * paths; a full glob engine is unnecessary and would make the file order
 * implementation-defined (`spec/spec.md` §4.2).
 */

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

/** True when any pattern matches; negated patterns subtract from the set. */
export function matchesAny(patterns: readonly string[], path: string): boolean {
  let matched = false;
  for (const pattern of patterns) {
    if (pattern.startsWith('!')) {
      if (matchesGlob(pattern.slice(1), path)) {
        matched = false;
      }
    } else if (matchesGlob(pattern, path)) {
      matched = true;
    }
  }
  return matched;
}

/** A file discovered by the walk, as a project-relative posix path. */
export interface DiscoveredFile {
  /** Absolute path on disk. */
  readonly absolute: string;
  /** Posix path relative to the walk root. */
  readonly relative: string;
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
      const segments = normalized.split('/');
      const staticSegments: string[] = [];
      for (const segment of segments) {
        if (segment.includes('*') || segment.includes('?')) {
          break;
        }
        staticSegments.push(segment);
      }
      if (staticSegments.length > 0) {
        const candidate = resolve(resolvedRoot, staticSegments.join('/'));
        if (candidate !== resolvedRoot) {
          targets.add(candidate);
        }
      }
    }
  }
  return [...targets].toSorted();
}

function isMissingEntryError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const code: unknown = Reflect.get(error, 'code');
  return code === 'ENOENT' || code === 'ENOTDIR';
}

function matchesExternalInclude(patterns: readonly string[], rel: string): boolean {
  let matched = false;
  for (const pattern of patterns) {
    if (pattern.startsWith('!')) {
      if (matchesGlob(pattern.slice(1), rel)) {
        matched = false;
      }
    } else if (
      expandBraces(pattern).some((expanded) => {
        const normalized = toPosix(expanded);
        return (
          (normalized === '..' || normalized.startsWith('../')) &&
          globToRegExp(normalized).test(rel)
        );
      })
    ) {
      matched = true;
    }
  }
  return matched;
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
  reportFile = 'flamme.config.ts',
): Promise<readonly DiscoveredFile[]> {
  const resolvedRoot = resolve(root);
  const visitedDirs = new Set<string>();
  const discoveredByAbsolute = new Map<string, DiscoveredFile>();

  const recordIfMatched = (absolute: string): void => {
    if (discoveredByAbsolute.has(absolute)) {
      return;
    }
    const rel = toPosix(relativePath(resolvedRoot, absolute));
    const isExternal = rel === '..' || rel.startsWith('../');
    const included = isExternal ? matchesExternalInclude(include, rel) : matchesAny(include, rel);
    if (included && !matchesAny(exclude, rel)) {
      discoveredByAbsolute.set(absolute, { absolute, relative: rel });
    }
  };

  const visit = async (directory: string): Promise<void> => {
    const normalizedDir = resolve(directory);
    if (visitedDirs.has(normalizedDir)) {
      return;
    }
    visitedDirs.add(normalizedDir);

    let entries: readonly string[];
    try {
      entries = (await readdir(normalizedDir)).toSorted();
    } catch {
      diagnostics.push({
        code: 'FLM2001',
        severity: 'error',
        message: `Cannot read directory "${toPosix(normalizedDir)}"`,
        location: { file: reportFile, line: 1, column: 1, length: 1 },
      });
      return;
    }

    const inspected = await Promise.all(
      entries.map(
        async (
          entry,
        ): Promise<{ entry: string; info: Awaited<ReturnType<typeof lstat>> | undefined }> => ({
          entry,
          info: await lstat(join(normalizedDir, entry)).catch(() => undefined),
        }),
      ),
    );

    const directories: string[] = [];
    for (const { entry, info } of inspected) {
      const absolute = join(normalizedDir, entry);
      if (info?.isFile() === true) {
        recordIfMatched(absolute);
      } else if (
        info?.isDirectory() === true &&
        entry !== 'node_modules' &&
        !entry.startsWith('.')
      ) {
        directories.push(absolute);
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
        if (isMissingEntryError(error)) {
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

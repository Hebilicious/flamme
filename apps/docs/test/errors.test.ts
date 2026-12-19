import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(import.meta.dirname, '../../..');
const ERRORS_DOC_PATH = join(REPO_ROOT, 'apps/docs/content/errors.md');

type Subsystem =
  | 'compiler'
  | 'config-io'
  | 'vite-seam'
  | 'route-plan'
  | 'route-compose'
  | 'runtime-error'
  | 'runtime-warn'
  | 'wiring-error';

function walkFiles(dir: string, extension: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, extension, out);
    } else if (entry.isFile() && entry.name.endsWith(extension)) {
      out.push(full);
    }
  }
  return out;
}

function stripCommentsAndRustTests(source: string, isRust: boolean): string {
  const withoutTests = isRust ? (source.split('#[cfg(test)]')[0] ?? source) : source;
  return withoutTests
    .replace(/\/\*[\s\S]*?\*\//gu, '')
    .replace(/^\s*\/\/.*$/gmu, '')
    .replace(/(^|[^:])\/\/.*$/gmu, '$1');
}

function subsystemFor(repoRelativePath: string, code: string): Subsystem {
  if (repoRelativePath.startsWith('crates/flamme-core/src/')) {
    return code.startsWith('FLM2') ? 'config-io' : 'compiler';
  }
  if (
    repoRelativePath === 'packages/core/src/extract.ts' ||
    repoRelativePath === 'packages/core/src/page-module.ts'
  ) {
    return 'compiler';
  }
  if (
    repoRelativePath.startsWith('packages/core/src/') ||
    repoRelativePath.startsWith('packages/cli/src/') ||
    repoRelativePath === 'packages/vite/src/options.ts'
  ) {
    return 'config-io';
  }
  if (repoRelativePath === 'packages/vite/src/errors.ts') {
    return 'vite-seam';
  }
  if (
    repoRelativePath === 'packages/router/src/routes-plan.ts' ||
    repoRelativePath === 'packages/router/src/nuxt-plan.ts'
  ) {
    return 'route-plan';
  }
  if (repoRelativePath === 'packages/router/src/compose-documents.ts') {
    return 'route-compose';
  }
  if (
    repoRelativePath.startsWith('packages/router/src/') ||
    repoRelativePath.startsWith('packages/effect/src/vue/')
  ) {
    return 'wiring-error';
  }
  if (repoRelativePath === 'packages/vue/src/client.ts') {
    return 'runtime-warn';
  }
  if (repoRelativePath === 'packages/runtime/src/plugins/mutation.ts') {
    if (code === 'FLM4007' || code === 'FLM4024') {
      return 'runtime-warn';
    }
    return 'runtime-error';
  }
  if (
    repoRelativePath.startsWith('packages/runtime/src/') ||
    repoRelativePath.startsWith('packages/vue/src/') ||
    repoRelativePath.startsWith('packages/effect/src/')
  ) {
    return 'runtime-error';
  }
  return 'config-io';
}

function extractEmittedCodes(): Map<string, Set<Subsystem>> {
  const rustFiles = walkFiles(join(REPO_ROOT, 'crates/flamme-core/src'), '.rs');
  const packagesDir = join(REPO_ROOT, 'packages');
  const tsFiles: string[] = [];
  for (const pkg of readdirSync(packagesDir, { withFileTypes: true })) {
    if (!pkg.isDirectory()) {
      continue;
    }
    const srcDir = join(packagesDir, pkg.name, 'src');
    try {
      walkFiles(srcDir, '.ts', tsFiles);
    } catch {
      continue;
    }
  }

  const byCode = new Map<string, Set<Subsystem>>();
  const record = (code: string, subsystem: Subsystem): void => {
    let set = byCode.get(code);
    if (set === undefined) {
      set = new Set();
      byCode.set(code, set);
    }
    set.add(subsystem);
  };

  for (const file of [...rustFiles, ...tsFiles]) {
    const rel = relative(REPO_ROOT, file).replace(/\\/gu, '/');
    const isRust = file.endsWith('.rs');
    const stripped = stripCommentsAndRustTests(readFileSync(file, 'utf8'), isRust);
    for (const match of stripped.matchAll(/FLM[0-9]{4}/gu)) {
      const code = match[0];
      if (rel === 'packages/router/src/nuxt-plan.ts' && code === 'FLM4010') {
        continue;
      }
      if (rel === 'packages/core/src/config.ts' && (code === 'FLM2006' || code === 'FLM2007')) {
        continue;
      }
      record(code, subsystemFor(rel, code));
    }
  }
  return byCode;
}

function extractDocumentedCodes(): string[] {
  const markdown = readFileSync(ERRORS_DOC_PATH, 'utf8');
  const documented: string[] = [];
  for (const line of markdown.split('\n')) {
    const match = /^\|\s*`(FLM[0-9]{4})`\s*\|/u.exec(line);
    if (match?.[1] !== undefined) {
      documented.push(match[1]);
    }
  }
  return documented;
}

describe('FLM diagnostic and runtime error code registry', () => {
  it('assigns every documented FLM code once with zero duplicate rows in errors.md', () => {
    const documented = extractDocumentedCodes();
    const seen = new Set<string>();
    const duplicates: string[] = [];
    for (const code of documented) {
      if (seen.has(code)) {
        duplicates.push(code);
      }
      seen.add(code);
    }
    expect(duplicates).toEqual([]);
  });

  it('has zero cross-subsystem FLM code collisions across compiler, router, vite, and runtime', () => {
    const emitted = extractEmittedCodes();
    const collisions: string[] = [];
    for (const [code, subsystems] of emitted.entries()) {
      if (subsystems.size > 1) {
        collisions.push(`${code}: ${[...subsystems].toSorted().join(', ')}`);
      }
    }
    expect(collisions).toEqual([]);
  });

  it('keeps apps/docs/content/errors.md in exact sync with emitted FLM codes', () => {
    const emitted = new Set(extractEmittedCodes().keys());
    const documented = new Set(extractDocumentedCodes());

    const undocumented = [...emitted].filter((code) => !documented.has(code)).toSorted();
    const phantom = [...documented].filter((code) => !emitted.has(code)).toSorted();

    expect(undocumented).toEqual([]);
    expect(phantom).toEqual([]);
  });

  it('assigns a unique FLM code to every error class and never mixes severities in errors.md', () => {
    const packagesDir = join(REPO_ROOT, 'packages');
    const tsFiles: string[] = [];
    for (const pkg of readdirSync(packagesDir, { withFileTypes: true })) {
      if (!pkg.isDirectory()) {
        continue;
      }
      try {
        walkFiles(join(packagesDir, pkg.name, 'src'), '.ts', tsFiles);
      } catch {
        continue;
      }
    }

    const byCode = new Map<string, string[]>();
    const classCodePattern =
      /export class (\w+) extends [^{]+\{[\s\S]*?readonly code\s*=\s*'(FLM[0-9]{4})'/gu;
    for (const file of tsFiles) {
      const stripped = stripCommentsAndRustTests(readFileSync(file, 'utf8'), false);
      for (const match of stripped.matchAll(classCodePattern)) {
        const className = match[1];
        const code = match[2];
        if (className === undefined || code === undefined) {
          continue;
        }
        const owners = byCode.get(code) ?? [];
        owners.push(className);
        byCode.set(code, owners);
      }
    }
    const classCollisions = [...byCode.entries()]
      .filter(([, classes]) => classes.length > 1)
      .map(([code, classes]) => `${code}: ${classes.join(', ')}`);
    expect(classCollisions).toEqual([]);

    const mixedSeverity: string[] = [];
    for (const line of readFileSync(ERRORS_DOC_PATH, 'utf8').split('\n')) {
      const row = /^\|\s*`(FLM[0-9]{4})`\s*\|\s*([^|]+)\|/u.exec(line);
      if (row?.[1] !== undefined && row[2] !== undefined) {
        const severity = row[2].toLowerCase();
        if (severity.includes('error') && severity.includes('warning')) {
          mixedSeverity.push(`${row[1]}: ${row[2].trim()}`);
        }
      }
    }
    expect(mixedSeverity).toEqual([]);
  });

  it('keeps same-subsystem diagnostic sites distinct in compiler and route composition', () => {
    const composeSource = stripCommentsAndRustTests(
      readFileSync(join(REPO_ROOT, 'packages/router/src/compose-documents.ts'), 'utf8'),
      false,
    );
    const composeCallCodes = [
      ...[...composeSource.matchAll(/diag\(\s*route\s*,\s*'(FLM[0-9]{4})'/gu)].map((m) => m[1]),
      ...[...composeSource.matchAll(/code:\s*'(FLM[0-9]{4})'/gu)].map((m) => m[1]),
    ].filter((code): code is string => code !== undefined);
    expect(new Set(composeCallCodes).size).toBe(composeCallCodes.length);
    expect(new Set(composeCallCodes)).toEqual(
      new Set([
        'FLM3011',
        'FLM3012',
        'FLM3013',
        'FLM3014',
        'FLM3015',
        'FLM3018',
        'FLM3024',
        'FLM3025',
      ]),
    );

    const validateRust = stripCommentsAndRustTests(
      readFileSync(join(REPO_ROOT, 'crates/flamme-core/src/validate.rs'), 'utf8'),
      true,
    );
    expect(validateRust).not.toContain('FLM1011');
    for (const code of ['FLM1062', 'FLM1063', 'FLM1071', 'FLM1072', 'FLM1073', 'FLM1074']) {
      expect(validateRust).toContain(code);
    }

    const extractRust = stripCommentsAndRustTests(
      readFileSync(join(REPO_ROOT, 'crates/flamme-core/src/extract.rs'), 'utf8'),
      true,
    );
    const extract1011Sites = [...extractRust.matchAll(/"FLM1011"/gu)];
    expect(extract1011Sites).toHaveLength(1);
    for (const code of [
      'FLM1064',
      'FLM1065',
      'FLM1066',
      'FLM1067',
      'FLM1068',
      'FLM1069',
      'FLM1070',
    ]) {
      expect(extractRust).toContain(code);
    }
  });
});

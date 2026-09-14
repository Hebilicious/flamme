/**
 * Backend parity: the Rust compiler and the TypeScript compiler must produce the
 * same generated tree, byte for byte, and the same diagnostics (code, severity,
 * file, line, column, message) for every project in the corpus.
 *
 * The corpus is `apps/pokedex` (the real app, including its `flammeRoutesPlugin`
 * compiler plugin) plus every fixture project under
 * `crates/flamme-core/tests/fixtures/*` that carries a `flamme.config.json`. The
 * Rust-side suites use the same fixtures, so a fixture that lands for a Rust unit
 * test is automatically part of this parity run.
 *
 * The native module is optional: `@flamme/core` works without it, so this suite
 * skips with a message naming the build command when it is not built.
 */

import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

import { loadConfig, resolveConfig, type FlammeConfig, type ResolvedConfig } from '../src/config.js';
import type { Diagnostic } from '../src/diagnostics.js';
import { generate, type GenerateOptions } from '../src/generate.js';
import { nativeModuleBuilt, nativeModulePath } from '../src/native.js';

const REPO = fileURLToPath(new URL('../../..', import.meta.url));
const FIXTURES = join(REPO, 'crates/flamme-core/tests/fixtures');
const POKEDEX = join(REPO, 'apps/pokedex');

/**
 * The module must be newer than every Rust source that goes into it, or a run
 * would compare against a build of an older compiler. A stale module is treated
 * like a missing one: the suite skips with the command that fixes it, instead of
 * reporting differences the rebuild would remove (and instead of calling into a
 * module that may not match this checkout at all). Test sources are not inputs to
 * the module, so editing a test never invalidates it.
 */
async function nativeIsCurrent(): Promise<boolean> {
  if (!nativeModuleBuilt()) {
    return false;
  }
  const built = (await stat(nativeModulePath())).mtimeMs;
  const sources = [
    join(REPO, 'crates/flamme-core/src'),
    join(REPO, 'crates/flamme-core/Cargo.toml'),
    join(REPO, 'crates/flamme-napi/src'),
    join(REPO, 'crates/flamme-napi/Cargo.toml'),
    join(REPO, 'crates/flamme-napi/build.rs'),
    join(REPO, 'Cargo.toml'),
    join(REPO, 'Cargo.lock'),
  ];
  for (const source of sources) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- a handful of paths, checked in order
    const info = await stat(source);
    // oxlint-disable-next-line eslint/no-await-in-loop -- a handful of paths, checked in order
    const newest = info.isDirectory() ? await newestSource(source) : info.mtimeMs;
    if (newest > built) {
      return false;
    }
  }
  return true;
}

/** The newest modification time under `directory`. */
async function newestSource(directory: string): Promise<number> {
  let newest = 0;
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- the walk recurses one entry at a time
      newest = Math.max(newest, await newestSource(path));
    } else if (entry.isFile()) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- the walk stats one entry at a time
      newest = Math.max(newest, (await stat(path)).mtimeMs);
    }
  }
  return newest;
}

const nativeBuilt = await nativeIsCurrent();
if (!nativeBuilt) {
  console.warn(
    'native parity: the native compiler is not built (or is older than crates/**), skipping the Rust/TypeScript parity assertions. Run `pnpm build:native` (or `moon run core:native`) and re-run.',
  );
}

/** One generated tree plus the diagnostics of the run that produced it. */
interface RunResult {
  readonly backend: 'rust' | 'ts';
  readonly files: ReadonlyMap<string, string>;
  readonly diagnostics: readonly Diagnostic[];
}

const temporary: string[] = [];

afterAll(async () => {
  await Promise.all(temporary.map((path) => rm(path, { recursive: true, force: true })));
});

/**
 * Compiles one project with one backend. Both backends of one comparison write to
 * the same generated directory: a diagnostic can name it (the persisted manifest
 * does), and a tree written by the first backend is the same tree the second one
 * produces, so the comparison stays about the compiler, not about the directory.
 */
async function compileWith(
  config: ResolvedConfig,
  backend: 'rust' | 'ts',
  options: GenerateOptions = {},
  generatedDir?: string,
): Promise<RunResult> {
  const runtimeDir = generatedDir ?? (await mkdtemp(join(tmpdir(), 'flamme-parity-')));
  if (generatedDir === undefined) {
    temporary.push(runtimeDir);
  }
  const result = await generate({ ...config, compiler: backend, runtimeDir }, options);
  const files = options.check === true ? new Map<string, string>() : await readTree(runtimeDir);
  return { backend: result.backend, files, diagnostics: result.diagnostics };
}

/**
 * Reads a generated tree, keyed by path relative to its root. A compile that
 * reported an error writes nothing, so a missing directory is an empty tree.
 */
async function readTree(root: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  const visit = async (directory: string): Promise<void> => {
    const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const absolute = join(directory, entry.name);
      if (entry.isDirectory()) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- the walk recurses one entry at a time
        await visit(absolute);
      } else if (entry.isFile()) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- the walk reads one file at a time
        files.set(absolute.slice(root.length + 1).replaceAll('\\', '/'), await readFile(absolute, 'utf8'));
      }
    }
  };
  await visit(root);
  return files;
}

/** The comparable identity of one diagnostic: the acceptance's tuple. */
function diagnosticKey(diagnostic: Diagnostic): string {
  const { file, line, column } = diagnostic.location;
  return `${diagnostic.code} ${diagnostic.severity} ${file}:${line}:${column} ${diagnostic.message}`;
}

/** The tree as a sorted `path -> contents` array, so a diff names the first file. */
function treeEntries(files: ReadonlyMap<string, string>): [string, string][] {
  return [...files.entries()].toSorted((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/**
 * Fixtures the Rust backend is not expected to reproduce yet, with the reason. A
 * project listed here is skipped and the reason is printed: the gap is visible in
 * the run's output instead of being hidden by a green suite.
 */
const KNOWN_GAPS = new Map<string, string>([
  [
    'fixtures/validate_overlap',
    'OverlappingFieldsCanBeMergedRule is not ported (TODO in crates/flamme-core/src/validate.rs)',
  ],
]);

/** Every fixture project that carries a config object. */
async function fixtureProjects(): Promise<{ name: string; config: ResolvedConfig }[]> {
  const projects: { name: string; config: ResolvedConfig }[] = [];
  for (const entry of (await readdir(FIXTURES, { withFileTypes: true })).toSorted((a, b) =>
    a.name < b.name ? -1 : 1,
  )) {
    if (!entry.isDirectory()) {
      continue;
    }
    const directory = join(FIXTURES, entry.name);
    let raw: FlammeConfig;
    try {
      // oxlint-disable-next-line eslint/no-await-in-loop -- one fixture config per directory
      const text = await readFile(join(directory, 'flamme.config.json'), 'utf8');
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the fixture config is JSON by construction
      raw = JSON.parse(text) as FlammeConfig;
    } catch {
      continue;
    }
    projects.push({ name: `fixtures/${entry.name}`, config: resolveConfig(raw, directory) });
  }
  return projects;
}

/** Asserts that both backends agree on one project and one option set. */
async function assertSameTree(
  label: string,
  config: ResolvedConfig,
  options: GenerateOptions = {},
): Promise<void> {
  const generatedDir = await mkdtemp(join(tmpdir(), 'flamme-parity-'));
  temporary.push(generatedDir);
  const typescript = await compileWith(config, 'ts', options, generatedDir);
  await rm(generatedDir, { recursive: true, force: true });
  const rust = await compileWith(config, 'rust', options, generatedDir);
  // The helper runs inside the tests; naming the label in every message is what
  // makes one failing project readable.
  expect(typescript.backend, `${label}: the TypeScript backend ran`).toBe('ts');
  expect(rust.backend, `${label}: the Rust backend ran`).toBe('rust');
  expect(treeEntries(rust.files), `${label}: generated tree`).toEqual(treeEntries(typescript.files));
  expect(rust.diagnostics.map(diagnosticKey), `${label}: diagnostics`).toEqual(
    typescript.diagnostics.map(diagnosticKey),
  );
}

describe('native compiler parity', () => {
  it.skipIf(!nativeBuilt)('compiles apps/pokedex to the same tree and diagnostics as the TypeScript compiler', async () => {
    const config = await loadConfig(POKEDEX);
    await assertSameTree('pokedex', config);
    const typescript = await compileWith(config, 'ts');
    // A tree comparison that both backends fail identically is not evidence: the
    // app must actually have produced artifacts, routes included.
    expect(typescript.files.size).toBeGreaterThan(10);
    expect([...typescript.files.keys()]).toContain('manifest.json');
    expect([...typescript.files.keys()]).toContain('routes.ts');
  });

  it.skipIf(!nativeBuilt)('reports the same persisted-query diagnostics in check mode', async () => {
    const config = await loadConfig(POKEDEX);
    // No committed `persisted.json` in a fresh generated directory, so both
    // backends report the missing manifest (FLM1025) and write nothing.
    await assertSameTree('pokedex persisted check', config, { check: true, persisted: true });
    expect(true, 'assertSameTree reports the differences itself').toBe(true);
  });

  it.skipIf(!nativeBuilt)('compiles every Rust fixture project to the same tree and diagnostics', async () => {
    const projects = await fixtureProjects();
    expect(projects.length, 'fixture projects discovered').toBeGreaterThan(0);
    const skipped: string[] = [];
    let checked = 0;
    for (const project of projects) {
      const gap = KNOWN_GAPS.get(project.name);
      if (gap !== undefined) {
        skipped.push(`${project.name}: ${gap}`);
        continue;
      }
      checked += 1;
      // oxlint-disable-next-line eslint/no-await-in-loop -- one project at a time keeps a failure readable
      await assertSameTree(project.name, project.config);
    }
    expect(checked, 'fixture projects compared').toBeGreaterThan(0);
    if (skipped.length > 0) {
      console.warn(`native parity: known gaps skipped:\n  ${skipped.join('\n  ')}`);
    }
  });
});

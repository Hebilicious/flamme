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

import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

import {
  loadConfig,
  resolveConfig,
  type FlammeConfig,
  type ResolvedConfig,
} from '../src/config.js';
import type { Diagnostic } from '../src/diagnostics.js';

/** The artifact record the parity comparison covers; `CodegenResult['artifacts'][number]`. */
type CompiledArtifact = CodegenResult['artifacts'][number];
import {
  generate,
  type CodegenResult,
  type GenerateCache,
  type GenerateOptions,
} from '../src/generate.js';
import { nativeModuleBuilt, nativeModulePath } from '../src/native.js';
import { createPocProject } from './fixtures.js';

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

/**
 * The explicit opt-out for a checkout that cannot build the native module.
 *
 * The parity assertions are the only place the two compilers meet, so a run that
 * silently skipped them would report parity it never checked: `moon run core:test`
 * depends on `core:native`, but a direct `pnpm exec vitest run --project core` does
 * not, and that is exactly the run that used to go green on the oracle alone. A
 * stale module counts as missing, for the same reason.
 */
const OPT_OUT = 'FLAMME_PARITY_SKIP_NATIVE';
const nativeBuilt = await nativeIsCurrent();
if (!nativeBuilt && process.env[OPT_OUT] !== '1') {
  throw new Error(
    `native parity: the native compiler is not built, or is older than crates/**. ` +
      `The parity assertions cannot run, and skipping them silently would report a ` +
      `parity this run never checked. Build it with \`pnpm build:native\` (or ` +
      `\`moon run core:native\`), or set ${OPT_OUT}=1 to run the TypeScript-only ` +
      `suites deliberately.`,
  );
}
const runParity = nativeBuilt && process.env[OPT_OUT] !== '1';

/** One generated tree plus the diagnostics of the run that produced it. */
interface RunResult {
  readonly backend: 'rust' | 'ts';
  readonly files: ReadonlyMap<string, string>;
  readonly diagnostics: readonly Diagnostic[];
  /** The artifact metadata `manifest.json` and the drivers describe. */
  readonly artifacts: readonly CompiledArtifact[];
  /** The documents the run built, rather than re-used from the cache. */
  readonly compiled: readonly string[];
  /** The files the run wrote. */
  readonly written: readonly string[];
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
  return {
    backend: result.backend,
    files,
    diagnostics: result.diagnostics,
    artifacts: result.artifacts,
    compiled: result.compiled,
    written: result.written,
  };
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
        files.set(
          absolute.slice(root.length + 1).replaceAll('\\', '/'),
          // oxlint-disable-next-line eslint/no-await-in-loop -- the walk reads one file at a time
          await readFile(absolute, 'utf8'),
        );
      }
    }
  };
  await visit(root);
  return files;
}

/**
 * The comparable identity of one diagnostic: the acceptance's tuple plus the two
 * members it used to leave out, the hint and the related locations. A diagnostic
 * with the same code and message but no hint is a different diagnostic to a user.
 */
function diagnosticKey(diagnostic: Diagnostic): string {
  const { file, line, column } = diagnostic.location;
  const related = (diagnostic.related ?? [])
    .map(
      (entry) =>
        `${entry.message}@${entry.location.file}:${entry.location.line}:${entry.location.column}`,
    )
    .join(' | ');
  return (
    `${diagnostic.code} ${diagnostic.severity} ${file}:${line}:${column} ${diagnostic.message}` +
    ` hint=${diagnostic.hint ?? ''} related=${related}`
  );
}

/**
 * The comparable identity of one artifact: the record `manifest.json` carries and the
 * drivers read, so a difference in the metadata is a difference even when the emitted
 * bytes happen to match.
 */
function artifactKey(artifact: CompiledArtifact): string {
  return JSON.stringify([
    artifact.name,
    artifact.kind,
    artifact.hash,
    artifact.raw,
    artifact.file,
    artifact.source,
    artifact.artifactFile,
    artifact.paginated,
    artifact.lists,
  ]);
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
  expect(treeEntries(rust.files), `${label}: generated tree`).toEqual(
    treeEntries(typescript.files),
  );
  expect(rust.diagnostics.map(diagnosticKey), `${label}: diagnostics`).toEqual(
    typescript.diagnostics.map(diagnosticKey),
  );
  expect(rust.artifacts.map(artifactKey), `${label}: artifact metadata`).toEqual(
    typescript.artifacts.map(artifactKey),
  );
  expect(rust.compiled, `${label}: documents compiled`).toEqual(typescript.compiled);
}

describe('native compiler parity', () => {
  it.skipIf(!runParity)(
    'compiles apps/pokedex to the same tree and diagnostics as the TypeScript compiler',
    async () => {
      const config = await loadConfig(POKEDEX);
      await assertSameTree('pokedex', config);
      const typescript = await compileWith(config, 'ts');
      // A tree comparison that both backends fail identically is not evidence: the
      // app must actually have produced artifacts, routes included.
      expect(typescript.files.size).toBeGreaterThan(10);
      expect([...typescript.files.keys()]).toContain('manifest.json');
      expect([...typescript.files.keys()]).toContain('routes.ts');
    },
  );

  it.skipIf(!runParity)('reports the same persisted-query diagnostics in check mode', async () => {
    const config = await loadConfig(POKEDEX);
    // No committed `persisted.json` in a fresh generated directory, so both
    // backends report the missing manifest (FLM1025) and write nothing.
    await assertSameTree('pokedex persisted check', config, { check: true, persisted: true });
    expect(true, 'assertSameTree reports the differences itself').toBe(true);
  });

  it.skipIf(!runParity)('writes the same aggregate files with --persisted', async () => {
    // The aggregate members are the tree's own files (`index.ts`, `manifest.json`,
    // `graphql/*`, `routes.ts`) plus `persisted.json`, which only a `--persisted`
    // run emits. The tree and artifact comparisons cover them byte for byte, and the
    // hash `persisted.json` records is the one both backends put in `manifest.json`.
    const config = await loadConfig(POKEDEX);
    await assertSameTree('pokedex persisted', config, { persisted: true });
    const generated = await mkdtemp(join(tmpdir(), 'flamme-parity-'));
    temporary.push(generated);
    const typescript = await compileWith(config, 'ts', { persisted: true }, generated);
    const manifest = typescript.files.get('manifest.json') ?? '';
    const persisted = typescript.files.get('persisted.json') ?? '';
    // A comparison that both backends pass with nothing written is not evidence.
    expect(manifest).toContain('persisted.json');
    expect(persisted.length).toBeGreaterThan(0);
  });

  it.skipIf(!runParity)(
    'rebuilds, writes and re-uses exactly what the TypeScript compiler does',
    async () => {
      // The incremental contract, both backends: a change set plus the previous run's
      // cache compiles the documents the edit reaches and nothing else, writes the same
      // files and leaves the same tree. The fragment edit below reaches its parent
      // (`SpeciesPreview`) and `Info`, which spreads them both.
      const project = await createPocProject();
      temporary.push(project.root);
      const runtime = {
        ts: await mkdtemp(join(tmpdir(), 'flamme-parity-')),
        rust: await mkdtemp(join(tmpdir(), 'flamme-parity-')),
      };
      temporary.push(runtime.ts, runtime.rust);
      const caches: Record<'ts' | 'rust', GenerateCache> = { ts: {}, rust: {} };
      const configOf = (backend: 'ts' | 'rust'): ResolvedConfig => ({
        ...project.config,
        compiler: backend,
        runtimeDir: runtime[backend],
      });

      const coldTs = await compileWith(configOf('ts'), 'ts', { cache: caches.ts }, runtime.ts);
      const coldRust = await compileWith(
        configOf('rust'),
        'rust',
        { cache: caches.rust },
        runtime.rust,
      );
      expect(coldTs.compiled.length, 'a cold run compiles every document').toBe(
        coldTs.files.size > 0 ? 7 : 0,
      );
      expect(coldRust.compiled.toSorted()).toEqual(coldTs.compiled.toSorted());

      const sprite = join(project.root, 'src/components/Sprite.vue');
      const original = await readFile(sprite, 'utf8');
      await writeFile(sprite, original.replace('\t\tfront\n', '\t\tfront\n\t\tback\n'), 'utf8');
      const files = ['src/components/Sprite.vue'];
      const ts = await compileWith(configOf('ts'), 'ts', { files, cache: caches.ts });
      const rust = await compileWith(configOf('rust'), 'rust', { files, cache: caches.rust });
      expect(ts.compiled.toSorted(), 'the oracle rebuilds the fragment and its parents').toEqual([
        'Info',
        'SpeciesPreview',
        'SpriteInfo',
      ]);
      expect(rust.compiled.toSorted(), 'the Rust backend rebuilds the same documents').toEqual(
        ts.compiled.toSorted(),
      );
      expect(rust.written, 'the same files are written').toEqual(ts.written);
      expect(treeEntries(rust.files), 'the tree after the edit').toEqual(treeEntries(ts.files));
      expect(rust.diagnostics.map(diagnosticKey)).toEqual(ts.diagnostics.map(diagnosticKey));

      // A run whose change set is empty rebuilds nothing on either backend, and an
      // artifact a failed run removed is put back by both.
      const againTs = await compileWith(configOf('ts'), 'ts', { files: [], cache: caches.ts });
      const againRust = await compileWith(configOf('rust'), 'rust', {
        files: [],
        cache: caches.rust,
      });
      expect(againTs.compiled).toEqual([]);
      expect(againRust.compiled).toEqual([]);
      expect(againRust.written).toEqual(againTs.written);
      await rm(join(runtime.rust, 'artifacts/Info.ts'), { force: true });
      await rm(join(runtime.ts, 'artifacts/Info.ts'), { force: true });
      const repairTs = await compileWith(configOf('ts'), 'ts', { files: [], cache: caches.ts });
      const repairRust = await compileWith(configOf('rust'), 'rust', {
        files: [],
        cache: caches.rust,
      });
      expect(repairRust.written).toEqual(repairTs.written);
      expect(repairRust.written).toContain('artifacts/Info.ts');
    },
  );

  it.skipIf(!runParity)(
    'compiles every Rust fixture project to the same tree and diagnostics',
    async () => {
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
    },
  );
});

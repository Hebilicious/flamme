/**
 * The compiled half of the list and pagination proofs.
 *
 * The two claims the list and fragment-pagination proofs make are about what the **compiler** records
 * and what the **runtime** then does with it. The runtime half can run anywhere, but the compiled
 * artifact it needs is produced by the Rust backend, which loads a native module and therefore exists
 * only in Node. A reader pressing **Run check** in the browser cannot compile a document.
 *
 * So the project under `fixtures/proof-project/` is compiled here, once, by the real compiler with the
 * real config, and the modules it emits are written into `src/proofs/fixtures/`. The checks import
 * those modules in both hosts, and the CI half of each check recompiles the same project and compares
 * the output byte for byte, so a fixture that no longer matches the compiler fails the suite rather
 * than proving an older compiler's behaviour.
 *
 * The compile runs the **published command line** (`flamme generate`) in a child process with the
 * fixture project copied into a temporary directory, which is how a project really compiles: the same
 * program, the same config file, and no `.flamme` left behind in this repository.
 *
 * Regenerate after any change to the fixture documents, the schema or the compiler's emit:
 *
 *     node --experimental-strip-types scripts/proof-fixtures.ts
 *
 * Nothing here runs in the browser or in the app's Vite pipeline.
 */

import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import type { FlammeConfig } from '@flamme-graphql/core';

const here = dirname(fileURLToPath(import.meta.url));
/** `apps/docs`. */
export const appDir = resolve(here, '..');
/** The fixture project's sources: a real project, compiled by the real compiler. */
export const fixtureProjectDir = resolve(appDir, 'fixtures/proof-project');
/** The generated artifact modules the proof checks import. */
export const fixtureOutputDir = resolve(appDir, 'src/proofs/fixtures');
/** The same documents under the other configured extension: `fixtures/extensions-project`. */
export const extensionsProjectDir = resolve(appDir, 'fixtures/extensions-project');
/**
 * The tree the `.graphql` fixture emits, inside the pinned directory.
 *
 * A subdirectory rather than a sibling, so the one lint ignore that covers generated artifacts
 * (`src/proofs/fixtures/**`) covers this tree too.
 */
export const extensionsOutputDir = resolve(appDir, 'src/proofs/fixtures/extensions');

/**
 * The fixture project's config, written into the temporary directory before a compile.
 *
 * The compiler is the product compiler: the one that carries fragment `@paginate`, the list filters
 * and the list-scoping directives the fixture documents use.
 */
export const fixtureConfig: FlammeConfig = {
  schemaPath: './schema.graphql',
  include: ['src/**/*.gql'],
};

/**
 * The `.graphql` fixture's config: the same project with the other extension.
 *
 * `documentExtensions` is the one knob that decides discovery, extraction, the route document names,
 * the ambient declarations and the import rewrite together, so a project configured for `.graphql`
 * alone is the strongest statement of the claim that a `.graphql` document is a `.gql` document: the
 * emitted modules are compared byte for byte with the `.gql` project's.
 */
export const extensionsConfig: FlammeConfig = {
  schemaPath: './schema.graphql',
  include: ['src/**/*.graphql'],
  routing: { documentExtensions: ['.graphql'] },
};

/** The artifact modules a compile of the fixture project emits, by file name. */
export interface FixtureTree {
  readonly files: ReadonlyMap<string, string>;
  /** The compile's failure, in the words the compiler printed; empty when it succeeded. */
  readonly diagnostics: readonly string[];
}

/** The executable `@flamme-graphql/cli` publishes, resolved from the package the app depends on. */
function executable(): string {
  return new URL('bin/bin.js', import.meta.resolve('@flamme-graphql/cli')).pathname;
}

/** Runs `flamme generate` in one directory and returns its exit code and streams. */
async function runGenerate(root: string): Promise<{ code: number; out: string; err: string }> {
  const execFileAsync = promisify(execFile);
  try {
    const result = await execFileAsync(process.execPath, [executable(), 'generate'], {
      cwd: root,
      env: process.env,
    });
    return { code: 0, out: result.stdout, err: result.stderr };
  } catch (error) {
    const value: unknown = error;
    const reported =
      typeof value === 'object' && value !== null ? Reflect.get(value, 'code') : null;
    const code = typeof reported === 'number' ? reported : 4;
    const stream = (name: 'stdout' | 'stderr'): string => {
      const text = typeof value === 'object' && value !== null ? Reflect.get(value, name) : null;
      return typeof text === 'string' ? text : '';
    };
    return { code, out: stream('stdout'), err: stream('stderr') };
  }
}

/**
 * Compiles one fixture project in a temporary directory and returns the emitted artifact modules as
 * text. The temp directory is why a regeneration never leaves a `.flamme` behind in the app.
 */
async function compileTree(projectDir: string, config: FlammeConfig): Promise<FixtureTree> {
  const root = await mkdtemp(join(tmpdir(), 'flamme-docs-fixture-'));
  try {
    await cp(projectDir, root, { recursive: true });
    await writeFile(
      join(root, 'flamme.config.ts'),
      `export default ${JSON.stringify(config, null, 2)}\n`,
      'utf8',
    );
    const run = await runGenerate(root);
    if (run.code !== 0) {
      const lines = `${run.out}\n${run.err}`
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      return { files: new Map(), diagnostics: lines };
    }
    const artifacts = join(root, '.flamme', 'artifacts');
    const names = (await readdir(artifacts)).toSorted();
    const contents = await Promise.all([
      ...names.map(
        async (name) =>
          [`artifacts/${name}`, await readFile(join(artifacts, name), 'utf8')] as const,
      ),
      readFile(join(root, '.flamme', 'runtime', 'selection.ts'), 'utf8').then(
        (text) => ['runtime/selection.ts', text] as const,
      ),
    ]);
    return { files: new Map(contents), diagnostics: [] };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

/** Compiles `fixtures/proof-project` (the `.gql` documents). */
export function compileFixtureTree(): Promise<FixtureTree> {
  return compileTree(fixtureProjectDir, fixtureConfig);
}

/** Compiles `fixtures/extensions-project` (the same documents as `.graphql`). */
export function compileExtensionsTree(): Promise<FixtureTree> {
  return compileTree(extensionsProjectDir, extensionsConfig);
}

/** Writes one compiled tree into `outputDir`, replacing whatever was there. */
async function writeTree(
  outputDir: string,
  tree: FixtureTree,
  project: string,
): Promise<readonly string[]> {
  if (tree.diagnostics.length > 0) {
    throw new Error(
      `the ${project} fixture project does not compile:\n${tree.diagnostics.join('\n')}`,
    );
  }
  await rm(outputDir, { recursive: true, force: true });
  await mkdir(outputDir, { recursive: true });
  await Promise.all(
    [...tree.files].map(async ([name, text]) => {
      const target = join(outputDir, name);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, text, 'utf8');
    }),
  );
  return [...tree.files.keys()];
}

/** Writes the compiled `.gql` tree into `src/proofs/fixtures/` and reports what it wrote. */
export async function writeFixtureTree(): Promise<readonly string[]> {
  return writeTree(fixtureOutputDir, await compileFixtureTree(), 'proof');
}

/** Writes the compiled `.graphql` tree into `src/proofs/fixtures-extensions/`. */
export async function writeExtensionsTree(): Promise<readonly string[]> {
  return writeTree(extensionsOutputDir, await compileExtensionsTree(), 'extensions');
}

/* c8 ignore start -- the command line half, exercised by a regeneration rather than by a test. */
if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const proof = await writeFixtureTree();
  const extensions = await writeExtensionsTree();
  console.log(`wrote ${String(proof.length)} artifact(s) to ${fixtureOutputDir}`);
  console.log(`wrote ${String(extensions.length)} artifact(s) to ${extensionsOutputDir}`);
}
/* c8 ignore stop */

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

import type { FlammeConfig } from '@flamme/core';

const here = dirname(fileURLToPath(import.meta.url));
/** `apps/docs`. */
export const appDir = resolve(here, '..');
/** The fixture project's sources: a real project, compiled by the real compiler. */
export const fixtureProjectDir = resolve(appDir, 'fixtures/proof-project');
/** The generated artifact modules the proof checks import. */
export const fixtureOutputDir = resolve(appDir, 'src/proofs/fixtures');

/**
 * The fixture project's config, written into the temporary directory before a compile.
 *
 * `compiler: 'rust'` is the product default and the only backend that carries fragment `@paginate`,
 * the list filters and the list-scoping directives, so the fixture is pinned to it rather than to the
 * TypeScript oracle the docs app itself compiles with.
 */
export const fixtureConfig: FlammeConfig = {
  compiler: 'rust',
  schemaPath: './schema.graphql',
  include: ['src/**/*.gql'],
};

/** The artifact modules a compile of the fixture project emits, by file name. */
export interface FixtureTree {
  readonly files: ReadonlyMap<string, string>;
  /** The compile's failure, in the words the compiler printed; empty when it succeeded. */
  readonly diagnostics: readonly string[];
}

/** The executable `@flamme/cli` publishes, resolved from the package the app depends on. */
function executable(): string {
  return new URL('bin.js', import.meta.resolve('@flamme/cli')).pathname;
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
    const reported = typeof value === 'object' && value !== null ? Reflect.get(value, 'code') : null;
    const code = typeof reported === 'number' ? reported : 4;
    const stream = (name: 'stdout' | 'stderr'): string => {
      const text = typeof value === 'object' && value !== null ? Reflect.get(value, name) : null;
      return typeof text === 'string' ? text : '';
    };
    return { code, out: stream('stdout'), err: stream('stderr') };
  }
}

/**
 * Compiles `fixtures/proof-project` in a temporary directory and returns the emitted artifact modules
 * as text. The temp directory is why a regeneration never leaves a `.flamme` behind in the app.
 */
export async function compileFixtureTree(): Promise<FixtureTree> {
  const root = await mkdtemp(join(tmpdir(), 'flamme-docs-fixture-'));
  try {
    // The whole project is copied, schema and documents together, so the compile reads exactly the
    // files a reader can open next to this script.
    await cp(fixtureProjectDir, root, { recursive: true });
    await writeFile(
      join(root, 'flamme.config.ts'),
      `export default ${JSON.stringify(fixtureConfig, null, 2)}\n`,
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
    const contents = await Promise.all(
      names.map(async (name) => [name, await readFile(join(artifacts, name), 'utf8')] as const),
    );
    return { files: new Map(contents), diagnostics: [] };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

/** Writes the compiled tree into `src/proofs/fixtures/` and reports what it wrote. */
export async function writeFixtureTree(): Promise<readonly string[]> {
  const tree = await compileFixtureTree();
  if (tree.diagnostics.length > 0) {
    throw new Error(`the proof fixture project does not compile:\n${tree.diagnostics.join('\n')}`);
  }
  await rm(fixtureOutputDir, { recursive: true, force: true });
  await mkdir(fixtureOutputDir, { recursive: true });
  await Promise.all(
    [...tree.files].map(([name, text]) => writeFile(join(fixtureOutputDir, name), text, 'utf8')),
  );
  return [...tree.files.keys()];
}

/* c8 ignore start -- the command line half, exercised by a regeneration rather than by a test. */
if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const written = await writeFixtureTree();
  console.log(`wrote ${String(written.length)} artifact(s) to ${fixtureOutputDir}`);
}
/* c8 ignore stop */

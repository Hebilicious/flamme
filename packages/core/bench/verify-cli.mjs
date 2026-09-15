/**
 * CLI parity check for the two backends (acceptance: `flamme generate` and
 * `flamme check` produce the same tree and the same diagnostics with the Rust
 * compiler as with the TypeScript compiler).
 *
 *   node packages/core/bench/verify-cli.mjs [projectDir]
 *
 * Runs the built CLI (`packages/cli/dist/bin.js`) four times in the project: a
 * `generate` per backend, then a `check` per backend, compares the generated trees
 * byte for byte and the diagnostics text exactly, and prints the outcome. The
 * trees are snapshotted under `target/cli-verify/` so they can be inspected after
 * the run and so the project's own generated directory ends the run describing the
 * Rust backend, which is the default.
 */

import { execFileSync } from 'node:child_process';
import { cp, readdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../../..', import.meta.url));
const CLI = join(REPO, 'packages/cli/dist/bin.js');
const project = process.argv[2] ?? 'apps/pokedex';
const root = project.startsWith('/') ? project : join(REPO, project);
const scratch = join(REPO, 'target/cli-verify');
const generated = join(root, '.flamme');

/** One CLI failure, as `execFileSync` reports it. */
/**
 * Runs the CLI with one backend and returns `{stdout, stderr, status}`.
 */
function run(backend, args) {
  try {
    const stdout = execFileSync(process.execPath, [CLI, ...args], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, FLAMME_COMPILER: backend },
      maxBuffer: 64 * 1024 * 1024,
    });
    return { stdout, stderr: '', status: 0 };
  } catch (error) {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- execFileSync's error carries the child's output
    const failure = /** @type {{stdout?: string, stderr?: string, status?: number}} */ (error);
    return {
      stdout: failure?.stdout ?? '',
      stderr: failure?.stderr ?? '',
      status: failure?.status ?? 1,
    };
  }
}

/** Reads every file of a tree, keyed by path relative to it. */
async function tree(dir) {
  /** @type {Map<string, string>} */
  const files = new Map();
  const visit = async (directory) => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const absolute = join(directory, entry.name);
      if (entry.isDirectory()) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- the walk recurses one entry at a time
        await visit(absolute);
      } else if (entry.isFile()) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- the walk reads one file at a time
        const contents = await readFile(absolute, 'utf8');
        files.set(absolute.slice(dir.length + 1).replaceAll('\\', '/'), contents);
      }
    }
  };
  await visit(dir);
  return files;
}

await rm(scratch, { recursive: true, force: true });
const report = [];

const tsGenerate = run('ts', ['generate']);
await cp(generated, join(scratch, 'ts'), { recursive: true });
const rustGenerate = run('rust', ['generate']);
await cp(generated, join(scratch, 'rust'), { recursive: true });

const tsTree = await tree(join(scratch, 'ts'));
const rustTree = await tree(join(scratch, 'rust'));
const tsPaths = [...tsTree.keys()].toSorted();
const rustPaths = [...rustTree.keys()].toSorted();
const differing = tsPaths.filter((path) => rustTree.get(path) !== tsTree.get(path));
const missing = rustPaths.filter((path) => !tsTree.has(path));

report.push(`generate: ts status ${tsGenerate.status}, rust status ${rustGenerate.status}`);
report.push(`tree: ${tsPaths.length} files with ts, ${rustPaths.length} with rust`);
report.push(`tree: ${differing.length} differing, ${missing.length} only in rust`);

const tsCheck = run('ts', ['check', '--json']);
const rustCheck = run('rust', ['check', '--json']);
report.push(`check: ts status ${tsCheck.status}, rust status ${rustCheck.status}`);
let diagnosticsEqual = tsCheck.stdout === rustCheck.stdout;
report.push(`check --json output identical: ${diagnosticsEqual}`);

if (differing.length > 0) {
  const path = differing[0];
  const expected = (tsTree.get(path) ?? '').split('\n');
  const actual = (rustTree.get(path) ?? '').split('\n');
  const line = expected.findIndex((text, index) => text !== actual[index]);
  report.push(`first difference in ${path} at line ${line + 1}:`);
  report.push(`  ts:   ${expected[line] ?? '<missing>'}`);
  report.push(`  rust: ${actual[line] ?? '<missing>'}`);
}

process.stdout.write(`${report.join('\n')}\n`);
process.exitCode = differing.length === 0 && missing.length === 0 && diagnosticsEqual ? 0 : 1;

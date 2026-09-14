/**
 * The parity oracle for the Rust tests.
 *
 * Runs the TypeScript compiler (`packages/core/dist`) over a fixture project and
 * prints everything the Rust side needs to reproduce the run: the resolved config,
 * the schema SDL, the discovered inputs with their text, the generated tree and the
 * diagnostics. `cargo test` shells out to this script, feeds the printed inputs to
 * `flamme_core::compile` and compares the results byte for byte.
 *
 *   node crates/flamme-core/tests/oracle.mjs <projectDir> [--check] [--persisted]
 *
 * `packages/core/dist` must be current; rebuild it with `moon run core:build` after
 * editing `packages/core/src`. The script refuses to run against a stale `dist`.
 */
import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const CORE_DIST = join(REPO, 'packages/core/dist/index.js');

const args = process.argv.slice(2);
const projectDir = args.find((arg) => !arg.startsWith('--'));
if (projectDir === undefined) {
  process.stderr.write('usage: oracle.mjs <projectDir> [--check] [--persisted]\n');
  process.exit(2);
}
const check = args.includes('--check');
const persisted = args.includes('--persisted');

await assertFreshDist();

const { resolveConfig, generate, loadSchema, extractProject } = await import(CORE_DIST);

const raw = JSON.parse(await readFile(join(projectDir, 'flamme.config.json'), 'utf8'));
// The generated tree goes to a scratch directory outside the project, so the
// oracle never writes into the fixture (and never discovers its own output).
const runtimeDir = await mkdtemp(join(tmpdir(), 'flamme-oracle-'));
raw.runtimeDir = runtimeDir;
// The oracle is the TypeScript compiler, always: the default backend is Rust.
raw.compiler = 'ts';
const config = resolveConfig(raw, projectDir);

const schema = await loadSchema(config, {
  scalars: config.scalars,
  types: config.types,
  defaultKeys: config.defaultKeys,
});
const schemaSdl = schema.sdl;
const schemaFile = schemaSourceFile(raw, projectDir);

const extraction = await extractProject(config, {});
const inputs = await readInputs(config, extraction);
const result = await generate(config, check ? { check: true, persisted } : { update: true, persisted });

const files = check ? [] : await readTree(runtimeDir);

process.stdout.write(
  `${JSON.stringify(
    {
      config: serializableConfig(config),
      schema: { sdl: schemaSdl, file: schemaFile },
      inputs,
      files,
      diagnostics: result.diagnostics,
      artifacts: result.artifacts,
      written: result.written,
    },
    null,
    1,
  )}\n`,
);
await rm(runtimeDir, { recursive: true, force: true });

/**
 * Rebuilds `packages/core/dist` when a source file is newer than the build, so a
 * parity run can never compare against a stale oracle. `tsc --build --force` takes
 * a couple of seconds and runs at most once per invocation.
 */
async function assertFreshDist() {
  const distTime = (await stat(CORE_DIST)).mtimeMs;
  const newest = await newestMtime(join(REPO, 'packages/core/src'));
  if (newest <= distTime) {
    return;
  }
  process.stderr.write('oracle: packages/core/dist is stale; rebuilding with tsc --build --force\n');
  spawnSync(
    process.execPath,
    [join(REPO, 'node_modules/typescript/bin/tsc'), '--build', 'packages/core/tsconfig.build.json', '--force'],
    { cwd: REPO, stdio: 'inherit' },
  );
  const rebuilt = (await stat(CORE_DIST)).mtimeMs;
  if (rebuilt <= newest) {
    process.stderr.write('oracle: dist is still older than src after a forced build\n');
  }
}

async function newestMtime(dir) {
  let newest = 0;
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      newest = Math.max(newest, await newestMtime(path));
    } else {
      newest = Math.max(newest, (await stat(path)).mtimeMs);
    }
  }
  return newest;
}

/** The SDL source file the config points at, the way `readSchemaSource` names it. */
function schemaSourceFile(raw, root) {
  if (typeof raw.schemaPath === 'string') {
    const path = isAbsolute(raw.schemaPath) ? raw.schemaPath : resolve(root, raw.schemaPath);
    return path.replaceAll('\\', '/');
  }
  if (typeof raw.schema === 'string' && /^\s*(schema|type|interface|union|enum|input|scalar|directive|extend)\b/m.test(raw.schema)) {
    return '<inline>';
  }
  return '<introspection>';
}

/** `ResolvedConfig` without the plugin functions, which do not serialize. */
function serializableConfig(config) {
  const { plugins, ...rest } = config;
  void plugins;
  return rest;
}

/** Every file the compiler discovered, with its text, as the Rust request carries them. */
async function readInputs(config, result) {
  const discovered = result.files ?? [];
  const inputs = [];
  for (const file of discovered) {
    const text = await readFile(file.absolute, 'utf8');
    const info = await stat(file.absolute);
    inputs.push({
      relative: file.relative,
      absolute: file.absolute,
      text,
      size: info.size,
      mtimeMs: info.mtimeMs,
    });
  }
  return inputs;
}

/** Reads the generated tree back from disk, keyed by its path relative to runtimeDir. */
async function readTree(dir) {
  const files = [];
  for (const path of await walk(dir)) {
    files.push({
      path: relative(dir, path).replaceAll('\\', '/'),
      contents: await readFile(path, 'utf8'),
    });
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return files;
}

async function walk(dir) {
  const found = [];
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...(await walk(path)));
    } else if (entry.isFile()) {
      found.push(path);
    }
  }
  return found;
}

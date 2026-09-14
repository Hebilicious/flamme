/**
 * The extraction oracle for the Rust parity tests.
 *
 * Runs `extractProject` from the TypeScript compiler (`packages/core/dist`) over a
 * fixture project and prints everything the Rust extraction must reproduce
 * byte for byte: the resolved config, the discovered inputs with their text, the
 * documents (path, name, kind, raw, surface, offset, start, end, sourceOffsets and
 * the file text), the extraction diagnostics, the `.gql` imports and the imported
 * names.
 *
 *   node crates/flamme-core/tests/extract_oracle.mjs <projectDir>
 *
 * `packages/core/dist` must be current; it is rebuilt here when a source file is
 * newer than the build, exactly like `oracle.mjs` does.
 */
import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const CORE_DIST = join(REPO, 'packages/core/dist/index.js');

const args = process.argv.slice(2);
const projectDir = args.find((arg) => !arg.startsWith('--'));
if (projectDir === undefined) {
  process.stderr.write('usage: extract_oracle.mjs <projectDir>\n');
  process.exit(2);
}

await assertFreshDist();

const { resolveConfig, extractProject } = await import(CORE_DIST);

const raw = JSON.parse(await readFile(join(projectDir, 'flamme.config.json'), 'utf8'));
// The generated directory is a scratch path: extraction only uses it for the
// resolved config's exclude globs.
const runtimeDir = await mkdtemp(join(tmpdir(), 'flamme-extract-'));
raw.runtimeDir = runtimeDir;
const config = resolveConfig(raw, projectDir);

const extraction = await extractProject(config, {});
const inputs = await readInputs(extraction);

process.stdout.write(
  `${JSON.stringify(
    {
      config: serializableConfig(config),
      inputs,
      documents: extraction.documents.map((document) => ({
        name: document.name,
        kind: document.kind,
        raw: document.raw,
        file: document.file,
        relativePath: document.relativePath,
        surface: document.surface,
        offset: document.offset,
        start: document.start,
        end: document.end,
        sourceOffsets: document.sourceOffsets,
        source: document.source,
      })),
      diagnostics: extraction.diagnostics,
      imports: extraction.imports.map((entry) => ({
        file: entry.file,
        relativePath: entry.relativePath,
        specifier: entry.specifier,
        resolved: entry.resolved ?? null,
        offset: entry.offset,
      })),
      importedNames: extraction.importedNames,
    },
    null,
    1,
  )}\n`,
);
await rm(runtimeDir, { recursive: true, force: true });

/** `ResolvedConfig` without the plugin functions, which do not serialize. */
function serializableConfig(config) {
  const { plugins, ...rest } = config;
  void plugins;
  return rest;
}

/** Every file the walk discovered, with its text, as the Rust request carries them. */
async function readInputs(extraction) {
  const inputs = [];
  for (const file of extraction.files) {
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

/**
 * Rebuilds `packages/core/dist` when a source file is newer than the build, so a
 * parity run can never compare against a stale oracle.
 */
async function assertFreshDist() {
  const distTime = (await stat(CORE_DIST)).mtimeMs;
  const newest = await newestMtime(join(REPO, 'packages/core/src'));
  if (newest <= distTime) {
    return;
  }
  process.stderr.write('extract_oracle: packages/core/dist is stale; rebuilding with tsc\n');
  spawnSync(
    process.execPath,
    [join(REPO, 'node_modules/typescript/bin/tsc'), '--build', 'packages/core/tsconfig.build.json', '--force'],
    { cwd: REPO, stdio: 'inherit' },
  );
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

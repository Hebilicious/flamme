/**
 * The IR oracle for `ir_parity.rs`.
 *
 * Runs the TypeScript compiler over a fixture project and prints, as JSON on
 * stdout: the resolved config, the schema SDL, every document the pipeline's IR
 * pass would see (name, kind, text and the file it came from), and the oracle's own
 * `IrDocument`s normalized to plain JSON.
 *
 * The Rust side rebuilds each `RawDocument` from `documents`, indexes them with
 * `flamme_core::validate::prepare_project`, calls `flamme_core::ir::build_ir` and
 * compares the two IR sets field by field, container order included.
 *
 *   node crates/flamme-core/tests/ir_oracle.mjs <projectDir>
 *
 * `packages/core/dist` must be current; the script rebuilds it with `tsc --build
 * --force` when a source file is newer, exactly like `oracle.mjs` does.
 */
import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const CORE_DIST = join(REPO, 'packages/core/dist/index.js');

const projectDir = process.argv[2];
if (projectDir === undefined) {
  process.stderr.write('usage: ir_oracle.mjs <projectDir>\n');
  process.exit(2);
}

await assertFreshDist();

const { resolveConfig, compileDocuments } = await import(CORE_DIST);

const raw = JSON.parse(await readFile(join(projectDir, 'flamme.config.json'), 'utf8'));
// The IR pass never writes, but the resolved config still excludes a runtime
// directory, so point it at a scratch directory outside the fixture.
const runtimeDir = await mkdtemp(join(tmpdir(), 'flamme-ir-oracle-'));
raw.runtimeDir = runtimeDir;
// The oracle is the TypeScript compiler, always: the default backend is Rust, and
// `compileDocuments` reads the same compiler selection `generate` does (that is what
// keeps `flamme explain`/`flamme refs` from contradicting `generate`). Without this
// pin the comparison would run the Rust compiler on both sides.
raw.compiler = 'ts';
const config = resolveConfig(raw, projectDir);

const result = await compileDocuments(config);

const documents = [];
for (const document of result.documents) {
  // `document` is the IrDocument; `document.document` is the RawDocument the IR
  // pass saw, which is what the Rust side has to rebuild.
  const raw = document.document;
  documents.push({
    name: raw.name,
    kind: raw.kind,
    raw: raw.raw,
    file: raw.file,
    relativePath: raw.relativePath,
    surface: raw.surface,
    offset: raw.offset,
    start: raw.start,
    end: raw.end,
    sourceOffsets: raw.sourceOffsets,
    source: await readFile(raw.file, 'utf8'),
  });
}

process.stdout.write(
  `${JSON.stringify(
    {
      config: serializableConfig(config),
      schema: { sdl: result.schema?.sdl ?? '', file: schemaSourceFile(raw, projectDir) },
      diagnostics: result.diagnostics,
      documents,
      ir: result.documents.map(normalize),
    },
    null,
    1,
  )}\n`,
);
await rm(runtimeDir, { recursive: true, force: true });

/** One `IrDocument` as plain JSON, with every absent member explicit. */
function normalize(document) {
  return {
    name: document.name,
    kind: document.kind,
    raw: document.raw,
    hash: document.hash,
    rootType: document.rootType,
    selection: selectionJson(document.selection),
    input: document.input,
    refetch: document.refetch ?? null,
    pluginData: document.pluginData,
    enableLoadingState: document.enableLoadingState ?? null,
    policy: document.policy ?? null,
    partial: document.partial ?? null,
    paginated: document.paginated.map((path) => [...path]),
    lists: [...document.lists],
    deferred: document.deferred?.map((entry) => ({ ...entry })) ?? null,
    optimisticKeys: document.optimisticKeys ?? null,
    injectedKeys: Object.fromEntries(document.injectedKeys),
    fragmentTypes: Object.fromEntries(document.fragmentTypes),
    fragmentSelections: Object.fromEntries(
      [...document.fragmentSelections].map(([name, selection]) => [name, selectionJson(selection)]),
    ),
  };
}

/**
 * A selection with its empty containers dropped: the Rust contract cannot tell an
 * omitted `fields` from an empty one, and neither can any consumer, so the two
 * sides normalize to the same shape. The order of the keys that remain is kept,
 * because it is the source order the generated types follow.
 */
function selectionJson(selection) {
  const out = {};
  const fields = selection.fields ?? {};
  if (Object.keys(fields).length > 0) {
    out.fields = fields;
  }
  const fragments = selection.fragments ?? {};
  if (Object.keys(fragments).length > 0) {
    out.fragments = fragments;
  }
  const abstractFields = selection.abstractFields ?? {};
  if (Object.keys(abstractFields).length > 0) {
    out.abstractFields = Object.fromEntries(
      Object.entries(abstractFields).map(([name, branch]) => [name, selectionJson(branch)]),
    );
  }
  return out;
}

/** `ResolvedConfig` without the plugin functions, which do not serialize. */
function serializableConfig(config) {
  const { plugins, ...rest } = config;
  void plugins;
  return rest;
}

/** The SDL source file the config points at, the way `readSchemaSource` names it. */
function schemaSourceFile(raw, root) {
  if (typeof raw.schemaPath === 'string') {
    const path = isAbsolute(raw.schemaPath) ? raw.schemaPath : resolve(root, raw.schemaPath);
    return path.replaceAll('\\', '/');
  }
  if (
    typeof raw.schema === 'string' &&
    /^\s*(schema|type|interface|union|enum|input|scalar|directive|extend)\b/m.test(raw.schema)
  ) {
    return '<inline>';
  }
  return '<introspection>';
}

/** Rebuilds `packages/core/dist` when a source file is newer than the build. */
async function assertFreshDist() {
  const distTime = (await stat(CORE_DIST)).mtimeMs;
  const newest = await newestMtime(join(REPO, 'packages/core/src'));
  if (newest <= distTime) {
    return;
  }
  process.stderr.write(
    'ir_oracle: packages/core/dist is stale; rebuilding with tsc --build --force\n',
  );
  spawnSync(
    process.execPath,
    [
      join(REPO, 'node_modules/typescript/bin/tsc'),
      '--build',
      'packages/core/tsconfig.build.json',
      '--force',
    ],
    { cwd: REPO, stdio: 'inherit' },
  );
  const rebuilt = (await stat(CORE_DIST)).mtimeMs;
  if (rebuilt <= newest) {
    process.stderr.write('ir_oracle: dist is still older than src after a forced build\n');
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

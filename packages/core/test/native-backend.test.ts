/**
 * The native backend's TypeScript half: backend selection, the fallback contract,
 * the request it builds and the way the tree it returns lands.
 *
 * Everything here runs without the Rust module. The real binding is exercised by
 * `native-parity.test.ts`, which skips when it is not built; these tests use a fake
 * module behind `FLAMME_NATIVE_PATH`, which is the same seam the loader uses in
 * production, so the driver's request shape, rehydration, emit-bag handling and
 * write path are covered in a checkout that has no Rust toolchain at all.
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parse } from 'graphql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resolveConfig } from '../src/config.js';
import type { Diagnostic } from '../src/diagnostics.js';
import type { RawDocument } from '../src/extract.js';
import { compileProject, generate } from '../src/generate.js';
import {
  COMPILER_ENV,
  effectiveBackend,
  fallbackMessage,
  loadNativeModule,
  nativeLoadFailure,
  nativeModuleBuilt,
  nativeModulePath,
  reportFallback,
  resetNativeModule,
} from '../src/native.js';
import { createCompilerHost, definePlugin } from '../src/plugins/host.js';
import {
  absoluteSchemaPath,
  needsTypeScriptPipeline,
  prepareNativeTree,
  runNative,
} from '../src/rust-backend.js';

const POC = fileURLToPath(
  new URL('../../../crates/flamme-core/tests/fixtures/poc', import.meta.url),
);
const temporary: string[] = [];

beforeEach(() => {
  delete process.env[COMPILER_ENV];
  // A path that cannot exist: the loader's missing-module contract is the default
  // state of every test in this file.
  process.env['FLAMME_NATIVE_PATH'] = join(tmpdir(), `flamme-missing-${process.pid}.node`);
  resetNativeModule();
});

afterEach(async () => {
  delete process.env['FLAMME_NATIVE_PATH'];
  resetNativeModule();
  vi.restoreAllMocks();
  await Promise.all(temporary.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

/** A fresh temporary directory, removed after the test. */
async function scratch(prefix: string): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), prefix));
  temporary.push(path);
  return path;
}

/** The PoC fixture's config, resolved into a generated directory of its own. */
async function pocConfig(runtimeDir: string) {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the fixture config is JSON by construction
  const raw = JSON.parse(await readFile(join(POC, 'flamme.config.json'), 'utf8')) as Record<
    string,
    unknown
  >;
  return resolveConfig({ ...raw, runtimeDir }, POC);
}

/** What a fake native module recorded and answered. */
interface FakeNative {
  /** Every request the driver sent, in order. */
  requests(): Promise<Record<string, unknown>[]>;
  /** The module path the driver loaded. */
  path: string;
}

/**
 * Installs a fake native module behind `FLAMME_NATIVE_PATH`. It is a real CommonJS
 * module on disk, so the driver reaches it through the production loader, and it
 * answers `compile` (the caller's file list) and `compileProject` (the native walk)
 * with the same body, so both request shapes are covered without Rust.
 */
async function installFakeNative(
  tree: { path: string; contents: string }[],
  options: {
    diagnostics?: Diagnostic[];
    ir?: boolean;
    throwOnCompile?: boolean;
    sources?: { relative: string; absolute: string; text?: string }[];
    compiled?: string[];
    cacheState?: string;
  } = {},
): Promise<FakeNative> {
  const directory = await scratch('flamme-fake-native-');
  const file = join(directory, 'fake-native.cjs');
  const log = join(directory, 'requests.json');
  const ir = options.ir === true;
  // A full run sends no file list: the fake answers as if it had walked the project
  // and found these sources.
  const walked = options.sources ?? [
    {
      relative: 'src/Fake.gql',
      absolute: join(directory, 'src/Fake.gql'),
      text: 'query Fake { ok }\n',
    },
  ];
  await writeFile(
    file,
    `const { readFileSync, writeFileSync } = require('node:fs');
const log = ${JSON.stringify(log)};
const walked = ${JSON.stringify(walked)};
writeFileSync(log, '[]');
function respond(requestJson) {
  const request = JSON.parse(requestJson);
  const seen = JSON.parse(readFileSync(log, 'utf8'));
  seen.push(request);
  writeFileSync(log, JSON.stringify(seen));
  ${options.throwOnCompile === true ? 'throw new Error("boom");' : ''}
  const inputs = request.files ?? walked;
  const sources = inputs.map((file) => ({
    relative: file.relative,
    absolute: file.absolute,
    text: file.text ?? '',
    size: file.size ?? 0,
    mtimeMs: file.mtimeMs ?? 0,
  }));
  // One document, whatever the file count: the driver's job is to carry the
  // response, and a single artifact keeps the assertions about it exact.
  const documents = sources.length === 0 ? [] : [{
    name: 'Fake',
    kind: 'query',
    raw: 'query Fake { ok }',
    file: sources[0].absolute,
    relativePath: sources[0].relative,
    surface: 'file',
    offset: 0,
    start: 0,
    end: 0,
    sourceOffsets: [0, 0],
  }];
  const artifacts = documents.map((document) => ({
    name: document.name,
    kind: document.kind,
    hash: 'hash-' + document.name,
    raw: document.raw,
    file: document.file,
    source: document.relativePath,
    artifactFile: 'artifacts/' + document.name + '.ts',
    paginated: [],
    lists: [],
  }));
  const irDocuments = ${
    ir
      ? `documents.map((document) => ({
    name: document.name,
    kind: document.kind,
    raw: document.raw,
    hash: 'hash-' + document.name,
    file: document.file,
    source: document.relativePath,
    rootType: 'Query',
    selection: { fields: { ok: { type: 'Boolean', modifiers: 'Boolean!', keyRaw: 'ok' } } },
    input: { fields: {}, types: {}, defaults: {}, runtimeScalars: {} },
    pluginData: {},
    paginated: [],
    lists: [],
    injectedKeys: [['ok', 'Query']],
    fragmentTypes: [['F', 'Query']],
    fragmentSelections: [['F', { fields: {} }]],
    stripVariables: [],
  }))`
      : 'null'
  };
  return JSON.stringify({
    files: ${JSON.stringify(tree)},
    diagnostics: ${JSON.stringify(options.diagnostics ?? [])},
    artifacts,
    extractionDiagnostics: [],
    documents,
    imports: [],
    importedNames: [],
    irDocuments,
    compiled: ${JSON.stringify(options.compiled ?? null)} ?? artifacts.map((artifact) => artifact.name),
    cacheState: ${JSON.stringify(options.cacheState ?? null)},
    sources,
  });
}
module.exports = {
  version: () => 'test',
  compile: (requestJson) => respond(requestJson),
  compileProject: (requestJson) => respond(requestJson),
};
`,
    'utf8',
  );
  process.env['FLAMME_NATIVE_PATH'] = file;
  resetNativeModule();
  return {
    path: file,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the fake module's own JSON log
    requests: async () => JSON.parse(await readFile(log, 'utf8')) as Record<string, unknown>[],
  };
}

describe('native module loading', () => {
  it('reports the module as missing and falls back to the TypeScript backend', () => {
    expect(nativeModuleBuilt()).toBe(false);
    expect(loadNativeModule()).toBeUndefined();
    expect(nativeLoadFailure()?.path).toContain('flamme-missing');
    expect(effectiveBackend('rust')).toBe('ts');
    expect(effectiveBackend('ts')).toBe('ts');
    expect(fallbackMessage('ts')).toBeUndefined();
    expect(fallbackMessage('rust')).toContain('pnpm build:native');
  });

  it('prints the fallback message once per process', () => {
    const log = vi.fn<(message: string) => void>();
    reportFallback('rust', log);
    reportFallback('rust', log);
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0]?.[0])).toContain('using the TypeScript compiler');
    reportFallback('ts', log);
    expect(log).toHaveBeenCalledTimes(1);
  });

  it('honours FLAMME_NATIVE_PATH and the packaged module path', () => {
    expect(nativeModulePath()).toContain('flamme-missing');
    delete process.env['FLAMME_NATIVE_PATH'];
    expect(nativeModulePath().endsWith('native/flamme.node')).toBe(true);
  });
});

describe('backend selection', () => {
  it('falls back to the TypeScript compiler when the module is not built', async () => {
    const runtimeDir = await scratch('flamme-fallback-');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const result = await generate(await pocConfig(runtimeDir), { update: false });
    expect(result.backend).toBe('ts');
    expect(warn.mock.calls.flat().join(' ')).toContain('the Rust compiler is not available');
  });

  it('falls back when a plugin needs the TypeScript pipeline', async () => {
    const runtimeDir = await scratch('flamme-plugin-fallback-');
    const config = await pocConfig(runtimeDir);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const result = await generate(
      {
        ...config,
        plugins: [
          definePlugin({ name: 'test:transform', transformDocument: (document) => document }),
        ],
      },
      { update: false },
    );
    expect(result.backend).toBe('ts');
    expect(warn.mock.calls.flat().join(' ')).toContain('transformDocument');
  });

  it('honours the compiler option and the environment override', async () => {
    const runtimeDir = await scratch('flamme-compiler-option-');
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the fixture config is JSON by construction
    const raw = JSON.parse(await readFile(join(POC, 'flamme.config.json'), 'utf8')) as Record<
      string,
      unknown
    >;
    expect((await pocConfig(runtimeDir)).compiler).toBe('rust');
    expect(resolveConfig({ ...raw, compiler: 'ts' }, POC).compiler).toBe('ts');
    process.env[COMPILER_ENV] = 'ts';
    expect(resolveConfig({ ...raw, compiler: 'rust' }, POC).compiler).toBe('ts');
    process.env[COMPILER_ENV] = 'rust';
    expect(resolveConfig({ ...raw, compiler: 'ts' }, POC).compiler).toBe('rust');
  });

  it('names every plugin hook the native backend cannot honour', () => {
    expect(needsTypeScriptPipeline([])).toBeUndefined();
    expect(
      needsTypeScriptPipeline([definePlugin({ name: 'a', validate: () => undefined })]),
    ).toContain('validate');
    // The schema index lives in Rust on this backend, so a `schema` hook has nothing
    // to observe: the project runs on the TypeScript compiler, with a message.
    expect(
      needsTypeScriptPipeline([definePlugin({ name: 'd', schema: () => undefined })]),
    ).toContain('schema');
    expect(
      needsTypeScriptPipeline([definePlugin({ name: 'b', afterExtract: () => undefined })]),
    ).toContain('afterExtract');
    expect(
      needsTypeScriptPipeline([definePlugin({ name: 'c', beforeEmit: () => undefined })]),
    ).toBeUndefined();
  });
});

describe('the native compile request', () => {
  it('carries the resolved config and the SDL, and lets the native side walk a full run', async () => {
    const runtimeDir = await scratch('flamme-request-');
    const config = await pocConfig(runtimeDir);
    const fake = await installFakeNative([{ path: 'index.ts', contents: '// native\n' }], {
      sources: [
        {
          relative: 'src/routes/+layout.gql',
          absolute: join(POC, 'src/routes/+layout.gql'),
          text: 'query Favorites @loading { favorites { id } }\n',
        },
      ],
    });
    const diagnostics: Diagnostic[] = [];
    const run = await runNative(config, {}, diagnostics, []);
    expect(run.response.files).toHaveLength(1);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the fake module's recorded request
    const request = (await fake.requests())[0] as {
      config: { projectDir: string; defaultKeys: string[] };
      schema: { sdl: string; file: string };
      files?: unknown;
      options: { check: boolean; persisted: boolean; includeIr: boolean; saveCache: boolean };
      cache: string | null;
    };
    expect(request.config.projectDir).toBe(POC);
    expect(request.config.defaultKeys).toEqual(['id']);
    expect(request.schema.sdl).toContain('type Query');
    expect(request.schema.file).toContain('schema.graphql');
    // A full run sends no file list: discovery and reading are the native side's.
    expect(request.files).toBeUndefined();
    expect(request.cache).toBeNull();
    expect(request.options).toMatchObject({
      check: false,
      persisted: false,
      includeIr: false,
      // No cache to keep: the state a run would return is the IR of every document,
      // and the CLI drops it.
      saveCache: false,
    });
    // The walk's own result comes back as the response's sources.
    expect(run.discovered.map((file) => file.relative)).toEqual(['src/routes/+layout.gql']);
    // The extraction the driver rebuilds is complete enough for the route pass.
    expect(run.extraction.documents.length).toBeGreaterThan(0);
    expect(run.extraction.documents[0]?.ast.kind).toBe('Document');
    expect(run.extraction.documents[0]?.source).toContain('query Favorites');
    expect(run.extraction.byFile.size).toBe(0);
  });

  it('reads only the change set on an incremental run and passes the cache through', async () => {
    const runtimeDir = await scratch('flamme-request-incremental-');
    const config = await pocConfig(runtimeDir);
    const fake = await installFakeNative([{ path: 'index.ts', contents: '// native\n' }], {
      cacheState: '{"session":true}',
    });
    const cache = { native: '{"previous":true}' };
    const run = await runNative(config, { files: ['src/routes/+layout.gql'], cache }, [], []);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the fake module's recorded request
    const request = (await fake.requests())[0] as {
      files: { relative: string; text: string }[];
      sources: string[];
      options: { files?: string[]; saveCache: boolean };
      cache: string | null;
    };
    // The walk is complete, but only the change set was read: every other file
    // travels as a path and is served from the cache by the native side.
    expect(request.files.length).toBeGreaterThan(1);
    expect(
      request.files.filter((file) => file.text.length > 0).map((file) => file.relative),
    ).toEqual(['src/routes/+layout.gql']);
    expect(request.sources).toEqual(['src/routes/+layout.gql']);
    expect(request.options.files).toEqual(['src/routes/+layout.gql']);
    expect(request.options.saveCache).toBe(true);
    expect(request.cache).toBe('{"previous":true}');
    expect(run.response.cacheState).toBe('{"session":true}');
  });

  it('asks for the IR when a plugin hook reads the documents', async () => {
    const runtimeDir = await scratch('flamme-request-ir-');
    const config = await pocConfig(runtimeDir);
    const fake = await installFakeNative([{ path: 'index.ts', contents: '// native\n' }], {
      ir: true,
    });
    const plugin = definePlugin({
      name: 'test:observe',
      beforeEmit: (context) => {
        expect(context.documents.length).toBe(context.rawDocuments.length);
        expect(context.documents[0]?.document.raw).toBeDefined();
        context.emit.set('extra.ts', '// extra\n');
      },
    });
    const run = await runNative(config, {}, [], [plugin]);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the fake module's recorded request
    const request = (await fake.requests())[0] as { options: { includeIr: boolean } };
    expect(request.options.includeIr).toBe(true);
    const { host, documentNames } = await prepareNativeTree(run, [plugin]);
    expect(documentNames).toEqual(['Fake']);
    expect(host.emit.get('index.ts')).toBe('// native\n');
    // `prepareNativeTree` fills the bag; `generate` runs the emit hooks after it.
    expect(host.emit.get('extra.ts')).toBeUndefined();
    await host.beforeEmit();
    expect(host.emit.get('extra.ts')).toBe('// extra\n');
  });

  it('reports a native failure as an FLM2002 diagnostic', async () => {
    const runtimeDir = await scratch('flamme-request-fail-');
    await installFakeNative([], { throwOnCompile: true });
    await expect(runNative(await pocConfig(runtimeDir), {}, [], [])).rejects.toThrow(
      /the Rust compiler failed: boom/,
    );
  });
});

describe('the native tree', () => {
  it('lands in the generated directory and keeps the bag semantics', async () => {
    const runtimeDir = await scratch('flamme-tree-');
    const config = await pocConfig(runtimeDir);
    await installFakeNative([
      { path: 'artifacts/Fake.ts', contents: '// artifact\n' },
      { path: 'index.ts', contents: '// index\n' },
      { path: 'manifest.json', contents: '{}\n' },
    ]);
    const plugin = definePlugin({
      name: 'test:tombstone',
      beforeEmit: (context) => {
        context.emit.delete('index.ts');
        context.emit.set('custom.ts', '// custom\n');
      },
    });
    const result = await generate({ ...config, plugins: [plugin] }, { update: true });
    expect(result.backend).toBe('rust');
    expect(result.written.toSorted()).toEqual(['artifacts/Fake.ts', 'custom.ts', 'manifest.json']);
    expect(await readFile(join(runtimeDir, 'custom.ts'), 'utf8')).toBe('// custom\n');
    expect(await readFile(join(runtimeDir, 'artifacts/Fake.ts'), 'utf8')).toBe('// artifact\n');
    // The tombstoned path is gone from disk: reading it fails.
    await expect(readFile(join(runtimeDir, 'index.ts'), 'utf8')).rejects.toThrow(/ENOENT/);
    expect(result.artifacts.map((artifact) => artifact.name)).toEqual(['Fake']);
    expect(result.compiled).toEqual(['Fake']);
  });

  it('writes nothing in check mode but still reports diagnostics', async () => {
    const runtimeDir = await scratch('flamme-check-');
    const config = await pocConfig(runtimeDir);
    const diagnostic: Diagnostic = {
      code: 'FLM1025',
      severity: 'error',
      message: 'persisted manifest is missing',
      location: { file: '.flamme/persisted.json', line: 1, column: 1, length: 1 },
    };
    await installFakeNative([{ path: 'index.ts', contents: '// index\n' }], {
      diagnostics: [diagnostic],
    });
    const result = await generate(
      { ...config, compiler: 'rust' },
      { check: true, persisted: true },
    );
    expect(result.backend).toBe('rust');
    expect(result.written).toEqual([]);
    expect(result.diagnostics.map((entry) => entry.code)).toContain('FLM1025');
    // Check mode writes nothing, so the file the response described is absent.
    await expect(readFile(join(runtimeDir, 'index.ts'), 'utf8')).rejects.toThrow(/ENOENT/);
  });

  it('returns the native artifacts from compileProject', async () => {
    const runtimeDir = await scratch('flamme-compile-project-');
    const config = await pocConfig(runtimeDir);
    await installFakeNative([{ path: 'index.ts', contents: '// index\n' }]);
    const result = await compileProject({ ...config, compiler: 'rust' });
    expect(result.backend).toBe('rust');
    expect(result.written).toEqual([]);
    expect(result.artifacts.map((artifact) => artifact.artifactFile)).toEqual([
      'artifacts/Fake.ts',
    ]);
  });

  it('deletes stale artifacts the native tree no longer names', async () => {
    const runtimeDir = await scratch('flamme-stale-');
    const config = await pocConfig(runtimeDir);
    await mkdir(join(runtimeDir, 'artifacts'), { recursive: true });
    await writeFile(join(runtimeDir, 'artifacts/Old.ts'), '// old\n');
    await installFakeNative([{ path: 'artifacts/Fake.ts', contents: '// artifact\n' }]);
    await generate({ ...config, compiler: 'rust' }, { update: true });
    // The sweep removed the artifact the native tree no longer names.
    await expect(readFile(join(runtimeDir, 'artifacts/Old.ts'), 'utf8')).rejects.toThrow(/ENOENT/);
    expect(absoluteSchemaPath(config, './server/schema.graphql')).toBe(
      join(POC, 'server/schema.graphql'),
    );
  });
});

describe('host context', () => {
  it('exposes the raw documents a plugin may observe', async () => {
    const config = await pocConfig(await scratch('flamme-context-'));
    const seen: RawDocument[] = [];
    const host = createCompilerHost(config, {
      plugins: [
        definePlugin({
          name: 'test:observe',
          afterExtract: (documents) => {
            seen.push(...documents);
          },
        }),
      ],
      defaults: [],
    });
    const documents: RawDocument[] = [
      {
        name: 'Q',
        kind: 'query',
        raw: 'query Q { ok }',
        file: '/tmp/Q.gql',
        relativePath: 'src/Q.gql',
        surface: 'file',
        offset: 0,
        start: 0,
        end: 14,
        sourceOffsets: [0, 14],
        ast: parse('query Q { ok }'),
        source: 'query Q { ok }',
      },
    ];
    await host.afterExtract(documents);
    expect(seen.map((document) => document.name)).toEqual(['Q']);
    expect(host.context.rawDocuments).toHaveLength(1);
  });
});

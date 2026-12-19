import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { WASM_BINARY_NAME, type NativeModule } from '../src/native.js';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const POC_DIR = join(ROOT, 'crates/flamme-core/tests/fixtures/poc');
const NATIVE_PATH = join(ROOT, 'packages/core/native/flamme.node');
const WASI_ENTRY = join(ROOT, 'packages/core/npm/wasm32-wasi/flamme.wasi.cjs');
const WASI_BINARY = join(ROOT, 'packages/core/npm/wasm32-wasi', WASM_BINARY_NAME);

const require = createRequire(import.meta.url);
const requireParity = process.env['FLAMME_REQUIRE_WASI_PARITY'] === '1';
const hasBothBinaries = existsSync(NATIVE_PATH) && existsSync(WASI_BINARY);

interface CompileOutput {
  readonly files: readonly { readonly path: string; readonly contents: string }[];
  readonly diagnostics: readonly unknown[];
  readonly artifacts: readonly unknown[];
  readonly extractionDiagnostics: readonly unknown[];
  readonly documents: readonly unknown[];
  readonly imports: readonly unknown[];
  readonly importedNames: readonly unknown[];
  readonly irDocuments: unknown;
  readonly irSchema: unknown;
  readonly compiled: readonly string[];
  readonly sources: readonly {
    readonly relative: string;
    readonly absolute: string;
    readonly text: string;
    readonly size: number;
    readonly mtimeMs: number;
  }[];
}

function loadBinding(modulePath: string): NativeModule {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- N-API binding shape verified by runtime calls
  return require(modulePath) as NativeModule;
}

function buildPocBaseRequest(): {
  readonly config: Record<string, unknown>;
  readonly schema: { readonly sdl: string; readonly file: string };
  readonly options: {
    readonly check: boolean;
    readonly persisted: boolean;
    readonly includeIr: boolean;
    readonly saveCache: boolean;
  };
  readonly persistedCommitted: null;
  readonly persistedPath: string;
  readonly cache: null;
} {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- fixture JSON config
  const rawConfig = JSON.parse(readFileSync(join(POC_DIR, 'flamme.config.json'), 'utf8')) as {
    readonly include?: readonly string[];
    readonly scalars?: Record<string, unknown>;
    readonly types?: Record<string, unknown>;
    readonly defaultKeys?: readonly string[];
    readonly routing?: Record<string, unknown>;
  };
  const sdl = readFileSync(join(POC_DIR, 'server/schema.graphql'), 'utf8');
  return {
    config: {
      projectDir: POC_DIR,
      runtimeDir: join(POC_DIR, '.flamme'),
      include: rawConfig.include ?? ['src/**/*.{vue,ts,gql,graphql}'],
      exclude: ['**/*.d.ts', '**/node_modules/**', '.flamme/**'],
      scalars: rawConfig.scalars ?? {},
      types: rawConfig.types ?? {},
      defaultKeys: rawConfig.defaultKeys ?? ['id'],
      defaultCachePolicy: 'CacheOrNetwork',
      defaultPartial: false,
      defaultPaginateMode: 'Infinite',
      defaultListPosition: 'last',
      defaultListTarget: 'single',
      defaultFragmentMasking: 'enable',
      inlineLeafFragments: false,
      logLevel: 'info',
      routing: rawConfig.routing ?? {},
    },
    schema: { sdl, file: 'server/schema.graphql' },
    options: { check: false, persisted: false, includeIr: true, saveCache: false },
    persistedCommitted: null,
    persistedPath: '.flamme/persisted.json',
    cache: null,
  };
}

function deterministicPayload(output: CompileOutput): Omit<CompileOutput, 'sources'> {
  const { sources: _sources, ...rest } = output;
  return rest;
}

describe.runIf(requireParity || hasBothBinaries)('WASM fallback parity with native addon', () => {
  it('matches native version(), compileProject(), compile(), and error handling byte-for-byte', () => {
    expect(existsSync(NATIVE_PATH), `missing native binary at ${NATIVE_PATH}`).toBe(true);
    expect(existsSync(WASI_BINARY), `missing WASI binary at ${WASI_BINARY}`).toBe(true);

    const native = loadBinding(NATIVE_PATH);
    const wasi = loadBinding(WASI_ENTRY);

    expect(wasi.version()).toBe(native.version());

    const baseRequest = buildPocBaseRequest();
    const projectRequestJson = JSON.stringify(baseRequest);

    const nativeProjectRaw = native.compileProject(projectRequestJson);
    const wasiProjectRaw = wasi.compileProject(projectRequestJson);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- compiler JSON response contract
    const nativeProject = JSON.parse(nativeProjectRaw) as CompileOutput;
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- compiler JSON response contract
    const wasiProject = JSON.parse(wasiProjectRaw) as CompileOutput;

    expect(wasiProject.files.length).toBeGreaterThan(0);
    expect(JSON.stringify(deterministicPayload(wasiProject))).toBe(
      JSON.stringify(deterministicPayload(nativeProject)),
    );
    expect(wasiProject.sources.map(({ mtimeMs: _mtime, ...source }) => source)).toEqual(
      nativeProject.sources.map(({ mtimeMs: _mtime, ...source }) => source),
    );

    const normalizedSources = nativeProject.sources.map((source) => ({
      relative: source.relative,
      absolute: source.absolute,
      text: source.text,
      size: source.size,
      mtimeMs: 0,
    }));
    const compileRequestJson = JSON.stringify({
      ...baseRequest,
      files: normalizedSources,
    });

    const nativeCompileRaw = native.compile(compileRequestJson);
    const wasiCompileRaw = wasi.compile(compileRequestJson);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- compiler JSON response contract
    const nativeCompile = JSON.parse(nativeCompileRaw) as CompileOutput;
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- compiler JSON response contract
    const wasiCompile = JSON.parse(wasiCompileRaw) as CompileOutput;

    expect(JSON.stringify(deterministicPayload(wasiCompile))).toBe(
      JSON.stringify(deterministicPayload(nativeCompile)),
    );
    expect(wasiCompile.sources.map(({ mtimeMs: _mtime, ...source }) => source)).toEqual(
      nativeCompile.sources.map(({ mtimeMs: _mtime, ...source }) => source),
    );

    let nativeError: unknown;
    let wasiError: unknown;
    try {
      native.compile('{invalid');
    } catch (error) {
      nativeError = error;
    }
    try {
      wasi.compile('{invalid');
    } catch (error) {
      wasiError = error;
    }
    expect(wasiError).toBeInstanceOf(Error);
    expect(nativeError).toBeInstanceOf(Error);
    expect(wasiError instanceof Error ? wasiError.message : '').toBe(
      nativeError instanceof Error ? nativeError.message : '',
    );
  });
});

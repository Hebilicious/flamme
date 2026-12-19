import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { WASM_BINARY_NAME, resolveNativeModule, type NativeModule } from '../src/native.js';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const POC_DIR = join(ROOT, 'crates/flamme-core/tests/fixtures/poc');
const NATIVE_PATH = join(ROOT, 'packages/core/native/flamme.node');
const WASI_ENTRY = join(ROOT, 'packages/core/npm/wasm32-wasi/flamme.wasi.cjs');
const WASI_BINARY = join(ROOT, 'packages/core/npm/wasm32-wasi', WASM_BINARY_NAME);

const requireParity = process.env['FLAMME_REQUIRE_WASI_PARITY'] === '1';
const hasBothBinaries = existsSync(NATIVE_PATH) && existsSync(WASI_BINARY);

interface SourceEntry {
  readonly relative: string;
  readonly absolute: string;
  readonly text: string;
  readonly size: number;
  readonly mtimeMs: number;
}

interface ParsedCompileOutput {
  readonly files: readonly unknown[];
  readonly sources: readonly SourceEntry[];
  readonly rest: Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseSourceEntry(value: unknown): SourceEntry {
  if (
    !isRecord(value) ||
    typeof value['relative'] !== 'string' ||
    typeof value['absolute'] !== 'string' ||
    typeof value['text'] !== 'string' ||
    typeof value['size'] !== 'number' ||
    typeof value['mtimeMs'] !== 'number'
  ) {
    throw new Error('Unexpected compiler source entry shape');
  }
  return {
    relative: value['relative'],
    absolute: value['absolute'],
    text: value['text'],
    size: value['size'],
    mtimeMs: value['mtimeMs'],
  };
}

function parseCompileOutput(rawJson: string): ParsedCompileOutput {
  const parsed: unknown = JSON.parse(rawJson);
  if (!isRecord(parsed) || !Array.isArray(parsed['files']) || !Array.isArray(parsed['sources'])) {
    throw new Error('Unexpected compiler JSON response shape');
  }
  const sources = parsed['sources'].map(parseSourceEntry);
  const { sources: _sources, ...rest } = parsed;
  return { files: parsed['files'], sources, rest };
}

function loadBinding(modulePath: string): NativeModule {
  const resolved = resolveNativeModule({ env: { FLAMME_NATIVE_PATH: modulePath } });
  if (resolved.module === undefined) {
    throw new Error(
      `Failed to load binding at ${modulePath}: ${resolved.failure?.reason ?? 'unknown'}`,
    );
  }
  return resolved.module;
}

function buildPocBaseRequest(): Record<string, unknown> {
  const parsedConfig: unknown = JSON.parse(
    readFileSync(join(POC_DIR, 'flamme.config.json'), 'utf8'),
  );
  const rawConfig = isRecord(parsedConfig) ? parsedConfig : {};
  const sdl = readFileSync(join(POC_DIR, 'server/schema.graphql'), 'utf8');
  return {
    config: {
      projectDir: POC_DIR,
      runtimeDir: join(POC_DIR, '.flamme'),
      include: Array.isArray(rawConfig['include'])
        ? rawConfig['include']
        : ['src/**/*.{vue,ts,gql,graphql}'],
      exclude: ['**/*.d.ts', '**/node_modules/**', '.flamme/**'],
      scalars: isRecord(rawConfig['scalars']) ? rawConfig['scalars'] : {},
      types: isRecord(rawConfig['types']) ? rawConfig['types'] : {},
      defaultKeys: Array.isArray(rawConfig['defaultKeys']) ? rawConfig['defaultKeys'] : ['id'],
      defaultCachePolicy: 'CacheOrNetwork',
      defaultPartial: false,
      defaultPaginateMode: 'Infinite',
      defaultListPosition: 'last',
      defaultListTarget: 'single',
      defaultFragmentMasking: 'enable',
      inlineLeafFragments: false,
      logLevel: 'info',
      routing: isRecord(rawConfig['routing']) ? rawConfig['routing'] : {},
    },
    schema: { sdl, file: 'server/schema.graphql' },
    options: { check: false, persisted: false, includeIr: true, saveCache: false },
    persistedCommitted: null,
    persistedPath: '.flamme/persisted.json',
    cache: null,
  };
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

    const nativeProject = parseCompileOutput(native.compileProject(projectRequestJson));
    const wasiProject = parseCompileOutput(wasi.compileProject(projectRequestJson));
    const wasiProjectRepeat = parseCompileOutput(wasi.compileProject(projectRequestJson));

    expect(wasiProject.files.length).toBeGreaterThan(0);
    expect(JSON.stringify(wasiProject.rest)).toBe(JSON.stringify(nativeProject.rest));
    expect(JSON.stringify(wasiProjectRepeat.rest)).toBe(JSON.stringify(nativeProject.rest));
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

    const nativeCompile = parseCompileOutput(native.compile(compileRequestJson));
    const wasiCompile = parseCompileOutput(wasi.compile(compileRequestJson));

    expect(JSON.stringify(wasiCompile.rest)).toBe(JSON.stringify(nativeCompile.rest));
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

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { resolveConfig } from '../src/config.js';
import { WASM_BINARY_NAME, resolveNativeModule, type NativeModule } from '../src/native.js';
import type { NativeResponse } from '../src/rust-backend.js';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const POC_DIR = join(ROOT, 'crates/flamme-core/tests/fixtures/poc');
const NATIVE_PATH = join(ROOT, 'packages/core/native/flamme.node');
const WASI_ENTRY = join(ROOT, 'packages/core/npm/wasm32-wasi/dist/index.js');
const WASI_BINARY = join(ROOT, 'packages/core/npm/wasm32-wasi', WASM_BINARY_NAME);

const requireParity = process.env['FLAMME_REQUIRE_WASI_PARITY'] === '1';
const hasBothBinaries =
  existsSync(NATIVE_PATH) && existsSync(WASI_ENTRY) && existsSync(WASI_BINARY);

function parseOutput(rawJson: string): NativeResponse {
  return JSON.parse(rawJson);
}

function deterministicJson(output: NativeResponse): string {
  const { sources: _sources, ...rest } = output;
  return JSON.stringify(rest);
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
  const config = resolveConfig(
    JSON.parse(readFileSync(join(POC_DIR, 'flamme.config.json'), 'utf8')),
    POC_DIR,
  );
  return {
    config,
    schema: {
      sdl: readFileSync(join(POC_DIR, 'server/schema.graphql'), 'utf8'),
      file: 'server/schema.graphql',
    },
    options: { check: false, persisted: false, includeIr: true, saveCache: false },
    persistedCommitted: null,
    persistedPath: '.flamme/persisted.json',
    cache: null,
  };
}

describe.runIf(requireParity || hasBothBinaries)('WASM fallback parity with native addon', () => {
  it('matches native version(), compileProject(), compile(), and error handling byte-for-byte', () => {
    expect(existsSync(NATIVE_PATH), `missing native binary at ${NATIVE_PATH}`).toBe(true);
    expect(existsSync(WASI_ENTRY), `missing compiled WASI loader at ${WASI_ENTRY}`).toBe(true);
    expect(existsSync(WASI_BINARY), `missing WASI binary at ${WASI_BINARY}`).toBe(true);

    const native = loadBinding(NATIVE_PATH);
    const wasi = loadBinding(WASI_ENTRY);

    expect(wasi.version()).toBe(native.version());

    const baseRequest = buildPocBaseRequest();
    const projectRequestJson = JSON.stringify(baseRequest);

    const nativeProject = parseOutput(native.compileProject(projectRequestJson));
    const wasiProject = parseOutput(wasi.compileProject(projectRequestJson));
    const wasiProjectRepeat = parseOutput(wasi.compileProject(projectRequestJson));

    expect(wasiProject.files.length).toBeGreaterThan(0);
    expect(deterministicJson(wasiProject)).toBe(deterministicJson(nativeProject));
    expect(deterministicJson(wasiProjectRepeat)).toBe(deterministicJson(nativeProject));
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

    const nativeCompile = parseOutput(native.compile(compileRequestJson));
    const wasiCompile = parseOutput(wasi.compile(compileRequestJson));

    expect(deterministicJson(wasiCompile)).toBe(deterministicJson(nativeCompile));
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

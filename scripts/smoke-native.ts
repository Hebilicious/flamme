/**
 * Smoke-tests staged native and WASI compiler bindings in CI.
 *
 * Usage:
 * - `node scripts/smoke-native.ts --binary <path>` — loads a host `.node` addon and checks exports.
 * - `node scripts/smoke-native.ts --wasi` — verifies zero `.node` files exist under `packages/core`,
 *   loads the WASI fallback via `resolveNativeModule()`, and invokes `version()`, `compileProject()`,
 *   and `compile()` against the PoC fixture.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  nativeModuleBuilt,
  nativeModulePath,
  resolveNativeModule,
} from '../packages/core/src/native.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function flagValue(argv: readonly string[], flag: string): string | undefined {
  const index = argv.indexOf(flag);
  if (index === -1) {
    return undefined;
  }
  return argv[index + 1];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function findNodeBinaries(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') {
      continue;
    }
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...findNodeBinaries(fullPath));
    } else if (entry.name.endsWith('.node')) {
      found.push(fullPath);
    }
  }
  return found;
}

function smokeHostBinary(binaryPath: string): void {
  const require = createRequire(import.meta.url);
  const loaded: unknown = require(resolve(binaryPath));
  if (typeof loaded !== 'object' || loaded === null) {
    throw new Error(`flamme-napi binding at ${binaryPath} did not export an object`);
  }
  const version: unknown = Reflect.get(loaded, 'version');
  const compile: unknown = Reflect.get(loaded, 'compile');
  const compileProject: unknown = Reflect.get(loaded, 'compileProject');
  if (
    typeof version !== 'function' ||
    typeof compile !== 'function' ||
    typeof compileProject !== 'function'
  ) {
    throw new Error('flamme-napi binding is missing expected exports');
  }
  const reported: unknown = Reflect.apply(version, loaded, []);
  if (typeof reported !== 'string' || reported.length === 0) {
    throw new Error('flamme-napi version() returned an invalid value');
  }
  console.log('flamme-napi loaded:', reported);
}

function smokeWasiFallback(): void {
  const strayNodeBinaries = findNodeBinaries(join(ROOT, 'packages/core'));
  if (strayNodeBinaries.length > 0) {
    throw new Error(
      `Unexpected .node binary present during WASI-only smoke test: ${strayNodeBinaries.join(', ')}`,
    );
  }
  if (!nativeModuleBuilt() || !nativeModulePath().includes('wasm32-wasi')) {
    throw new Error(
      `Expected nativeModulePath() to resolve WASI fallback, got ${nativeModulePath()}`,
    );
  }

  const resolved = resolveNativeModule({ env: {} });
  if (resolved.module === undefined) {
    throw new Error(`WASI fallback did not load: ${resolved.failure?.reason ?? 'unknown'}`);
  }
  const binding = resolved.module;
  const version = binding.version();
  if (typeof version !== 'string' || version.length === 0) {
    throw new Error('WASI binding version() returned an invalid value');
  }

  const pocDir = join(ROOT, 'crates/flamme-core/tests/fixtures/poc');
  const sdl = readFileSync(join(pocDir, 'server/schema.graphql'), 'utf8');
  const baseRequest = {
    config: {
      projectDir: pocDir,
      runtimeDir: join(pocDir, '.flamme'),
      include: ['src/**/*.{vue,ts,gql,graphql}'],
      exclude: ['**/*.d.ts', '**/node_modules/**', '.flamme/**'],
      scalars: {},
      types: {},
      defaultKeys: ['id'],
      defaultCachePolicy: 'CacheOrNetwork',
      defaultPartial: false,
      defaultPaginateMode: 'Infinite',
      defaultListPosition: 'last',
      defaultListTarget: 'single',
      defaultFragmentMasking: 'enable',
      inlineLeafFragments: false,
      logLevel: 'info',
      routing: {},
    },
    schema: { sdl, file: 'server/schema.graphql' },
    options: { check: false, persisted: false, includeIr: false, saveCache: false },
    persistedCommitted: null,
    persistedPath: '.flamme/persisted.json',
    cache: null,
  };

  const projectParsed: unknown = JSON.parse(binding.compileProject(JSON.stringify(baseRequest)));
  if (
    !isRecord(projectParsed) ||
    !Array.isArray(projectParsed['files']) ||
    projectParsed['files'].length === 0 ||
    !Array.isArray(projectParsed['sources'])
  ) {
    throw new Error('WASI compileProject() returned no files');
  }

  const compileParsed: unknown = JSON.parse(
    binding.compile(JSON.stringify({ ...baseRequest, files: projectParsed['sources'] })),
  );
  if (
    !isRecord(compileParsed) ||
    !Array.isArray(compileParsed['files']) ||
    compileParsed['files'].length !== projectParsed['files'].length
  ) {
    throw new Error('WASI compile() file count did not match compileProject()');
  }

  console.log('flamme-napi WASI loaded:', version, 'files:', compileParsed['files'].length);
}

const argv = process.argv.slice(2);
if (argv.includes('--wasi')) {
  smokeWasiFallback();
  process.exit(0);
}

const binary = flagValue(argv, '--binary');
if (binary !== undefined) {
  smokeHostBinary(binary);
  process.exit(0);
}

throw new Error('smoke-native: pass --wasi or --binary <path>');

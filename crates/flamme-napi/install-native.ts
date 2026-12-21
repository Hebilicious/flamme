/** `cargo build` produces a cdylib; Node loads a cdylib whose extension is `.node`, or a WASI `.wasm` fallback. */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  NATIVE_TARGETS,
  WASM_BINARY_NAME,
  detectNativeTarget,
} from '../../packages/core/src/native.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '../..');
const LOCAL_TARGET = join(REPO, 'packages/core/native/flamme.node');
const WASM_TARGET_NAME = 'wasm32-wasi';
const WASM_RUST_TARGET = 'wasm32-wasip1-threads';

const SUPPORTED_TRIPLETS = new Set<string>(NATIVE_TARGETS.map((entry) => entry.triplet));

function flagValue(argv: readonly string[], flag: string): string | undefined {
  const index = argv.indexOf(flag);
  if (index === -1) {
    return undefined;
  }
  return argv[index + 1];
}

function stagePlatformBinary(triplet: string, binaryPath: string): string {
  const isWasi = triplet === WASM_TARGET_NAME;
  if (!isWasi && !SUPPORTED_TRIPLETS.has(triplet)) {
    throw new Error(
      `flamme: unsupported target triplet "${triplet}". Supported: ${[...SUPPORTED_TRIPLETS, WASM_TARGET_NAME].join(', ')}`,
    );
  }
  const packageDir = join(REPO, 'packages/core/npm', triplet);
  if (!existsSync(join(packageDir, 'package.json'))) {
    throw new Error(`flamme: missing platform package manifest at ${packageDir}/package.json`);
  }
  const source = resolve(binaryPath);
  if (!existsSync(source)) {
    throw new Error(`flamme: native binary not found at ${source}`);
  }
  const destination = join(packageDir, isWasi ? WASM_BINARY_NAME : `flamme.${triplet}.node`);
  rmSync(destination, { force: true });
  copyFileSync(source, destination);
  return destination;
}

function resolveEmnapiLinkDir(): string {
  const wasiManifest = join(REPO, 'packages/core/npm', WASM_TARGET_NAME, 'package.json');
  const emnapiPkg = createRequire(wasiManifest).resolve('emnapi/package.json');
  const linkDir = join(dirname(emnapiPkg), 'lib', WASM_RUST_TARGET);
  if (!existsSync(join(linkDir, 'libemnapi-napi-rs-mt.a'))) {
    throw new Error(`flamme: emnapi archive not found in ${linkDir}`);
  }
  return linkDir;
}

const argv = process.argv.slice(2);
const stageDir = flagValue(argv, '--stage-dir');
if (stageDir !== undefined) {
  const sourceDir = resolve(stageDir);
  for (const target of NATIVE_TARGETS) {
    const staged = stagePlatformBinary(target.triplet, join(sourceDir, target.binaryName));
    process.stdout.write(`flamme: staged native module at ${staged}\n`);
  }
  const stagedWasi = stagePlatformBinary(WASM_TARGET_NAME, join(sourceDir, WASM_BINARY_NAME));
  process.stdout.write(`flamme: staged WASI module at ${stagedWasi}\n`);
  process.exit(0);
}

if (argv.includes('--stage')) {
  const target = flagValue(argv, '--target');
  const binary = flagValue(argv, '--binary');
  if (target === undefined || binary === undefined) {
    throw new Error('flamme: --stage requires --target <triplet> and --binary <path>');
  }
  const staged = stagePlatformBinary(target, binary);
  process.stdout.write(`flamme: staged native module at ${staged}\n`);
  process.exit(0);
}

const debug = argv.includes('--debug');
const profile = debug ? 'debug' : 'release';

if (argv.includes('--wasi')) {
  const tsc = join(REPO, 'node_modules', '.bin', process.platform === 'win32' ? 'tsc.cmd' : 'tsc');
  execFileSync(tsc, ['--build', join(REPO, 'packages/core/npm/wasm32-wasi/tsconfig.json')], {
    cwd: REPO,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  const emnapiLinkDir = resolveEmnapiLinkDir();
  execFileSync(
    'cargo',
    ['build', '-p', 'flamme-napi', '--target', WASM_RUST_TARGET, ...(debug ? [] : ['--release'])],
    {
      cwd: REPO,
      env: { ...process.env, EMNAPI_LINK_DIR: emnapiLinkDir },
      stdio: 'inherit',
    },
  );
  const built = join(REPO, 'target', WASM_RUST_TARGET, profile, 'flamme_napi.wasm');
  const staged = stagePlatformBinary(WASM_TARGET_NAME, built);
  process.stdout.write(`flamme: staged WASI module at ${staged}\n`);
  process.exit(0);
}

execFileSync('cargo', ['build', '-p', 'flamme-napi', ...(debug ? [] : ['--release'])], {
  cwd: REPO,
  stdio: 'inherit',
});

const candidates: Partial<Record<NodeJS.Platform, string>> = {
  linux: 'libflamme_napi.so',
  darwin: 'libflamme_napi.dylib',
  win32: 'flamme_napi.dll',
};
const name = candidates[process.platform];
if (name === undefined) {
  throw new Error(`flamme: unsupported platform ${process.platform}`);
}
const built = join(REPO, 'target', profile, name);
mkdirSync(dirname(LOCAL_TARGET), { recursive: true });
rmSync(LOCAL_TARGET, { force: true });
copyFileSync(built, LOCAL_TARGET);
process.stdout.write(`flamme: native module at ${LOCAL_TARGET}\n`);

const hostTarget = detectNativeTarget();
if (hostTarget !== undefined) {
  const staged = stagePlatformBinary(hostTarget.triplet, built);
  process.stdout.write(`flamme: staged platform module at ${staged}\n`);
}

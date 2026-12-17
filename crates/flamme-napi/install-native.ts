/**
 * Builds the napi module and installs it for local development and platform packaging.
 *
 *   pnpm build:native                                        # release build for the host
 *   pnpm build:native --debug                                # debug build for fast iteration
 *   node crates/flamme-napi/install-native.ts --stage --target <triplet> --binary <path>
 *
 * `cargo build` produces a cdylib; Node loads a cdylib whose extension is `.node`.
 * Local builds copy the artifact to both `packages/core/native/flamme.node` and
 * `packages/core/npm/<host-triplet>/flamme.<host-triplet>.node` (both gitignored).
 * `--stage` copies a prebuilt artifact from CI into its `packages/core/npm/<triplet>/`
 * directory without invoking cargo.
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { NATIVE_TARGETS, detectNativeTarget } from '../../packages/core/src/native.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '../..');
const LOCAL_TARGET = join(REPO, 'packages/core/native/flamme.node');

const SUPPORTED_TRIPLETS = new Set<string>(NATIVE_TARGETS.map((entry) => entry.triplet));

/** Reads the value following a `--flag` in `argv`. */
function flagValue(argv: readonly string[], flag: string): string | undefined {
  const index = argv.indexOf(flag);
  if (index === -1) {
    return undefined;
  }
  return argv[index + 1];
}

/** Copies a `.node` artifact into `packages/core/npm/<triplet>/flamme.<triplet>.node`. */
function stagePlatformBinary(triplet: string, binaryPath: string): string {
  if (!SUPPORTED_TRIPLETS.has(triplet)) {
    throw new Error(
      `flamme: unsupported target triplet "${triplet}". Supported: ${[...SUPPORTED_TRIPLETS].join(', ')}`,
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
  const destination = join(packageDir, `flamme.${triplet}.node`);
  rmSync(destination, { force: true });
  copyFileSync(source, destination);
  return destination;
}

const argv = process.argv.slice(2);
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

execFileSync(
  'cargo',
  ['build', '-p', 'flamme-napi', '-p', 'flamme-core', ...(debug ? [] : ['--release'])],
  {
    cwd: REPO,
    stdio: 'inherit',
  },
);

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

if (process.platform !== 'win32') {
  const command = join(REPO, 'packages/cli/native/flamme-static');
  mkdirSync(dirname(command), { recursive: true });
  rmSync(command, { force: true });
  copyFileSync(join(REPO, 'target', profile, 'flamme-static'), command);
}

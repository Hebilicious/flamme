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
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '../..');
const LOCAL_TARGET = join(REPO, 'packages/core/native/flamme.node');

const SUPPORTED_TRIPLETS = new Set([
  'linux-x64-gnu',
  'linux-arm64-gnu',
  'linux-x64-musl',
  'darwin-arm64',
  'darwin-x64',
  'win32-x64-msvc',
]);

/** Returns true on Linux hosts running musl libc. */
function isHostMusl(): boolean {
  if (process.platform !== 'linux') {
    return false;
  }
  try {
    const report = process.report?.getReport();
    if (typeof report === 'object' && report !== null) {
      const header: unknown = Reflect.get(report, 'header');
      if (typeof header === 'object' && header !== null) {
        const glibc: unknown = Reflect.get(header, 'glibcVersionRuntime');
        if (typeof glibc === 'string' && glibc.length > 0) {
          return false;
        }
      }
    }
  } catch {
    return readLddMusl();
  }
  return readLddMusl();
}

/** Reads `/usr/bin/ldd` to detect musl when diagnostic reports lack glibc metadata. */
function readLddMusl(): boolean {
  try {
    return readFileSync('/usr/bin/ldd', 'utf8').includes('musl');
  } catch {
    return true;
  }
}

/** Resolves the host platform triplet, or `undefined` on unsupported targets. */
function hostTriplet(): string | undefined {
  const { platform, arch } = process;
  if (platform === 'linux' && arch === 'x64') {
    return isHostMusl() ? 'linux-x64-musl' : 'linux-x64-gnu';
  }
  if (platform === 'linux' && arch === 'arm64' && !isHostMusl()) {
    return 'linux-arm64-gnu';
  }
  if (platform === 'darwin' && (arch === 'arm64' || arch === 'x64')) {
    return `darwin-${arch}`;
  }
  if (platform === 'win32' && arch === 'x64') {
    return 'win32-x64-msvc';
  }
  return undefined;
}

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

const triplet = hostTriplet();
if (triplet !== undefined) {
  const staged = stagePlatformBinary(triplet, built);
  process.stdout.write(`flamme: staged platform module at ${staged}\n`);
}

if (process.platform !== 'win32') {
  const command = join(REPO, 'packages/cli/native/flamme-static');
  mkdirSync(dirname(command), { recursive: true });
  rmSync(command, { force: true });
  copyFileSync(join(REPO, 'target', profile, 'flamme-static'), command);
}

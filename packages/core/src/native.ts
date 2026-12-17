/**
 * The native compiler binding (`crates/flamme-napi`).
 *
 * Two JSON-in/JSON-out entry points over one pipeline: `compile(requestJson)` takes
 * the discovered files with their text, and `compileProject(requestJson)` walks the
 * project itself. The module is loaded lazily and cached, so a package that never
 * compiles anything never touches the filesystem for it.
 *
 * Resolution order:
 * 1. `FLAMME_NATIVE_PATH` environment override (exclusive: never falls back when set).
 * 2. Platform optional package (`@flamme-graphql/core-<triplet>`).
 * 3. Local development build (`../native/flamme.node`).
 *
 * There is one compiler. A missing built module is a failed run with an `FLM2002`
 * diagnostic naming the platform package and the build command (`pnpm build:native`),
 * never a different compiler; nothing here throws on a missing file, so the caller
 * reports it.
 */

import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, URL } from 'node:url';

/** Where the local development build lives, relative to this package. */
export const NATIVE_MODULE_FILE = 'native/flamme.node';

/** Supported prebuilt native target triplets. */
export type NativeTriplet =
  | 'linux-x64-gnu'
  | 'linux-arm64-gnu'
  | 'linux-x64-musl'
  | 'darwin-arm64'
  | 'darwin-x64'
  | 'win32-x64-msvc';

/** Metadata describing one prebuilt platform optional package. */
export interface NativeTarget {
  /** The target triplet suffix (e.g. `linux-x64-gnu`). */
  readonly triplet: NativeTriplet;
  /** The npm optionalDependency package name (e.g. `@flamme-graphql/core-linux-x64-gnu`). */
  readonly packageName: `@flamme-graphql/core-${NativeTriplet}`;
  /** The `.node` binary filename inside the platform package. */
  readonly binaryName: `flamme.${NativeTriplet}.node`;
  /** Node `process.platform` value. */
  readonly platform: 'linux' | 'darwin' | 'win32';
  /** Node `process.arch` value. */
  readonly arch: 'x64' | 'arm64';
  /** Linux C library family, when applicable. */
  readonly libc?: 'glibc' | 'musl';
}

/** All prebuilt platform targets distributed as optional dependencies. */
export const NATIVE_TARGETS: readonly NativeTarget[] = [
  {
    triplet: 'linux-x64-gnu',
    packageName: '@flamme-graphql/core-linux-x64-gnu',
    binaryName: 'flamme.linux-x64-gnu.node',
    platform: 'linux',
    arch: 'x64',
    libc: 'glibc',
  },
  {
    triplet: 'linux-arm64-gnu',
    packageName: '@flamme-graphql/core-linux-arm64-gnu',
    binaryName: 'flamme.linux-arm64-gnu.node',
    platform: 'linux',
    arch: 'arm64',
    libc: 'glibc',
  },
  {
    triplet: 'linux-x64-musl',
    packageName: '@flamme-graphql/core-linux-x64-musl',
    binaryName: 'flamme.linux-x64-musl.node',
    platform: 'linux',
    arch: 'x64',
    libc: 'musl',
  },
  {
    triplet: 'darwin-arm64',
    packageName: '@flamme-graphql/core-darwin-arm64',
    binaryName: 'flamme.darwin-arm64.node',
    platform: 'darwin',
    arch: 'arm64',
  },
  {
    triplet: 'darwin-x64',
    packageName: '@flamme-graphql/core-darwin-x64',
    binaryName: 'flamme.darwin-x64.node',
    platform: 'darwin',
    arch: 'x64',
  },
  {
    triplet: 'win32-x64-msvc',
    packageName: '@flamme-graphql/core-win32-x64-msvc',
    binaryName: 'flamme.win32-x64-msvc.node',
    platform: 'win32',
    arch: 'x64',
  },
];

/** Injectable host probe for platform detection and resolution tests. */
export interface PlatformProbe {
  readonly platform?: string;
  readonly arch?: string;
  readonly musl?: boolean;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly localPath?: string;
  readonly getReport?: () => unknown;
  readonly readFile?: (path: string) => string;
  readonly requireModule?: (specifier: string) => unknown;
  readonly resolveModule?: (specifier: string) => string;
  readonly fileExists?: (path: string) => boolean;
}

/** The shape of the built module. */
export interface NativeModule {
  /** The crate version. */
  version(): string;
  /** Compiles one project from the files the caller discovered and read. */
  compile(requestJson: string): string;
  /** Compiles one project by walking `projectDir` itself. */
  compileProject(requestJson: string): string;
}

/** Why the native module could not be loaded. */
export interface NativeLoadFailure {
  /** The path or package specifier the loader tried. */
  readonly path: string;
  /** The thrown value's message. */
  readonly reason: string;
  /** The platform target expected for this host, when supported. */
  readonly target?: NativeTarget;
  /** True when `FLAMME_NATIVE_PATH` explicitly overrode resolution. */
  readonly fromOverride?: boolean;
  /** True when the host platform/architecture/libc has no prebuilt target. */
  readonly unsupportedPlatform?: string;
}

let loaded: NativeModule | undefined;
let failure: NativeLoadFailure | undefined;

/** Returns the local development `.node` path relative to this package. */
function localNativeModulePath(): string {
  return fileURLToPath(new URL(`../${NATIVE_MODULE_FILE}`, import.meta.url));
}

/** Reads `header.glibcVersionRuntime` from a Node diagnostic report object. */
function glibcVersionFromReport(report: unknown): string | undefined {
  if (typeof report !== 'object' || report === null) {
    return undefined;
  }
  const header: unknown = Reflect.get(report, 'header');
  if (typeof header !== 'object' || header === null) {
    return undefined;
  }
  const glibc: unknown = Reflect.get(header, 'glibcVersionRuntime');
  return typeof glibc === 'string' && glibc.length > 0 ? glibc : undefined;
}

/**
 * Returns `true` when the host is Linux running against musl libc rather than glibc.
 *
 * Uses Node's `process.report.getReport().header.glibcVersionRuntime`, falling back to
 * inspecting `/usr/bin/ldd` when the report does not expose a glibc version.
 */
export function isMusl(probe: PlatformProbe = {}): boolean {
  const platform = probe.platform ?? process.platform;
  if (platform !== 'linux') {
    return false;
  }
  if (probe.musl !== undefined) {
    return probe.musl;
  }
  const getReport =
    probe.getReport ??
    (() => {
      return process.report?.getReport();
    });
  try {
    const glibc = glibcVersionFromReport(getReport());
    if (glibc !== undefined) {
      return false;
    }
  } catch {
    return probeLddForMusl(probe.readFile);
  }
  return probeLddForMusl(probe.readFile);
}

/** Checks `/usr/bin/ldd` for a musl signature without spawning a child process. */
function probeLddForMusl(readFileFn?: (path: string) => string): boolean {
  const reader = readFileFn ?? ((filePath: string) => readFileSync(filePath, 'utf8'));
  try {
    return reader('/usr/bin/ldd').includes('musl');
  } catch {
    return true;
  }
}

/** Detects the prebuilt native target matching the current host, or `undefined` when unsupported. */
export function detectNativeTarget(probe: PlatformProbe = {}): NativeTarget | undefined {
  const platform = probe.platform ?? process.platform;
  const arch = probe.arch ?? process.arch;
  if (platform === 'linux') {
    const libc = isMusl(probe) ? 'musl' : 'glibc';
    return NATIVE_TARGETS.find(
      (target) => target.platform === 'linux' && target.arch === arch && target.libc === libc,
    );
  }
  return NATIVE_TARGETS.find((target) => target.platform === platform && target.arch === arch);
}

/** Formats the detected host tuple for unsupported-platform diagnostics. */
function describeHost(probe: PlatformProbe = {}): string {
  const platform = probe.platform ?? process.platform;
  const arch = probe.arch ?? process.arch;
  if (platform === 'linux') {
    return `${platform}-${arch}-${isMusl(probe) ? 'musl' : 'gnu'}`;
  }
  return `${platform}-${arch}`;
}

/** Formats an error thrown while requiring a native module. */
function errorDetail(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** True when a loaded value has the binding's shape. */
function isNativeModule(value: unknown): value is NativeModule {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate: { version?: unknown; compile?: unknown; compileProject?: unknown } = value;
  return (
    typeof candidate.version === 'function' &&
    typeof candidate.compile === 'function' &&
    typeof candidate.compileProject === 'function'
  );
}

/** Resolves the installed platform package binary path when present, or `undefined`. */
function resolvePlatformBinary(probe: PlatformProbe = {}): string | undefined {
  const target = detectNativeTarget(probe);
  if (target === undefined) {
    return undefined;
  }
  const resolveModule = probe.resolveModule ?? createRequire(import.meta.url).resolve;
  const fileExists = probe.fileExists ?? existsSync;
  try {
    const resolved = resolveModule(target.packageName);
    return fileExists(resolved) ? resolved : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The path the loader looks at: `FLAMME_NATIVE_PATH` when set, otherwise the local
 * development build when present, otherwise the installed platform package binary,
 * falling back to the local development path when neither exists yet.
 */
export function nativeModulePath(probe: PlatformProbe = {}): string {
  const env = probe.env ?? process.env;
  const override = env['FLAMME_NATIVE_PATH'];
  if (override !== undefined && override.length > 0) {
    return override;
  }
  const local = probe.localPath ?? localNativeModulePath();
  const fileExists = probe.fileExists ?? existsSync;
  if (fileExists(local)) {
    return local;
  }
  return resolvePlatformBinary(probe) ?? local;
}

/** Attempts to load one module candidate and verify its binding shape. */
function tryLoadCandidate(
  specifier: string,
  requireModule: (id: string) => unknown,
): { readonly module?: NativeModule; readonly reason?: string } {
  let value: unknown;
  try {
    value = requireModule(specifier);
  } catch (error) {
    return { reason: errorDetail(error) };
  }
  if (!isNativeModule(value)) {
    return { reason: 'the module does not export compile() and compileProject()' };
  }
  return { module: value };
}

/**
 * Resolves and loads the native binding without mutating the module-level cache.
 *
 * Resolution order: `FLAMME_NATIVE_PATH` -> `@flamme-graphql/core-<triplet>` -> local `../native/flamme.node`.
 */
export function resolveNativeModule(probe: PlatformProbe = {}): {
  readonly module?: NativeModule;
  readonly failure?: NativeLoadFailure;
} {
  const env = probe.env ?? process.env;
  const requireModule = probe.requireModule ?? createRequire(import.meta.url);
  const override = env['FLAMME_NATIVE_PATH'];
  if (override !== undefined && override.length > 0) {
    const attempt = tryLoadCandidate(override, requireModule);
    if (attempt.module !== undefined) {
      return { module: attempt.module };
    }
    return {
      failure: {
        path: override,
        reason: attempt.reason ?? 'not built',
        fromOverride: true,
      },
    };
  }

  const target = detectNativeTarget(probe);
  const attempts: string[] = [];

  if (target !== undefined) {
    const pkgAttempt = tryLoadCandidate(target.packageName, requireModule);
    if (pkgAttempt.module !== undefined) {
      return { module: pkgAttempt.module };
    }
    attempts.push(`${target.packageName}: ${pkgAttempt.reason ?? 'not installed'}`);
  }

  const local = probe.localPath ?? localNativeModulePath();
  const localAttempt = tryLoadCandidate(local, requireModule);
  if (localAttempt.module !== undefined) {
    return { module: localAttempt.module };
  }
  attempts.push(`${local}: ${localAttempt.reason ?? 'not built'}`);

  if (target === undefined) {
    return {
      failure: {
        path: local,
        reason: attempts.join('; '),
        unsupportedPlatform: describeHost(probe),
      },
    };
  }

  return {
    failure: {
      path: target.packageName,
      reason: attempts.join('; '),
      target,
    },
  };
}

/** Loads the native module once, returning `undefined` when it is not available. */
export function loadNativeModule(): NativeModule | undefined {
  if (loaded !== undefined || failure !== undefined) {
    return loaded;
  }
  const result = resolveNativeModule();
  loaded = result.module;
  failure = result.failure;
  return loaded;
}

/** The reason the last load failed, for the error message. */
export function nativeLoadFailure(): NativeLoadFailure | undefined {
  loadNativeModule();
  return failure;
}

/** True when a native binding is present on disk (does not load it). */
export function nativeModuleBuilt(probe?: PlatformProbe): boolean {
  if (probe === undefined && loaded !== undefined) {
    return true;
  }
  const active = probe ?? {};
  const env = active.env ?? process.env;
  const fileExists = active.fileExists ?? existsSync;
  const override = env['FLAMME_NATIVE_PATH'];
  if (override !== undefined && override.length > 0) {
    return fileExists(override);
  }
  const local = active.localPath ?? localNativeModulePath();
  return resolvePlatformBinary(active) !== undefined || fileExists(local);
}

/** Formats an actionable diagnostic for a specific native load failure. */
export function formatMissingCompilerMessage(info: NativeLoadFailure | undefined): string {
  const detail = info?.reason ?? 'not built';
  if (info?.fromOverride === true) {
    return (
      `flamme: the Rust compiler is not available at FLAMME_NATIVE_PATH (${info.path}: ${detail}). ` +
      'Run `pnpm build:native` (or `moon run core:native`) to build it.'
    );
  }
  if (info?.unsupportedPlatform !== undefined) {
    const supported = NATIVE_TARGETS.map((entry) => entry.triplet).join(', ');
    return (
      `flamme: the Rust compiler is not available for unsupported platform "${info.unsupportedPlatform}" (${detail}). ` +
      `Prebuilt binaries target: ${supported}. ` +
      'Build from source with `pnpm build:native` (or `moon run core:native`) or set `FLAMME_NATIVE_PATH`.'
    );
  }
  if (info?.target !== undefined) {
    return (
      `flamme: the Rust compiler is not available (${detail}). ` +
      `Ensure optional dependency "${info.target.packageName}" is installed (avoid \`--no-optional\`), ` +
      'or run `pnpm build:native` (or `moon run core:native`) in a source checkout.'
    );
  }
  return (
    `flamme: the Rust compiler is not available (${detail}). ` +
    'Run `pnpm build:native` (or `moon run core:native`) to build it.'
  );
}

/**
 * The message explaining that the compiler cannot run.
 *
 * There is no fallback: the Rust compiler is the compiler, so a missing binding is a
 * failed run, not a different one.
 */
export function missingCompilerMessage(): string {
  return formatMissingCompilerMessage(nativeLoadFailure());
}

/** Test seam: forget the cached load so a rebuilt module can be picked up. */
export function resetNativeModule(): void {
  loaded = undefined;
  failure = undefined;
}

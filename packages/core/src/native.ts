import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';

export const NATIVE_MODULE_FILE = 'native/flamme.node';
export const WASM_PACKAGE_NAME = '@flamme-graphql/core-wasm32-wasi';
export const WASM_BINARY_NAME = 'flamme.wasm32-wasi.wasm';

export type NativeTriplet =
  | 'linux-x64-gnu'
  | 'linux-arm64-gnu'
  | 'linux-x64-musl'
  | 'linux-arm64-musl'
  | 'darwin-arm64'
  | 'darwin-x64'
  | 'win32-x64-msvc';

export interface NativeTarget {
  readonly triplet: NativeTriplet;
  readonly packageName: `@flamme-graphql/core-${NativeTriplet}`;
  readonly binaryName: `flamme.${NativeTriplet}.node`;
  readonly platform: 'linux' | 'darwin' | 'win32';
  readonly arch: 'x64' | 'arm64';
  readonly libc?: 'glibc' | 'musl';
}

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
    triplet: 'linux-arm64-musl',
    packageName: '@flamme-graphql/core-linux-arm64-musl',
    binaryName: 'flamme.linux-arm64-musl.node',
    platform: 'linux',
    arch: 'arm64',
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

export interface PlatformProbe {
  readonly platform?: string;
  readonly arch?: string;
  readonly musl?: boolean;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly localPath?: string;
  readonly exists?: (path: string) => boolean;
  readonly resolveModule?: (specifier: string) => string;
  readonly getReport?: () => unknown;
  readonly readFile?: (path: string) => string;
  readonly requireModule?: (specifier: string) => unknown;
}

/** The shape of the built module. */
export interface NativeModule {
  /** The crate version. */
  version(): string;
  /** Compiles one project from the files the caller discovered and read. */
  compile(requestJson: string): string;
  /** Compiles one project by walking `projectDir` itself. */
  compileProject(requestJson: string): string;
  /** Analyzes schema-coordinate usage and optional same-client Query root overlaps. */
  analyzeUsage?(requestJson: string): string;
  /** Analyzes schema-to-schema impact against source documents and deployed manifests. */
  analyzeImpact?(requestJson: string): string;
  /** Computes static list-cardinality bounds for one GraphQL document. */
  analyzeCardinality?(requestJson: string): string;
  /** Compares current operations against base-revision operations and detects cardinality regressions. */
  analyzeDiff?(requestJson: string): string;
  /** Generates a deterministic JSON test fixture from the compiled IR of one operation or fragment. */
  generateFixture?(requestJson: string): string;
  /** Creates an in-process GraphQL Language Server session and returns its numeric handle. */
  lspCreateSession?(presetJson: string): number;
  /** Processes one JSON-RPC message on an LSP session and returns `{ messages, exitCode }` JSON. */
  lspHandleMessage?(sessionId: number, messageJson: string): string;
  /** Closes and drops an in-process LSP session. */
  lspCloseSession?(sessionId: number): void;
  /** Opens a persistent TypeScript 7.1 content-mapper project session and returns its handle. */
  contentMapperOpenProject?(requestJson: string): number;
  /** Transforms one `.gql` / `.graphql` file inside an open content-mapper project session. */
  contentMapperTransform?(projectId: number, requestJson: string): string;
  /** Closes and drops an open content-mapper project session. */
  contentMapperCloseProject?(projectId: number): void;
}

/** Why the native module could not be loaded. */
export interface NativeLoadFailure {
  /** The path or package specifier the loader tried. */
  readonly path: string;
  /** The thrown value's message. */
  readonly reason: string;
  readonly target?: NativeTarget;
  /** True when `FLAMME_NATIVE_PATH` explicitly overrode resolution. */
  readonly fromOverride?: boolean;
  readonly unsupportedPlatform?: string;
}

let loaded: NativeModule | undefined;
let failure: NativeLoadFailure | undefined;

function localNativeModulePath(): string {
  return fileURLToPath(new URL(`../${NATIVE_MODULE_FILE}`, import.meta.url));
}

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

/** Detects musl on Linux via `/usr/bin/ldd` first, falling back to `process.report.getReport().header.glibcVersionRuntime`. */
export function isMusl(probe: PlatformProbe = {}): boolean {
  const platform = probe.platform ?? process.platform;
  if (platform !== 'linux') {
    return false;
  }
  if (probe.musl !== undefined) {
    return probe.musl;
  }
  let ldd: string | undefined;
  let lddRead = false;
  const readLdd = (): string | undefined => {
    if (!lddRead) {
      lddRead = true;
      const reader = probe.readFile ?? ((filePath: string) => readFileSync(filePath, 'utf8'));
      try {
        ldd = reader('/usr/bin/ldd');
      } catch {
        ldd = undefined;
      }
    }
    return ldd;
  };
  if (probe.getReport === undefined) {
    const content = readLdd();
    if (content !== undefined) {
      if (content.includes('musl')) {
        return true;
      }
      if (content.includes('GNU') || content.includes('GLIBC')) {
        return false;
      }
    }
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
  } catch {}
  const fallback = readLdd();
  return fallback === undefined ? true : fallback.includes('musl');
}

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

function describeHost(probe: PlatformProbe = {}): string {
  const platform = probe.platform ?? process.platform;
  const arch = probe.arch ?? process.arch;
  if (platform === 'linux') {
    return `${platform}-${arch}-${isMusl(probe) ? 'musl' : 'gnu'}`;
  }
  return `${platform}-${arch}`;
}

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

/**
 * Resolves the compiler binary path without mutating the module-level cache:
 * `FLAMME_NATIVE_PATH` when set, otherwise the local development build when present,
 * otherwise the installed platform package binary, otherwise the installed WASM fallback
 * entry when its `.wasm` binary is present, falling back to the local development path.
 */
export function resolveNativeModulePath(probe: PlatformProbe = {}): string {
  const env = probe.env ?? process.env;
  const override = env['FLAMME_NATIVE_PATH'];
  if (override !== undefined && override.length > 0) {
    return override;
  }
  const hasFile = probe.exists ?? existsSync;
  const local = probe.localPath ?? localNativeModulePath();
  if (hasFile(local)) {
    return local;
  }
  const resolveModule = probe.resolveModule ?? createRequire(import.meta.url).resolve;
  const target = detectNativeTarget(probe);
  if (target !== undefined) {
    try {
      const resolved = resolveModule(target.packageName);
      if (hasFile(resolved)) {
        return resolved;
      }
    } catch {}
  }
  try {
    const wasmEntry = resolveModule(WASM_PACKAGE_NAME);
    const wasmPkgJson = resolveModule(`${WASM_PACKAGE_NAME}/package.json`);
    const wasmBinary = join(dirname(wasmPkgJson), WASM_BINARY_NAME);
    if (hasFile(wasmEntry) && hasFile(wasmBinary)) {
      return wasmEntry;
    }
  } catch {}
  return local;
}

/**
 * The path the loader looks at: `FLAMME_NATIVE_PATH` when set, otherwise the local
 * development build when present, otherwise the installed platform package binary,
 * otherwise the installed WASM fallback entry when its `.wasm` binary is present,
 * falling back to the local development path when none exist yet.
 */
export function nativeModulePath(): string {
  return resolveNativeModulePath();
}

function tryLoadCandidate(
  specifier: string,
  requireModule: (id: string) => unknown,
): { readonly module?: NativeModule; readonly reason?: string } {
  let value: unknown;
  try {
    value = requireModule(specifier);
  } catch (error) {
    return { reason: error instanceof Error ? error.message : String(error) };
  }
  if (!isNativeModule(value)) {
    return { reason: 'the module does not export compile() and compileProject()' };
  }
  return { module: value };
}

/**
 * Resolves and loads the compiler binding without mutating the module-level cache.
 *
 * Resolution order: `FLAMME_NATIVE_PATH` -> `@flamme-graphql/core-<triplet>` -> local
 * `../native/flamme.node` -> `@flamme-graphql/core-wasm32-wasi`.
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

  const wasmAttempt = tryLoadCandidate(WASM_PACKAGE_NAME, requireModule);
  if (wasmAttempt.module !== undefined) {
    return { module: wasmAttempt.module };
  }
  attempts.push(`${WASM_PACKAGE_NAME}: ${wasmAttempt.reason ?? 'not installed'}`);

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
export function nativeModuleBuilt(): boolean {
  return loaded !== undefined || existsSync(nativeModulePath());
}

export function formatMissingCompilerMessage(info: NativeLoadFailure | undefined): string {
  const detail = info?.reason ?? 'not built';
  if (info?.fromOverride === true) {
    return (
      `flamme: the Rust compiler is not available at FLAMME_NATIVE_PATH (${info.path}: ${detail}). ` +
      'Run `node crates/flamme-napi/install-native.ts` to build it.'
    );
  }
  if (info?.unsupportedPlatform !== undefined) {
    const supported = NATIVE_TARGETS.map((entry) => entry.triplet).join(', ');
    return (
      `flamme: the Rust compiler is not available for unsupported platform "${info.unsupportedPlatform}" (${detail}). ` +
      `Prebuilt native binaries target: ${supported}; WASM fallback: ${WASM_PACKAGE_NAME}. ` +
      'Install the WASM fallback, build from source with `node crates/flamme-napi/install-native.ts`, or set `FLAMME_NATIVE_PATH`.'
    );
  }
  if (info?.target !== undefined) {
    return (
      `flamme: the Rust compiler is not available (${detail}). ` +
      `Ensure optional dependency "${info.target.packageName}" or "${WASM_PACKAGE_NAME}" is installed (avoid \`--no-optional\`), ` +
      'or run `node crates/flamme-napi/install-native.ts` in a source checkout.'
    );
  }
  return (
    `flamme: the Rust compiler is not available (${detail}). ` +
    'Run `node crates/flamme-napi/install-native.ts` to build it.'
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

/**
 * The native compiler binding (`crates/flamme-napi`).
 *
 * Two JSON-in/JSON-out entry points over one pipeline: `compile(requestJson)` takes
 * the discovered files with their text, and `compileProject(requestJson)` walks the
 * project itself. The module is loaded lazily and cached, so a package that never
 * compiles anything never touches the filesystem for it. When the built module is
 * missing the loader returns `undefined` and the caller falls back to the TypeScript
 * compiler with a message that names the build command (`pnpm build:native`);
 * `@flamme/core` must keep working without the native module, so nothing here throws
 * on a missing file.
 */

import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Which compiler backend a run uses. */
export type CompilerBackend = 'rust' | 'ts';

/** The env override for the backend: `FLAMME_COMPILER=ts|rust`. */
export const COMPILER_ENV = 'FLAMME_COMPILER';

/** Where the built module lives, relative to this package. */
export const NATIVE_MODULE_FILE = 'native/flamme.node';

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
  /** The path the loader tried. */
  readonly path: string;
  /** The thrown value's message. */
  readonly reason: string;
}

let loaded: NativeModule | undefined;
let failure: NativeLoadFailure | undefined;
let reported = false;

/** The path the loader looks at, or the `FLAMME_NATIVE_PATH` override. */
export function nativeModulePath(): string {
  const override = process.env['FLAMME_NATIVE_PATH'];
  if (override !== undefined && override.length > 0) {
    return override;
  }
  return fileURLToPath(new URL(`../${NATIVE_MODULE_FILE}`, import.meta.url));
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

/** Loads the native module once, returning `undefined` when it is not built. */
export function loadNativeModule(): NativeModule | undefined {
  if (loaded !== undefined || failure !== undefined) {
    return loaded;
  }
  const path = nativeModulePath();
  let value: unknown;
  try {
    const require = createRequire(import.meta.url);
    value = require(path);
  } catch (error) {
    failure = { path, reason: error instanceof Error ? error.message : String(error) };
    return undefined;
  }
  if (!isNativeModule(value)) {
    failure = { path, reason: 'the module does not export compile() and compileProject()' };
    return undefined;
  }
  loaded = value;
  return loaded;
}

/** The reason the last load failed, for the fallback message. */
export function nativeLoadFailure(): NativeLoadFailure | undefined {
  loadNativeModule();
  return failure;
}

/** True when the built module is present (does not load it). */
export function nativeModuleBuilt(): boolean {
  return loaded !== undefined || existsSync(nativeModulePath());
}

/**
 * The backend a run uses: the requested one when it is available, `ts` otherwise.
 *
 * `requested` comes from the resolved config (`compiler`), which already applies
 * the `FLAMME_COMPILER` override. A `rust` request with no built module falls back
 * to `ts`; the message is printed once per process by {@link reportFallback}.
 */
export function effectiveBackend(requested: CompilerBackend): CompilerBackend {
  if (requested === 'ts') {
    return 'ts';
  }
  return loadNativeModule() === undefined ? 'ts' : 'rust';
}

/** The one-line message explaining a fallback, or `undefined` when there is none. */
export function fallbackMessage(requested: CompilerBackend): string | undefined {
  if (requested !== 'rust' || loadNativeModule() !== undefined) {
    return undefined;
  }
  const detail = failure === undefined ? 'not built' : failure.reason;
  return `flamme: the Rust compiler is not available (${detail}); using the TypeScript compiler. Run \`pnpm build:native\` to build it, or set ${COMPILER_ENV}=ts to silence this.`;
}

/** Prints the fallback message once per process. */
export function reportFallback(
  requested: CompilerBackend,
  log: (message: string) => void = console.warn,
): void {
  if (reported) {
    return;
  }
  const message = fallbackMessage(requested);
  if (message === undefined) {
    return;
  }
  reported = true;
  log(message);
}

/** Test seam: forget the cached load so a rebuilt module can be picked up. */
export function resetNativeModule(): void {
  loaded = undefined;
  failure = undefined;
  reported = false;
}

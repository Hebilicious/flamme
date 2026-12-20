/**
 * Smoke-tests staged native compiler binaries in CI.
 *
 * Usage: `node scripts/smoke-native.ts --binary <path>`
 */
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

function flagValue(argv: readonly string[], flag: string): string | undefined {
  const index = argv.indexOf(flag);
  if (index === -1) {
    return undefined;
  }
  return argv[index + 1];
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

const binary = flagValue(process.argv.slice(2), '--binary');
if (binary === undefined) {
  throw new Error('smoke-native: pass --binary <path>');
}
smokeHostBinary(binary);

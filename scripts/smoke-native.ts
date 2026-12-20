/**
 * Smoke-tests or inspects staged native compiler binaries in CI.
 *
 * Usage:
 * - `node scripts/smoke-native.ts --binary <path>` — loads a host `.node` addon and checks exports.
 * - `node scripts/smoke-native.ts --verify-binary <path> --triplet <triplet>` — validates binary
 *   format, architecture, and musl linkage for cross-compiled targets.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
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

function verifyElfBinary(binaryPath: string, triplet: string): void {
  const header = readFileSync(binaryPath).subarray(0, 20);
  if (
    header.length < 20 ||
    header[0] !== 0x7f ||
    header[1] !== 0x45 ||
    header[2] !== 0x4c ||
    header[3] !== 0x46
  ) {
    throw new Error(`${binaryPath} is not a valid ELF binary`);
  }
  const elfClass = header[4];
  const elfType = header.readUInt16LE(16);
  const elfMachine = header.readUInt16LE(18);
  const expectedMachine = triplet.includes('arm64') ? 183 : 62;
  if (elfClass !== 2 || elfType !== 3 || elfMachine !== expectedMachine) {
    throw new Error(
      `${binaryPath} ELF header mismatch for ${triplet}: class=${String(elfClass)} type=${String(elfType)} machine=${String(elfMachine)}`,
    );
  }
  if (triplet.endsWith('-musl')) {
    const dynamic = execFileSync('readelf', ['-d', binaryPath], { encoding: 'utf8' });
    if (dynamic.includes('libc.so.6')) {
      throw new Error(`${binaryPath} unexpectedly links glibc (libc.so.6) for ${triplet}`);
    }
    if (!dynamic.includes('libc.musl') && !dynamic.includes('ld-musl')) {
      throw new Error(`${binaryPath} is missing expected musl dynamic dependency for ${triplet}`);
    }
  }
}

function verifyMachOBinary(binaryPath: string, triplet: string): void {
  const header = readFileSync(binaryPath).subarray(0, 8);
  if (header.length < 8) {
    throw new Error(`${binaryPath} is truncated`);
  }
  const magic = header.readUInt32LE(0);
  if (magic !== 0xfeedfacf) {
    throw new Error(`${binaryPath} is not a 64-bit Mach-O binary (magic=0x${magic.toString(16)})`);
  }
  const cpuType = header.readUInt32LE(4);
  const expectedCpu = triplet.includes('arm64') ? 0x0100000c : 0x01000007;
  if (cpuType !== expectedCpu) {
    throw new Error(
      `${binaryPath} Mach-O CPU mismatch for ${triplet}: cpuType=0x${cpuType.toString(16)}`,
    );
  }
}

function verifyCrossBinary(binaryPath: string, triplet: string): void {
  const fullPath = resolve(binaryPath);
  const info = statSync(fullPath);
  if (!info.isFile() || info.size === 0) {
    throw new Error(`Staged binary at ${fullPath} is missing or empty`);
  }
  if (triplet.startsWith('linux-')) {
    verifyElfBinary(fullPath, triplet);
  } else if (triplet.startsWith('darwin-')) {
    verifyMachOBinary(fullPath, triplet);
  }
  console.log(`flamme-napi verified (${triplet}): ${String(info.size)} bytes`);
}

const argv = process.argv.slice(2);
const binary = flagValue(argv, '--binary');
if (binary !== undefined) {
  smokeHostBinary(binary);
  process.exit(0);
}

const verifyBinary = flagValue(argv, '--verify-binary');
const triplet = flagValue(argv, '--triplet');
if (verifyBinary !== undefined && triplet !== undefined) {
  verifyCrossBinary(verifyBinary, triplet);
  process.exit(0);
}

throw new Error('smoke-native: pass --binary <path> or --verify-binary <path> --triplet <triplet>');

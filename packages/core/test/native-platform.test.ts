import { describe, expect, it } from 'vitest';

import {
  NATIVE_TARGETS,
  WASM_BINARY_NAME,
  WASM_PACKAGE_NAME,
  detectNativeTarget,
  formatMissingCompilerMessage,
  isMusl,
  resolveNativeModule,
  resolveNativeModulePath,
  type NativeModule,
} from '../src/native.js';

const FAKE_MODULE: NativeModule = {
  version: () => '0.0.0-test',
  compile: () => '{}',
  compileProject: () => '{}',
};

const FAKE_WASM_MODULE: NativeModule = {
  version: () => '0.0.0-wasm-test',
  compile: () => '{"wasm":true}',
  compileProject: () => '{"wasm":true}',
};

describe('isMusl', () => {
  it('returns false on non-Linux platforms', () => {
    expect(isMusl({ platform: 'darwin' })).toBe(false);
    expect(isMusl({ platform: 'win32' })).toBe(false);
  });

  it('returns false on Linux when process.report reports glibcVersionRuntime', () => {
    expect(
      isMusl({
        platform: 'linux',
        getReport: () => ({ header: { glibcVersionRuntime: '2.39' } }),
      }),
    ).toBe(false);
  });

  it('inspects /usr/bin/ldd when glibcVersionRuntime is absent or report throws', () => {
    expect(
      isMusl({
        platform: 'linux',
        getReport: () => ({ header: {} }),
        readFile: () => '#!/bin/sh\nexec /lib/ld-musl-x86_64.so.1',
      }),
    ).toBe(true);
    expect(
      isMusl({
        platform: 'linux',
        getReport: () => null,
        readFile: () => 'GNU libc ldd',
      }),
    ).toBe(false);
    expect(
      isMusl({
        platform: 'linux',
        getReport: () => {
          throw new Error('report disabled');
        },
        readFile: () => {
          throw new Error('ENOENT');
        },
      }),
    ).toBe(true);
  });
});

describe('detectNativeTarget', () => {
  it.each([
    { platform: 'linux', arch: 'x64', musl: false, triplet: 'linux-x64-gnu' },
    { platform: 'linux', arch: 'arm64', musl: false, triplet: 'linux-arm64-gnu' },
    { platform: 'linux', arch: 'x64', musl: true, triplet: 'linux-x64-musl' },
    { platform: 'linux', arch: 'arm64', musl: true, triplet: 'linux-arm64-musl' },
    { platform: 'darwin', arch: 'arm64', musl: false, triplet: 'darwin-arm64' },
    { platform: 'darwin', arch: 'x64', musl: false, triplet: 'darwin-x64' },
    { platform: 'win32', arch: 'x64', musl: false, triplet: 'win32-x64-msvc' },
  ] as const)(
    'maps $platform/$arch (musl=$musl) to @flamme-graphql/core-$triplet',
    ({ platform, arch, musl, triplet }) => {
      const target = detectNativeTarget({ platform, arch, musl });
      expect(target).toMatchObject({
        triplet,
        packageName: `@flamme-graphql/core-${triplet}`,
        binaryName: `flamme.${triplet}.node`,
      });
    },
  );

  it('returns undefined for unsupported platform/arch/libc combinations', () => {
    expect(NATIVE_TARGETS).toHaveLength(7);
    expect(detectNativeTarget({ platform: 'freebsd', arch: 'x64' })).toBeUndefined();
    expect(detectNativeTarget({ platform: 'linux', arch: 'riscv64', musl: true })).toBeUndefined();
    expect(detectNativeTarget({ platform: 'win32', arch: 'arm64' })).toBeUndefined();
    expect(detectNativeTarget({ platform: 'darwin', arch: 'ia32' })).toBeUndefined();
  });
});

describe('resolveNativeModule precedence and diagnostics', () => {
  it('prefers FLAMME_NATIVE_PATH and never falls back when it fails', () => {
    const tried: string[] = [];
    const ok = resolveNativeModule({
      platform: 'linux',
      arch: 'x64',
      musl: false,
      env: { FLAMME_NATIVE_PATH: '/custom/flamme.node' },
      requireModule: (specifier) => {
        tried.push(specifier);
        return FAKE_MODULE;
      },
    });
    expect(ok.module).toBe(FAKE_MODULE);
    expect(tried).toEqual(['/custom/flamme.node']);

    const failedTried: string[] = [];
    const failed = resolveNativeModule({
      platform: 'linux',
      arch: 'x64',
      musl: false,
      env: { FLAMME_NATIVE_PATH: '/missing/flamme.node' },
      requireModule: (specifier) => {
        failedTried.push(specifier);
        throw new Error('ENOENT');
      },
    });
    expect(failed.module).toBeUndefined();
    expect(failedTried).toEqual(['/missing/flamme.node']);
    expect(failed.failure?.fromOverride).toBe(true);
    const message = formatMissingCompilerMessage(failed.failure);
    expect(message).toContain('FLAMME_NATIVE_PATH');
    expect(message).toContain('/missing/flamme.node');
    expect(message).toContain('node crates/flamme-napi/install-native.ts');
  });

  it('prefers the platform optional package over the local dev build', () => {
    const tried: string[] = [];
    const result = resolveNativeModule({
      platform: 'darwin',
      arch: 'arm64',
      env: {},
      localPath: '/repo/packages/core/native/flamme.node',
      requireModule: (specifier) => {
        tried.push(specifier);
        if (specifier === '@flamme-graphql/core-darwin-arm64') {
          return FAKE_MODULE;
        }
        throw new Error('should not reach local fallback');
      },
    });
    expect(result.module).toBe(FAKE_MODULE);
    expect(tried).toEqual(['@flamme-graphql/core-darwin-arm64']);
  });

  it('falls back to the local dev build when the platform package is unavailable', () => {
    const tried: string[] = [];
    const result = resolveNativeModule({
      platform: 'linux',
      arch: 'x64',
      musl: true,
      env: {},
      localPath: '/repo/packages/core/native/flamme.node',
      requireModule: (specifier) => {
        tried.push(specifier);
        if (specifier === '/repo/packages/core/native/flamme.node') {
          return FAKE_MODULE;
        }
        throw new Error('MODULE_NOT_FOUND');
      },
    });
    expect(result.module).toBe(FAKE_MODULE);
    expect(tried).toEqual([
      '@flamme-graphql/core-linux-x64-musl',
      '/repo/packages/core/native/flamme.node',
    ]);
  });

  it('falls back to the WASM binding when native candidates fail on a supported platform', () => {
    const tried: string[] = [];
    const result = resolveNativeModule({
      platform: 'linux',
      arch: 'x64',
      musl: false,
      env: {},
      localPath: '/repo/packages/core/native/flamme.node',
      requireModule: (specifier) => {
        tried.push(specifier);
        if (specifier === WASM_PACKAGE_NAME) {
          return FAKE_WASM_MODULE;
        }
        throw new Error('MODULE_NOT_FOUND');
      },
    });
    expect(result.module).toBe(FAKE_WASM_MODULE);
    expect(tried).toEqual([
      '@flamme-graphql/core-linux-x64-gnu',
      '/repo/packages/core/native/flamme.node',
      WASM_PACKAGE_NAME,
    ]);
  });

  it('falls back to the WASM binding on unsupported platforms such as WebContainers or FreeBSD', () => {
    const tried: string[] = [];
    const result = resolveNativeModule({
      platform: 'freebsd',
      arch: 'x64',
      env: {},
      localPath: '/repo/packages/core/native/flamme.node',
      requireModule: (specifier) => {
        tried.push(specifier);
        if (specifier === WASM_PACKAGE_NAME) {
          return FAKE_WASM_MODULE;
        }
        throw new Error('MODULE_NOT_FOUND');
      },
    });
    expect(result.module).toBe(FAKE_WASM_MODULE);
    expect(tried).toEqual(['/repo/packages/core/native/flamme.node', WASM_PACKAGE_NAME]);
  });

  it('reports actionable diagnostics when native packages, local build, and WASM fallback all fail', () => {
    const result = resolveNativeModule({
      platform: 'win32',
      arch: 'x64',
      env: {},
      localPath: 'C:\\repo\\packages\\core\\native\\flamme.node',
      requireModule: (specifier) => {
        if (specifier === '@flamme-graphql/core-win32-x64-msvc') {
          return { version: () => 'bad-shape' };
        }
        throw new Error('Cannot find module');
      },
    });
    expect(result.module).toBeUndefined();
    expect(result.failure?.target?.packageName).toBe('@flamme-graphql/core-win32-x64-msvc');
    expect(result.failure?.reason).toContain(WASM_PACKAGE_NAME);
    const message = formatMissingCompilerMessage(result.failure);
    expect(message).toContain('@flamme-graphql/core-win32-x64-msvc');
    expect(message).toContain(WASM_PACKAGE_NAME);
    expect(message).toContain('--no-optional');
    expect(message).toContain('node crates/flamme-napi/install-native.ts');
  });

  it('reports unsupported platforms with the full list of supported targets', () => {
    const linuxMuslRiscv = resolveNativeModule({
      platform: 'linux',
      arch: 'riscv64',
      musl: true,
      env: {},
      localPath: '/repo/packages/core/native/flamme.node',
      requireModule: () => {
        throw new Error('ENOENT');
      },
    });
    expect(linuxMuslRiscv.failure?.unsupportedPlatform).toBe('linux-riscv64-musl');
    const muslMessage = formatMissingCompilerMessage(linuxMuslRiscv.failure);
    expect(muslMessage).toContain('unsupported platform "linux-riscv64-musl"');
    expect(muslMessage).toContain('linux-x64-gnu');
    expect(muslMessage).toContain('linux-arm64-musl');
    expect(muslMessage).toContain('win32-x64-msvc');
    expect(muslMessage).toContain('FLAMME_NATIVE_PATH');

    const bsd = resolveNativeModule({
      platform: 'freebsd',
      arch: 'x64',
      env: {},
      localPath: '/repo/packages/core/native/flamme.node',
      requireModule: () => {
        throw 'non-error failure';
      },
    });
    expect(bsd.failure?.unsupportedPlatform).toBe('freebsd-x64');
    expect(formatMissingCompilerMessage(bsd.failure)).toContain('freebsd-x64');
    expect(formatMissingCompilerMessage(undefined)).toContain('not built');
  });
});

describe('resolveNativeModulePath resolution', () => {
  it('prefers override, then local build, then platform binary, then staged WASM fallback', () => {
    const local = '/repo/packages/core/native/flamme.node';
    const platformBinary =
      '/node_modules/@flamme-graphql/core-linux-x64-gnu/flamme.linux-x64-gnu.node';
    const wasmPkgJson = '/node_modules/@flamme-graphql/core-wasm32-wasi/package.json';
    const wasmEntry = '/node_modules/@flamme-graphql/core-wasm32-wasi/dist/index.js';
    const wasmBinary = `/node_modules/@flamme-graphql/core-wasm32-wasi/${WASM_BINARY_NAME}`;

    expect(
      resolveNativeModulePath({
        env: { FLAMME_NATIVE_PATH: '/custom/flamme.node' },
        localPath: local,
        exists: () => false,
      }),
    ).toBe('/custom/flamme.node');

    expect(
      resolveNativeModulePath({
        env: {},
        localPath: local,
        exists: (path) => path === local,
      }),
    ).toBe(local);

    expect(
      resolveNativeModulePath({
        platform: 'linux',
        arch: 'x64',
        musl: false,
        env: {},
        localPath: local,
        exists: (path) => path === platformBinary,
        resolveModule: (specifier) => {
          if (specifier === '@flamme-graphql/core-linux-x64-gnu') {
            return platformBinary;
          }
          throw new Error('MODULE_NOT_FOUND');
        },
      }),
    ).toBe(platformBinary);

    expect(
      resolveNativeModulePath({
        platform: 'freebsd',
        arch: 'x64',
        env: {},
        localPath: local,
        exists: (path) => path === wasmEntry || path === wasmBinary,
        resolveModule: (specifier) => {
          if (specifier === WASM_PACKAGE_NAME) {
            return wasmEntry;
          }
          if (specifier === `${WASM_PACKAGE_NAME}/package.json`) {
            return wasmPkgJson;
          }
          throw new Error('MODULE_NOT_FOUND');
        },
      }),
    ).toBe(wasmEntry);

    expect(
      resolveNativeModulePath({
        platform: 'linux',
        arch: 'x64',
        musl: false,
        env: {},
        localPath: local,
        exists: (path) => path === wasmEntry,
        resolveModule: (specifier) => {
          if (specifier === WASM_PACKAGE_NAME) {
            return wasmEntry;
          }
          if (specifier === `${WASM_PACKAGE_NAME}/package.json`) {
            return wasmPkgJson;
          }
          throw new Error('MODULE_NOT_FOUND');
        },
      }),
    ).toBe(local);

    expect(
      resolveNativeModulePath({
        platform: 'freebsd',
        arch: 'x64',
        env: {},
        localPath: local,
        exists: () => false,
        resolveModule: () => {
          throw new Error('MODULE_NOT_FOUND');
        },
      }),
    ).toBe(local);
  });
});

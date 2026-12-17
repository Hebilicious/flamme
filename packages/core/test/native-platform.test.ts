/**
 * Cross-platform native binding detection, resolution precedence, and actionable diagnostics.
 */

import { describe, expect, it } from 'vitest';

import {
  NATIVE_TARGETS,
  detectNativeTarget,
  formatMissingCompilerMessage,
  isMusl,
  nativeModuleBuilt,
  nativeModulePath,
  resolveNativeModule,
  type NativeModule,
} from '../src/native.js';

const FAKE_MODULE: NativeModule = {
  version: () => '0.0.0-test',
  compile: () => '{}',
  compileProject: () => '{}',
};

describe('isMusl', () => {
  it('returns false on non-Linux platforms', () => {
    expect(isMusl({ platform: 'darwin' })).toBe(false);
    expect(isMusl({ platform: 'win32' })).toBe(false);
  });

  it('honours an explicit musl probe override', () => {
    expect(isMusl({ platform: 'linux', musl: true })).toBe(true);
    expect(isMusl({ platform: 'linux', musl: false })).toBe(false);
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
    expect(detectNativeTarget({ platform: 'freebsd', arch: 'x64' })).toBeUndefined();
    expect(detectNativeTarget({ platform: 'linux', arch: 'arm64', musl: true })).toBeUndefined();
    expect(detectNativeTarget({ platform: 'win32', arch: 'arm64' })).toBeUndefined();
    expect(detectNativeTarget({ platform: 'darwin', arch: 'ia32' })).toBeUndefined();
  });

  it('declares all six target packages uniquely', () => {
    expect(NATIVE_TARGETS).toHaveLength(6);
    expect(new Set(NATIVE_TARGETS.map((entry) => entry.packageName)).size).toBe(6);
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
    expect(message).toContain('pnpm build:native');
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

  it('reports actionable diagnostics when both optional package and local build fail', () => {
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
    const message = formatMissingCompilerMessage(result.failure);
    expect(message).toContain('@flamme-graphql/core-win32-x64-msvc');
    expect(message).toContain('--no-optional');
    expect(message).toContain('pnpm build:native');
  });

  it('reports unsupported platforms with the full list of supported targets', () => {
    const linuxMuslArm = resolveNativeModule({
      platform: 'linux',
      arch: 'arm64',
      musl: true,
      env: {},
      localPath: '/repo/packages/core/native/flamme.node',
      requireModule: () => {
        throw new Error('ENOENT');
      },
    });
    expect(linuxMuslArm.failure?.unsupportedPlatform).toBe('linux-arm64-musl');
    const muslMessage = formatMissingCompilerMessage(linuxMuslArm.failure);
    expect(muslMessage).toContain('unsupported platform "linux-arm64-musl"');
    expect(muslMessage).toContain('linux-x64-gnu');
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

  it('checks platform binary presence in nativeModulePath and nativeModuleBuilt', () => {
    expect(
      nativeModulePath({
        platform: 'darwin',
        arch: 'x64',
        env: {},
        localPath: '/absent/flamme.node',
        resolveModule: (id) =>
          id === '@flamme-graphql/core-darwin-x64' ? '/nm/flamme.darwin-x64.node' : '',
        fileExists: (filePath) => filePath === '/nm/flamme.darwin-x64.node',
      }),
    ).toBe('/nm/flamme.darwin-x64.node');

    expect(
      nativeModuleBuilt({
        platform: 'darwin',
        arch: 'x64',
        env: {},
        localPath: '/absent/flamme.node',
        resolveModule: () => '/nm/flamme.darwin-x64.node',
        fileExists: (filePath) => filePath === '/nm/flamme.darwin-x64.node',
      }),
    ).toBe(true);

    expect(
      nativeModuleBuilt({
        platform: 'freebsd',
        arch: 'x64',
        env: {},
        localPath: '/absent/flamme.node',
        fileExists: () => false,
      }),
    ).toBe(false);

    expect(
      nativeModuleBuilt({
        env: { FLAMME_NATIVE_PATH: '/custom/ok.node' },
        fileExists: (filePath) => filePath === '/custom/ok.node',
      }),
    ).toBe(true);
  });
});

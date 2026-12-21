import { describe, expect, it } from 'vitest';

import {
  MANIFEST_RESOLVED_ID,
  MANIFEST_VIRTUAL_ID,
  PUBLIC_ROUTES_RESOLVED_ID,
  PUBLIC_ROUTES_VIRTUAL_ID,
  ROUTES_RESOLVED_ID,
  ROUTES_VIRTUAL_ID,
  RUNTIME_RESOLVED_ID,
  RUNTIME_VIRTUAL_ID,
  fromMemoryId,
  resolveMemorySpecifier,
  toMemoryId,
  vizeCompiledFile,
} from '../src/virtual.js';

describe('virtual module ids', () => {
  it('keeps the manifest, runtime, and route ids namespaced and NUL-resolved', () => {
    expect(MANIFEST_VIRTUAL_ID).toBe('virtual:flamme/manifest');
    expect(MANIFEST_RESOLVED_ID.startsWith('\0')).toBe(true);
    expect(ROUTES_VIRTUAL_ID).toBe('$flamme/auto-routes');
    expect(ROUTES_RESOLVED_ID.startsWith('\0')).toBe(true);
    expect(RUNTIME_VIRTUAL_ID).toBe('virtual:flamme/runtime');
    expect(RUNTIME_RESOLVED_ID.startsWith('\0')).toBe(true);
    expect(PUBLIC_ROUTES_VIRTUAL_ID).toBe('virtual:flamme/routes');
    expect(PUBLIC_ROUTES_RESOLVED_ID.startsWith('\0')).toBe(true);
  });

  it('round-trips memory ids and resolves $flamme and relative virtual imports', () => {
    const memId = toMemoryId('artifacts/Info.ts');
    expect(fromMemoryId(memId)).toBe('artifacts/Info.ts');
    expect(fromMemoryId('/app/src/Info.gql')).toBeUndefined();

    const files = new Map<string, string>([
      ['index.ts', 'export {};'],
      ['runtime/index.ts', 'export const cacheKeys = {};'],
      ['routes.ts', 'export const routes = [];'],
      ['auto-routes.ts', 'export {};'],
      ['artifacts/Info.ts', 'export default {};'],
      ['artifacts/Info_Pagination.ts', 'export default {};'],
    ]);

    expect(resolveMemorySpecifier('$flamme', undefined, '/app/.flamme', files)).toBe(
      toMemoryId('index.ts'),
    );
    expect(resolveMemorySpecifier('$flamme/', undefined, '/app/.flamme', files)).toBe(
      toMemoryId('index.ts'),
    );
    expect(resolveMemorySpecifier('$flamme/artifacts/Info', undefined, '/app/.flamme', files)).toBe(
      toMemoryId('artifacts/Info.ts'),
    );
    expect(resolveMemorySpecifier('$flamme/runtime', undefined, '/app/.flamme', files)).toBe(
      toMemoryId('runtime/index.ts'),
    );
    expect(resolveMemorySpecifier('$flamme/missing', undefined, '/app/.flamme', files)).toBeNull();
    expect(resolveMemorySpecifier('./Info_Pagination.js', memId, '/app/.flamme', files)).toBe(
      toMemoryId('artifacts/Info_Pagination.ts'),
    );
    expect(resolveMemorySpecifier('./Info_Pagination.mjs', memId, '/app/.flamme', files)).toBe(
      toMemoryId('artifacts/Info_Pagination.ts'),
    );
    expect(resolveMemorySpecifier('../runtime', memId, '/app/.flamme', files)).toBe(
      toMemoryId('runtime/index.ts'),
    );
    expect(
      resolveMemorySpecifier(
        '../src/pages/index.vue',
        PUBLIC_ROUTES_RESOLVED_ID,
        '/app/.flamme',
        files,
      ),
    ).toBe('/app/src/pages/index.vue');
    expect(resolveMemorySpecifier('./routes.js', ROUTES_RESOLVED_ID, '/app/.flamme', files)).toBe(
      toMemoryId('routes.ts'),
    );
    expect(resolveMemorySpecifier('../index.js', RUNTIME_RESOLVED_ID, '/app/.flamme', files)).toBe(
      toMemoryId('index.ts'),
    );
    expect(resolveMemorySpecifier('../outside.ts', memId, undefined, files)).toBeNull();
    expect(resolveMemorySpecifier('./local.ts', '/app/src/a.ts', '/app/.flamme', files)).toBeNull();
    expect(resolveMemorySpecifier('vue', memId, '/app/.flamme', files)).toBeNull();
  });
});

describe('vizeCompiledFile', () => {
  it('maps Vize’s compiled-module id back to the SFC', () => {
    expect(vizeCompiledFile('/app/src/App.vue.ts?vue&vize')).toBe('/app/src/App.vue');
  });

  it('tolerates an extra query flag on the same Vize request', () => {
    expect(vizeCompiledFile('/app/src/App.vue.ts?vue&vize&ssr')).toBe('/app/src/App.vue');
  });

  it('is undefined for every id that is not Vize’s compiled module', () => {
    expect(vizeCompiledFile('/app/src/App.vue')).toBeUndefined();
    expect(vizeCompiledFile('/app/src/tool.vue.ts')).toBeUndefined();
    expect(vizeCompiledFile('/app/src/App.vue?vue&type=script')).toBeUndefined();
    expect(vizeCompiledFile(MANIFEST_RESOLVED_ID)).toBeUndefined();
    expect(vizeCompiledFile(ROUTES_RESOLVED_ID)).toBeUndefined();
  });
});

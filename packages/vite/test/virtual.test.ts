import { describe, expect, it } from 'vitest';

import { MANIFEST_RESOLVED_ID, MANIFEST_VIRTUAL_ID, vizeCompiledFile } from '../src/index.js';
import { ROUTES_RESOLVED_ID, ROUTES_VIRTUAL_ID } from '../src/virtual.js';

describe('virtual module ids', () => {
  it('keeps the manifest id namespaced and NUL-resolved', () => {
    expect(MANIFEST_VIRTUAL_ID).toBe('virtual:flamme/manifest');
    expect(MANIFEST_RESOLVED_ID.startsWith('\0')).toBe(true);
    expect(ROUTES_VIRTUAL_ID).toBe('$flamme/auto-routes');
    expect(ROUTES_RESOLVED_ID.startsWith('\0')).toBe(true);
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
    // No Vize: the raw SFC id (the primary strategy's input), a plain module that
    // happens to end in `.vue.ts`, our own virtual ids and plugin-vue's own
    // script request.
    expect(vizeCompiledFile('/app/src/App.vue')).toBeUndefined();
    expect(vizeCompiledFile('/app/src/tool.vue.ts')).toBeUndefined();
    expect(vizeCompiledFile('/app/src/App.vue?vue&type=script')).toBeUndefined();
    expect(vizeCompiledFile(MANIFEST_RESOLVED_ID)).toBeUndefined();
    expect(vizeCompiledFile(ROUTES_RESOLVED_ID)).toBeUndefined();
  });
});

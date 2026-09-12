import { describe, expect, it } from 'vitest';

import {
  BLOCK_VIRTUAL_PREFIX,
  MANIFEST_RESOLVED_ID,
  MANIFEST_VIRTUAL_ID,
  blockRequestId,
  blockVirtualId,
  parseBlockRequest,
  parseBlockVirtualId,
  srcBlockRequestId,
  vizeCompiledFile,
} from '../src/index.js';

describe('block module ids', () => {
  it('builds the request id the transform appends', () => {
    expect(blockRequestId('/app/src/App.vue', 0)).toBe('/app/src/App.vue?vue&type=gql&index=0');
  });

  it('builds the src-target request id the transform appends', () => {
    expect(srcBlockRequestId('/app/src/Something.gql', 1)).toBe(
      '/app/src/Something.gql?vue&type=gql&index=1&src=true',
    );
  });

  it('builds the resolved id our resolver returns', () => {
    expect(blockVirtualId('/app/src/App.vue', 2)).toBe(
      `${BLOCK_VIRTUAL_PREFIX}/app/src/App.vue&index=2`,
    );
  });

  it('round-trips a resolved id', () => {
    const id = blockVirtualId('/app/src/App.vue', 1);

    expect(parseBlockVirtualId(id)).toEqual({ file: '/app/src/App.vue', index: 1, global: false, src: false });
  });

  it('round-trips the global-index and src flags', () => {
    const global = blockVirtualId('/app/src/App.vue', 3, { global: true });
    const src = blockVirtualId('/app/src/Something.gql', 0, { src: true });

    expect(parseBlockVirtualId(global)).toEqual({
      file: '/app/src/App.vue',
      index: 3,
      global: true,
      src: false,
    });
    expect(parseBlockVirtualId(src)).toEqual({
      file: '/app/src/Something.gql',
      index: 0,
      global: false,
      src: true,
    });
  });

  it('reads the plugin-vue &lang marker as a global index', () => {
    expect(parseBlockRequest('/app/src/App.vue?vue&type=gql&index=1&lang.gql')).toEqual({
      file: '/app/src/App.vue',
      index: 1,
      global: true,
      src: false,
    });
  });

  it('reads a src request as pointing at the target document', () => {
    expect(
      parseBlockRequest('/app/src/Something.gql?vue&type=gql&index=0&src=true&lang.gql'),
    ).toEqual({
      file: '/app/src/Something.gql',
      index: 0,
      global: true,
      src: true,
    });
  });

  it('reads query parameters in any order', () => {
    expect(parseBlockRequest('/app/src/App.vue?index=3&type=gql&vue=1')).toEqual({
      file: '/app/src/App.vue',
      index: 3,
      global: false,
      src: false,
    });
  });

  it('ignores requests that are not gql blocks', () => {
    expect(parseBlockRequest('/app/src/App.vue')).toBeUndefined();
    expect(parseBlockRequest('/app/src/App.vue?vue&type=script&index=0')).toBeUndefined();
    expect(parseBlockRequest('/app/src/App.vue?vue&type=gql')).toBeUndefined();
    expect(parseBlockRequest('/app/src/App.vue?vue&type=gql&index=nope')).toBeUndefined();
  });

  it('does not confuse the manifest id with a block id', () => {
    expect(parseBlockVirtualId(MANIFEST_RESOLVED_ID)).toBeUndefined();
    expect(MANIFEST_VIRTUAL_ID).toBe('virtual:houdini-vue/manifest');
    expect(MANIFEST_RESOLVED_ID.startsWith('\0')).toBe(true);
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
    // happens to end in `.vue.ts`, our own virtual ids and the block requests.
    expect(vizeCompiledFile('/app/src/App.vue')).toBeUndefined();
    expect(vizeCompiledFile('/app/src/tool.vue.ts')).toBeUndefined();
    expect(vizeCompiledFile('/app/src/App.vue?vue&type=script')).toBeUndefined();
    expect(vizeCompiledFile(`\0houdini-vue:block:/app/src/App.vue&index=0`)).toBeUndefined();
    expect(vizeCompiledFile('/app/src/App.vue?vue&type=gql&index=0')).toBeUndefined();
  });
});

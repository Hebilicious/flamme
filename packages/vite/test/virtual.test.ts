import { describe, expect, it } from 'vitest';

import {
  BLOCK_VIRTUAL_PREFIX,
  MANIFEST_RESOLVED_ID,
  MANIFEST_VIRTUAL_ID,
  blockRequestId,
  blockVirtualId,
  parseBlockRequest,
  parseBlockVirtualId,
} from '../src/index.js';

describe('block module ids', () => {
  it('builds the request id the transform appends', () => {
    expect(blockRequestId('/app/src/App.vue', 0)).toBe('/app/src/App.vue?vue&type=gql&index=0');
  });

  it('builds the resolved id our resolver returns', () => {
    expect(blockVirtualId('/app/src/App.vue', 2)).toBe(
      `${BLOCK_VIRTUAL_PREFIX}/app/src/App.vue&index=2`,
    );
  });

  it('round-trips a resolved id', () => {
    const id = blockVirtualId('/app/src/App.vue', 1);

    expect(parseBlockVirtualId(id)).toEqual({ file: '/app/src/App.vue', index: 1 });
  });

  it('accepts the extra &lang.gql plugin-vue appends', () => {
    expect(parseBlockRequest('/app/src/App.vue?vue&type=gql&index=0&lang.gql')).toEqual({
      file: '/app/src/App.vue',
      index: 0,
    });
  });

  it('reads query parameters in any order', () => {
    expect(parseBlockRequest('/app/src/App.vue?index=3&type=gql&vue=1')).toEqual({
      file: '/app/src/App.vue',
      index: 3,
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

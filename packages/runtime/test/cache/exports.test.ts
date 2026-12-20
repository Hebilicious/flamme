import { describe, expect, it } from 'vitest';

import * as runtime from '../../src/index.js';
import { isRecord } from './assert.js';

/** Every cache value `index.ts` exposes on the public 0.1.0 surface. */
const CACHE_VALUES: readonly (readonly [name: string, value: unknown])[] = [
  ['Cache', runtime.Cache],
  ['GarbageCollector', runtime.GarbageCollector],
  ['countPage', runtime.countPage],
  ['extractPageInfo', runtime.extractPageInfo],
  ['cursorHandlers', runtime.cursorHandlers],
  ['offsetHandlers', runtime.offsetHandlers],
];

const CLASSES = ['Cache', 'GarbageCollector'];
const FUNCTIONS = ['countPage', 'extractPageInfo', 'cursorHandlers', 'offsetHandlers'];
const INTERNAL_EXCLUDED = [
  'InMemoryStorage',
  'CacheSubscriptions',
  'ListManager',
  'StaleManager',
  'computeKey',
  'evaluateKey',
  'computeID',
  'keyFieldsForType',
  'opaqueListID',
];

/** The namespace as a plain record: an export is looked up by name, never by a computed reference. */
const exported = (name: string): unknown => ({ ...runtime })[name];

describe('@flamme-graphql/runtime cache exports', () => {
  it('exports every public cache value and keeps internal cache managers private', () => {
    for (const [name, value] of CACHE_VALUES) {
      expect(value, `missing export: ${name}`).toBeDefined();
    }
    for (const name of INTERNAL_EXCLUDED) {
      expect(name in runtime, `internal export leaked: ${name}`).toBe(false);
    }
  });

  it('exports the classes as constructors and the helpers as functions', () => {
    for (const name of CLASSES) {
      expect(typeof exported(name)).toBe('function');
    }
    for (const name of FUNCTIONS) {
      expect(typeof exported(name)).toBe('function');
    }
    expect(isRecord(runtime)).toBe(true);
  });
});

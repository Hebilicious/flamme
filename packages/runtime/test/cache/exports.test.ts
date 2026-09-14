import { describe, expect, it } from 'vitest';

import * as runtime from '../../src/index.js';
import { isRecord } from './assert.js';

/** Every cache value `index.ts` must expose at runtime (slice 2 replaces the declarations). */
const CACHE_VALUES: readonly (readonly [name: string, value: unknown])[] = [
  ['Cache', runtime.Cache],
  ['InMemoryStorage', runtime.InMemoryStorage],
  ['CacheSubscriptions', runtime.CacheSubscriptions],
  ['ListManager', runtime.ListManager],
  ['StaleManager', runtime.StaleManager],
  ['GarbageCollector', runtime.GarbageCollector],
  ['computeKey', runtime.computeKey],
  ['evaluateKey', runtime.evaluateKey],
  ['computeID', runtime.computeID],
  ['keyFieldsForType', runtime.keyFieldsForType],
  ['extractPageInfo', runtime.extractPageInfo],
  ['cursorHandlers', runtime.cursorHandlers],
  ['opaqueListID', runtime.opaqueListID],
];

const CLASSES = [
  'Cache',
  'InMemoryStorage',
  'CacheSubscriptions',
  'ListManager',
  'StaleManager',
  'GarbageCollector',
];
const FUNCTIONS = [
  'computeKey',
  'evaluateKey',
  'computeID',
  'keyFieldsForType',
  'extractPageInfo',
  'cursorHandlers',
  'opaqueListID',
];

/** The namespace as a plain record: an export is looked up by name, never by a computed reference. */
const exported = (name: string): unknown => ({ ...runtime })[name];

describe('@flamme/runtime cache exports', () => {
  it('exports every cache value the spec lists', () => {
    for (const [name, value] of CACHE_VALUES) {
      expect(value, `missing export: ${name}`).toBeDefined();
    }
  });

  it('exports the classes as constructors and the helpers as functions', () => {
    for (const name of CLASSES) {
      expect(typeof exported(name)).toBe('function');
    }
    for (const name of FUNCTIONS) {
      expect(typeof exported(name)).toBe('function');
    }
    // the namespace itself is an object, which is what makes the spread above meaningful
    expect(isRecord(runtime)).toBe(true);
  });
});

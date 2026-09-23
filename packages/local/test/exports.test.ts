/**
 * The public surface of both entry points.
 *
 * The names are pinned deliberately: `@flamme/local` is framework-agnostic (nine value exports, no
 * `vue`), and `@flamme/local/vue` is the Vue binding (the plugin, the handle factory and the
 * injection key). A new export is a deliberate act, so this list is the place it gets noticed.
 */
import { describe, expect, it } from 'vitest';

import * as local from '../src/index.js';
import * as vue from '../src/vue.js';

describe('@flamme/local public surface', () => {
  it('exports exactly the adapters, the store and the snapshot codec', () => {
    expect(Object.keys(local).toSorted()).toEqual(
      [
        'DEFAULT_KEY',
        'SNAPSHOT_VERSION',
        'browserAdapter',
        'createLocalFirst',
        'decodeSnapshot',
        'encodeSnapshot',
        'indexedDBAdapter',
        'localStorageAdapter',
        'memoryAdapter',
      ].toSorted(),
    );
    expect(typeof local.createLocalFirst).toBe('function');
    expect(typeof local.browserAdapter).toBe('function');
    expect(typeof local.indexedDBAdapter).toBe('function');
    expect(typeof local.localStorageAdapter).toBe('function');
    expect(typeof local.memoryAdapter).toBe('function');
    expect(typeof local.encodeSnapshot).toBe('function');
    expect(typeof local.decodeSnapshot).toBe('function');
    expect(local.DEFAULT_KEY).toBe('flamme.local.v1');
    expect(local.SNAPSHOT_VERSION).toBe(1);
  });

  it('imports no Vue binding in the framework-agnostic entry', () => {
    expect('useLocalFirst' in local).toBe(false);
    expect('localFirstPlugin' in local).toBe(false);
  });
});

describe('@flamme/local/vue public surface', () => {
  it('exports the plugin, the key and the two handle factories', () => {
    expect(Object.keys(vue).toSorted()).toEqual([
      'LOCAL_KEY',
      'localFirstKey',
      'localFirstPlugin',
      'useLocalFirst',
      'useLocalMutation',
    ]);
    expect(typeof vue.useLocalFirst).toBe('function');
    expect(typeof vue.useLocalMutation).toBe('function');
    expect(typeof vue.localFirstPlugin).toBe('function');
    expect(vue.LOCAL_KEY).toBe(Symbol.for('flamme.local'));
  });
});

describe('the store surface', () => {
  it('exposes the documented members', async () => {
    const adapter = local.memoryAdapter();
    const store = local.createLocalFirst({ adapter, events: null });
    expect(typeof store.status).toBe('object');
    expect(Array.isArray(store.queue)).toBe(true);
    expect(typeof store.plugin).toBe('object');
    expect(typeof store.connect).toBe('function');
    expect(typeof store.restore).toBe('function');
    expect(typeof store.persist).toBe('function');
    expect(typeof store.flush).toBe('function');
    expect(typeof store.mutate).toBe('function');
    expect(typeof store.discard).toBe('function');
    expect(typeof store.retry).toBe('function');
    expect(typeof store.subscribe).toBe('function');
    expect(typeof store.dispose).toBe('function');
    // a store with no client is legal until something needs one
    expect(store.status).toEqual({ online: true, pending: 0, syncing: false, lastSyncedAt: null, error: null });
    store.dispose();
    // disposing twice is a no-op
    store.dispose();
  });

  it('fails loudly for the retired hydrate() name', () => {
    // `hydrate` already means SSR cache hydration in this codebase: `createFlamme({ hydrate })`,
    // `client.hydrate` and `Cache.hydrate`. The store method that restores the durable snapshot is
    // `restore()`, and the old name is kept only to name its replacement: it is typed `never` (so a
    // caller still using it does not compile) and reading it throws this message.
    const store = local.createLocalFirst({ adapter: local.memoryAdapter(), events: null });
    expect(() => store.hydrate).toThrow(
      /hydrate\(\) was renamed to restore\(\).*SSR cache hydration/s,
    );
    store.dispose();
  });
});

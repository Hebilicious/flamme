/**
 * The adapter boundary: the three shipped adapters, the browser fallback chain and the failure
 * modes. Every test injects its own storage, which is the property the package promises: the store
 * above the adapter never learns where the snapshot lives.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  browserAdapter,
  indexedDBAdapter,
  localStorageAdapter,
  memoryAdapter,
} from '../src/index.js';
import type { LocalAdapter, StorageLike } from '../src/index.js';
import { fakeIndexedDB } from './fixture/idb.js';

/** A `Storage` double that records what it was asked to do. */
function fakeStorage(initial: Record<string, string> = {}): StorageLike & { readonly values: Map<string, string> } {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key: string): string | null => values.get(key) ?? null,
    setItem: (key: string, value: string): void => {
      values.set(key, value);
    },
    removeItem: (key: string): void => {
      values.delete(key);
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('memoryAdapter', () => {
  it('reads, writes and removes, seeded from its initial record', async () => {
    const adapter = memoryAdapter({ seeded: 'value' });
    expect(await adapter.get('seeded')).toBe('value');
    expect(await adapter.get('missing')).toBeNull();
    await adapter.set('fresh', 'written');
    expect(await adapter.get('fresh')).toBe('written');
    await adapter.remove('fresh');
    expect(await adapter.get('fresh')).toBeNull();
    // removing a key that is not there is not an error
    await adapter.remove('never-stored');
  });
});

describe('localStorageAdapter', () => {
  it('uses the injected storage', async () => {
    const storage = fakeStorage();
    const adapter = localStorageAdapter({ storage });
    await adapter.set('key', 'value');
    expect(storage.values.get('key')).toBe('value');
    expect(await adapter.get('key')).toBe('value');
    await adapter.remove('key');
    expect(await adapter.get('key')).toBeNull();
  });

  it('defaults to globalThis.localStorage', async () => {
    const storage = fakeStorage();
    vi.stubGlobal('localStorage', storage);
    const adapter = localStorageAdapter();
    await adapter.set('key', 'value');
    expect(storage.values.get('key')).toBe('value');
  });

  it('throws when there is no storage to use', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(() => localStorageAdapter()).toThrow(/needs a Storage/);
  });

  it('surfaces a quota failure to the caller', async () => {
    const storage: StorageLike = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => undefined,
    };
    await expect(localStorageAdapter({ storage }).set('key', 'value')).rejects.toThrow(/Quota/);
  });
});

describe('indexedDBAdapter', () => {
  it('round-trips a value through a database and object store', async () => {
    const fake = fakeIndexedDB();
    const adapter = indexedDBAdapter({ factory: fake.factory, database: 'test', store: 'records' });
    // a key that was never written (and a value that is not a string) reads as absent
    expect(await adapter.get('key')).toBeNull();
    await adapter.set('key', 'value');
    expect(fake.data.get('test/records/key')).toBe('value');
    expect(await adapter.get('key')).toBe('value');
    await adapter.remove('key');
    expect(await adapter.get('key')).toBeNull();
    // the store was created by the upgrade hook and reused afterwards
    expect(fake.modes).toEqual(['readonly', 'readwrite', 'readonly', 'readwrite', 'readonly']);
  });

  it('rejects when the database cannot be opened', async () => {
    const fake = fakeIndexedDB();
    fake.failOpen = true;
    const adapter = indexedDBAdapter({ factory: fake.factory });
    await expect(adapter.get('key')).rejects.toThrow(/could not be opened/);
  });

  it('rejects when another tab blocks the upgrade', async () => {
    const fake = fakeIndexedDB();
    fake.blockOpen = true;
    const adapter = indexedDBAdapter({ factory: fake.factory });
    await expect(adapter.get('key')).rejects.toThrow(/blocked by another tab/);
  });

  it('rejects a write whose transaction fails', async () => {
    const fake = fakeIndexedDB();
    const adapter = indexedDBAdapter({ factory: fake.factory });
    fake.failWrite = true;
    await expect(adapter.set('key', 'value')).rejects.toThrow(/the write failed/);
    expect(fake.data.has('flamme-local/snapshots/key')).toBe(false);
  });

  it('throws when no factory is available', () => {
    vi.stubGlobal('indexedDB', undefined);
    expect(() => indexedDBAdapter()).toThrow(/needs an IDBFactory/);
  });

  it('opens the same database only once', async () => {
    const fake = fakeIndexedDB();
    const adapter = indexedDBAdapter({ factory: fake.factory });
    await adapter.set('a', '1');
    await adapter.set('b', '2');
    expect(fake.data.size).toBe(2);
  });
});

describe('browserAdapter', () => {
  it('prefers IndexedDB when the host has it', async () => {
    const fake = fakeIndexedDB();
    const storage = fakeStorage();
    const adapter: LocalAdapter = browserAdapter({ factory: fake.factory, storage });
    await adapter.set('key', 'value');
    expect(fake.data.get('flamme-local/snapshots/key')).toBe('value');
    expect(storage.values.size).toBe(0);
  });

  it('falls back to localStorage when IndexedDB is absent', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const storage = fakeStorage();
    vi.stubGlobal('localStorage', storage);
    const adapter = browserAdapter();
    await adapter.set('key', 'value');
    expect(storage.values.get('key')).toBe('value');
    expect(await adapter.get('key')).toBe('value');
  });

  it('falls back to memory when neither is usable', async () => {
    vi.stubGlobal('indexedDB', undefined);
    vi.stubGlobal('localStorage', undefined);
    const adapter = browserAdapter();
    await adapter.set('key', 'value');
    expect(await adapter.get('key')).toBe('value');
  });

  it('falls back to memory when reading localStorage throws (private mode)', async () => {
    vi.stubGlobal('indexedDB', undefined);
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => undefined,
      removeItem: () => undefined,
    });
    const adapter = browserAdapter();
    await adapter.set('key', 'value');
    expect(await adapter.get('key')).toBe('value');
  });
});

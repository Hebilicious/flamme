/**
 * A tiny in-memory IndexedDB, enough for `indexedDBAdapter`.
 *
 * It implements the five structural interfaces `packages/local/src/adapter.ts` declares, so it is
 * passed to the adapter with no assertion: a database per name, one object store with string values,
 * asynchronous requests, and two failure switches (an open that fails, and a write whose transaction
 * aborts). Every event is delivered on a microtask, which is what makes `addEventListener` before the
 * event fire in the adapter's code the real ordering.
 */
import type {
  IDBDatabaseLike,
  IDBObjectStoreLike,
  IDBOpenRequestLike,
  IDBTransactionLike,
} from '@flamme/local';

/** The fake's switches and its stored data. */
export interface FakeIndexedDB {
  /** The factory to hand `indexedDBAdapter({ factory })`. */
  readonly factory: { open(name: string, version?: number): IDBOpenRequestLike };
  /** Makes the next `open` fail. */
  failOpen: boolean;
  /** Makes the next `open` block (another tab holds an upgrade). */
  blockOpen: boolean;
  /** Makes the next write abort its transaction. */
  failWrite: boolean;
  /** The raw values, keyed `${database}/${store}/${key}`. */
  readonly data: Map<string, string>;
  /** Every transaction mode the adapter opened, in order. */
  readonly modes: string[];
}

/** A request whose event fires on a microtask. */
function request(result: unknown, error: unknown = null): {
  readonly result: unknown;
  readonly error: unknown;
  addEventListener(type: string, listener: () => void): void;
} {
  const listeners = new Map<string, (() => void)[]>();
  const handle = {
    result,
    error,
    addEventListener(type: string, listener: () => void): void {
      const bucket = listeners.get(type) ?? [];
      bucket.push(listener);
      listeners.set(type, bucket);
    },
  };
  queueMicrotask(() => {
    for (const listener of listeners.get(error === null ? 'success' : 'error') ?? []) {
      listener();
    }
  });
  return handle;
}

/** Builds the fake. */
export function fakeIndexedDB(): FakeIndexedDB {
  const data = new Map<string, string>();
  const stores = new Map<string, Set<string>>();
  const modes: string[] = [];
  const fake: FakeIndexedDB = {
    failOpen: false,
    blockOpen: false,
    failWrite: false,
    data,
    modes,
    factory: {
      open(name: string): IDBOpenRequestLike {
        const listeners = new Map<string, (() => void)[]>();
        const storeNames = stores.get(name) ?? new Set<string>();
        stores.set(name, storeNames);
        const database: IDBDatabaseLike = {
          objectStoreNames: {
            contains: (store: string): boolean => storeNames.has(store),
          },
          createObjectStore: (store: string): unknown => {
            storeNames.add(store);
            return undefined;
          },
          transaction: (store: string, mode): IDBTransactionLike => {
            modes.push(mode);
            // a request that fails aborts its transaction, which is why the adapter can await
            // completion instead of every single request
            const state: { failed: Error | null } = { failed: null };
            const storeHandle: IDBObjectStoreLike = {
              get: (key: string) => request(data.get(`${name}/${store}/${key}`) ?? undefined),
              put: (value: string, key: string) => {
                const failed = fake.failWrite;
                fake.failWrite = false;
                if (failed) {
                  state.failed = new Error('the write failed');
                } else {
                  data.set(`${name}/${store}/${key}`, value);
                }
                return request(key, state.failed);
              },
              delete: (key: string) => {
                data.delete(`${name}/${store}/${key}`);
                return request(undefined);
              },
            };
            const transactionHandle: IDBTransactionLike = {
              objectStore: () => storeHandle,
              get error(): unknown {
                return state.failed;
              },
              addEventListener: (type: string, listener: () => void): void => {
                queueMicrotask(() => {
                  if (state.failed === null && type === 'complete') {
                    listener();
                  }
                  if (state.failed !== null && type === 'error') {
                    listener();
                  }
                });
              },
            };
            return transactionHandle;
          },
        };
        const handle = {
          result: database,
          error: fake.failOpen ? new Error('the database could not be opened') : null,
          addEventListener(type: string, listener: () => void): void {
            const bucket = listeners.get(type) ?? [];
            bucket.push(listener);
            listeners.set(type, bucket);
          },
        };
        queueMicrotask(() => {
          if (fake.failOpen) {
            fake.failOpen = false;
            for (const listener of listeners.get('error') ?? []) {
              listener();
            }
            return;
          }
          if (fake.blockOpen) {
            fake.blockOpen = false;
            for (const listener of listeners.get('blocked') ?? []) {
              listener();
            }
            return;
          }
          for (const listener of listeners.get('upgradeneeded') ?? []) {
            listener();
          }
          for (const listener of listeners.get('success') ?? []) {
            listener();
          }
        });
        return handle;
      },
    },
  };
  return fake;
}

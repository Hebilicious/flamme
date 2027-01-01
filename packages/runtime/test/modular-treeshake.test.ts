// @vitest-environment node
/**
 * Bundle-size, tree-shaking, and modular capability behavioral tests for FLM-314.
 *
 * Verifies that:
 * 1. SSR snapshot/stream serialization lives in `packages/runtime/src/cache/snapshot.ts` and
 *    ships 0 eager bytes in SPAs that never serialize or hydrate.
 * 2. `@loading`, `@defer`, and `@required` read paths are separable behind optional capability
 *    hooks (`loadingCapability`, `deferReadCapability`, `requiredReadCapability`).
 * 3. A Vite 8 production build of a query+mutation+fragment SPA drops eager
 *    `@flamme-graphql/runtime` size by >= 12 kB gz and ships <= 34 kB gz for runtime alone.
 * 4. Direct `new Cache()` / `new Client()` / `createClient()` preserves 100% default behavior.
 */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

import { build } from 'vite';
import { describe, expect, it, vi } from 'vitest';

import type { Artifact, SubscriptionSelection } from '../src/artifact.js';
import { Cache, createModularCache } from '../src/cache.js';
import { deferReadCapability } from '../src/cache/read-defer.js';
import { loadingCapability } from '../src/cache/read-loading.js';
import { requiredReadCapability } from '../src/cache/read-required.js';
import {
  hasSerializedCacheChanges,
  hydrateCache,
  hydrateCacheJSON,
  hydrateCacheMissing,
  serializeCache,
  serializeCacheChanges,
  serializeCacheJSON,
  snapshotCapability,
} from '../src/cache/snapshot.js';
import { Client, createClient, createModularClient } from '../src/index.js';
import { isClientDeferredReference } from '../src/deferred-lite.js';
import { isPending } from '../src/loading.js';
import { fragmentKey, isFragmentRef } from '../src/mask.js';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const RUNTIME_ENTRY = join(REPO_ROOT, 'packages/runtime/src/index.ts');

const PRUNED_CAP_DEFINES: Readonly<Record<string, string>> = {
  FLAMME_CAP_SNAPSHOT: 'false',
  FLAMME_CAP_LOADING: 'false',
  FLAMME_CAP_DEFER: 'false',
  FLAMME_CAP_REQUIRED: 'false',
  FLAMME_CAP_LISTS: 'false',
  FLAMME_CAP_PAGINATE: 'false',
  FLAMME_CAP_OPTIMISTIC: 'false',
  FLAMME_CAP_SCALARS: 'false',
  FLAMME_CAP_EMBEDDED_MERGE: 'false',
  FLAMME_CAP_REFETCH: 'false',
  FLAMME_CAP_SUBSCRIPTIONS: 'false',
  FLAMME_CAP_WINDOW_REFETCH: 'false',
  FLAMME_CAP_UPLOADS: 'false',
  FLAMME_CAP_APQ: 'false',
  FLAMME_CAP_FRAGMENT_ALIASES: 'false',
  FLAMME_CAP_ABSTRACT: 'false',
  FLAMME_CAP_DIRECTIVES: 'false',
};

const EXTRACTED_OPTIONAL_MODULES = [
  'packages/runtime/src/cache/snapshot.ts',
  'packages/runtime/src/cache/storage.ts',
  'packages/runtime/src/cache/read-loading.ts',
  'packages/runtime/src/cache/read-defer.ts',
  'packages/runtime/src/cache/read-required.ts',
  'packages/runtime/src/cache/lists-capability.ts',
  'packages/runtime/src/cache/page-store.ts',
  'packages/runtime/src/cache/optimistic-capability.ts',
  'packages/runtime/src/cache/scalars-capability.ts',
  'packages/runtime/src/cache/write-merge.ts',
  'packages/runtime/src/serialize.ts',
  'packages/runtime/src/required.ts',
] as const;

interface BundleStats {
  readonly eagerRawBytes: number;
  readonly eagerGzipBytes: number;
  readonly eagerModules: ReadonlyMap<string, number>;
  readonly allModules: ReadonlyMap<string, number>;
}

async function bundleRuntimeEntry(
  code: string,
  define: Readonly<Record<string, string>> = {},
): Promise<BundleStats> {
  const previousNodeEnv = process.env['NODE_ENV'];
  process.env['NODE_ENV'] = 'production';
  try {
    const result = await build({
      root: REPO_ROOT,
      configFile: false,
      logLevel: 'silent',
      mode: 'production',
      define: { ...define },
      plugins: [
        {
          name: 'flamme-modular-test-entry',
          enforce: 'pre',
          resolveId(id) {
            if (id === 'virtual:entry') {
              return '\0virtual:entry';
            }
            if (id === '@flamme-graphql/runtime') {
              return RUNTIME_ENTRY;
            }
            return null;
          },
          load(id) {
            return id === '\0virtual:entry' ? code : null;
          },
        },
      ],
      build: {
        write: false,
        minify: true,
        target: 'esnext',
        rollupOptions: {
          input: 'virtual:entry',
        },
      },
    });
    const output = Array.isArray(result) ? result[0]! : result;
    if (!('output' in output)) {
      throw new Error('Expected RollupOutput from Vite build');
    }
    const chunks = output.output.filter((item) => item.type === 'chunk');
    const eagerNames = new Set<string>();
    const stack = chunks.filter((chunk) => chunk.isEntry);
    while (stack.length > 0) {
      const current = stack.pop()!;
      if (eagerNames.has(current.fileName)) {
        continue;
      }
      eagerNames.add(current.fileName);
      for (const imp of current.imports) {
        const target = chunks.find((candidate) => candidate.fileName === imp);
        if (target !== undefined) {
          stack.push(target);
        }
      }
    }
    const eagerChunks = chunks.filter((chunk) => eagerNames.has(chunk.fileName));
    const eagerRawBytes = eagerChunks.reduce(
      (sum, chunk) => sum + Buffer.byteLength(chunk.code),
      0,
    );
    const eagerGzipBytes = eagerChunks.reduce((sum, chunk) => sum + gzipSync(chunk.code).length, 0);
    const eagerModules = new Map<string, number>();
    const allModules = new Map<string, number>();
    for (const chunk of chunks) {
      for (const [id, info] of Object.entries(chunk.modules)) {
        const rel = id.replace(`${REPO_ROOT}/`, '').replaceAll('\\', '/');
        allModules.set(rel, (allModules.get(rel) ?? 0) + info.renderedLength);
        if (eagerNames.has(chunk.fileName)) {
          eagerModules.set(rel, (eagerModules.get(rel) ?? 0) + info.renderedLength);
        }
      }
    }
    return { eagerRawBytes, eagerGzipBytes, eagerModules, allModules };
  } finally {
    if (previousNodeEnv === undefined) {
      delete process.env['NODE_ENV'];
    } else {
      process.env['NODE_ENV'] = previousNodeEnv;
    }
  }
}

function queryArtifact(): Artifact<'query'> {
  return {
    name: 'UserQuery',
    kind: 'query',
    hash: 'user-query-hash',
    raw: 'query UserQuery($id: ID!) { user(id: $id) { id name } }',
    rootType: 'Query',
    selection: {
      fields: {
        user: {
          type: 'User',
          keyRaw: 'user(id: $id)',
          visible: true,
          modifiers: 'User',
          selection: {
            fields: {
              id: { type: 'ID', keyRaw: 'id', visible: true, modifiers: 'ID!' },
              name: { type: 'String', keyRaw: 'name', visible: true, modifiers: 'String!' },
            },
          },
        },
      },
    },
    input: { fields: { id: 'ID' }, types: {}, defaults: {}, runtimeScalars: {} },
    stripVariables: [],
    pluginData: {},
  };
}

describe('FLM-314: modular runtime capabilities and Vite 8 bundle size', () => {
  it('ships 0 eager bytes of extracted snapshot/@loading/@defer/@required modules and drops runtime >= 12 kB gz (<= 34 kB gz)', async () => {
    const fullEntry = `
      import { createClient, createFetchTransport } from '@flamme-graphql/runtime';
      globalThis.__flammeRun = (q, m, f) => {
        const client = createClient({ fetch: createFetchTransport({ url: '/graphql' }) });
        return [client.query(q), client.mutate(m, { variables: {} }), client.readFragment(f, null)];
      };
    `;
    const modularEntry = `
      import { createModularClient, createFetchTransport } from '@flamme-graphql/runtime';
      globalThis.__flammeRun = (q, m, f) => {
        const client = createModularClient({ fetch: createFetchTransport({ url: '/graphql' }) });
        return [client.query(q), client.mutate(m, { variables: {} }), client.readFragment(f, null)];
      };
    `;

    const fullStats = await bundleRuntimeEntry(fullEntry);
    const modularUnpruned = await bundleRuntimeEntry(modularEntry);
    const modularPruned = await bundleRuntimeEntry(modularEntry, PRUNED_CAP_DEFINES);

    for (const mod of EXTRACTED_OPTIONAL_MODULES) {
      expect(modularUnpruned.eagerModules.get(mod) ?? 0).toBe(0);
      expect(modularPruned.allModules.get(mod) ?? 0).toBe(0);
    }

    const mainBaselineGzKb = 44.41;
    const fullGzKb = fullStats.eagerGzipBytes / 1024;
    const prunedGzKb = modularPruned.eagerGzipBytes / 1024;

    const lazyDefaultModules = [
      'packages/runtime/src/cache/lists-capability.ts',
      'packages/runtime/src/cache/page-store.ts',
      'packages/runtime/src/cache/optimistic-capability.ts',
      'packages/runtime/src/client-defer.ts',
      'packages/runtime/src/client-pagination.ts',
      'packages/runtime/src/client-refetch.ts',
      'packages/runtime/src/client-window-refetch.ts',
    ];
    for (const mod of lazyDefaultModules) {
      expect(fullStats.eagerModules.get(mod) ?? 0, `${mod} eager bytes in unpruned build`).toBe(0);
    }

    expect(fullGzKb).toBeLessThanOrEqual(49);
    expect(prunedGzKb).toBeLessThanOrEqual(34);
    expect(mainBaselineGzKb - prunedGzKb).toBeGreaterThanOrEqual(12);
    expect(fullGzKb - prunedGzKb).toBeGreaterThanOrEqual(12);
  });

  it('includes only the selectively enabled snapshot or @loading capability module', async () => {
    const loadingOnlyEntry = `
      import { createModularClient, createFetchTransport, loadingCapability } from '@flamme-graphql/runtime';
      globalThis.__flammeRun = (q) => {
        const client = createModularClient({
          fetch: createFetchTransport({ url: '/graphql' }),
          capabilities: { loading: loadingCapability },
        });
        return client.query(q);
      };
    `;

    const stats = await bundleRuntimeEntry(loadingOnlyEntry, {
      ...PRUNED_CAP_DEFINES,
      FLAMME_CAP_LOADING: 'true',
    });

    expect(
      stats.eagerModules.get('packages/runtime/src/cache/read-loading.ts') ?? 0,
    ).toBeGreaterThan(0);
    expect(stats.allModules.get('packages/runtime/src/cache/snapshot.ts') ?? 0).toBe(0);
    expect(stats.allModules.get('packages/runtime/src/cache/read-defer.ts') ?? 0).toBe(0);
    expect(stats.allModules.get('packages/runtime/src/cache/read-required.ts') ?? 0).toBe(0);
  });

  it('separates SSR snapshot serialization/hydration behind snapshotCapability and preserves default Cache/Client behavior', () => {
    const bare = createModularCache();
    expect(bare instanceof Cache).toBe(true);
    expect(() => bare.serialize()).toThrow(/snapshot/i);
    expect(() =>
      bare.hydrate({
        v: 2,
        compiler: 'test',
        records: {},
        links: {},
        lists: {},
        pages: {},
        fetchedAt: 0,
      }),
    ).toThrow(/snapshot/i);

    const selection: SubscriptionSelection = {
      fields: {
        user: {
          type: 'User',
          keyRaw: 'user(id: "1")',
          visible: true,
          modifiers: 'User',
          selection: {
            fields: {
              id: { type: 'ID', keyRaw: 'id', visible: true, modifiers: 'ID!' },
              name: { type: 'String', keyRaw: 'name', visible: true, modifiers: 'String!' },
            },
          },
        },
      },
    };

    const withSnap = createModularCache({ capabilities: { snapshot: snapshotCapability } });
    withSnap.write({
      selection,
      data: { user: { id: '1', name: 'Ada' } },
    });
    expect(hasSerializedCacheChanges(withSnap)).toBe(true);
    const changes = serializeCacheChanges(withSnap);
    expect(changes.full).toBe(true);
    const snapshot = serializeCache(withSnap);
    const encoded = serializeCacheJSON(withSnap);

    const target = createModularCache({ capabilities: { snapshot: snapshotCapability } });
    hydrateCache(target, snapshot);
    expect(target.read<{ user: { id: string; name: string } }>({ selection }).data).toEqual({
      user: { id: '1', name: 'Ada' },
    });

    const jsonTarget = createModularCache({ capabilities: { snapshot: snapshotCapability } });
    hydrateCacheJSON(jsonTarget, encoded);
    expect(jsonTarget.read<{ user: { id: string; name: string } }>({ selection }).data).toEqual({
      user: { id: '1', name: 'Ada' },
    });

    const missingTarget = createModularCache({ capabilities: { snapshot: snapshotCapability } });
    hydrateCacheMissing(missingTarget, snapshot);
    expect(missingTarget.read<{ user: { id: string; name: string } }>({ selection }).data).toEqual({
      user: { id: '1', name: 'Ada' },
    });

    const defaultCache = new Cache();
    defaultCache.hydrate(snapshot);
    expect(defaultCache.serialize()).toEqual(snapshot);

    const modularClient = createModularClient({
      fetch: async () => ({ data: { user: { id: '1', name: 'Ada' } } }),
    });
    expect(modularClient instanceof Client).toBe(true);

    class CustomCache extends Cache {}
    class CustomClient extends Client {}
    const customCache = new CustomCache();
    const customClient = new CustomClient({
      fetch: async () => ({ data: {} }),
    });
    expect(defaultCache instanceof CustomCache).toBe(false);
    expect(bare instanceof CustomCache).toBe(false);
    expect(customCache instanceof CustomCache).toBe(true);
    expect(customCache instanceof Cache).toBe(true);
    expect(modularClient instanceof CustomClient).toBe(false);
    expect(customClient instanceof CustomClient).toBe(true);
    expect(customClient instanceof Client).toBe(true);

    const defaultClient = createClient({
      fetch: async () => ({ data: { user: { id: '1', name: 'Ada' } } }),
    });
    defaultClient.hydrate(snapshot);
    expect(defaultClient.readQuery(queryArtifact(), { id: '1' }).data).toEqual({
      user: { id: '1', name: 'Ada' },
    });
  });

  it('separates @loading, @required, and @defer read hooks while keeping defaults unchanged', () => {
    const loadingSelection: SubscriptionSelection = {
      fields: {
        name: {
          type: 'String',
          keyRaw: 'name',
          visible: true,
          modifiers: 'String',
          loading: { kind: 'value' },
        },
      },
    };
    const bare = createModularCache();
    expect(bare.read({ selection: loadingSelection, loading: true }).data).toBeNull();

    const withLoading = createModularCache({ capabilities: { loading: loadingCapability } });
    const frame = withLoading.read<{ name: unknown }>({
      selection: loadingSelection,
      loading: true,
    }).data;
    expect(frame).not.toBeNull();
    expect(isPending(frame?.name)).toBe(true);

    const requiredSelection: SubscriptionSelection = {
      fields: {
        user: {
          type: 'User',
          keyRaw: 'user',
          visible: true,
          modifiers: 'User',
          nullable: true,
          selection: {
            fields: {
              id: { type: 'ID', keyRaw: 'id', visible: true, modifiers: 'ID!' },
              bio: {
                type: 'String',
                keyRaw: 'bio',
                visible: true,
                modifiers: 'String',
                required: true,
              },
            },
          },
        },
      },
    };
    const withRequired = createModularCache({ capabilities: { required: requiredReadCapability } });
    withRequired.write({
      selection: requiredSelection,
      data: { user: { id: '1', bio: null } },
    });
    const reqRead = withRequired.read<{ user: { id: string; bio: string | null } | null }>({
      selection: requiredSelection,
    });
    expect(reqRead.data).toEqual({ user: null });

    const deferSelection: SubscriptionSelection = {
      fields: {
        id: { type: 'ID', keyRaw: 'id', visible: true, modifiers: 'ID!' },
      },
      fragments: {
        Details: {
          arguments: {},
          defer: { kind: 'fragment', label: 'details', path: [], client: true },
        },
      },
    };
    const withDefer = createModularCache({ capabilities: { defer: deferReadCapability } });
    withDefer.write({ selection: deferSelection, data: { id: '1' } });
    const defRead = withDefer.read<Record<string, unknown>>({
      selection: deferSelection,
      deferredRequestId: 7,
      deferredBasePath: ['user'],
    });
    const marker: unknown = defRead.data?.[fragmentKey];
    const details: unknown =
      typeof marker === 'object' && marker !== null ? Reflect.get(marker, 'Details') : undefined;
    if (!isFragmentRef(details)) {
      throw new Error('Expected Details marker entry to be a FragmentReference');
    }
    expect(isClientDeferredReference(details)).toBe(true);
    expect(details.deferredOccurrence).toEqual({ requestId: 7, path: ['user'] });
  });

  it('drains queued deferred subscribers when another capability loads the shared lazy bundle and recovers after transient load failure', async () => {
    vi.resetModules();
    const { lazyClientDeferCapability, lazyListsCapability } = await import('../src/default-lazy.js');
    const { createModularClient: createFreshModularClient } = await import('../src/index.js');

    const client = createFreshModularClient({
      fetch: async () => ({ data: {} }),
      capabilities: {
        lists: lazyListsCapability,
        clientDefer: lazyClientDeferCapability,
      },
    });
    let streamedCalls = 0;
    const unsubscribe = lazyClientDeferCapability.subscribeStreamed(client, () => {
      streamedCalls += 1;
    });

    await lazyListsCapability.ensureLoaded(client.cache);
    lazyClientDeferCapability.hydratePendingDeferred(client, [
      { kind: 'fragment', label: 'bio', recordId: 'User:1', path: ['user'] },
    ]);
    lazyClientDeferCapability.applyStreamPatch(client, {
      v: 2,
      deferred: [{ recordId: 'User:1', label: 'bio', path: ['user'], status: 'ready' }],
      hasNext: false,
    });
    unsubscribe();
    client.dispose();
    expect(streamedCalls).toBeGreaterThan(0);

    vi.resetModules();
    const { windowRefetchCapability: realWindowRefetch } = await import(
      '../src/client-window-refetch.js'
    );
    let failNextLoad = true;
    vi.doMock('../src/default-lazy-bundle.js', () => {
      if (failNextLoad) {
        failNextLoad = false;
        throw new Error('transient chunk network error');
      }
      return {
        listsCapability: null,
        pagesCapability: null,
        optimisticCapability: null,
        clientDeferCapability: null,
        clientPagesCapability: null,
        clientRefetchCapability: null,
        windowRefetchCapability: realWindowRefetch,
      };
    });
    const listeners = new Map<string, Set<() => void>>();
    const prevWindow: unknown = Reflect.get(globalThis, 'window');
    Reflect.set(globalThis, 'window', {
      addEventListener: (event: string, listener: () => void) => {
        const set = listeners.get(event) ?? new Set<() => void>();
        set.add(listener);
        listeners.set(event, set);
      },
      removeEventListener: (event: string, listener: () => void) => {
        listeners.get(event)?.delete(listener);
      },
    });
    try {
      const freshLazy = await import('../src/default-lazy.js');
      const { createModularClient: createRetryClient } = await import('../src/index.js');
      let replyName = 'Initial';
      const retryClient = createRetryClient({
        fetch: async () => ({ data: { user: { id: '1', name: replyName } } }),
        refetchOnFocus: true,
        capabilities: { windowRefetch: freshLazy.lazyWindowRefetchCapability },
      });
      const artifact = queryArtifact();
      const store = retryClient.observe({ artifact, variables: { id: '1' } });
      const stopObserving = store.subscribe(() => undefined);
      await expect(
        freshLazy.lazyListsCapability.ensureLoaded(retryClient.cache),
      ).rejects.toBeInstanceOf(Error);
      await Promise.resolve();
      await store.send({ variables: { id: '1' } });
      expect(store.state.data).toEqual({ user: { id: '1', name: 'Initial' } });
      expect(listeners.get('focus')?.size ?? 0).toBe(0);

      replyName = 'RefreshedAfterRecovery';
      const store2 = retryClient.observe({ artifact, variables: { id: '2' } });
      const stopObserving2 = store2.subscribe(() => undefined);
      await vi.waitFor(() => {
        expect(listeners.get('focus')?.size ?? 0).toBeGreaterThan(0);
      });
      for (const listener of listeners.get('focus') ?? []) {
        listener();
      }
      await vi.waitFor(() => {
        expect(store.state.data).toEqual({ user: { id: '1', name: 'RefreshedAfterRecovery' } });
      });
      stopObserving();
      stopObserving2();
      retryClient.dispose();
    } finally {
      vi.doUnmock('../src/default-lazy-bundle.js');
      vi.resetModules();
      if (prevWindow === undefined) {
        Reflect.deleteProperty(globalThis, 'window');
      } else {
        Reflect.set(globalThis, 'window', prevWindow);
      }
    }
  });
});

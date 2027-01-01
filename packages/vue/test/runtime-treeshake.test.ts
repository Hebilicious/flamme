// @vitest-environment node
/**
 * Bundle/tree-shaking and browser-production runtime proofs for FLM-283:
 * 1. A standard Vue SPA using `createFlamme`, `createFetchTransport`, `useQuery`, `useMutation`,
 *    `useFragment`, and `virtual:flamme/runtime` (with `export * from '@flamme-graphql/runtime'`)
 *    bundles 0 eager bytes of unused optional runtime subsystems and 0 total bytes of SSR/dev-only
 *    modules.
 * 2. Executing the built Vite production browser bundle (`import.meta.env.PROD && !SSR`) handles
 *    cold `@list` reads, hydrated mixed embedded `@list` snapshots, and `clearData()` during lazy
 *    list loading without throwing or leaking stale writes across account switches.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { build } from 'vite';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const TMP_ROOT = join(REPO_ROOT, '.tmp');
const VUE_PACKAGE_ENTRY = join(REPO_ROOT, 'packages/vue/src/index.ts');
const RUNTIME_PACKAGE_ENTRY = join(REPO_ROOT, 'packages/runtime/src/index.ts');

const OPTIONAL_EAGER_MODULES = [
  'packages/runtime/src/missing.ts',
  'packages/runtime/src/deferred-tracker.ts',
  'packages/runtime/src/incremental.ts',
  'packages/runtime/src/network/incremental.ts',
  'packages/runtime/src/optimistic.ts',
  'packages/runtime/src/cache/lists.ts',
  'packages/runtime/src/cache/pages.ts',
  'packages/runtime/src/ssr-stream.ts',
  'packages/runtime/src/plugins/subscription.ts',
  'packages/runtime/src/sync-fallbacks.ts',
  'packages/vue/src/deferred.ts',
] as const;

const FULLY_ELIMINATED_MODULES = [
  'packages/runtime/src/causality.ts',
  'packages/runtime/src/ssr-stream.ts',
  'packages/runtime/src/sync-fallbacks.ts',
  'packages/vue/src/deferred.ts',
  'packages/vue/src/devtools.ts',
] as const;

function generatedVirtualRuntimeSource(): string {
  return [
    "export * from '@flamme-graphql/runtime';",
    '',
    "export const COMPILER_VERSION = '0.0.0';",
    "export const RUNTIME_VERSION = '0.0.0';",
    "export const schemaHash = 'spa-schema-hash';",
    'export const cacheKeys: Readonly<Record<string, readonly string[]>> = {',
    "  User: ['id'],",
    '};',
    'export const cacheMerge: readonly string[] = [];',
    "export const defaultKeys: readonly string[] = ['id'];",
    "export const snapshotScope = 'spa-scope';",
    'export const scalars = {};',
    '',
  ].join('\n');
}

async function withProdTempDir<T>(prefix: string, run: (dir: string) => Promise<T>): Promise<T> {
  mkdirSync(TMP_ROOT, { recursive: true });
  const dir = mkdtempSync(join(TMP_ROOT, prefix));
  const previousNodeEnv = process.env['NODE_ENV'];
  process.env['NODE_ENV'] = 'production';
  try {
    return await run(dir);
  } finally {
    if (previousNodeEnv === undefined) {
      delete process.env['NODE_ENV'];
    } else {
      process.env['NODE_ENV'] = previousNodeEnv;
    }
    rmSync(dir, { recursive: true, force: true });
  }
}

async function callExportedProbe(mod: unknown, name: string): Promise<object> {
  const fn: unknown = typeof mod === 'object' && mod !== null ? Reflect.get(mod, name) : null;
  if (typeof fn !== 'function') {
    throw new Error(`Browser-prod probe bundle did not export ${name}`);
  }
  const value: unknown = await Reflect.apply(fn, undefined, []);
  if (typeof value !== 'object' || value === null) {
    throw new Error(`${name} returned an unexpected value`);
  }
  return value;
}

async function buildStandardSpaBundle(): Promise<{
  readonly eagerBytes: number;
  readonly eagerCode: string;
  readonly eagerModuleBytes: ReadonlyMap<string, number>;
  readonly allModuleBytes: ReadonlyMap<string, number>;
  readonly warnings: readonly { readonly code?: string; readonly message: string }[];
}> {
  return withProdTempDir('flamme-runtime-treeshake-', async (dir) => {
    const entry = join(dir, 'entry.ts');
    writeFileSync(
      entry,
      [
        "import { createApp, h } from 'vue';",
        "import { createFetchTransport } from '@flamme-graphql/runtime';",
        "import { createFlamme, useFragment, useMutation, useQuery } from '@flamme-graphql/vue';",
        "import { cacheKeys, cacheMerge, defaultKeys, scalars, snapshotScope } from 'virtual:flamme/runtime';",
        'function boot(q: any, m: any, f: any, ref: any) {',
        '  const flamme = createFlamme({',
        "    fetch: createFetchTransport({ url: '/graphql' }),",
        '    keys: cacheKeys,',
        '    mergeTypes: cacheMerge,',
        '    defaultKeys,',
        '    scalars,',
        '    scope: snapshotScope,',
        '  });',
        '  const app = createApp({',
        '    setup() {',
        '      const qr = useQuery(q);',
        '      const mr = useMutation(m);',
        '      const fr = useFragment(f, () => ref);',
        "      return () => h('div', [qr.data.value, mr.data.value, fr.data.value]);",
        '    },',
        '  });',
        '  app.use(flamme);',
        '  return app;',
        '}',
        'Reflect.set(globalThis, "__flammeSpaBoot", boot);',
      ].join('\n'),
      'utf8',
    );
    return buildAndMeasureSpa(dir, entry);
  });
}

async function buildLazyQueryRouteBundle(): Promise<{
  readonly eagerBytes: number;
  readonly eagerCode: string;
  readonly eagerModuleBytes: ReadonlyMap<string, number>;
  readonly allModuleBytes: ReadonlyMap<string, number>;
  readonly warnings: readonly { readonly code?: string; readonly message: string }[];
}> {
  return withProdTempDir('flamme-lazy-route-split-', async (dir) => {
    const entry = join(dir, 'entry.ts');
    const lazyRoute = join(dir, 'lazy-route.ts');
    writeFileSync(
      lazyRoute,
      [
        "import { h } from 'vue';",
        "import { useQuery } from '@flamme-graphql/vue';",
        'export function LazyRoute(q: any) {',
        '  const qr = useQuery(q);',
        "  return () => h('section', [qr.data.value]);",
        '}',
      ].join('\n'),
      'utf8',
    );
    writeFileSync(
      entry,
      [
        "import { createApp, h } from 'vue';",
        "import { createFetchTransport } from '@flamme-graphql/runtime';",
        "import { createFlamme } from '@flamme-graphql/vue';",
        "const loadLazyRoute = () => import('./lazy-route.ts');",
        'function boot() {',
        '  const flamme = createFlamme({',
        "    fetch: createFetchTransport({ url: '/graphql' }),",
        '  });',
        "  const app = createApp({ render: () => h('div') });",
        '  app.use(flamme);',
        '  return { app, loadLazyRoute };',
        '}',
        'Reflect.set(globalThis, "__flammeLazySpaBoot", boot);',
      ].join('\n'),
      'utf8',
    );
    return buildAndMeasureSpa(dir, entry);
  });
}

async function buildAndMeasureSpa(
  dir: string,
  entry: string,
  options?: {
    readonly minify?: boolean;
    readonly define?: Record<string, string>;
  },
): Promise<{
  readonly eagerBytes: number;
  readonly eagerCode: string;
  readonly allCode: string;
  readonly chunkCount: number;
  readonly eagerModuleBytes: ReadonlyMap<string, number>;
  readonly allModuleBytes: ReadonlyMap<string, number>;
  readonly warnings: readonly { readonly code?: string; readonly message: string }[];
}> {
  const warnings: { readonly code?: string; readonly message: string }[] = [];
  const result = await build({
    root: dir,
    configFile: false,
    logLevel: 'silent',
    mode: 'production',
    ...(options?.define === undefined ? {} : { define: options.define }),
    plugins: [
      {
        name: 'flamme-virtual-runtime',
        enforce: 'pre',
        resolveId(source) {
          if (source === 'virtual:flamme/runtime') {
            return '\0flamme:runtime.ts';
          }
          return null;
        },
        load(id) {
          return id === '\0flamme:runtime.ts' ? generatedVirtualRuntimeSource() : null;
        },
      },
    ],
    resolve: {
      alias: [
        { find: /^@flamme-graphql\/vue$/, replacement: VUE_PACKAGE_ENTRY },
        { find: /^@flamme-graphql\/runtime$/, replacement: RUNTIME_PACKAGE_ENTRY },
      ],
    },
    build: {
      write: false,
      minify: options?.minify ?? false,
      rollupOptions: {
        input: entry,
        external: ['vue'],
        onwarn(warning) {
          warnings.push({
            ...(warning.code === undefined ? {} : { code: warning.code }),
            message: warning.message,
          });
        },
      },
    },
  });
  const output = Array.isArray(result) ? result[0] : result;
  if (output === undefined || !('output' in output)) {
    throw new Error('Vite build produced no bundle output');
  }
  const chunks = output.output.filter((chunk) => chunk.type === 'chunk');
  const byFile = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
  const entryChunk = chunks.find((chunk) => chunk.isEntry);
  if (entryChunk === undefined) {
    throw new Error('Vite build produced no entry chunk');
  }

  const eagerFiles = new Set<string>();
  const visitEager = (fileName: string): void => {
    if (eagerFiles.has(fileName)) {
      return;
    }
    const chunk = byFile.get(fileName);
    if (chunk === undefined) {
      return;
    }
    eagerFiles.add(fileName);
    for (const imported of chunk.imports) {
      visitEager(imported);
    }
  };
  visitEager(entryChunk.fileName);

  const normalize = (id: string): string =>
    id.replaceAll('\\', '/').replace(`${REPO_ROOT.replaceAll('\\', '/')}/`, '');

  let eagerBytes = 0;
  let eagerCode = '';
  const eagerModuleBytes = new Map<string, number>();
  for (const fileName of eagerFiles) {
    const chunk = byFile.get(fileName);
    if (chunk === undefined) {
      continue;
    }
    eagerBytes += chunk.code.length;
    eagerCode += chunk.code;
    for (const [id, mod] of Object.entries(chunk.modules)) {
      const key = normalize(id);
      eagerModuleBytes.set(key, (eagerModuleBytes.get(key) ?? 0) + mod.renderedLength);
    }
  }

  let allCode = '';
  const allModuleBytes = new Map<string, number>();
  for (const chunk of chunks) {
    allCode += chunk.code;
    for (const [id, mod] of Object.entries(chunk.modules)) {
      const key = normalize(id);
      allModuleBytes.set(key, (allModuleBytes.get(key) ?? 0) + mod.renderedLength);
    }
  }

  return {
    eagerBytes,
    eagerCode,
    allCode,
    chunkCount: chunks.length,
    eagerModuleBytes,
    allModuleBytes,
    warnings,
  };
}

async function buildMultiChunkRouteBundle(): Promise<
  Awaited<ReturnType<typeof buildAndMeasureSpa>>
> {
  return withProdTempDir('flamme-multi-chunk-dev-dce-', async (dir) => {
    const routeA = join(dir, 'route-a.ts');
    const routeB = join(dir, 'route-b.ts');
    const entry = join(dir, 'entry.ts');
    writeFileSync(
      routeA,
      [
        "import { h } from 'vue';",
        "import { useFragment, useQuery } from '@flamme-graphql/vue';",
        'export function RouteA(q: any, f: any, ref: any) {',
        '  const qr = useQuery(q);',
        '  const fr = useFragment(f, () => ref);',
        "  return () => h('section', [qr.data.value, fr.data.value]);",
        '}',
      ].join('\n'),
      'utf8',
    );
    writeFileSync(
      routeB,
      [
        "import { h } from 'vue';",
        "import { useMutation, useSubscription } from '@flamme-graphql/vue';",
        'export function RouteB(m: any, s: any) {',
        '  const mr = useMutation(m);',
        '  const sr = useSubscription(s);',
        "  return () => h('section', [mr.data.value, sr.data.value]);",
        '}',
      ].join('\n'),
      'utf8',
    );
    writeFileSync(
      entry,
      [
        "import { createApp, h } from 'vue';",
        "import { createFetchTransport } from '@flamme-graphql/runtime';",
        "import { createFlamme } from '@flamme-graphql/vue';",
        "const routes = [() => import('./route-a.ts'), () => import('./route-b.ts')];",
        'function boot() {',
        '  const flamme = createFlamme({',
        "    fetch: createFetchTransport({ url: '/graphql' }),",
        '  });',
        "  const app = createApp({ render: () => h('div') });",
        '  app.use(flamme);',
        '  return { app, routes };',
        '}',
        'Reflect.set(globalThis, "__flammeMultiChunkBoot", boot);',
      ].join('\n'),
      'utf8',
    );
    return buildAndMeasureSpa(dir, entry, {
      minify: true,
      define: {
        'import.meta.env.VITE_RUNTIME_PROBE': 'globalThis.__FLAMME_ENV_PROBE__',
      },
    });
  });
}

async function runBrowserProdListProbe(): Promise<{
  readonly coldData: unknown;
  readonly coldPartial: boolean;
  readonly hydratedItems: unknown;
  readonly hydratedMixed: unknown;
  readonly clearedDuringLazyImport: boolean;
  readonly afterAccountSwitchData: unknown;
  readonly loadedFromNetwork: unknown;
  readonly optimisticIdStamped: boolean;
  readonly remappedRealId: unknown;
}> {
  return withProdTempDir('flamme-browser-prod-exec-', async (dir) => {
    const outDir = join(dir, 'dist');
    const entry = join(dir, 'probe.ts');
    writeFileSync(
      entry,
      [
        "import { createClient, isOptimisticId, type Artifact } from '@flamme-graphql/runtime';",
        "const ITEMS_QUERY: Artifact<'query', { readonly items: readonly { readonly id: string; readonly name: string }[] }> = {",
        "  name: 'ItemsQuery',",
        "  kind: 'query',",
        "  hash: 'items-list-hash',",
        "  raw: 'query ItemsQuery { items { id name } }',",
        "  rootType: 'Query',",
        '  selection: {',
        '    fields: {',
        '      items: {',
        "        type: 'Item',",
        "        modifiers: '[Item!]!',",
        "        keyRaw: 'items',",
        '        visible: true,',
        "        list: { name: 'All_Items', connection: false },",
        '        selection: {',
        '          fields: {',
        "            __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },",
        "            id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },",
        "            name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },",
        '          },',
        '        },',
        '      },',
        '    },',
        '  },',
        '  stripVariables: [],',
        '  pluginData: {},',
        '};',
        "const MIXED_FEED_QUERY: Artifact<'query', { readonly panel: { readonly feed: readonly unknown[] } }> = {",
        "  name: 'MixedFeedQuery',",
        "  kind: 'query',",
        "  hash: 'mixed-feed-hash',",
        "  raw: 'query MixedFeedQuery { panel { feed { __typename ... on Item { id name } ... on Banner { title } } } }',",
        "  rootType: 'Query',",
        '  selection: {',
        '    fields: {',
        '      panel: {',
        "        type: 'Panel',",
        "        modifiers: 'Panel!',",
        "        keyRaw: 'panel',",
        '        visible: true,',
        '        selection: {',
        '          fields: {',
        '            feed: {',
        "              type: 'FeedEntry',",
        "              modifiers: '[FeedEntry]!',",
        "              keyRaw: 'feed',",
        '              visible: true,',
        "              list: { name: 'Mixed_Feed', connection: false },",
        '              selection: {',
        '                fields: {',
        "                  __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename', visible: true },",
        '                },',
        '              },',
        '              abstractFields: {',
        '                Item: {',
        '                  fields: {',
        "                    __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename', visible: true },",
        "                    id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },",
        "                    name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },",
        '                  },',
        '                },',
        '                Banner: {',
        '                  fields: {',
        "                    __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename', visible: true },",
        "                    title: { type: 'String', modifiers: 'String!', keyRaw: 'title', visible: true },",
        '                  },',
        '                },',
        '              },',
        '            },',
        '          },',
        '        },',
        '      },',
        '    },',
        '  },',
        '  stripVariables: [],',
        '  pluginData: {},',
        '};',
        'export function runHydrationProbe() {',
        '  const hydratedClient = createClient({',
        "    keys: { Item: ['id'], Panel: [], Banner: [] },",
        "    scope: 'prod-probe',",
        '    fetch: async () => ({ data: { items: [] } }),',
        '  });',
        '  const cold = hydratedClient.readQuery(ITEMS_QUERY, {});',
        '  hydratedClient.hydrate({',
        '    v: 2,',
        "    compiler: '0.0.0',",
        "    scope: 'prod-probe',",
        '    fetchedAt: Date.now(),',
        '    records: {',
        "      'Item:10': { __typename: 'Item', id: '10', name: 'HydratedItem' },",
        "      _ROOT_: { panel: { feed: ['Item:10', null, { __typename: 'Banner', title: 'Promo' }] } },",
        '    },',
        '    links: {',
        "      _ROOT_: { items: ['Item:10'] },",
        "      'List:All_Items': { ids: ['Item:10'] },",
        "      'List:Mixed_Feed': { ids: ['Item:10'] },",
        '    },',
        '    lists: {',
        "      All_Items: { type: 'Item', connection: false, ids: ['Item:10'] },",
        "      Mixed_Feed: { type: 'FeedEntry', connection: false, ids: ['Item:10'] },",
        '    },',
        '    pages: {},',
        '  });',
        '  const hydrated = hydratedClient.readQuery(ITEMS_QUERY, {});',
        '  const hydratedMixed = hydratedClient.readQuery(MIXED_FEED_QUERY, {});',
        '  hydratedClient.dispose();',
        '  return {',
        '    coldData: cold.data,',
        '    coldPartial: cold.partial,',
        '    hydratedItems: hydrated.data?.items ?? null,',
        '    hydratedMixed: hydratedMixed.data?.panel?.feed ?? null,',
        '  };',
        '}',
        'export async function runAccountSwitchProbe() {',
        '  let clearedDuringLazyImport = false;',
        '  let calls = 0;',
        '  const client = createClient({',
        "    keys: { Item: ['id'] },",
        '    fetch: () => {',
        '      calls += 1;',
        '      if (calls === 1) {',
        '        return Promise.resolve({',
        "          data: { items: [{ __typename: 'Item', id: '1', name: 'AccountA' }] },",
        '        });',
        '      }',
        '      return Promise.resolve({',
        "        data: { items: [{ __typename: 'Item', id: '2', name: 'AccountB' }] },",
        '      });',
        '    },',
        '  });',
        "  Reflect.set(globalThis, '__flammeOnListsChunkEval', () => {",
        '    clearedDuringLazyImport = true;',
        '    client.cache.clearData();',
        '  });',
        '  try {',
        '    await client.query(ITEMS_QUERY, { variables: {} }).catch(() => undefined);',
        '  } finally {',
        "    Reflect.deleteProperty(globalThis, '__flammeOnListsChunkEval');",
        '  }',
        '  const afterAccountSwitch = client.readQuery(ITEMS_QUERY, {});',
        "  const loaded = await client.query(ITEMS_QUERY, { variables: {}, policy: 'NetworkOnly' });",
        '  client.dispose();',
        '  return {',
        '    clearedDuringLazyImport,',
        '    afterAccountSwitchData: afterAccountSwitch.data,',
        '    loadedFromNetwork: loaded.data?.items ?? null,',
        '  };',
        '}',
        'export async function runOptimisticKeyProbe() {',
        "  const CREATE_ITEM: Artifact<'mutation', { readonly createItem: { readonly id: string; readonly name: string } }> = {",
        "    name: 'CreateItem',",
        "    kind: 'mutation',",
        "    hash: 'create-item-opt-key-hash',",
        "    raw: 'mutation CreateItem { createItem { id name } }',",
        "    rootType: 'Mutation',",
        '    optimisticKeys: true,',
        '    selection: {',
        '      fields: {',
        '        createItem: {',
        "          type: 'Item',",
        "          modifiers: 'Item!',",
        "          keyRaw: 'createItem',",
        '          visible: true,',
        '          selection: {',
        '            fields: {',
        "              __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },",
        "              id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true, optimisticKey: true },",
        "              name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },",
        '            },',
        '          },',
        '        },',
        '      },',
        '    },',
        '    stripVariables: [],',
        '    pluginData: {},',
        '  };',
        '  let resolveServer!: (value: { readonly data: Record<string, unknown> }) => void;',
        '  let markFetchStarted!: () => void;',
        '  const fetchStarted = new Promise<void>((resolve) => { markFetchStarted = resolve; });',
        '  const client = createClient({',
        "    keys: { Item: ['id'] },",
        '    fetch: () => new Promise((resolve) => { resolveServer = resolve; markFetchStarted(); }),',
        '  });',
        '  const store = client.observe({ artifact: CREATE_ITEM, variables: {} });',
        '  const pending = store.send({',
        '    variables: {},',
        "    optimistic: { createItem: { __typename: 'Item', name: 'NewItem' } },",
        '  });',
        '  await fetchStarted;',
        '  const optimisticIdStamped = isOptimisticId(store.state.data?.createItem?.id);',
        "  resolveServer({ data: { createItem: { __typename: 'Item', id: '99', name: 'NewItem' } } });",
        '  const settled = await pending;',
        '  client.dispose();',
        '  return {',
        '    optimisticIdStamped,',
        '    remappedRealId: settled.data?.createItem?.id ?? null,',
        '  };',
        '}',
      ].join('\n'),
      'utf8',
    );
    await build({
      root: dir,
      configFile: false,
      logLevel: 'silent',
      mode: 'production',
      plugins: [
        {
          name: 'instrument-lists-lazy-eval',
          transform(code, id) {
            if (id.replaceAll('\\', '/').endsWith('/packages/runtime/src/cache/lists.ts')) {
              return `Reflect.get(globalThis, '__flammeOnListsChunkEval')?.();\n${code}`;
            }
            return null;
          },
        },
      ],
      resolve: {
        alias: [{ find: /^@flamme-graphql\/runtime$/, replacement: RUNTIME_PACKAGE_ENTRY }],
      },
      build: {
        outDir,
        minify: false,
        lib: {
          entry,
          formats: ['es'],
          fileName: 'probe',
        },
      },
    });
    const baseUrl = pathToFileURL(join(outDir, 'probe.js')).href;
    const switchOutcome = await callExportedProbe(
      await import(`${baseUrl}?case=account-switch`),
      'runAccountSwitchProbe',
    );
    const hydrationOutcome = await callExportedProbe(
      await import(`${baseUrl}?case=hydration`),
      'runHydrationProbe',
    );
    const optimisticKeyOutcome = await callExportedProbe(
      await import(`${baseUrl}?case=optimistic-key`),
      'runOptimisticKeyProbe',
    );
    return {
      coldData: Reflect.get(hydrationOutcome, 'coldData'),
      coldPartial: Reflect.get(hydrationOutcome, 'coldPartial') === true,
      hydratedItems: Reflect.get(hydrationOutcome, 'hydratedItems'),
      hydratedMixed: Reflect.get(hydrationOutcome, 'hydratedMixed'),
      clearedDuringLazyImport: Reflect.get(switchOutcome, 'clearedDuringLazyImport') === true,
      afterAccountSwitchData: Reflect.get(switchOutcome, 'afterAccountSwitchData'),
      loadedFromNetwork: Reflect.get(switchOutcome, 'loadedFromNetwork'),
      optimisticIdStamped: Reflect.get(optimisticKeyOutcome, 'optimisticIdStamped') === true,
      remappedRealId: Reflect.get(optimisticKeyOutcome, 'remappedRealId'),
    };
  });
}

describe('FLM-283: optional @flamme-graphql/runtime tree-shaking', () => {
  it('bundles 0 eager bytes of unused optional runtime subsystems and virtual:flamme/runtime re-exports', async () => {
    const report = await buildStandardSpaBundle();
    expect(report.eagerBytes).toBeGreaterThan(50_000);

    for (const modulePath of OPTIONAL_EAGER_MODULES) {
      expect(report.eagerModuleBytes.get(modulePath) ?? 0, `${modulePath} eager bytes`).toBe(0);
    }

    for (const modulePath of FULLY_ELIMINATED_MODULES) {
      expect(report.allModuleBytes.get(modulePath) ?? 0, `${modulePath} total bytes`).toBe(0);
    }

    expect(report.eagerCode).not.toContain('console.warn');
    expect(report.eagerCode).not.toMatch(/(?<!function\s)\bdevWarn\s*\(/u);
    expect(report.eagerCode).not.toMatch(/(?<!function\s)\bwarnOnce\s*\(/u);
  });

  it('splits a lazy-route useQuery without eager optional modules or circular chunk warnings on cursorHandlers/offsetHandlers', async () => {
    const report = await buildLazyQueryRouteBundle();

    expect(report.eagerModuleBytes.get('packages/vue/src/query.ts') ?? 0).toBe(0);
    expect(report.allModuleBytes.get('packages/vue/src/query.ts') ?? 0).toBeGreaterThan(0);

    for (const modulePath of OPTIONAL_EAGER_MODULES) {
      expect(report.eagerModuleBytes.get(modulePath) ?? 0, `${modulePath} eager bytes`).toBe(0);
    }

    expect(report.eagerCode).not.toContain('console.warn');
    expect(report.eagerCode).not.toMatch(/(?<!function\s)\bdevWarn\s*\(/u);
    expect(report.eagerCode).not.toMatch(/(?<!function\s)\bwarnOnce\s*\(/u);

    const circularChunkWarnings = report.warnings.filter(
      (warning) =>
        warning.code === 'CYCLIC_CROSS_CHUNK_REEXPORT' ||
        warning.message.includes('cursorHandlers') ||
        warning.message.includes('offsetHandlers'),
    );
    expect(circularChunkWarnings).toEqual([]);
  });

  it('folds DEV to false before chunk splitting in multi-chunk Vite 8 builds so causality, devtools, and DEV warnings are 0 bytes across all chunks', async () => {
    const report = await buildMultiChunkRouteBundle();
    expect(report.chunkCount).toBeGreaterThan(2);

    for (const modulePath of FULLY_ELIMINATED_MODULES) {
      expect(report.allModuleBytes.get(modulePath) ?? 0, `${modulePath} total bytes`).toBe(0);
    }
    for (const modulePath of OPTIONAL_EAGER_MODULES) {
      expect(report.eagerModuleBytes.get(modulePath) ?? 0, `${modulePath} eager bytes`).toBe(0);
    }

    expect(report.allCode).not.toContain('__FLAMME_ENV_PROBE__');
    expect(report.allCode).not.toContain('An optimistic update for');
    expect(report.allCode).not.toContain('console.warn');
    expect(report.allCode).not.toContain('FLM4007');
    expect(report.allCode).not.toContain('FLM4008');
  });

  it('handles cold @list reads, hydrated mixed @list snapshots, and account switches during lazy loading in a Vite browser production build', async () => {
    const outcome = await runBrowserProdListProbe();
    expect(outcome.coldData).toBeNull();
    expect(outcome.coldPartial).toBe(true);
    expect(outcome.hydratedItems).toEqual([{ id: '10', name: 'HydratedItem' }]);
    expect(outcome.hydratedMixed).toEqual([
      { __typename: 'Item', id: '10', name: 'HydratedItem' },
      null,
      { __typename: 'Banner', title: 'Promo' },
    ]);
    expect(outcome.clearedDuringLazyImport).toBe(true);
    expect(outcome.afterAccountSwitchData).toBeNull();
    expect(outcome.loadedFromNetwork).toEqual([{ id: '2', name: 'AccountB' }]);
    expect(outcome.optimisticIdStamped).toBe(true);
    expect(outcome.remappedRealId).toBe('99');
  });
});

// @vitest-environment node
/**
 * Bundle/tree-shaking and browser-production runtime proofs for FLM-283:
 * 1. A standard Vue SPA using `createFlamme`, `createFetchTransport`, `useQuery`, `useMutation`,
 *    `useFragment`, and `virtual:flamme/runtime` (with `export * from '@flamme-graphql/runtime'`)
 *    bundles 0 eager bytes of unused optional runtime subsystems and 0 total bytes of SSR/dev-only
 *    modules.
 * 2. Executing the built Vite production browser bundle (`import.meta.env.PROD && !SSR`) handles
 *    cold `@list` reads, hydrated `@list` snapshots, and `clearData()` during lazy list loading
 *    without throwing or leaking stale writes across account switches.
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
  'packages/runtime/src/cache/lists.ts',
  'packages/runtime/src/cache/pages.ts',
  'packages/runtime/src/ssr-stream.ts',
  'packages/runtime/src/plugins/subscription.ts',
  'packages/runtime/src/sync-fallbacks.ts',
  'packages/vue/src/deferred.ts',
] as const;

const FULLY_ELIMINATED_MODULES = [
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

async function buildStandardSpaBundle(): Promise<{
  readonly eagerBytes: number;
  readonly eagerModuleBytes: ReadonlyMap<string, number>;
  readonly allModuleBytes: ReadonlyMap<string, number>;
}> {
  mkdirSync(TMP_ROOT, { recursive: true });
  const dir = mkdtempSync(join(TMP_ROOT, 'flamme-runtime-treeshake-'));
  const previousNodeEnv = process.env['NODE_ENV'];
  process.env['NODE_ENV'] = 'production';
  try {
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
    const result = await build({
      root: dir,
      configFile: false,
      logLevel: 'silent',
      mode: 'production',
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
        minify: false,
        rollupOptions: {
          input: entry,
          external: ['vue'],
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
    const eagerModuleBytes = new Map<string, number>();
    for (const fileName of eagerFiles) {
      const chunk = byFile.get(fileName);
      if (chunk === undefined) {
        continue;
      }
      eagerBytes += chunk.code.length;
      for (const [id, mod] of Object.entries(chunk.modules)) {
        const key = normalize(id);
        eagerModuleBytes.set(key, (eagerModuleBytes.get(key) ?? 0) + mod.renderedLength);
      }
    }

    const allModuleBytes = new Map<string, number>();
    for (const chunk of chunks) {
      for (const [id, mod] of Object.entries(chunk.modules)) {
        const key = normalize(id);
        allModuleBytes.set(key, (allModuleBytes.get(key) ?? 0) + mod.renderedLength);
      }
    }

    return { eagerBytes, eagerModuleBytes, allModuleBytes };
  } finally {
    if (previousNodeEnv === undefined) {
      delete process.env['NODE_ENV'];
    } else {
      process.env['NODE_ENV'] = previousNodeEnv;
    }
    rmSync(dir, { recursive: true, force: true });
  }
}

async function runBrowserProdListProbe(): Promise<{
  readonly coldData: unknown;
  readonly coldPartial: boolean;
  readonly hydratedItems: unknown;
  readonly afterAccountSwitchData: unknown;
  readonly loadedFromNetwork: unknown;
}> {
  mkdirSync(TMP_ROOT, { recursive: true });
  const dir = mkdtempSync(join(TMP_ROOT, 'flamme-browser-prod-exec-'));
  const outDir = join(dir, 'dist');
  const previousNodeEnv = process.env['NODE_ENV'];
  process.env['NODE_ENV'] = 'production';
  try {
    const entry = join(dir, 'probe.ts');
    writeFileSync(
      entry,
      [
        "import { createClient, type Artifact } from '@flamme-graphql/runtime';",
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
        'export async function runProbe() {',
        '  let resolveFirst: ((value: any) => void) | null = null;',
        '  let markFirstStarted: (() => void) | null = null;',
        '  const firstStarted = new Promise<void>((resolve) => {',
        '    markFirstStarted = resolve;',
        '  });',
        '  let calls = 0;',
        '  const client = createClient({',
        "    keys: { Item: ['id'] },",
        '    fetch: () => {',
        '      calls += 1;',
        '      if (calls === 1) {',
        '        markFirstStarted?.();',
        '        return new Promise((resolve) => {',
        '          resolveFirst = resolve;',
        '        });',
        '      }',
        '      return Promise.resolve({',
        "        data: { items: [{ __typename: 'Item', id: '2', name: 'AccountB' }] },",
        '      });',
        '    },',
        '  });',
        '  const cold = client.readQuery(ITEMS_QUERY, {});',
        '  const firstQuery = client.query(ITEMS_QUERY, { variables: {} });',
        '  await firstStarted;',
        '  resolveFirst?.({',
        "    data: { items: [{ __typename: 'Item', id: '1', name: 'AccountA' }] },",
        '  });',
        '  client.cache.clearData();',
        '  await firstQuery.catch(() => undefined);',
        '  const afterAccountSwitch = client.readQuery(ITEMS_QUERY, {});',
        '  const hydratedClient = createClient({',
        "    keys: { Item: ['id'] },",
        "    scope: 'prod-probe',",
        '    fetch: async () => ({ data: { items: [] } }),',
        '  });',
        '  hydratedClient.hydrate({',
        '    v: 2,',
        "    compiler: '0.0.0',",
        "    scope: 'prod-probe',",
        '    fetchedAt: Date.now(),',
        '    records: {',
        "      'Item:10': { __typename: 'Item', id: '10', name: 'HydratedItem' },",
        '    },',
        '    links: {',
        "      _ROOT_: { items: ['Item:10'] },",
        "      'List:All_Items': { ids: ['Item:10'] },",
        '    },',
        '    lists: {',
        "      All_Items: { type: 'Item', connection: false, ids: ['Item:10'] },",
        '    },',
        '    pages: {},',
        '  });',
        '  const hydrated = hydratedClient.readQuery(ITEMS_QUERY, {});',
        "  const loaded = await client.query(ITEMS_QUERY, { variables: {}, policy: 'NetworkOnly' });",
        '  client.dispose();',
        '  hydratedClient.dispose();',
        '  return {',
        '    coldData: cold.data,',
        '    coldPartial: cold.partial,',
        '    hydratedItems: hydrated.data?.items ?? null,',
        '    afterAccountSwitchData: afterAccountSwitch.data,',
        '    loadedFromNetwork: loaded.data?.items ?? null,',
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
    const mod: unknown = await import(pathToFileURL(join(outDir, 'probe.js')).href);
    const runProbe: unknown =
      typeof mod === 'object' && mod !== null ? Reflect.get(mod, 'runProbe') : undefined;
    if (typeof runProbe !== 'function') {
      throw new Error('Browser-prod probe bundle did not export runProbe');
    }
    const outcome: unknown = await Promise.resolve(runProbe());
    if (typeof outcome !== 'object' || outcome === null) {
      throw new Error('Browser-prod probe returned an unexpected value');
    }
    return {
      coldData: Reflect.get(outcome, 'coldData'),
      coldPartial: Reflect.get(outcome, 'coldPartial') === true,
      hydratedItems: Reflect.get(outcome, 'hydratedItems'),
      afterAccountSwitchData: Reflect.get(outcome, 'afterAccountSwitchData'),
      loadedFromNetwork: Reflect.get(outcome, 'loadedFromNetwork'),
    };
  } finally {
    if (previousNodeEnv === undefined) {
      delete process.env['NODE_ENV'];
    } else {
      process.env['NODE_ENV'] = previousNodeEnv;
    }
    rmSync(dir, { recursive: true, force: true });
  }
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
  });

  it('handles cold @list reads, hydrated @list snapshots, and account switches during lazy loading in a Vite browser production build', async () => {
    const outcome = await runBrowserProdListProbe();
    expect(outcome.coldData).toBeNull();
    expect(outcome.coldPartial).toBe(true);
    expect(outcome.afterAccountSwitchData).toBeNull();
    expect(outcome.hydratedItems).toEqual([{ id: '10', name: 'HydratedItem' }]);
    expect(outcome.loadedFromNetwork).toEqual([{ id: '2', name: 'AccountB' }]);
  });
});

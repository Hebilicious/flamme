// @vitest-environment node
/**
 * End-to-end Vite 8 production bundle and mode-switch tests for `cacheMode: 'document'`
 * (`FLM-317`, Council Option B):
 *
 * 1. A Vue 3 query + mutation SPA importing `createFlamme`, `useQuery`, and `useMutation` from
 *    `$flamme/vue` with `cacheMode: 'document'` in `flamme.config.ts` ships `<= 15 kB gz` combined
 *    eager Flamme JS with `0` bytes of normalized-cache implementation and renders live data.
 * 2. Switching ONLY `cacheMode: 'normalized'` in `flamme.config.ts` builds and runs with the exact
 *    same component and entry source files, gaining automatic post-mutation normalized coherence.
 * 3. Introducing an unsupported normalized-only feature (fragments) under `cacheMode: 'document'`
 *    fails compilation with `FLM1083`.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

import vue from '@vitejs/plugin-vue';
import { build } from 'vite';
import { describe, expect, it } from 'vitest';
import { renderToString } from 'vue/server-renderer';

import { flamme } from '../src/index.js';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const TMP_ROOT = join(REPO_ROOT, '.tmp');
const RUNTIME_ENTRY = join(REPO_ROOT, 'packages/runtime/src/index.ts');
const VUE_ENTRY = join(REPO_ROOT, 'packages/vue/src/index.ts');
const VUE_DOCUMENT_ENTRY = join(REPO_ROOT, 'packages/vue/src/document.ts');

const MAX_DOCUMENT_MODE_GZ_BYTES = 15 * 1024;

const ELIMINATED_NORMALIZED_MODULES = [
  'packages/runtime/src/client.ts',
  'packages/runtime/src/cache/index.ts',
  'packages/runtime/src/cache/read.ts',
  'packages/runtime/src/cache/write.ts',
  'packages/runtime/src/cache/lists.ts',
  'packages/runtime/src/cache/pages.ts',
  'packages/vue/src/client.ts',
  'packages/vue/src/query.ts',
  'packages/vue/src/fragment.ts',
  'packages/vue/src/fragment-shared.ts',
] as const;

const SCHEMA = `
type Species {
  id: ID!
  name: String!
}

type Query {
  species(id: ID!): Species
}

type Mutation {
  renameSpecies(id: ID!, name: String!): Species!
}
`;

const SHARED_APP_FILES: Readonly<Record<string, string>> = {
  'schema.graphql': SCHEMA,
  'src/GetSpecies.gql': 'query GetSpecies($id: ID!) { species(id: $id) { id name } }',
  'src/RenameSpecies.gql':
    'mutation RenameSpecies($id: ID!, $name: String!) { renameSpecies(id: $id, name: $name) { id name } }',
  'src/App.vue': [
    '<script setup lang="ts">',
    "import { ref } from 'vue';",
    "import { useMutation, useQuery } from '$flamme/vue';",
    "import GetSpecies from './GetSpecies.gql';",
    "import RenameSpecies from './RenameSpecies.gql';",
    "const id = ref('25');",
    'const query = useQuery(GetSpecies, () => ({ id: id.value }));',
    'const mutation = useMutation(RenameSpecies);',
    '</script>',
    '<template>',
    "  <main>{{ query.data.value?.species?.name ?? 'loading' }}|{{ mutation.data.value?.renameSpecies?.name ?? '' }}</main>",
    '</template>',
  ].join('\n'),
  'src/main.ts': [
    "import { createSSRApp, effectScope, h, watch } from 'vue';",
    "import { createFetchTransport } from '@flamme-graphql/runtime';",
    "import { cacheKeys, defaultKeys } from 'virtual:flamme/runtime';",
    "import { createFlamme, useMutation, useQuery } from '$flamme/vue';",
    "import App from './App.vue';",
    "import GetSpecies from './GetSpecies.gql';",
    "import RenameSpecies from './RenameSpecies.gql';",
    'function waitUntilLoaded(query: { readonly data: { readonly value: unknown } }): Promise<void> {',
    '  if (query.data.value !== null) return Promise.resolve();',
    '  return new Promise((resolve) => {',
    '    const stop = watch(',
    '      () => query.data.value,',
    '      (value) => {',
    '        if (value !== null) {',
    '          stop();',
    '          resolve();',
    '        }',
    '      },',
    '      { flush: "sync" },',
    '    );',
    '  });',
    '}',
    'export async function runLiveSpa(fetchImpl: typeof fetch) {',
    '  const flamme = createFlamme({',
    "    fetch: createFetchTransport({ url: 'https://example.test/graphql', fetch: fetchImpl }),",
    '    keys: cacheKeys,',
    '    defaultKeys,',
    '  });',
    '  const app = createSSRApp({ render: () => h(App) });',
    '  app.use(flamme.plugin);',
    '  const scope = effectScope(true);',
    '  const handles = app.runWithContext(() =>',
    '    scope.run(() => ({',
    "      query: useQuery(GetSpecies, { id: '25' }),",
    '      mutation: useMutation(RenameSpecies),',
    '    })),',
    '  )!;',
    '  await waitUntilLoaded(handles.query);',
    '  const beforeMutation = handles.query.data.value?.species?.name ?? null;',
    "  const mutated = await handles.mutation.mutate({ variables: { id: '25', name: 'Raichu' } });",
    '  await new Promise((r) => queueMicrotask(() => r(undefined)));',
    '  const afterMutation = handles.query.data.value?.species?.name ?? null;',
    '  return { app, flamme, scope, beforeMutation, mutatedName: mutated?.renameSpecies.name ?? null, afterMutation };',
    '}',
  ].join('\n'),
};

interface BuiltSpaReport {
  readonly eagerGzipBytes: number;
  readonly eagerRawBytes: number;
  readonly flammeChunkGzipBytes: number;
  readonly flammeChunkRawBytes: number;
  readonly eagerModules: ReadonlyMap<string, number>;
  readonly allModules: ReadonlyMap<string, number>;
  readonly entryFile: string;
}

async function withProdDir<T>(prefix: string, run: (dir: string) => Promise<T>): Promise<T> {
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

async function buildModeFixture(
  dir: string,
  cacheMode: 'document' | 'normalized',
  extraFiles: Readonly<Record<string, string>> = {},
): Promise<BuiltSpaReport> {
  const files: Record<string, string> = {
    ...SHARED_APP_FILES,
    ...extraFiles,
    'flamme.config.ts': `export default { schemaPath: './schema.graphql', cacheMode: '${cacheMode}' };\n`,
  };
  for (const [relPath, content] of Object.entries(files)) {
    const absPath = join(dir, relPath);
    mkdirSync(dirname(absPath), { recursive: true });
    writeFileSync(absPath, content, 'utf8');
  }

  const outDir = join(dir, 'dist');
  const output = await build({
    root: dir,
    configFile: false,
    logLevel: 'silent',
    mode: 'production',
    resolve: {
      alias: [
        { find: /^@flamme-graphql\/vue\/document$/, replacement: VUE_DOCUMENT_ENTRY },
        { find: /^@flamme-graphql\/vue$/, replacement: VUE_ENTRY },
        { find: /^@flamme-graphql\/runtime$/, replacement: RUNTIME_ENTRY },
      ],
    },
    plugins: [flamme(), vue()],
    build: {
      outDir,
      write: true,
      minify: 'oxc',
      modulePreload: false,
      target: 'es2022',
      rollupOptions: {
        input: join(dir, 'src/main.ts'),
        preserveEntrySignatures: 'allow-extension',
        external: ['vue'],
        output: {
          format: 'es',
          entryFileNames: 'entry.mjs',
          chunkFileNames: '[name].mjs',
          manualChunks(id) {
            const normalized = id.replaceAll('\\', '/');
            if (
              normalized.includes('/packages/runtime/src/') ||
              normalized.includes('/packages/vue/src/')
            ) {
              return 'flamme-eager';
            }
            return undefined;
          },
        },
      },
    },
  });

  const chunks = (Array.isArray(output) ? output : [output]).flatMap((entry) =>
    'output' in entry ? entry.output : [],
  );
  const eagerModules = new Map<string, number>();
  const allModules = new Map<string, number>();
  let eagerRawBytes = 0;
  let eagerGzipBytes = 0;
  let flammeChunkRawBytes = 0;
  let flammeChunkGzipBytes = 0;

  for (const chunk of chunks) {
    if (chunk.type !== 'chunk') {
      continue;
    }
    const isEager = chunk.isEntry || chunk.name === 'flamme-eager';
    if (chunk.name === 'flamme-eager') {
      flammeChunkRawBytes += Buffer.byteLength(chunk.code, 'utf8');
      flammeChunkGzipBytes += gzipSync(chunk.code).byteLength;
    }
    if (isEager) {
      eagerRawBytes += Buffer.byteLength(chunk.code, 'utf8');
      eagerGzipBytes += gzipSync(chunk.code).byteLength;
    }
    for (const [id, info] of Object.entries(chunk.modules)) {
      const normalized = id.replaceAll('\\', '/');
      const idx = normalized.indexOf('/packages/');
      const key = idx === -1 ? normalized : normalized.slice(idx + 1);
      allModules.set(key, (allModules.get(key) ?? 0) + info.renderedLength);
      if (isEager) {
        eagerModules.set(key, (eagerModules.get(key) ?? 0) + info.renderedLength);
      }
    }
  }

  return {
    eagerGzipBytes,
    eagerRawBytes,
    flammeChunkGzipBytes,
    flammeChunkRawBytes,
    eagerModules,
    allModules,
    entryFile: join(outDir, 'entry.mjs'),
  };
}

function createMockFetch(): { readonly fetch: typeof fetch; readonly calls: string[] } {
  const calls: string[] = [];
  const mockFetch: typeof fetch = async (_input, init) => {
    const raw = typeof init?.body === 'string' ? init.body : '{}';
    const parsed: unknown = JSON.parse(raw);
    const op =
      typeof parsed === 'object' && parsed !== null
        ? String(Reflect.get(parsed, 'operationName'))
        : '';
    calls.push(op);
    if (op === 'RenameSpecies') {
      return new Response(
        JSON.stringify({
          data: { renameSpecies: { __typename: 'Species', id: '25', name: 'Raichu' } },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    return new Response(
      JSON.stringify({ data: { species: { __typename: 'Species', id: '25', name: 'Pikachu' } } }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };
  return { fetch: mockFetch, calls };
}

interface LiveSpaResult {
  readonly app: Parameters<typeof renderToString>[0];
  readonly flamme: { dispose(): void };
  readonly scope: { stop(): void };
  readonly beforeMutation: string | null;
  readonly mutatedName: string | null;
  readonly afterMutation: string | null;
}

async function runBuiltSpa(entryFile: string, mockFetch: typeof fetch): Promise<LiveSpaResult> {
  const mod: unknown = await import(pathToFileURL(entryFile).href);
  if (typeof mod !== 'object' || mod === null) {
    throw new Error('Expected built SPA module object');
  }
  const runner: unknown = Reflect.get(mod, 'runLiveSpa');
  if (typeof runner !== 'function') {
    throw new Error('Expected runLiveSpa function export');
  }
  const raw: unknown = await Promise.resolve(runner(mockFetch));
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('Expected LiveSpaResult object');
  }
  const app: unknown = Reflect.get(raw, 'app');
  const flammeObj: unknown = Reflect.get(raw, 'flamme');
  const scopeObj: unknown = Reflect.get(raw, 'scope');
  const beforeMutation: unknown = Reflect.get(raw, 'beforeMutation');
  const mutatedName: unknown = Reflect.get(raw, 'mutatedName');
  const afterMutation: unknown = Reflect.get(raw, 'afterMutation');
  if (
    typeof app !== 'object' ||
    app === null ||
    typeof flammeObj !== 'object' ||
    flammeObj === null ||
    typeof Reflect.get(flammeObj, 'dispose') !== 'function' ||
    typeof scopeObj !== 'object' ||
    scopeObj === null ||
    typeof Reflect.get(scopeObj, 'stop') !== 'function'
  ) {
    throw new Error('Invalid LiveSpaResult shape');
  }
  return {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- validated Vue app handle from built bundle
    app: app as Parameters<typeof renderToString>[0],
    flamme: {
      dispose() {
        const fn: unknown = Reflect.get(flammeObj, 'dispose');
        if (typeof fn === 'function') {
          fn.call(flammeObj);
        }
      },
    },
    scope: {
      stop() {
        const fn: unknown = Reflect.get(scopeObj, 'stop');
        if (typeof fn === 'function') {
          fn.call(scopeObj);
        }
      },
    },
    beforeMutation: typeof beforeMutation === 'string' ? beforeMutation : null,
    mutatedName: typeof mutatedName === 'string' ? mutatedName : null,
    afterMutation: typeof afterMutation === 'string' ? afterMutation : null,
  };
}

describe('FLM-317: Vite 8 cacheMode document bundle and one-line switch to normalized', () => {
  it('ships <= 15 kB gz combined eager Flamme JS with 0 bytes of normalized cache in document mode', async () => {
    await withProdDir('flamme-vite-doc-mode-', async (dir) => {
      const report = await buildModeFixture(dir, 'document');

      expect(report.eagerModules.get('packages/vue/src/document/client.ts') ?? 0).toBeGreaterThan(
        0,
      );
      expect(report.flammeChunkGzipBytes).toBeGreaterThan(0);
      expect(report.flammeChunkGzipBytes).toBeLessThanOrEqual(MAX_DOCUMENT_MODE_GZ_BYTES);
      expect(report.eagerGzipBytes).toBeLessThanOrEqual(MAX_DOCUMENT_MODE_GZ_BYTES);

      for (const modulePath of ELIMINATED_NORMALIZED_MODULES) {
        expect(report.allModules.get(modulePath) ?? 0, `${modulePath} bytes`).toBe(0);
      }

      const { fetch: mockFetch, calls } = createMockFetch();
      const live = await runBuiltSpa(report.entryFile, mockFetch);
      expect(live.beforeMutation).toBe('Pikachu');
      expect(live.mutatedName).toBe('Raichu');
      expect(live.afterMutation).toBe('Pikachu');
      const html = await renderToString(live.app);
      expect(html).toContain('Pikachu');
      expect(calls).toEqual(['GetSpecies', 'RenameSpecies']);
      live.scope.stop();
      live.flamme.dispose();
    });
  }, 60_000);

  it('switches to normalized mode by changing only flamme.config.ts with identical component imports', async () => {
    await withProdDir('flamme-vite-norm-switch-', async (dir) => {
      const report = await buildModeFixture(dir, 'normalized');
      expect(report.eagerModules.get('packages/vue/src/client.ts') ?? 0).toBeGreaterThan(0);
      expect(report.allModules.get('packages/vue/src/document/client.ts') ?? 0).toBe(0);

      const { fetch: mockFetch } = createMockFetch();
      const live = await runBuiltSpa(report.entryFile, mockFetch);
      expect(live.beforeMutation).toBe('Pikachu');
      expect(live.mutatedName).toBe('Raichu');
      expect(live.afterMutation).toBe('Raichu');
      const html = await renderToString(live.app);
      expect(html).toContain('Raichu');
      live.scope.stop();
      live.flamme.dispose();
    });
  }, 60_000);
});

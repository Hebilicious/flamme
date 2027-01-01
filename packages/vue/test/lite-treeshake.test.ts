// @vitest-environment node
/**
 * Bundle-size and tree-shaking proof for FLM-317: a Vue 3 query + mutation SPA using
 * `@flamme-graphql/vue/lite` + `createFetchTransport` ships `<= 15 kB gz` combined eager Flamme JS
 * (runtime + vue/lite) and 0 bytes of the normalized entity cache or full client.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

import { build } from 'vite';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const TMP_ROOT = join(REPO_ROOT, '.tmp');
const VUE_LITE_ENTRY = join(REPO_ROOT, 'packages/vue/src/lite.ts');
const RUNTIME_PACKAGE_ENTRY = join(REPO_ROOT, 'packages/runtime/src/index.ts');
const MAX_COMBINED_LITE_GZ_BYTES = 15 * 1024;

const ELIMINATED_EAGER_MODULES = [
  'packages/runtime/src/client.ts',
  'packages/runtime/src/cache/index.ts',
  'packages/runtime/src/cache/read.ts',
  'packages/runtime/src/cache/write.ts',
  'packages/runtime/src/cache/lists.ts',
  'packages/runtime/src/cache/pages.ts',
] as const;

const ELIMINATED_TOTAL_VUE_MODULES = [
  'packages/vue/src/client.ts',
  'packages/vue/src/query.ts',
  'packages/vue/src/fragment.ts',
  'packages/vue/src/fragment-shared.ts',
  'packages/vue/src/devtools.ts',
] as const;

async function buildLiteSpaBundle(): Promise<{
  readonly eagerCode: string;
  readonly eagerGzBytes: number;
  readonly eagerModuleBytes: ReadonlyMap<string, number>;
  readonly allModuleBytes: ReadonlyMap<string, number>;
}> {
  mkdirSync(TMP_ROOT, { recursive: true });
  const dir = mkdtempSync(join(TMP_ROOT, 'flamme-vue-lite-treeshake-'));
  const previousNodeEnv = process.env['NODE_ENV'];
  process.env['NODE_ENV'] = 'production';
  try {
    const entry = join(dir, 'entry.ts');
    writeFileSync(
      entry,
      [
        "import { createApp, h, ref } from 'vue';",
        "import { createFetchTransport } from '@flamme-graphql/runtime';",
        "import { createFlamme, useMutation, useQuery } from '@flamme-graphql/vue/lite';",
        'function boot(q: any, m: any) {',
        '  const flamme = createFlamme({',
        "    fetch: createFetchTransport({ url: '/graphql' }),",
        '  });',
        '  const app = createApp({',
        '    setup() {',
        '      const id = ref(1);',
        '      const qr = useQuery(q, () => ({ id: id.value }));',
        '      const mr = useMutation(m);',
        '      return () =>',
        "        h('div', { onClick: () => void mr.mutate({ variables: { id: id.value } }) }, [",
        '          qr.data.value,',
        '          mr.data.value,',
        '        ]);',
        '    },',
        '  });',
        '  app.use(flamme.plugin);',
        '  return app;',
        '}',
        'Reflect.set(globalThis, "__flammeLiteSpaBoot", boot);',
      ].join('\n'),
      'utf8',
    );

    const result = await build({
      root: dir,
      configFile: false,
      logLevel: 'silent',
      mode: 'production',
      resolve: {
        alias: [
          { find: /^@flamme-graphql\/vue\/lite$/, replacement: VUE_LITE_ENTRY },
          { find: /^@flamme-graphql\/runtime$/, replacement: RUNTIME_PACKAGE_ENTRY },
        ],
      },
      build: {
        write: false,
        minify: true,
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

    let eagerCode = '';
    const eagerModuleBytes = new Map<string, number>();
    for (const fileName of eagerFiles) {
      const chunk = byFile.get(fileName);
      if (chunk === undefined) {
        continue;
      }
      eagerCode += chunk.code;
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

    return {
      eagerCode,
      eagerGzBytes: gzipSync(eagerCode).byteLength,
      eagerModuleBytes,
      allModuleBytes,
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

describe('FLM-317: @flamme-graphql/vue/lite bundle footprint', () => {
  it('ships <= 15 kB gz combined eager Flamme JS and 0 bytes of the normalized cache/full client', async () => {
    const report = await buildLiteSpaBundle();
    expect(report.eagerCode.length).toBeGreaterThan(5_000);
    expect(report.eagerGzBytes).toBeLessThanOrEqual(MAX_COMBINED_LITE_GZ_BYTES);

    for (const modulePath of ELIMINATED_EAGER_MODULES) {
      expect(report.eagerModuleBytes.get(modulePath) ?? 0, `${modulePath} eager bytes`).toBe(0);
    }

    for (const modulePath of ELIMINATED_TOTAL_VUE_MODULES) {
      expect(report.allModuleBytes.get(modulePath) ?? 0, `${modulePath} total bytes`).toBe(0);
    }
  });
});

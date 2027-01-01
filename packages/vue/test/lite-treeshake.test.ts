// @vitest-environment node
/**
 * Bundle-size, tree-shaking, and published-subpath proof for FLM-317: a Vue 3 query + mutation SPA
 * using `@flamme-graphql/vue/lite` + `createFetchTransport` ships `<= 15 kB gz` combined eager
 * Flamme JS (runtime + vue/lite), 0 eager bytes of the normalized cache/full client, and exports
 * `./lite` from `packages/vue/package.json`.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { REPO_ROOT, buildProdBundle } from './bundle-helpers.js';

const VUE_PACKAGE_DIR = join(REPO_ROOT, 'packages/vue');
const VUE_LITE_ENTRY = join(VUE_PACKAGE_DIR, 'src/lite.ts');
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

const ENTRY_SOURCE = [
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
].join('\n');

describe('FLM-317: @flamme-graphql/vue/lite bundle footprint', () => {
  it('ships <= 15 kB gz combined eager Flamme JS, 0 eager normalized-cache bytes, and resolves the built ./lite package export', async () => {
    const manifest: unknown = JSON.parse(
      readFileSync(join(VUE_PACKAGE_DIR, 'package.json'), 'utf8'),
    );
    const exportsField =
      typeof manifest === 'object' && manifest !== null ? Reflect.get(manifest, 'exports') : null;
    const liteExport =
      typeof exportsField === 'object' && exportsField !== null
        ? Reflect.get(exportsField, './lite')
        : null;
    const importPath =
      typeof liteExport === 'object' && liteExport !== null
        ? Reflect.get(liteExport, 'import')
        : null;
    const typesPath =
      typeof liteExport === 'object' && liteExport !== null
        ? Reflect.get(liteExport, 'types')
        : null;
    expect(importPath).toBe('./dist/lite.js');
    expect(typesPath).toBe('./dist/lite.d.ts');
    expect(existsSync(join(VUE_PACKAGE_DIR, 'dist/lite.js'))).toBe(true);
    expect(existsSync(join(VUE_PACKAGE_DIR, 'dist/lite.d.ts'))).toBe(true);

    const report = await buildProdBundle({
      prefix: 'flamme-vue-lite-treeshake-',
      entrySource: ENTRY_SOURCE,
      alias: [
        { find: /^@flamme-graphql\/vue\/lite$/, replacement: VUE_LITE_ENTRY },
        { find: /^@flamme-graphql\/runtime$/, replacement: RUNTIME_PACKAGE_ENTRY },
      ],
      external: ['vue'],
      minify: true,
    });

    expect(report.eagerModuleBytes.get('packages/vue/src/lite/client.ts') ?? 0).toBeGreaterThan(0);
    expect(report.eagerGzBytes).toBeLessThanOrEqual(MAX_COMBINED_LITE_GZ_BYTES);

    for (const modulePath of ELIMINATED_EAGER_MODULES) {
      expect(report.eagerModuleBytes.get(modulePath) ?? 0, `${modulePath} eager bytes`).toBe(0);
    }

    for (const modulePath of ELIMINATED_TOTAL_VUE_MODULES) {
      expect(report.allModuleBytes.get(modulePath) ?? 0, `${modulePath} total bytes`).toBe(0);
    }
  });
});

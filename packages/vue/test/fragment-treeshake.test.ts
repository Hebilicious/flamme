// @vitest-environment node
/**
 * Bundle/tree-shaking proof for FLM-313: splitting `fragment.ts` into per-composable modules
 * (`fragment.ts`, `fragment-paginated.ts`, `fragment-refetchable.ts`, `fragment-deferred.ts`)
 * ensures an app importing only `createFlamme` + `useQuery` + `useFragment` ships 0 bytes of
 * `usePaginatedFragment`, `useRefetchableFragment`, and `DEFERRED_RETRY_CONTROL`, and keeps eager
 * `@flamme-graphql/vue` at `<= 6.5 kB gz`.
 */
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { REPO_ROOT, buildProdBundle } from './bundle-helpers.js';

const VUE_PACKAGE_ENTRY = join(REPO_ROOT, 'packages/vue/src/index.ts');
const MAX_EAGER_VUE_GZ_BYTES = 6.5 * 1024;

const ELIMINATED_FRAGMENT_MODULES = [
  'packages/vue/src/fragment-paginated.ts',
  'packages/vue/src/fragment-refetchable.ts',
  'packages/vue/src/fragment-deferred.ts',
  'packages/vue/src/deferred.ts',
] as const;

const ELIMINATED_SYMBOLS = [
  'usePaginatedFragment',
  'useRefetchableFragment',
  'DEFERRED_RETRY_CONTROL',
  'flamme.deferredRetryControl',
] as const;

const ENTRY_SOURCE = [
  "import { createApp, h } from 'vue';",
  "import { createFetchTransport } from '@flamme-graphql/runtime';",
  "import { createFlamme, useFragment, useQuery } from '@flamme-graphql/vue';",
  'function boot(q: any, f: any, ref: any) {',
  '  const flamme = createFlamme({',
  "    fetch: createFetchTransport({ url: '/graphql' }),",
  '  });',
  '  const app = createApp({',
  '    setup() {',
  '      const qr = useQuery(q);',
  '      const fr = useFragment(() => ref, f);',
  "      return () => h('div', [qr.data.value, fr.data.value]);",
  '    },',
  '  });',
  '  app.use(flamme.plugin);',
  '  return app;',
  '}',
  'Reflect.set(globalThis, "__flammeFragmentSpaBoot", boot);',
].join('\n');

describe('FLM-313: @flamme-graphql/vue fragment module splitting', () => {
  it('bundles 0 bytes of paginated, refetchable, and deferred-retry fragment modules when only createFlamme + useQuery + useFragment are imported', async () => {
    const buildOptions = {
      prefix: 'flamme-vue-fragment-treeshake-',
      entrySource: ENTRY_SOURCE,
      alias: [{ find: /^@flamme-graphql\/vue$/, replacement: VUE_PACKAGE_ENTRY }],
      external: ['vue', '@flamme-graphql/runtime'],
    };

    const unminified = await buildProdBundle({ ...buildOptions, minify: false });
    expect(unminified.eagerModuleBytes.get('packages/vue/src/fragment.ts') ?? 0).toBeGreaterThan(0);

    for (const modulePath of ELIMINATED_FRAGMENT_MODULES) {
      expect(unminified.allModuleBytes.get(modulePath) ?? 0, `${modulePath} bytes`).toBe(0);
    }

    const codeWithoutComments = unminified.allCode.replaceAll(/\/\*[\s\S]*?\*\//gu, '');
    for (const symbol of ELIMINATED_SYMBOLS) {
      expect(codeWithoutComments, `bundle should omit ${symbol}`).not.toContain(symbol);
    }

    const minified = await buildProdBundle({ ...buildOptions, minify: true });
    expect(minified.eagerGzBytes).toBeLessThanOrEqual(MAX_EAGER_VUE_GZ_BYTES);
    for (const symbol of ELIMINATED_SYMBOLS) {
      expect(minified.allCode, `minified bundle should omit ${symbol}`).not.toContain(symbol);
    }
  });
});

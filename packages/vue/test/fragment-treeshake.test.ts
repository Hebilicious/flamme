// @vitest-environment node
/**
 * Bundle/tree-shaking proof for FLM-313: splitting `fragment.ts` into per-composable modules
 * (`fragment.ts`, `fragment-paginated.ts`, `fragment-refetchable.ts`, `fragment-deferred.ts`)
 * ensures an app importing only `createFlamme` + `useQuery` + `useFragment` ships 0 bytes of
 * `usePaginatedFragment`, `useRefetchableFragment`, and `DEFERRED_RETRY_CONTROL`, and keeps eager
 * `@flamme-graphql/vue` at `<= 6.5 kB gz`.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

import { build } from 'vite';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const TMP_ROOT = join(REPO_ROOT, '.tmp');
const VUE_PACKAGE_ENTRY = join(REPO_ROOT, 'packages/vue/src/index.ts');
const MAX_EAGER_VUE_GZ_BYTES = 6.5 * 1024;

const ELIMINATED_FRAGMENT_MODULES = [
  'packages/vue/src/fragment-paginated.ts',
  'packages/vue/src/fragment-refetchable.ts',
  'packages/vue/src/fragment-deferred.ts',
  'packages/vue/src/deferred.ts',
] as const;

const ELIMINATED_IDENTIFIERS = [
  'usePaginatedFragment',
  'useRefetchableFragment',
  'useFragments',
  'DEFERRED_RETRY_CONTROL',
  'flamme.deferredRetryControl',
  'canRetryFragmentDeferred',
  'retryFragmentDeferred',
  'canRetryQueryDeferred',
  'retryQueryDeferred',
  'fetchFragmentPage',
  'extractPageInfo',
] as const;

async function buildFragmentSpaBundle(minify: boolean): Promise<{
  readonly eagerCode: string;
  readonly allCode: string;
  readonly eagerGzBytes: number;
  readonly allModuleBytes: ReadonlyMap<string, number>;
}> {
  mkdirSync(TMP_ROOT, { recursive: true });
  const dir = mkdtempSync(join(TMP_ROOT, 'flamme-vue-fragment-treeshake-'));
  const previousNodeEnv = process.env['NODE_ENV'];
  process.env['NODE_ENV'] = 'production';
  try {
    const entry = join(dir, 'entry.ts');
    writeFileSync(
      entry,
      [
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
      ].join('\n'),
      'utf8',
    );
    const result = await build({
      root: dir,
      configFile: false,
      logLevel: 'silent',
      mode: 'production',
      resolve: {
        alias: [{ find: /^@flamme-graphql\/vue$/, replacement: VUE_PACKAGE_ENTRY }],
      },
      build: {
        write: false,
        minify,
        rollupOptions: {
          input: entry,
          external: ['vue', '@flamme-graphql/runtime'],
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
    for (const fileName of eagerFiles) {
      eagerCode += byFile.get(fileName)?.code ?? '';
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
      eagerCode,
      allCode,
      eagerGzBytes: gzipSync(eagerCode).byteLength,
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

describe('FLM-313: @flamme-graphql/vue fragment module splitting', () => {
  it('bundles 0 bytes of paginated, refetchable, and deferred-retry fragment modules when only createFlamme + useQuery + useFragment are imported', async () => {
    const unminified = await buildFragmentSpaBundle(false);
    expect(unminified.eagerCode.length).toBeGreaterThan(10_000);

    for (const modulePath of ELIMINATED_FRAGMENT_MODULES) {
      expect(unminified.allModuleBytes.get(modulePath) ?? 0, `${modulePath} bytes`).toBe(0);
    }

    const codeWithoutComments = unminified.allCode.replaceAll(/\/\*[\s\S]*?\*\//gu, '');
    for (const identifier of ELIMINATED_IDENTIFIERS) {
      expect(codeWithoutComments, `bundle should omit ${identifier}`).not.toContain(identifier);
    }

    const minified = await buildFragmentSpaBundle(true);
    expect(minified.eagerGzBytes).toBeLessThanOrEqual(MAX_EAGER_VUE_GZ_BYTES);
    for (const identifier of ELIMINATED_IDENTIFIERS) {
      expect(minified.allCode, `minified bundle should omit ${identifier}`).not.toContain(
        identifier,
      );
    }
  });
});

// @vitest-environment node
/**
 * Bundle/tree-shaking proof for FLM-283: a standard Vue SPA using `createFlamme`,
 * `createFetchTransport`, `useQuery`, `useMutation`, `useFragment`, and `virtual:flamme/runtime`
 * bundles 0 eager bytes of unused optional runtime subsystems (`missing`, `deferred-tracker`,
 * `incremental`, `network/incremental`, `cache/lists`, `cache/pages`, `ssr-stream`,
 * `plugins/subscription`, and `@flamme-graphql/vue`'s `deferred`).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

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
] as const;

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
        "import { cacheKeys, defaultKeys, scalars, snapshotScope } from 'virtual:flamme/runtime';",
        'function boot(q: any, m: any, f: any, ref: any) {',
        '  const flamme = createFlamme({',
        "    fetch: createFetchTransport({ url: '/graphql' }),",
        '    keys: cacheKeys,',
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
          name: 'mock-virtual-flamme-runtime',
          enforce: 'pre',
          resolveId(source) {
            if (source === 'virtual:flamme/runtime') {
              return '\0flamme:runtime.ts';
            }
            return null;
          },
          load(id) {
            if (id === '\0flamme:runtime.ts') {
              return [
                "export * from '@flamme-graphql/runtime';",
                "export const cacheKeys = { User: ['id'] };",
                "export const defaultKeys = ['id'];",
                'export const scalars = {};',
                "export const snapshotScope = 'spa-scope';",
              ].join('\n');
            }
            return null;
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
});

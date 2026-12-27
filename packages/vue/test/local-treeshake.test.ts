// @vitest-environment node
/**
 * Bundle/tree-shaking proof for FLM-246: non-local Vue apps bundle 0 bytes of
 * `@flamme-graphql/local` or IndexedDB code, and `LOCAL_KEY` / `localFirstKey`
 * stay `Symbol.for`-identical to `@flamme-graphql/local/vue` without importing it.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'vite';
import { describe, expect, it } from 'vitest';

import {
  LOCAL_KEY as LOCAL_VUE_KEY,
  localFirstKey as localVueFirstKey,
} from '@flamme-graphql/local/vue';

import { LOCAL_KEY, localFirstKey } from '../src/keys.js';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const TMP_ROOT = join(REPO_ROOT, '.tmp');
const VUE_PACKAGE_ENTRY = join(REPO_ROOT, 'packages/vue/src/index.ts');
const RUNTIME_PACKAGE_ENTRY = join(REPO_ROOT, 'packages/runtime/src/index.ts');
const LOCAL_PACKAGE_ENTRY = join(REPO_ROOT, 'packages/local/src/index.ts');
const LOCAL_VUE_ENTRY = join(REPO_ROOT, 'packages/local/src/vue.ts');

const LOCAL_IDENTIFIERS = [
  'function createLocalFirst',
  'browserAdapter',
  'indexedDBAdapter',
  'localStorageAdapter',
  'indexedDB',
  'IDBRequest',
  'encodeSnapshot',
  'decodeSnapshot',
  'flamme.local.v1',
];

async function bundleNonLocalApp(forbidLocalResolution: boolean): Promise<{
  readonly code: string;
  readonly localBytes: number;
}> {
  mkdirSync(TMP_ROOT, { recursive: true });
  const dir = mkdtempSync(join(TMP_ROOT, 'flamme-vue-local-treeshake-'));
  const previousNodeEnv = process.env['NODE_ENV'];
  process.env['NODE_ENV'] = 'production';
  try {
    const entry = join(dir, 'entry.ts');
    writeFileSync(
      entry,
      [
        "import { createFlamme, useFragment, useMutation, useQuery, useSubscription, useSyncStatus } from '@flamme-graphql/vue';",
        'function boot(q: any, f: any, m: any, s: any, ref: any) {',
        '  const flamme = createFlamme({',
        '    fetch: async () => ({ data: {} }),',
        '    subscribe: () => () => undefined,',
        '  });',
        '  return {',
        '    flamme,',
        '    q: useQuery(q),',
        '    f: useFragment(f, ref),',
        '    m: useMutation(m),',
        '    s: useSubscription(s),',
        '    sync: useSyncStatus,',
        '  };',
        '}',
        'Reflect.set(globalThis, "__flammeNonLocalBoot", boot);',
      ].join('\n'),
      'utf8',
    );
    const result = await build({
      root: dir,
      configFile: false,
      logLevel: 'silent',
      mode: 'production',
      plugins: forbidLocalResolution
        ? [
            {
              name: 'forbid-local',
              enforce: 'pre',
              resolveId(source) {
                if (
                  source === '@flamme-graphql/local' ||
                  source.startsWith('@flamme-graphql/local/')
                ) {
                  throw new Error(`Unexpected runtime import of ${source}`);
                }
                return null;
              },
            },
          ]
        : [],
      resolve: {
        alias: [
          { find: /^@flamme-graphql\/vue$/, replacement: VUE_PACKAGE_ENTRY },
          { find: /^@flamme-graphql\/runtime$/, replacement: RUNTIME_PACKAGE_ENTRY },
          ...(!forbidLocalResolution
            ? [
                { find: /^@flamme-graphql\/local$/, replacement: LOCAL_PACKAGE_ENTRY },
                { find: /^@flamme-graphql\/local\/vue$/, replacement: LOCAL_VUE_ENTRY },
              ]
            : []),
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
    let localBytes = 0;
    for (const chunk of chunks) {
      for (const [id, mod] of Object.entries(chunk.modules)) {
        if (id.includes('/packages/local/')) {
          localBytes += mod.renderedLength;
        }
      }
    }
    return {
      code: chunks.map((chunk) => chunk.code).join('\n'),
      localBytes,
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

describe('FLM-246: @flamme-graphql/local decoupling', () => {
  it('shares Symbol.for injection keys with @flamme-graphql/local/vue without runtime imports', () => {
    expect(LOCAL_KEY).toBe(LOCAL_VUE_KEY);
    expect(localFirstKey('shop')).toBe(localVueFirstKey('shop'));
  });

  it('emits no @flamme-graphql/local imports anywhere in packages/vue/src so published declarations stay self-contained', () => {
    const srcDir = join(REPO_ROOT, 'packages/vue/src');
    for (const file of readdirSync(srcDir)) {
      if (!file.endsWith('.ts')) {
        continue;
      }
      const source = readFileSync(join(srcDir, file), 'utf8');
      expect(source).not.toMatch(/from\s+['"]@flamme-graphql\/local/u);
    }
  });

  it('bundles 0 bytes of @flamme-graphql/local and IndexedDB in non-local Vite production builds', async () => {
    const report = await bundleNonLocalApp(false);
    expect(report.code.length).toBeGreaterThan(5_000);
    expect(report.localBytes).toBe(0);
    for (const identifier of LOCAL_IDENTIFIERS) {
      expect(report.code).not.toContain(identifier);
    }

    const withoutLocalInstalled = await bundleNonLocalApp(true);
    expect(withoutLocalInstalled.localBytes).toBe(0);
  });
});

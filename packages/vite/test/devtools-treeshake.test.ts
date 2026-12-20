import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'vite';
import { describe, expect, it } from 'vitest';

const VUE_PACKAGE_ENTRY = join(dirname(fileURLToPath(import.meta.url)), '../../vue/src/index.ts');

const DEVTOOLS_SENTINELS = [
  'flamme-graphql:operations',
  'Flamme Operations',
  'Filter records, layers, operations...',
  '__VUE_DEVTOOLS_GLOBAL_HOOK__',
  '__VUE_DEVTOOLS_HOOK_REPLAY__',
  'setupFlammeDevtools',
  'extractDevtoolsSnapshot',
];

async function bundleProduction(source: string): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'flamme-devtools-treeshake-'));
  const previousNodeEnv = process.env['NODE_ENV'];
  process.env['NODE_ENV'] = 'production';
  try {
    const entry = join(dir, 'entry.ts');
    writeFileSync(entry, source, 'utf8');
    const result = await build({
      root: dir,
      configFile: false,
      logLevel: 'silent',
      mode: 'production',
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
      throw new Error('Vite production build produced no bundle output');
    }
    return output.output
      .filter((chunk) => chunk.type === 'chunk')
      .map((chunk) => chunk.code)
      .join('\n');
  } finally {
    if (previousNodeEnv === undefined) {
      delete process.env['NODE_ENV'];
    } else {
      process.env['NODE_ENV'] = previousNodeEnv;
    }
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('Vue DevTools production tree-shaking', () => {
  it('eliminates 100% of DevTools code (0 bytes overhead) in production builds', async () => {
    const defaultBundle = await bundleProduction(
      [
        `import { createFlamme } from ${JSON.stringify(VUE_PACKAGE_ENTRY)};`,
        'export const app = createFlamme({ fetch: async () => ({ data: {} }) });',
      ].join('\n'),
    );

    const disabledBundle = await bundleProduction(
      [
        `import { createFlamme } from ${JSON.stringify(VUE_PACKAGE_ENTRY)};`,
        'export const app = createFlamme({ fetch: async () => ({ data: {} }), devtools: false });',
      ].join('\n'),
    );

    for (const sentinel of DEVTOOLS_SENTINELS) {
      expect(defaultBundle).not.toContain(sentinel);
      expect(disabledBundle).not.toContain(sentinel);
    }

    const defaultBytes = Buffer.byteLength(defaultBundle, 'utf8');
    const disabledBytes = Buffer.byteLength(disabledBundle, 'utf8');
    expect(defaultBytes).toBeLessThanOrEqual(disabledBytes);
  });
});

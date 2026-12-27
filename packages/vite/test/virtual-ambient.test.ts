/**
 * TypeScript integration tests verifying `virtual:flamme/{runtime,routes,manifest}` resolve cleanly
 * via `@flamme-graphql/vite`, `@flamme-graphql/vite/client`, and `emitDeclarations()` with zero
 * hand-written `.d.ts` files.
 */

import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { emitDeclarations, resolveConfig } from '@flamme-graphql/core';
import { describe, expect, it } from 'vitest';

import { createTempProject } from './helpers/fixtures.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const TSC_BIN = join(REPO_ROOT, 'node_modules/.bin/tsc');
const VITE_PKG_DIR = join(REPO_ROOT, 'packages/vite');
const RUNTIME_PKG_DIR = join(REPO_ROOT, 'packages/runtime');

const MAIN_TS = [
  "import { cacheKeys, cacheMerge, defaultKeys, scalars, schemaHash, snapshotScope } from 'virtual:flamme/runtime';",
  "import routes, { pages, records } from 'virtual:flamme/routes';",
  "import manifest from 'virtual:flamme/manifest';",
  '',
  'export const keys: Readonly<Record<string, readonly string[]>> = cacheKeys;',
  'export const merge: readonly string[] = cacheMerge;',
  'export const defaults: readonly string[] = defaultKeys;',
  'export const scope: string = snapshotScope;',
  'export const hash: string = schemaHash;',
  'export const codecs = scalars;',
  'export const routeCount: number = routes.length + records.length + Object.keys(pages).length;',
  'export const manifestHash: string | undefined = manifest?.schemaHash;',
  '',
].join('\n');

function runTsc(cwd: string): void {
  execFileSync(TSC_BIN, ['--noEmit', '-p', 'tsconfig.json'], {
    cwd,
    encoding: 'utf8',
    stdio: 'pipe',
  });
}

describe('virtual:flamme/* ambient TypeScript declarations', () => {
  it('types virtual:flamme/{runtime,routes,manifest} automatically when vite.config.ts imports @flamme-graphql/vite', async () => {
    const project = await createTempProject([
      {
        path: 'tsconfig.json',
        content: JSON.stringify(
          {
            compilerOptions: {
              target: 'ES2023',
              module: 'ESNext',
              moduleResolution: 'bundler',
              strict: true,
              noEmit: true,
              skipLibCheck: true,
              paths: {
                '@flamme-graphql/vite': [join(VITE_PKG_DIR, 'dist/index.d.ts')],
                '@flamme-graphql/runtime': [join(RUNTIME_PKG_DIR, 'dist/public.d.ts')],
              },
            },
            include: ['vite.config.ts', 'src/**/*.ts'],
          },
          null,
          2,
        ),
      },
      {
        path: 'vite.config.ts',
        content:
          "import { flamme } from '@flamme-graphql/vite';\nexport default { plugins: [flamme()] };\n",
      },
      { path: 'src/main.ts', content: MAIN_TS },
    ]);

    try {
      expect(() => runTsc(project.dir)).not.toThrow();
    } finally {
      await project.cleanup();
    }
  });

  it('types virtual:flamme/{runtime,routes,manifest} via @flamme-graphql/vite/client without vite.config.ts in tsconfig', async () => {
    const project = await createTempProject([
      {
        path: 'tsconfig.json',
        content: JSON.stringify(
          {
            compilerOptions: {
              target: 'ES2023',
              module: 'ESNext',
              moduleResolution: 'bundler',
              strict: true,
              noEmit: true,
              skipLibCheck: true,
              paths: {
                '@flamme-graphql/runtime': [join(RUNTIME_PKG_DIR, 'dist/public.d.ts')],
              },
            },
            include: [join(VITE_PKG_DIR, 'client.d.ts'), 'src/**/*.ts'],
          },
          null,
          2,
        ),
      },
      {
        path: 'src/main.ts',
        content: MAIN_TS,
      },
    ]);

    try {
      expect(() => runTsc(project.dir)).not.toThrow();
    } finally {
      await project.cleanup();
    }
  });

  it('types virtual:flamme/{runtime,routes,manifest} from .flamme/virtual.d.ts written by emitDeclarations()', async () => {
    const project = await createTempProject([
      { path: 'schema.graphql', content: 'type Query { ping: String! }\n' },
      { path: 'src/Ping.gql', content: 'query Ping { ping }\n' },
      {
        path: 'tsconfig.json',
        content: JSON.stringify(
          {
            compilerOptions: {
              target: 'ES2023',
              module: 'ESNext',
              moduleResolution: 'bundler',
              strict: true,
              noEmit: true,
              skipLibCheck: true,
              paths: {
                '@flamme-graphql/runtime': [join(RUNTIME_PKG_DIR, 'dist/public.d.ts')],
              },
            },
            include: ['.flamme/virtual.d.ts', 'src/**/*.ts'],
          },
          null,
          2,
        ),
      },
      { path: 'src/main.ts', content: MAIN_TS },
    ]);

    try {
      const config = resolveConfig(
        { schemaPath: './schema.graphql', include: ['src/**/*.gql'] },
        project.dir,
      );
      await emitDeclarations(config);
      expect(() => runTsc(project.dir)).not.toThrow();
    } finally {
      await project.cleanup();
    }
  });
});

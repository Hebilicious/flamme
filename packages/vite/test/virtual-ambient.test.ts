/**
 * TypeScript integration tests verifying `virtual:flamme/{runtime,routes,manifest}` resolve cleanly
 * via `@flamme-graphql/vite`, `@flamme-graphql/vite/client`, `generate()`, and `emitDeclarations()`
 * without hand-written `.d.ts` files or duplicate declaration conflicts.
 */

import { execFileSync } from 'node:child_process';
import { mkdir, symlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { emitDeclarations, generate, resolveConfig } from '@flamme-graphql/core';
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
  'export const firstRouteName: string | undefined = records[0]?.name;',
  'export const routeCount: number = routes.length + records.length + Object.keys(pages).length;',
  'export const manifestHash: string | undefined = manifest?.schemaHash;',
  '',
].join('\n');

function runTsc(cwd: string): void {
  try {
    execFileSync(TSC_BIN, ['--noEmit', '-p', 'tsconfig.json'], {
      cwd,
      encoding: 'utf8',
      stdio: 'pipe',
    });
  } catch (error) {
    const stdout =
      typeof error === 'object' && error !== null ? String(Reflect.get(error, 'stdout') ?? '') : '';
    const stderr =
      typeof error === 'object' && error !== null ? String(Reflect.get(error, 'stderr') ?? '') : '';
    throw new Error(`tsc failed:\n${stdout}${stderr}`, { cause: error });
  }
}

async function linkWorkspacePackages(projectDir: string): Promise<void> {
  const scopeDir = join(projectDir, 'node_modules', '@flamme-graphql');
  await mkdir(scopeDir, { recursive: true });
  await symlink(VITE_PKG_DIR, join(scopeDir, 'vite'), 'dir');
  await symlink(RUNTIME_PKG_DIR, join(scopeDir, 'runtime'), 'dir');
}

describe('virtual:flamme/* ambient TypeScript declarations', () => {
  it('types virtual:flamme/{runtime,routes,manifest} via plain generate() and vite.config.ts without manual .d.ts files', async () => {
    const project = await createTempProject([
      { path: 'package.json', content: '{"name":"quickstart","type":"module"}\n' },
      { path: 'schema.graphql', content: 'type Query { ping: String! }\n' },
      { path: 'src/Ping.gql', content: 'query Ping { ping }\n' },
      {
        path: 'vite.config.ts',
        content:
          "import { flamme } from '@flamme-graphql/vite';\nexport default { plugins: [flamme()] };\n",
      },
      { path: 'src/main.ts', content: MAIN_TS },
      {
        path: 'tsconfig.json',
        content: JSON.stringify(
          {
            extends: './.flamme/tsconfig.json',
            compilerOptions: {
              skipLibCheck: true,
            },
          },
          null,
          2,
        ),
      },
    ]);

    try {
      await linkWorkspacePackages(project.dir);
      const config = resolveConfig(
        { schemaPath: './schema.graphql', include: ['src/**/*.gql'] },
        project.dir,
      );
      await generate(config);
      expect(() => runTsc(project.dir)).not.toThrow();
    } finally {
      await project.cleanup();
    }
  });

  it('types virtual:flamme/* via the published @flamme-graphql/vite/client export without vite.config.ts in tsconfig', async () => {
    const project = await createTempProject([
      { path: 'package.json', content: '{"name":"client-ref","type":"module"}\n' },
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
              skipLibCheck: false,
              types: ['@flamme-graphql/vite/client'],
            },
            include: ['src/**/*.ts'],
          },
          null,
          2,
        ),
      },
      { path: 'src/main.ts', content: MAIN_TS },
    ]);

    try {
      await linkWorkspacePackages(project.dir);
      expect(() => runTsc(project.dir)).not.toThrow();
    } finally {
      await project.cleanup();
    }
  });

  it('does not produce duplicate declaration conflicts when both vite.config.ts and emitDeclarations() are loaded with skipLibCheck: false', async () => {
    const project = await createTempProject([
      { path: 'package.json', content: '{"name":"both-sources","type":"module"}\n' },
      { path: 'schema.graphql', content: 'type Query { ping: String! }\n' },
      { path: 'src/Ping.gql', content: 'query Ping { ping }\n' },
      {
        path: 'vite.config.ts',
        content:
          "import { flamme } from '@flamme-graphql/vite';\nexport default { plugins: [flamme()] };\n",
      },
      { path: 'src/main.ts', content: MAIN_TS },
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
              skipLibCheck: false,
            },
            include: ['.flamme/virtual.d.ts', 'vite.config.ts', 'src/**/*.ts'],
          },
          null,
          2,
        ),
      },
    ]);

    try {
      await linkWorkspacePackages(project.dir);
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

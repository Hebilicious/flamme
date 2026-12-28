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

import { createTempProject, type FixtureFile } from './helpers/fixtures.js';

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

const VITE_CONFIG_TS =
  "import { flamme } from '@flamme-graphql/vite';\nexport default { plugins: [flamme()] };\n";

async function typecheckLinkedProject(
  files: readonly FixtureFile[],
  prepare?: (dir: string) => Promise<void>,
): Promise<string> {
  const project = await createTempProject([
    { path: 'package.json', content: '{"name":"virtual-ambient","type":"module"}\n' },
    { path: 'src/main.ts', content: MAIN_TS },
    ...files,
  ]);
  try {
    const scopeDir = join(project.dir, 'node_modules', '@flamme-graphql');
    await mkdir(scopeDir, { recursive: true });
    await symlink(VITE_PKG_DIR, join(scopeDir, 'vite'), 'dir');
    await symlink(RUNTIME_PKG_DIR, join(scopeDir, 'runtime'), 'dir');
    await prepare?.(project.dir);
    return execFileSync(TSC_BIN, ['--noEmit', '-p', 'tsconfig.json'], {
      cwd: project.dir,
      encoding: 'utf8',
      stdio: 'pipe',
    });
  } finally {
    await project.cleanup();
  }
}

describe('virtual:flamme/* ambient TypeScript declarations', () => {
  it('types virtual:flamme/{runtime,routes,manifest} via plain generate() and vite.config.ts without manual .d.ts files', async () => {
    const output = await typecheckLinkedProject(
      [
        { path: 'schema.graphql', content: 'type Query { ping: String! }\n' },
        { path: 'src/Ping.gql', content: 'query Ping { ping }\n' },
        { path: 'vite.config.ts', content: VITE_CONFIG_TS },
        {
          path: 'tsconfig.json',
          content: JSON.stringify({
            extends: './.flamme/tsconfig.json',
            compilerOptions: { skipLibCheck: true },
          }),
        },
      ],
      async (dir) => {
        await generate(
          resolveConfig({ schemaPath: './schema.graphql', include: ['src/**/*.gql'] }, dir),
        );
      },
    );
    expect(output).toBe('');
  });

  it('types virtual:flamme/* via the published @flamme-graphql/vite/client export without vite.config.ts in tsconfig', async () => {
    const output = await typecheckLinkedProject([
      {
        path: 'tsconfig.json',
        content: JSON.stringify({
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
        }),
      },
    ]);
    expect(output).toBe('');
  });

  it('does not produce duplicate declaration conflicts when both vite.config.ts and emitDeclarations() are loaded with skipLibCheck: false', async () => {
    const output = await typecheckLinkedProject(
      [
        { path: 'schema.graphql', content: 'type Query { ping: String! }\n' },
        { path: 'src/Ping.gql', content: 'query Ping { ping }\n' },
        { path: 'vite.config.ts', content: VITE_CONFIG_TS },
        {
          path: 'tsconfig.json',
          content: JSON.stringify({
            compilerOptions: {
              target: 'ES2023',
              module: 'ESNext',
              moduleResolution: 'bundler',
              strict: true,
              noEmit: true,
              skipLibCheck: false,
            },
            include: ['.flamme/virtual.d.ts', 'vite.config.ts', 'src/**/*.ts'],
          }),
        },
      ],
      async (dir) => {
        await emitDeclarations(
          resolveConfig({ schemaPath: './schema.graphql', include: ['src/**/*.gql'] }, dir),
        );
      },
    );
    expect(output).toBe('');
  });
});

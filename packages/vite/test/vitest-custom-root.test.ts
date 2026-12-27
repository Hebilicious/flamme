/**
 * Integration test running real Vitest 5 (`projects` + custom `root` + `pool: 'vmForks'`) with
 * `@flamme-graphql/vite` and zero manual `$flamme` alias overrides, verifying `$flamme`,
 * `$flamme/runtime`, `$flamme/artifacts/*`, `.gql`, and `virtual:flamme/runtime` resolve in both
 * `virtual: true` and `virtual: false` modes.
 */

import { execFileSync } from 'node:child_process';
import { mkdir, symlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { createTempProject } from './helpers/fixtures.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const VITEST_BIN = join(REPO_ROOT, 'node_modules/.bin/vitest');
const VITE_PKG_DIR = join(REPO_ROOT, 'packages/vite');
const CORE_PKG_DIR = join(REPO_ROOT, 'packages/core');
const RUNTIME_PKG_DIR = join(REPO_ROOT, 'packages/runtime');

async function runVitestProject(virtual: boolean): Promise<string> {
  const project = await createTempProject([
    { path: 'package.json', content: '{"name":"vitest-custom-root","type":"module"}\n' },
    { path: 'schema.graphql', content: 'type Query { ping: String! }\n' },
    {
      path: 'flamme.config.ts',
      content: [
        'export default {',
        "  schemaPath: './schema.graphql',",
        "  include: ['app/frontend/src/**/*.gql'],",
        '};',
        '',
      ].join('\n'),
    },
    { path: 'app/frontend/src/Ping.gql', content: 'query Ping { ping }\n' },
    {
      path: 'app/frontend/src/resolve.test.ts',
      content: [
        "import { describe, expect, it } from 'vitest';",
        "import { Ping as BarrelPing } from '$flamme';",
        "import { cacheKeys, defaultKeys } from '$flamme/runtime';",
        "import PingArtifact from '$flamme/artifacts/Ping';",
        "import PingGql from './Ping.gql';",
        "import { cacheKeys as virtualCacheKeys } from 'virtual:flamme/runtime';",
        '',
        "describe('$flamme resolution under Vitest 5 projects + custom root + vmForks', () => {",
        "  it('resolves $flamme, $flamme/runtime, $flamme/artifacts/*, .gql, and virtual:flamme/runtime', () => {",
        "    expect(BarrelPing.name).toBe('Ping');",
        "    expect(PingArtifact.name).toBe('Ping');",
        "    expect(PingGql.name).toBe('Ping');",
        "    expect(defaultKeys).toEqual(['id']);",
        '    expect(cacheKeys).toEqual(virtualCacheKeys);',
        '  });',
        '});',
        '',
      ].join('\n'),
    },
    {
      path: 'vitest.config.ts',
      content: [
        "import { resolve } from 'node:path';",
        "import { defineConfig } from 'vitest/config';",
        "import { flamme } from '@flamme-graphql/vite';",
        '',
        'export default defineConfig({',
        '  test: {',
        '    projects: [',
        '      {',
        "        root: './app/frontend',",
        `        plugins: [flamme({ configFile: resolve(import.meta.dirname, 'flamme.config.ts'), virtual: ${String(virtual)} })],`,
        '        test: {',
        "          name: 'frontend',",
        "          pool: 'vmForks',",
        "          include: ['src/**/*.test.ts'],",
        '        },',
        '      },',
        '    ],',
        '  },',
        '});',
        '',
      ].join('\n'),
    },
  ]);

  try {
    const scopeDir = join(project.dir, 'node_modules', '@flamme-graphql');
    await mkdir(scopeDir, { recursive: true });
    await symlink(VITE_PKG_DIR, join(scopeDir, 'vite'), 'dir');
    await symlink(CORE_PKG_DIR, join(scopeDir, 'core'), 'dir');
    await symlink(RUNTIME_PKG_DIR, join(scopeDir, 'runtime'), 'dir');
    await symlink(
      join(REPO_ROOT, 'node_modules', 'vitest'),
      join(project.dir, 'node_modules', 'vitest'),
      'dir',
    );

    return execFileSync(VITEST_BIN, ['run', '--config', 'vitest.config.ts'], {
      cwd: project.dir,
      encoding: 'utf8',
      stdio: 'pipe',
    });
  } finally {
    await project.cleanup();
  }
}

describe('Vitest 5 projects with custom root and vmForks', () => {
  it('resolves $flamme/* in virtual: true mode without manual alias overrides', async () => {
    const output = await runVitestProject(true);
    expect(output).toContain('1 passed');
  }, 30_000);

  it('resolves $flamme/* in virtual: false mode without manual alias overrides', async () => {
    const output = await runVitestProject(false);
    expect(output).toContain('1 passed');
  }, 30_000);
});

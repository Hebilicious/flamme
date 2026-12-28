/**
 * Integration tests verifying `$flamme`, `$flamme/runtime`, `$flamme/artifacts/*`, `.gql`, and
 * `virtual:flamme/runtime` resolution under:
 * 1. Real Vitest 5 (`projects` + custom `root: './app/frontend'` + `pool: 'vmForks'`) with
 *    auto-discovered `flamme.config.ts` and zero manual alias overrides.
 * 2. A real Vite server whose `root` changes between `config` and `configResolved`, proving
 *    stale `config`-hook aliases captured by Vite still resolve to the final `runtimeDir`.
 */

import { execFile } from 'node:child_process';
import { mkdir, readFile, symlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { createServer } from 'vite';
import { describe, expect, it } from 'vitest';

import { flamme } from '../src/plugin.js';
import { createTempProject } from './helpers/fixtures.js';

const execFileAsync = promisify(execFile);

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const VITEST_BIN = join(REPO_ROOT, 'node_modules/.bin/vitest');
const VITE_PKG_DIR = join(REPO_ROOT, 'packages/vite');
const CORE_PKG_DIR = join(REPO_ROOT, 'packages/core');
const RUNTIME_PKG_DIR = join(REPO_ROOT, 'packages/runtime');

const FRONTEND_FILES = [
  { path: 'app/frontend/schema.graphql', content: 'type Query { ping: String! }\n' },
  {
    path: 'app/frontend/flamme.config.ts',
    content: "export default { schemaPath: './schema.graphql', include: ['src/**/*.gql'] };\n",
  },
  { path: 'app/frontend/src/Ping.gql', content: 'query Ping { ping }\n' },
] as const;

async function runVitestProject(virtual: boolean): Promise<unknown> {
  const project = await createTempProject([
    { path: 'package.json', content: '{"name":"vitest-custom-root","type":"module"}\n' },
    ...FRONTEND_FILES,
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
        "import { defineConfig } from 'vitest/config';",
        "import { flamme } from '@flamme-graphql/vite';",
        '',
        'export default defineConfig({',
        '  test: {',
        '    projects: [',
        '      {',
        "        root: './app/frontend',",
        `        plugins: [flamme({ virtual: ${String(virtual)} })],`,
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

    const reportPath = join(project.dir, 'vitest-report.json');
    await execFileAsync(
      VITEST_BIN,
      ['run', '--config', 'vitest.config.ts', '--reporter=json', `--outputFile=${reportPath}`],
      { cwd: project.dir, encoding: 'utf8', timeout: 25_000 },
    );
    return JSON.parse(await readFile(reportPath, 'utf8'));
  } finally {
    await project.cleanup();
  }
}

async function runLateRootViteServer(virtual: boolean): Promise<Record<string, unknown>> {
  const project = await createTempProject([
    { path: 'package.json', content: '{"name":"late-root-vite","type":"module"}\n' },
    ...FRONTEND_FILES,
    {
      path: 'app/frontend/src/entry.ts',
      content: [
        "import { Ping as BarrelPing } from '$flamme';",
        "import { cacheKeys, defaultKeys } from '$flamme/runtime';",
        "import PingArtifact from '$flamme/artifacts/Ping';",
        "import { cacheKeys as virtualCacheKeys } from 'virtual:flamme/runtime';",
        '',
        'export const barrelName = BarrelPing.name;',
        'export const artifactName = PingArtifact.name;',
        'export const runtimeDefaultKeys = defaultKeys;',
        'export const cacheKeysEqual = JSON.stringify(cacheKeys) === JSON.stringify(virtualCacheKeys);',
        '',
      ].join('\n'),
    },
  ]);

  try {
    const frontendDir = join(project.dir, 'app/frontend');
    const scopeDir = join(project.dir, 'node_modules', '@flamme-graphql');
    await mkdir(scopeDir, { recursive: true });
    await symlink(RUNTIME_PKG_DIR, join(scopeDir, 'runtime'), 'dir');

    const server = await createServer({
      configFile: false,
      logLevel: 'silent',
      root: project.dir,
      server: { middlewareMode: true },
      plugins: [
        flamme({ virtual }),
        {
          name: 'late-root-override',
          config() {
            return { root: frontendDir };
          },
        },
      ],
    });

    try {
      return await server.ssrLoadModule(join(frontendDir, 'src/entry.ts'));
    } finally {
      await server.close();
    }
  } finally {
    await project.cleanup();
  }
}

describe('Vitest 5 projects with custom root and vmForks', () => {
  it.each([true, false])(
    'resolves $flamme/* in virtual: %s mode without manual alias overrides',
    async (virtual) => {
      await expect(runVitestProject(virtual)).resolves.toMatchObject({
        success: true,
        numPassedTests: 1,
        numFailedTests: 0,
      });
    },
    30_000,
  );

  it.each([true, false])(
    'resolves $flamme/* in virtual: %s mode when config.root moves between config and configResolved',
    async (virtual) => {
      await expect(runLateRootViteServer(virtual)).resolves.toMatchObject({
        barrelName: 'Ping',
        artifactName: 'Ping',
        runtimeDefaultKeys: ['id'],
        cacheKeysEqual: true,
      });
    },
    15_000,
  );
});

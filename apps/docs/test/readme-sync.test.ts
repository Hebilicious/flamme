import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { repoRoot, SITE_ORIGIN } from '../scripts/build-content.ts';
import { checkReadmeSync } from '../scripts/readme-sync.ts';

const tempDirs: string[] = [];

function createTempRepoFixture(): string {
  const tmpBase = resolve(repoRoot, '.tmp');
  mkdirSync(tmpBase, { recursive: true });
  const dir = mkdtempSync(join(tmpBase, 'flamme-readme-sync-'));
  tempDirs.push(dir);
  cpSync(resolve(repoRoot, 'README.md'), join(dir, 'README.md'));
  cpSync(resolve(repoRoot, '.prototools'), join(dir, '.prototools'));
  cpSync(resolve(repoRoot, 'rust-toolchain.toml'), join(dir, 'rust-toolchain.toml'));
  mkdirSync(join(dir, 'apps/docs/content/api-reference'), { recursive: true });
  for (const file of [
    'agents-and-ci.md',
    'api-reference.md',
    'architecture.md',
    'cache.md',
    'client-benchmarks.md',
    'editor-setup.md',
    'effect.md',
    'fragments.md',
    'getting-started.md',
    'local-first.md',
    'nuxt.md',
    'offline.md',
    'plugins.md',
    'router.md',
    'routing.md',
    'ssr.md',
    'testing.md',
    'types.md',
  ]) {
    cpSync(resolve(repoRoot, 'apps/docs/content', file), join(dir, 'apps/docs/content', file));
  }
  cpSync(
    resolve(repoRoot, 'apps/docs/content/api-reference'),
    join(dir, 'apps/docs/content/api-reference'),
    { recursive: true },
  );
  for (const pkg of [
    'cli',
    'content-mapper',
    'core',
    'effect',
    'local',
    'nuxt',
    'router',
    'runtime',
    'vite',
    'vue',
  ]) {
    mkdirSync(join(dir, 'packages', pkg), { recursive: true });
    cpSync(
      resolve(repoRoot, 'packages', pkg, 'package.json'),
      join(dir, 'packages', pkg, 'package.json'),
    );
    cpSync(
      resolve(repoRoot, 'packages', pkg, 'README.md'),
      join(dir, 'packages', pkg, 'README.md'),
    );
  }
  mkdirSync(join(dir, 'packages/cli/src/acidcatgen'), { recursive: true });
  cpSync(
    resolve(repoRoot, 'packages/cli/src/acidcatgen/flamme.acidcat.json'),
    join(dir, 'packages/cli/src/acidcatgen/flamme.acidcat.json'),
  );
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('README factual drift check', () => {
  it('flags stale toolchain versions, missing subpaths, stale CLI commands, and broken docs URLs', () => {
    const dir = createTempRepoFixture();
    expect(checkReadmeSync({ repoRoot: dir }).issues).toEqual([]);

    const rootReadme = readFileSync(join(dir, 'README.md'), 'utf8')
      .replace(/\| node\s+\| `[^`]+` \|/u, '| node | `0.0.0` |')
      .replace(
        /\|\s*`@flamme-graphql\/vue`\s*\|\s*`packages\/vue`\s*\|/u,
        '| `@flamme-graphql/ghost` | `packages/ghost` |',
      );
    writeFileSync(join(dir, 'README.md'), rootReadme, 'utf8');

    const vueReadme = readFileSync(join(dir, 'packages/vue/README.md'), 'utf8').replace(
      '`@flamme-graphql/vue/ssr`',
      'SSR helpers',
    );
    writeFileSync(
      join(dir, 'packages/vue/README.md'),
      `${vueReadme}\n- [Broken](${SITE_ORIGIN}/does-not-exist)\n`,
      'utf8',
    );

    const cliReadme = readFileSync(join(dir, 'packages/cli/README.md'), 'utf8').replace(
      '- `flamme check`',
      '- `flamme phantom`',
    );
    writeFileSync(join(dir, 'packages/cli/README.md'), cliReadme, 'utf8');

    const drifted = checkReadmeSync({ repoRoot: dir });
    expect(drifted.current).toBe(false);
    expect(drifted.issues).toEqual(
      expect.arrayContaining([
        expect.stringContaining('README.md: toolchain table lists node as 0.0.0'),
        expect.stringContaining('README.md: missing publishable package @flamme-graphql/vue'),
        expect.stringContaining('README.md: unknown package @flamme-graphql/ghost'),
        expect.stringContaining(
          'packages/vue/README.md: missing declared export entry point `@flamme-graphql/vue/ssr`',
        ),
        expect.stringContaining(
          `packages/vue/README.md: broken documentation URL ${SITE_ORIGIN}/does-not-exist`,
        ),
        expect.stringContaining('packages/cli/README.md: missing CLI command `flamme check`'),
        expect.stringContaining('packages/cli/README.md: unknown CLI command `flamme phantom`'),
      ]),
    );
  });
});

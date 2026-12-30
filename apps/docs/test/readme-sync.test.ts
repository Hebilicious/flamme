// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { checkReadmeSync } from '../scripts/readme-sync.ts';
import { SITE_ORIGIN } from '../scripts/site-origin.ts';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const tempDirs: string[] = [];

function writeFixtureFile(root: string, relPath: string, content: string): void {
  const full = join(root, relPath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content, 'utf8');
}

function createSyntheticRepoFixture(): string {
  const tmpBase = resolve(repoRoot, '.tmp');
  mkdirSync(tmpBase, { recursive: true });
  const dir = mkdtempSync(join(tmpBase, 'flamme-readme-sync-'));
  tempDirs.push(dir);

  writeFixtureFile(
    dir,
    '.prototools',
    'node = "26.15.1"\npnpm = "12.4.1"\nmoon = "2.5.4"\nkazix = "0.4.0"\n',
  );
  writeFixtureFile(dir, 'rust-toolchain.toml', '[toolchain]\nchannel = "1.94.1"\n');
  writeFixtureFile(
    dir,
    'apps/docs/content/cli-guide.md',
    '---\ntitle: "Agents"\nslug: "agents-and-ci"\n---\n',
  );
  writeFixtureFile(
    dir,
    'apps/docs/content/vue-guide.md',
    '---\ntitle: "Fragments"\nslug: "old-slug"\nslug: "fragments"\n---\n',
  );
  writeFixtureFile(dir, 'apps/docs/content/api-reference/cli.md', '---\nslug: "cli"\n---\n');
  writeFixtureFile(dir, 'apps/docs/content/api-reference/vue.md', '---\nslug: "vue"\n---\n');
  writeFixtureFile(
    dir,
    'packages/cli/src/acidcatgen/flamme.acidcat.json',
    JSON.stringify({
      targets: {
        cli: {
          options: {
            cli: {
              aliases: {
                check: { capability: 'project.check' },
                mcp: { capability: 'mcp.serve' },
              },
            },
          },
        },
      },
    }),
  );
  writeFixtureFile(
    dir,
    'packages/cli/package.json',
    JSON.stringify({ name: '@flamme-graphql/cli', exports: { '.': './dist/index.js' } }),
  );
  writeFixtureFile(
    dir,
    'packages/vue/package.json',
    JSON.stringify({
      name: '@flamme-graphql/vue',
      exports: { '.': './dist/index.js', './ssr': './dist/ssr.js' },
    }),
  );
  writeFixtureFile(
    dir,
    'README.md',
    [
      '# flamme',
      '',
      '| Package | Path | Role |',
      '| --- | --- | --- |',
      '| `@flamme-graphql/cli` | `packages/cli` | CLI |',
      '| `@flamme-graphql/vue` | `packages/vue` | Vue |',
      '',
      '| Tool | Version |',
      '| --- | --- |',
      '| node | `26.15.1` |',
      '| pnpm | `12.4.1` |',
      '| moon | `2.5.4` |',
      '| rust | `1.94.1` |',
      '| kazix | `0.4.0` |',
      '',
      `[Guide](${SITE_ORIGIN}/agents-and-ci)`,
      '',
    ].join('\n'),
  );
  writeFixtureFile(
    dir,
    'packages/cli/README.md',
    [
      '# @flamme-graphql/cli',
      '',
      '## Entry points',
      '',
      '- `@flamme-graphql/cli`: CLI entry.',
      '',
      '## Commands',
      '',
      '- `flamme check` — validate',
      '- `flamme mcp` — serve MCP',
      '',
      `[Guide](${SITE_ORIGIN}/agents-and-ci)`,
      `[API](${SITE_ORIGIN}/api-reference/cli)`,
      '',
    ].join('\n'),
  );
  writeFixtureFile(
    dir,
    'packages/vue/README.md',
    [
      '# @flamme-graphql/vue',
      '',
      '## Entry points',
      '',
      '- `@flamme-graphql/vue`: Vue entry.',
      '- `@flamme-graphql/vue/ssr`: SSR entry.',
      '',
      `[Guide](${SITE_ORIGIN}/fragments)`,
      `[API](${SITE_ORIGIN}/api-reference/vue)`,
      '',
    ].join('\n'),
  );
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('README factual drift check', () => {
  it('flags stale toolchains, missing/stale exports, stale CLI commands, and broken frontmatter-slug docs URLs', () => {
    const dir = createSyntheticRepoFixture();
    expect(checkReadmeSync({ repoRoot: dir }).issues).toEqual([]);

    writeFixtureFile(
      dir,
      'README.md',
      readFileSync(join(dir, 'README.md'), 'utf8')
        .replace('| node | `26.15.1` |', '| node | `0.0.0` |')
        .replace(
          '| `@flamme-graphql/vue` | `packages/vue` |',
          '| `@flamme-graphql/ghost` | `packages/ghost` |',
        ),
    );
    writeFixtureFile(
      dir,
      'packages/vue/README.md',
      readFileSync(join(dir, 'packages/vue/README.md'), 'utf8')
        .replace(
          '- `@flamme-graphql/vue/ssr`: SSR entry.',
          '- `@flamme-graphql/vue/Legacy.js`: stale.',
        )
        .replace(`${SITE_ORIGIN}/fragments`, `${SITE_ORIGIN}/vue-guide`),
    );
    writeFixtureFile(
      dir,
      'packages/cli/README.md',
      readFileSync(join(dir, 'packages/cli/README.md'), 'utf8').replace(
        '- `flamme check`',
        '- `flamme phantom`',
      ),
    );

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
          'packages/vue/README.md: stale export entry point `@flamme-graphql/vue/Legacy.js`',
        ),
        expect.stringContaining(
          `packages/vue/README.md: broken documentation URL ${SITE_ORIGIN}/vue-guide`,
        ),
        expect.stringContaining('packages/cli/README.md: missing CLI command `flamme check`'),
        expect.stringContaining('packages/cli/README.md: unknown CLI command `flamme phantom`'),
      ]),
    );
  });
});

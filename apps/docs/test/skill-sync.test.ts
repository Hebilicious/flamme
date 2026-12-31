import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { repoRoot, SITE_ORIGIN } from '../scripts/build-content.ts';
import {
  checkSkillSync,
  DOWNSTREAM_SKILL_NAME,
  hasInternalSkillMetadata,
  rewriteReferenceLinks,
  writeSkillBundle,
  writeSkillSync,
} from '../scripts/skill-sync.ts';

const tempDirs: string[] = [];

function createTempRepoFixture(): string {
  const tmpBase = resolve(repoRoot, '.tmp');
  mkdirSync(tmpBase, { recursive: true });
  const dir = mkdtempSync(join(tmpBase, 'flamme-skill-sync-'));
  tempDirs.push(dir);
  mkdirSync(join(dir, 'apps/docs'), { recursive: true });
  mkdirSync(join(dir, 'packages/cli/src/acidcatgen'), { recursive: true });
  cpSync(resolve(repoRoot, 'apps/docs/content'), join(dir, 'apps/docs/content'), {
    recursive: true,
  });
  cpSync(resolve(repoRoot, '.agents/skills'), join(dir, '.agents/skills'), { recursive: true });
  cpSync(resolve(repoRoot, 'skills'), join(dir, 'skills'), { recursive: true });
  cpSync(
    resolve(repoRoot, 'packages/cli/src/acidcatgen/flamme.acidcat.json'),
    join(dir, 'packages/cli/src/acidcatgen/flamme.acidcat.json'),
  );
  cpSync(resolve(repoRoot, '.oxfmtrc.json'), join(dir, '.oxfmtrc.json'));
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('downstream skill sync and internal skill guard', () => {
  it('generates a single concise SKILL.md entry with quick reference and canonical topic URLs', () => {
    const skillMd = readFileSync(
      resolve(repoRoot, 'skills', DOWNSTREAM_SKILL_NAME, 'SKILL.md'),
      'utf8',
    );
    expect(skillMd).toContain('name: flamme');
    expect(skillMd).toContain('## Quick reference');
    expect(skillMd).toContain('`flamme check`');
    expect(skillMd).toContain('`flamme typecheck`');
    expect(skillMd).toContain('`flamme mcp`');
    expect(skillMd).toContain(`${SITE_ORIGIN}/getting-started.md`);
    expect(skillMd).toContain(`${SITE_ORIGIN}/agents-and-ci.md`);
    expect(skillMd).not.toContain('](references/');
  });

  it.each([
    ['block mapping true', '---\nname: a\nmetadata:\n  internal: true\n---\n', true],
    [
      'flow mapping true',
      "---\nname: a\nmetadata: { owner: O'Brien, internal: true }\n---\n",
      true,
    ],
    ['string value rejected', '---\nname: a\nmetadata: { internal: "true" }\n---\n', false],
    ['boolean false rejected', '---\nname: a\nmetadata:\n  internal: false\n---\n', false],
    [
      'nested-only rejected',
      '---\nname: a\nmetadata:\n  nested:\n    internal: true\n---\n',
      false,
    ],
    ['unresolved alias rejected', '---\nname: a\nmetadata: *missing\n---\n', false],
    ['missing frontmatter rejected', '# No frontmatter\n', false],
  ])('parses metadata.internal: %s', (_label, markdown, expected) => {
    expect(hasInternalSkillMetadata(markdown)).toBe(expected);
  });

  it('rewrites bundled links to sibling markdown files and unbundled links to canonical URLs', () => {
    const bundled = new Set(['errors', 'fragments']);
    const sample = [
      'See [Errors](/errors) and [Args](/fragments#fragment-arguments).',
      'Compare [Parity](/parity) and [Code](/errors/FLM1062).',
      'Keep `[inline](/errors)` untouched.',
      '```md',
      '[fenced](/errors)',
      '```',
    ].join('\n');

    expect(rewriteReferenceLinks(sample, bundled)).toBe(
      [
        'See [Errors](./errors.md) and [Args](./fragments.md#fragment-arguments).',
        `Compare [Parity](${SITE_ORIGIN}/parity) and [Code](${SITE_ORIGIN}/errors/FLM1062.md).`,
        'Keep `[inline](/errors)` untouched.',
        '```md',
        '[fenced](/errors)',
        '```',
      ].join('\n'),
    );
  });

  it('detects internal skill leaks and stale skill files, repairs SKILL.md, and builds the offline CLI bundle', async () => {
    const dir = createTempRepoFixture();

    const leakedSkillDir = join(dir, '.agents/skills/leaked-helper');
    mkdirSync(leakedSkillDir, { recursive: true });
    writeFileSync(
      join(leakedSkillDir, 'SKILL.md'),
      '---\nname: leaked-helper\ndescription: Internal helper\n---\n',
      'utf8',
    );
    mkdirSync(join(dir, 'skills/flamme/references'), { recursive: true });
    writeFileSync(join(dir, 'skills/flamme/references/stale.md'), '# stale\n', 'utf8');

    const drifted = await checkSkillSync({ repoRoot: dir });
    expect(drifted.current).toBe(false);
    expect(drifted.issues).toEqual(
      expect.arrayContaining([
        expect.stringContaining('.agents/skills/leaked-helper/SKILL.md'),
        expect.stringContaining('skills/flamme/references/stale.md'),
      ]),
    );

    rmSync(leakedSkillDir, { recursive: true, force: true });
    await writeSkillSync({ repoRoot: dir });
    const repaired = await checkSkillSync({ repoRoot: dir });
    expect(repaired.issues).toEqual([]);
    expect(repaired.current).toBe(true);

    const { resourceCount } = await writeSkillBundle({ repoRoot: dir });
    expect(resourceCount).toBeGreaterThan(1);
    const bundleSource = readFileSync(
      join(dir, 'packages/cli/src/generated/skill-bundle.ts'),
      'utf8',
    );
    expect(bundleSource).toContain("'SKILL.md':");
    expect(bundleSource).toContain("'references/agents-and-ci.md':");
    expect(bundleSource).not.toContain(':::');
  });
});

import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { repoRoot, SITE_ORIGIN } from '../scripts/build-content.ts';
import {
  checkSkillSync,
  DOWNSTREAM_SKILL_NAME,
  hasInternalSkillMetadata,
  rewriteReferenceLinks,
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
  cpSync(
    resolve(repoRoot, 'packages/cli/src/skill-bundle.ts'),
    join(dir, 'packages/cli/src/skill-bundle.ts'),
  );
  cpSync(resolve(repoRoot, '.oxfmtrc.json'), join(dir, '.oxfmtrc.json'));
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function stripMarkdownFences(text: string): string {
  return text.replaceAll(/^`{3,}[\s\S]*?^`{3,}/gm, '');
}

describe('downstream skill sync and internal skill guard', () => {
  it('produces clean, link-normalized downstream skill markdown for skills/flamme', () => {
    const skillMd = readFileSync(
      resolve(repoRoot, 'skills', DOWNSTREAM_SKILL_NAME, 'SKILL.md'),
      'utf8',
    );
    expect(skillMd).toContain('name: flamme');
    expect(skillMd).toContain('`flamme check`');
    expect(skillMd).toContain('`flamme typecheck`');
    expect(skillMd).toContain('`flamme mcp`');
    expect(skillMd).toContain('references/getting-started.md');
    expect(skillMd).toContain('references/agents-and-ci.md');

    const agentsRef = readFileSync(
      resolve(repoRoot, 'skills', DOWNSTREAM_SKILL_NAME, 'references/agents-and-ci.md'),
      'utf8',
    );
    const nonFenced = stripMarkdownFences(agentsRef);
    expect(nonFenced).not.toContain(':::');
    expect(nonFenced).not.toMatch(/\]\(\/[a-z]/);
    expect(nonFenced).toContain('./errors.md');
    expect(nonFenced).toContain('./editor-setup.md');
  });

  it('parses metadata.internal: true across YAML styles and rejects missing, false, or suffix-matched keys', () => {
    expect(
      hasInternalSkillMetadata('---\nname: a\ndescription: b\nmetadata:\n  internal: true\n---\n'),
    ).toBe(true);
    expect(
      hasInternalSkillMetadata(
        '---\nname: pr\nmetadata:\n  credits:\n    author: x\n  internal: true\n---\n',
      ),
    ).toBe(true);
    expect(hasInternalSkillMetadata('---\nname: a\nmetadata: { internal: true }\n---\n')).toBe(
      true,
    );
    expect(
      hasInternalSkillMetadata('---\nname: a\nmetadata: { owner: team, internal: true }\n---\n'),
    ).toBe(true);
    expect(
      hasInternalSkillMetadata("---\nname: a\nmetadata: { owner: O'Brien, internal: true }\n---\n"),
    ).toBe(true);
    expect(
      hasInternalSkillMetadata(
        "---\nname: a\nmetadata: { owner: O'Brien, nested: { name: O'Brien, internal: true, note: O'Brien }, team: O'Brien }\n---\n",
      ),
    ).toBe(false);
    expect(hasInternalSkillMetadata('---\nname: a\nmetadata: { not-internal: true }\n---\n')).toBe(
      false,
    );
    expect(
      hasInternalSkillMetadata(
        '---\nname: a\nmetadata: { description: "foo, internal: true, bar" }\n---\n',
      ),
    ).toBe(false);
    expect(
      hasInternalSkillMetadata(
        "---\nname: a\nmetadata: { description: 'foo, internal: true, bar' }\n---\n",
      ),
    ).toBe(false);
    expect(
      hasInternalSkillMetadata('---\nname: a\nmetadata: { nested: { internal: true } }\n---\n'),
    ).toBe(false);
    expect(hasInternalSkillMetadata('---\nname: a\nmetadata: { internal: "true" }\n---\n')).toBe(
      false,
    );
    expect(hasInternalSkillMetadata('---\nname: a\nmetadata:\n  internal: false\n---\n')).toBe(
      false,
    );
    expect(
      hasInternalSkillMetadata('---\nname: a\nmetadata:\n  nested:\n    internal: true\n---\n'),
    ).toBe(false);
    expect(hasInternalSkillMetadata('---\nname: a\nmetadata: *missing\n---\n')).toBe(false);
    expect(hasInternalSkillMetadata('---\nname: a\ndescription: b\n---\n')).toBe(false);
    expect(hasInternalSkillMetadata('# No frontmatter')).toBe(false);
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

  it('detects internal skill leaks, stale files, and bundle drift and repairs generated files with writeSkillSync', async () => {
    const dir = createTempRepoFixture();

    const leakedSkillDir = join(dir, '.agents/skills/leaked-helper');
    mkdirSync(leakedSkillDir, { recursive: true });
    writeFileSync(
      join(leakedSkillDir, 'SKILL.md'),
      '---\nname: leaked-helper\ndescription: Internal helper\n---\n',
      'utf8',
    );
    writeFileSync(join(dir, 'skills/flamme/references/stale.md'), '# stale\n', 'utf8');
    writeFileSync(
      join(dir, 'packages/cli/src/skill-bundle.ts'),
      'export const broken = 1;\n',
      'utf8',
    );

    const drifted = await checkSkillSync({ repoRoot: dir });
    expect(drifted.current).toBe(false);
    expect(drifted.issues).toEqual(
      expect.arrayContaining([
        expect.stringContaining('.agents/skills/leaked-helper/SKILL.md'),
        expect.stringContaining('skills/flamme/references/stale.md'),
        expect.stringContaining('packages/cli/src/skill-bundle.ts'),
      ]),
    );

    rmSync(leakedSkillDir, { recursive: true, force: true });
    await writeSkillSync({ repoRoot: dir });
    const repaired = await checkSkillSync({ repoRoot: dir });
    expect(repaired.issues).toEqual([]);
    expect(repaired.current).toBe(true);
  });
});

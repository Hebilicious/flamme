import { chmod, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import type { Diagnostic } from '@flamme-graphql/core';

import { applyDiagnosticFixes, FixConflictError } from '../src/commands/fix.js';
import { flamme, run } from '../src/index.js';
import { createFixture, type CliFixture } from './fixture.js';

const fixtures: CliFixture[] = [];

afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((created) => created.dispose()));
});

function fixDiag(
  file: string,
  startOffset: number,
  endOffset: number,
  expectedText: string,
  title = 'Remove @cache',
): Diagnostic {
  return {
    code: 'FLM1071',
    severity: 'warning',
    message: title,
    location: { file, line: 1, column: startOffset + 1, length: endOffset - startOffset },
    fix: {
      title,
      edits: [
        {
          file,
          startLine: 0,
          startColumn: startOffset,
          endLine: 0,
          endColumn: endOffset,
          startOffset,
          endOffset,
          expectedText,
          newText: '',
        },
      ],
    },
  };
}

describe('flamme fix', () => {
  it('supports --dry-run, applies safe fixes atomically, stays idempotent, and leaves project.check readOnly', async () => {
    const checkCap = flamme.capabilities.find((cap) => cap.id === 'project.check');
    const fixCap = flamme.capabilities.find((cap) => cap.id === 'project.fix');
    expect(checkCap?.readOnly).toBe(true);
    expect(checkCap?.destructive).not.toBe(true);
    expect(fixCap?.destructive).toBe(true);
    expect(fixCap?.idempotent).toBe(true);
    expect(fixCap?.readOnly).not.toBe(true);

    const mutationOriginal =
      'mutation Toggle($id: Int!) @cache(policy: NetworkOnly) {\n  toggle(id: $id) { id }\n}\n';
    const vueOriginal =
      '<template><div>🔥 Pokémon</div></template><fragment lang="graphql">fragment Card on Species @cache(policy: CacheOnly) {\n  id @required\n  name\n}\n</fragment>\n';
    const tsOriginal =
      "import { graphql } from '$flamme';\nexport const PartialQ = graphql(`\n  query PartialQ @cache(partial: true) {\n    species(id: 1) { id ...Card }\n  }\n`);\n";

    const project = await createFixture({
      'server/schema.graphql': `type Query {
  species(id: Int!): Species
}

type Mutation {
  toggle(id: Int!): Species
}

type Species {
  id: Int!
  name: String!
}
`,
      'src/Info.gql': null,
      'src/Toggle.gql': mutationOriginal,
      'src/Card.vue': vueOriginal,
      'src/partial.ts': tsOriginal,
    });
    fixtures.push(project);

    expect(await run(['check'], project.io)).toBe(1);
    const checkReport = JSON.parse(project.out.join('\n'));
    for (const diag of checkReport.diagnostics) {
      expect('fix' in diag).toBe(false);
    }

    project.clear();
    expect(await run(['fix', '--dry-run'], project.io)).toBe(0);
    const dryReport = JSON.parse(project.out.join('\n'));
    expect(dryReport.dryRun).toBe(true);
    expect(dryReport.applied).toHaveLength(3);
    expect(dryReport.filesChanged).toEqual(['src/Card.vue', 'src/Toggle.gql', 'src/partial.ts']);
    expect(await readFile(join(project.root, 'src/Toggle.gql'), 'utf8')).toBe(mutationOriginal);
    expect(await readFile(join(project.root, 'src/Card.vue'), 'utf8')).toBe(vueOriginal);
    expect(await readFile(join(project.root, 'src/partial.ts'), 'utf8')).toBe(tsOriginal);

    project.clear();
    expect(await run(['fix', '--dry-run', '--human'], project.io)).toBe(0);
    const dryHuman = project.out.join('\n');
    expect(dryHuman).toContain('dry run; 3 fix(es) planned across 3 file(s)');
    expect(dryHuman).toContain('src/Toggle.gql  FLM1071');
    expect(dryHuman).not.toContain('FLM1072');

    project.clear();
    expect(await run(['fix'], project.io)).toBe(0);
    const appliedReport = JSON.parse(project.out.join('\n'));
    expect(appliedReport.dryRun).toBe(false);
    expect(appliedReport.applied).toHaveLength(3);
    expect(appliedReport.filesChanged).toEqual([
      'src/Card.vue',
      'src/Toggle.gql',
      'src/partial.ts',
    ]);
    expect(appliedReport.diagnostics.map((d: { code: string }) => d.code)).toEqual(['FLM1072']);

    expect(await readFile(join(project.root, 'src/Toggle.gql'), 'utf8')).toBe(
      'mutation Toggle($id: Int!) {\n  toggle(id: $id) { id }\n}\n',
    );
    expect(await readFile(join(project.root, 'src/Card.vue'), 'utf8')).toBe(
      '<template><div>🔥 Pokémon</div></template><fragment lang="graphql">fragment Card on Species {\n  id @required\n  name\n}\n</fragment>\n',
    );
    expect(await readFile(join(project.root, 'src/partial.ts'), 'utf8')).toBe(
      "import { graphql } from '$flamme';\nexport const PartialQ = graphql(`\n  query PartialQ @partial {\n    species(id: 1) { id ...Card }\n  }\n`);\n",
    );

    project.clear();
    expect(await run(['fix'], project.io)).toBe(0);
    const secondRun = JSON.parse(project.out.join('\n'));
    expect(secondRun.applied).toEqual([]);
    expect(secondRun.filesChanged).toEqual([]);
  });

  it('rejects overlapping or stale edits and rolls back atomically on mid-batch write failure', async () => {
    const project = await createFixture({
      'src/Info.gql': null,
      'src/A.gql': 'mutation A @cache { id }\n',
      'src/locked/B.gql': 'mutation B @cache { id }\n',
    });
    fixtures.push(project);

    await expect(
      applyDiagnosticFixes(project.root, [
        fixDiag('src/A.gql', 10, 17, ' @cache', 'Remove first'),
        fixDiag('src/A.gql', 13, 18, 'ache ', 'Remove overlapping'),
      ]),
    ).rejects.toThrow(FixConflictError);
    expect(await readFile(join(project.root, 'src/A.gql'), 'utf8')).toBe(
      'mutation A @cache { id }\n',
    );

    const lockedDir = join(project.root, 'src/locked');
    await chmod(lockedDir, 0o555);
    try {
      await expect(
        applyDiagnosticFixes(project.root, [
          fixDiag('src/A.gql', 10, 17, ' @cache', 'Fix A'),
          fixDiag('src/locked/B.gql', 10, 17, ' @cache', 'Fix B'),
        ]),
      ).rejects.toThrow(/rolled back/u);
    } finally {
      await chmod(lockedDir, 0o755);
    }
    expect(await readFile(join(project.root, 'src/A.gql'), 'utf8')).toBe(
      'mutation A @cache { id }\n',
    );
    expect(await readFile(join(project.root, 'src/locked/B.gql'), 'utf8')).toBe(
      'mutation B @cache { id }\n',
    );

    await writeFile(join(project.root, 'src/A.gql'), 'mutation A @cachf { id }\n', 'utf8');
    await expect(
      applyDiagnosticFixes(project.root, [fixDiag('src/A.gql', 10, 17, ' @cache', 'Stale fix')]),
    ).rejects.toThrow(/no longer match diagnostic span/u);
  });
});

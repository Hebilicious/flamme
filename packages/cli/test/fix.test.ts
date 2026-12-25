import { readFile } from 'node:fs/promises';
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
    expect(project.out.join('\n')).toContain('dry run; 3 fix(es) planned across 3 file(s)');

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

  it('rejects overlapping edits and rolls back atomically on mid-batch write failure', async () => {
    const project = await createFixture({
      'src/Info.gql': null,
      'src/A.gql': 'mutation A @cache { id }\n',
      'src/B.gql': 'mutation B @cache { id }\n',
    });
    fixtures.push(project);

    const overlapping: Diagnostic[] = [
      {
        code: 'FLM1071',
        severity: 'warning',
        message: 'first',
        location: { file: 'src/A.gql', line: 1, column: 12, length: 6 },
        fix: {
          title: 'Remove first',
          edits: [
            {
              file: 'src/A.gql',
              startLine: 0,
              startColumn: 10,
              endLine: 0,
              endColumn: 17,
              startOffset: 10,
              endOffset: 17,
              expectedText: ' @cache',
              newText: '',
            },
          ],
        },
      },
      {
        code: 'FLM1071',
        severity: 'warning',
        message: 'second overlapping',
        location: { file: 'src/A.gql', line: 1, column: 14, length: 4 },
        fix: {
          title: 'Remove overlapping',
          edits: [
            {
              file: 'src/A.gql',
              startLine: 0,
              startColumn: 13,
              endLine: 0,
              endColumn: 18,
              startOffset: 13,
              endOffset: 18,
              expectedText: 'ache ',
              newText: '',
            },
          ],
        },
      },
    ];

    await expect(applyDiagnosticFixes(project.root, overlapping)).rejects.toThrow(FixConflictError);
    expect(await readFile(join(project.root, 'src/A.gql'), 'utf8')).toBe(
      'mutation A @cache { id }\n',
    );

    const twoFiles: Diagnostic[] = [
      {
        code: 'FLM1071',
        severity: 'warning',
        message: 'fix A',
        location: { file: 'src/A.gql', line: 1, column: 12, length: 6 },
        fix: {
          title: 'Fix A',
          edits: [
            {
              file: 'src/A.gql',
              startLine: 0,
              startColumn: 10,
              endLine: 0,
              endColumn: 17,
              startOffset: 10,
              endOffset: 17,
              expectedText: ' @cache',
              newText: '',
            },
          ],
        },
      },
      {
        code: 'FLM1071',
        severity: 'warning',
        message: 'fix B',
        location: { file: 'src/B.gql', line: 1, column: 12, length: 6 },
        fix: {
          title: 'Fix B',
          edits: [
            {
              file: 'src/B.gql',
              startLine: 0,
              startColumn: 10,
              endLine: 0,
              endColumn: 17,
              startOffset: 10,
              endOffset: 17,
              expectedText: ' @cache',
              newText: '',
            },
          ],
        },
      },
    ];

    const store = new Map<string, string>([
      [join(project.root, 'src/A.gql'), 'mutation A @cache { id }\n'],
      [join(project.root, 'src/B.gql'), 'mutation B @cache { id }\n'],
    ]);
    let writeCount = 0;
    await expect(
      applyDiagnosticFixes(project.root, twoFiles, {
        fs: {
          readFile: async (path) => store.get(path) ?? '',
          writeAtomic: async (path, content) => {
            writeCount += 1;
            if (writeCount === 2) {
              throw new Error('simulated ENOSPC');
            }
            store.set(path, content);
          },
        },
      }),
    ).rejects.toThrow(/rolled back/u);
    expect(store.get(join(project.root, 'src/A.gql'))).toBe('mutation A @cache { id }\n');
    expect(store.get(join(project.root, 'src/B.gql'))).toBe('mutation B @cache { id }\n');

    let reads = 0;
    await expect(
      applyDiagnosticFixes(project.root, twoFiles.slice(0, 1), {
        fs: {
          readFile: async () => {
            reads += 1;
            return reads === 1 ? 'mutation A @cache { id }\n' : 'mutation A @cache { id name }\n';
          },
          writeAtomic: async () => {
            throw new Error('must not write when stale');
          },
        },
      }),
    ).rejects.toThrow(/stale file detected/u);

    await expect(
      applyDiagnosticFixes(project.root, twoFiles.slice(0, 1), {
        fs: {
          readFile: async () => 'mutation A @cachf { id }\n',
          writeAtomic: async () => {
            throw new Error('must not write when content changed');
          },
        },
      }),
    ).rejects.toThrow(/no longer match diagnostic span/u);

    let failCount = 0;
    await expect(
      applyDiagnosticFixes(project.root, twoFiles, {
        fs: {
          readFile: async (path) => store.get(path) ?? '',
          writeAtomic: async () => {
            failCount += 1;
            if (failCount >= 2) {
              throw new Error('disk full');
            }
          },
        },
      }),
    ).rejects.toThrow(/rollback also failed/u);
  });
});

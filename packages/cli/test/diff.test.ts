import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { afterEach, describe, expect, it } from 'vitest';

import { run } from '../src/index.js';
import { createFixture, type CliFixture } from './fixture.js';

const execFileAsync = promisify(execFile);
const fixtures: CliFixture[] = [];

afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((created) => created.dispose()));
});

const SCHEMA = `type Query {
  items(limit: Int): [Item!]!
  allItems: [Item!]!
}

type Item {
  id: ID!
  name: String!
}
`;

async function git(cwd: string, ...args: readonly string[]): Promise<void> {
  await execFileAsync('git', [...args], {
    cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Flamme Test',
      GIT_AUTHOR_EMAIL: 'test@flamme.dev',
      GIT_COMMITTER_NAME: 'Flamme Test',
      GIT_COMMITTER_EMAIL: 'test@flamme.dev',
    },
  });
}

describe('flamme diff and explain cardinality', () => {
  it('exposes cardinality on flamme explain and reports diff regressions, markdown, and missing base refs', async () => {
    const project = await createFixture({
      'server/schema.graphql': SCHEMA,
      'src/Info.gql': null,
      'src/ListItems.gql': 'query ListItems { items(limit: 10) { id name } }\n',
    });
    fixtures.push(project);

    expect(await run(['explain', 'ListItems'], project.io)).toBe(0);
    expect(JSON.parse(project.out.join('\n'))).toMatchObject({
      document: {
        name: 'ListItems',
        cardinality: {
          maxDepth: 1,
          literalCount: 1,
          worstBound: { kind: 'literal', value: 10 },
        },
      },
    });

    await git(project.root, 'init', '-b', 'main');
    await git(project.root, 'add', '-A');
    await git(project.root, 'commit', '-m', 'base');
    await git(project.root, 'checkout', '-b', 'feat');

    await project.write(
      'src/ListItems.gql',
      'query ListItems {\n  items(limit: 10) {\n    id\n    name\n  }\n}\n',
    );
    project.clear();
    expect(await run(['diff', '--base', 'main', '--fail-on', 'regression'], project.io)).toBe(0);
    expect(JSON.parse(project.out.join('\n'))).toMatchObject({
      ok: true,
      baseSource: 'compiled',
      summary: { unchanged: 1, changed: 0, regressions: 0 },
    });

    await project.write('src/Unbounded.gql', 'query Unbounded { allItems { id } }\n');
    project.clear();
    expect(
      await run(['diff', '--base', 'main', '--markdown', '--fail-on', 'regression'], project.io),
    ).toBe(1);
    expect(project.err).toEqual([]);
    const diffJson: Record<string, unknown> = JSON.parse(project.out.join('\n'));
    expect(diffJson).toMatchObject({
      ok: false,
      failOn: 'regression',
      summary: { added: 1, regressions: 1, unbounded: 1 },
    });
    expect(diffJson['markdown']).toContain('| `Unbounded` | added |');

    await project.write(
      'src/warn.ts',
      'export const doc = graphql`query Warn { items(limit: 1) { id } }`;\n',
    );
    project.clear();
    expect(
      await run(
        ['diff', '--base', 'main', '--markdown', '--human', '--fail-on', 'regression'],
        project.io,
      ),
    ).toBe(1);
    const diffHuman = project.out.join('\n');
    expect(diffHuman).toMatch(/^### Flamme Operations Diff/);
    expect(diffHuman).not.toContain('FLM1068');

    project.clear();
    expect(await run(['diff', '--base', 'no-such-branch'], project.io)).toBe(1);
    expect(JSON.parse(project.out.join('\n'))).toMatchObject({
      _tag: 'GitError',
      code: 'FLM2014',
    });

    await project.write('src/BadParse.gql', 'query BadParse {\n');
    project.clear();
    expect(await run(['diff', '--base', 'main', '--human'], project.io)).toBe(1);
    const failedDiffHuman = project.out.join('\n');
    expect(failedDiffHuman).toContain('error  FLM1011');
    expect(failedDiffHuman).not.toContain('FLM1068');
    expect(failedDiffHuman).not.toContain('src/warn.ts');
  });
});

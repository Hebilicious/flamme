import { execFile } from 'node:child_process';
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { afterEach, describe, expect, it } from 'vitest';

import { GitError, analyzeOperationsDiff, explainDocumentOf, resolveConfig } from '../src/index.js';
import { createFixtureProject, type FixtureProject } from './fixtures.js';

const execFileAsync = promisify(execFile);
const fixtures: FixtureProject[] = [];

afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((fixture) => fixture.dispose()));
});

const SCHEMA = `type Query {
  species(first: Int, after: String, last: Int, before: String): SpeciesConnection!
  allSpecies: [Species!]!
  items(limit: Int): [Item!]!
}

type SpeciesConnection {
  edges: [SpeciesEdge!]!
  pageInfo: PageInfo!
}

type SpeciesEdge {
  node: Species!
}

type PageInfo {
  hasNextPage: Boolean!
}

type Species {
  id: ID!
  name: String!
}

type Item {
  id: ID!
  subItems(limit: Int): [Item!]!
}
`;

async function git(cwd: string, ...args: readonly string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', [...args], {
    cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Flamme Test',
      GIT_AUTHOR_EMAIL: 'test@flamme.dev',
      GIT_COMMITTER_NAME: 'Flamme Test',
      GIT_COMMITTER_EMAIL: 'test@flamme.dev',
    },
  });
  return stdout.trim();
}

describe('cardinality and operations diff', () => {
  it('surfaces honest static list cardinality in explainDocumentOf including @paginate defaults', async () => {
    const project = await createFixtureProject({
      'server/schema.graphql': SCHEMA,
      'src/Paginated.gql':
        'query Paginated {\n  species(first: 50) @paginate {\n    edges { node { id name } }\n  }\n}\n',
      'src/Nested.gql':
        'query Nested {\n  items(limit: 10) {\n    id\n    subItems(limit: 5) { id }\n  }\n}\n',
    });
    fixtures.push(project);

    const config = resolveConfig(
      {
        schemaPath: './server/schema.graphql',
        include: ['src/**/*.gql'],
        fragmentOwnership: 'off',
      },
      project.root,
    );

    const paginated = await explainDocumentOf(config, 'Paginated');
    expect(paginated.explanation?.cardinality).toMatchObject({
      maxDepth: 1,
      defaultCount: 1,
      literalCount: 0,
      unboundedCount: 0,
      worstBound: { kind: 'default', value: 50 },
    });

    const nested = await explainDocumentOf(config, 'Nested');
    expect(nested.explanation?.cardinality).toMatchObject({
      maxDepth: 2,
      literalCount: 2,
      worstBound: { kind: 'literal', value: 50 },
    });
  });

  it('diffs against git merge-base via in-memory compile and base persisted.json while ignoring whitespace and route renames', async () => {
    const project = await createFixtureProject({
      'server/schema.graphql': SCHEMA,
      'src/pages/old/ListItems.gql': 'query ListItems { items(limit: 10) { id } }\n',
      'src/pages/old/RouteOld.gql': 'query RouteOld { items(limit: 5) { id } }\n',
    });
    fixtures.push(project);

    await git(project.root, 'init', '-b', 'main');
    await git(project.root, 'add', '-A');
    await git(project.root, 'commit', '-m', 'base');
    await git(project.root, 'checkout', '-b', 'feature');

    await git(project.root, 'checkout', 'main');
    await writeFile(
      join(project.root, 'src/MainOnlyAfterBranch.gql'),
      'query MainOnlyAfterBranch { items(limit: 3) { id } }\n',
    );
    await git(project.root, 'add', '-A');
    await git(project.root, 'commit', '-m', 'advance main after branch point');
    await git(project.root, 'checkout', 'feature');

    await writeFile(
      join(project.root, 'src/pages/old/ListItems.gql'),
      'query ListItems {\n  items(limit: 10) {\n    id\n  }\n}\n',
    );
    await rename(
      join(project.root, 'src/pages/old/RouteOld.gql'),
      join(project.root, 'src/pages/old/RouteNew.gql'),
    );
    await writeFile(
      join(project.root, 'src/pages/old/RouteNew.gql'),
      'query RouteNew { items(limit: 5) { id } }\n',
    );

    const config = resolveConfig(
      {
        schemaPath: './server/schema.graphql',
        include: ['src/**/*.gql'],
        fragmentOwnership: 'off',
      },
      project.root,
    );

    const statusBefore = await git(project.root, 'status', '--porcelain', '--ignored');
    const cleanDiff = await analyzeOperationsDiff(config, {
      base: 'main',
      failOn: 'regression',
      markdown: true,
    });
    const statusAfter = await git(project.root, 'status', '--porcelain', '--ignored');
    expect(statusAfter).toBe(statusBefore);
    expect(cleanDiff.ok).toBe(true);
    expect(cleanDiff.baseSource).toBe('compiled');
    expect(cleanDiff.summary).toMatchObject({
      added: 0,
      removed: 0,
      changed: 0,
      unchanged: 1,
      renamed: 1,
      regressions: 0,
    });

    await writeFile(
      join(project.root, 'src/Unbounded.gql'),
      'query Unbounded { allSpecies { id } }\n',
    );
    const statusBeforeRegressed = await git(project.root, 'status', '--porcelain', '--ignored');
    const regressed = await analyzeOperationsDiff(config, {
      base: 'main',
      failOn: 'regression',
      markdown: true,
    });
    expect(await git(project.root, 'status', '--porcelain', '--ignored')).toBe(
      statusBeforeRegressed,
    );
    expect(regressed.ok).toBe(false);
    expect(regressed.summary.added).toBe(1);
    expect(regressed.summary.regressions).toBe(1);
    expect(regressed.markdown).toContain('| `Unbounded` | added | `—` | `unbounded` |');

    const missingRefError = await analyzeOperationsDiff(config, {
      base: 'does-not-exist-ref',
    }).catch((error: unknown) => error);
    expect(missingRefError).toBeInstanceOf(GitError);
    expect(missingRefError).toMatchObject({ code: 'FLM2014' });

    await unlink(join(project.root, 'src/Unbounded.gql'));
    await git(project.root, 'checkout', 'main');
    await mkdir(join(project.root, '.flamme'), { recursive: true });
    await writeFile(
      join(project.root, '.flamme/persisted.json'),
      JSON.stringify({
        operations: [
          {
            id: 'h1',
            name: 'ListItems',
            body: 'query ListItems { items(limit: 10) { id } }',
          },
        ],
      }),
    );
    await git(project.root, 'add', '-f', '.flamme/persisted.json');
    await git(project.root, 'commit', '-m', 'add persisted');
    await git(project.root, 'checkout', '-b', 'feature-persisted');
    await writeFile(
      join(project.root, 'src/pages/old/ListItems.gql'),
      'query ListItems { items(limit: 25) { id } }\n',
    );

    const persistedDiff = await analyzeOperationsDiff(config, {
      base: 'main',
      failOn: 'regression',
    });
    expect(persistedDiff.baseSource).toBe('persisted');
    expect(persistedDiff.ok).toBe(false);
    expect(persistedDiff.summary.changed).toBe(1);
    expect(persistedDiff.summary.regressions).toBe(1);
  });
});

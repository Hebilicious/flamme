/**
 * Inspection and persisted-query CLI surfaces: golden `--human` output for
 * `explain` and `refs`, JSON-first default output, and persisted-query checks.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { run } from '../src/index.js';
import { formatReferences } from '../src/inspect-output.js';
import { createFixture, type CliFixture, type FixtureOverrides } from './fixture.js';

const GOLDEN_DIR = fileURLToPath(new URL('./golden', import.meta.url));
const UPDATE = process.env['UPDATE_GOLDENS'] === '1';

const SCHEMA = `type Query {
  species(id: Int!): Species
}

type Species {
  id: ID!
  name: String!
  sprites: SpeciesSprites!
}

type SpeciesSprites {
  front: String!
}
`;

const FAVORITES = `query Favorites @loading {
\tspecies(id: 1) {
\t\tid
\t\t...SpeciesPreview
\t}
}
`;

const PREVIEW = `fragment SpeciesPreview on Species {
\tname
\tsprites {
\t\tfront
\t}
}
`;

const DOCUMENTS: FixtureOverrides = {
  'server/schema.graphql': SCHEMA,
  'src/Favorites.gql': FAVORITES,
  'src/SpeciesPreview.gql': PREVIEW,
};

const fixtures: CliFixture[] = [];

async function fixture(overrides: FixtureOverrides = DOCUMENTS): Promise<CliFixture> {
  const created = await createFixture({ ...DOCUMENTS, ...overrides });
  fixtures.push(created);
  return created;
}

afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((created) => created.dispose()));
});

/** Compares (or, with `UPDATE_GOLDENS=1`, writes) one golden file. */
async function expectGolden(name: string, actual: string): Promise<void> {
  const path = join(GOLDEN_DIR, name);
  if (UPDATE) {
    await mkdir(GOLDEN_DIR, { recursive: true });
    await writeFile(path, actual, 'utf8');
    return;
  }
  const expected = await readFile(path, 'utf8').catch(() => '<missing golden>');
  expect(actual).toBe(expected);
}

/** The whole stdout of a run, as one string. */
function out(project: CliFixture): string {
  return `${project.out.join('\n')}\n`;
}

/** Parsed JSON object from stdout. */
function jsonOut(project: CliFixture): Record<string, unknown> {
  return JSON.parse(project.out.join('\n'));
}

describe('flamme explain', () => {
  it('prints the document explanation in the golden form with --human', async () => {
    const project = await fixture();
    expect(await run(['explain', 'Favorites', '--human'], project.io)).toBe(0);
    expect(project.err).toEqual([]);
    await expectGolden('explain.txt', out(project));
    expect(await project.exists('.flamme')).toBe(false);
  });

  it('explains a fragment through --fragment with --human', async () => {
    const project = await fixture();
    expect(await run(['explain', 'SpeciesPreview', '--fragment', '--human'], project.io)).toBe(0);
    const text = out(project);
    expect(text.startsWith('SpeciesPreview — fragment\n')).toBe(true);
    expect(text).toContain('rootType    Species');
    expect(text).toContain('[injected]');
    expect(text).toContain('SpeciesPreview$data, SpeciesPreview$key, SpeciesPreview$artifact');
  });

  it('prints every document name when the name is unknown under --human', async () => {
    const project = await fixture();
    expect(await run(['explain', 'Nope', '--human'], project.io)).toBe(1);
    expect(project.out.join('\n')).toContain('no document named "Nope"');
    expect(project.out.join('\n')).toContain('Favorites, Info, SpeciesPreview');
  });

  it('rejects an operation passed to --fragment', async () => {
    const project = await fixture();
    expect(await run(['explain', 'Favorites', '--fragment', '--human'], project.io)).toBe(1);
    expect(project.out.join('\n')).toContain('no fragment named "Favorites"');
  });

  it('reports compile errors and exits 1', async () => {
    const project = await fixture({
      'src/Broken.gql': 'query Broken { species(id: 1) { nope } }\n',
    });
    expect(await run(['explain', 'Favorites', '--human'], project.io)).toBe(1);
    const lines = project.out.join('\n').split('\n');
    expect(
      lines.some((line) => /^src\/Broken\.gql:\d+:\d+ {2}error {2}FLM1007 {2}/.test(line)),
    ).toBe(true);
    expect(lines.at(-1)).toBe('flamme: 1 error diagnostic(s).');
  });

  it('reports typed arguments, loading, list, pagination and refetch specs as JSON', async () => {
    const project = await fixture({
      'server/schema.graphql': `type Query {
  species(first: Int, after: String): SpeciesConnection!
}
type SpeciesConnection {
  edges: [SpeciesEdge!]!
  pageInfo: PageInfo!
}
type SpeciesEdge {
  cursor: String!
  node: Species!
}
type PageInfo {
  hasNextPage: Boolean!
  hasPreviousPage: Boolean!
  startCursor: String
  endCursor: String
}
type Species {
  id: ID!
  name(upper: Boolean, locale: String, tags: [String], filter: Filter): String!
}
input Filter {
  rank: Int
}
`,
      'src/Favorites.gql': `query Favorites($tag: String) {
  species(first: 10) @paginate(name: "All_Species") {
    edges {
      node {
        id
        ...SpeciesPreview(upper: true, tags: ["a", "b"], locale: $tag, filter: { rank: 1 })
      }
    }
  }
}
`,
      'src/SpeciesPreview.gql': `fragment SpeciesPreview($upper: Boolean, $locale: String, $tags: [String], $filter: Filter) on Species {
  name(upper: $upper, locale: $locale, tags: $tags, filter: $filter) @loading
}
`,
      'src/Info.gql': 'query Info { species(first: 1) { edges { node { id } } } }\n',
    });
    expect(await run(['explain', 'Favorites'], project.io)).toBe(0);
    const paginated = {
      path: ['species'],
      method: 'cursor',
      mode: 'Infinite',
      pageSize: 10,
      embedded: false,
      targetType: 'Query',
      paginated: true,
      direction: 'forward',
    };
    const spread = expect.objectContaining({
      key: '...SpeciesPreview',
      arguments: {
        upper: { kind: 'BooleanValue', value: true },
        locale: { kind: 'Variable', name: 'tag' },
        tags: {
          kind: 'ListValue',
          values: [
            { kind: 'StringValue', value: 'a' },
            { kind: 'StringValue', value: 'b' },
          ],
        },
        filter: { kind: 'ObjectValue', fields: { rank: { kind: 'IntValue', value: '1' } } },
      },
    });
    const node = expect.objectContaining({ key: 'node', fields: expect.arrayContaining([spread]) });
    expect(jsonOut(project)).toMatchObject({
      document: {
        refetch: paginated,
        selection: [
          {
            key: 'species',
            list: { name: 'All_Species', connection: true, type: 'Species' },
            pagination: { ...paginated, supportsForward: true, supportsBackward: false },
            fields: expect.arrayContaining([
              expect.objectContaining({ key: 'edges', fields: expect.arrayContaining([node]) }),
            ]),
          },
        ],
      },
    });
    project.clear();
    expect(await run(['explain', 'SpeciesPreview', '--fragment'], project.io)).toBe(0);
    expect(jsonOut(project)).toMatchObject({
      document: {
        selection: expect.arrayContaining([
          expect.objectContaining({ key: 'name', loading: { kind: 'value' } }),
        ]),
      },
    });
  });

  it('explains the negative loading count and page size the compiler accepts', async () => {
    const project = await fixture({
      'server/schema.graphql': `type Query {
  species(limit: Int, offset: Int): [Species!]!
}
type Species {
  id: ID!
}
`,
      'src/Favorites.gql': 'query Favorites { species @loading(count: -1) { id @loading } }\n',
      'src/Info.gql': 'query Info { species(limit: -1) @paginate { id } }\n',
      'src/SpeciesPreview.gql': null,
    });
    expect(await run(['explain', 'Favorites'], project.io)).toBe(0);
    expect(jsonOut(project)).toMatchObject({
      document: { selection: [{ loading: { list: { count: -1 } } }] },
    });

    project.clear();
    expect(await run(['explain', 'Info'], project.io)).toBe(0);
    expect(jsonOut(project)).toMatchObject({
      document: { refetch: { pageSize: -1 }, selection: [{ pagination: { pageSize: -1 } }] },
    });
  });

  it('explains documents with variables and @list metadata', async () => {
    const project = await fixture({
      'server/schema.graphql': `type Query {
  species(limit: Int = 10): [Species!]!
}
type Species {
  id: ID!
  name: String!
}
`,
      'src/Info.gql': null,
      'src/Favorites.gql': null,
      'src/SpeciesPreview.gql': null,
      'src/ListQuery.gql':
        'query ListQuery($limit: Int = 5) @cache(policy: CacheOnly) @partial { species(limit: $limit) @list(name: "AllSpecies") { id name } }\n',
    });
    expect(await run(['explain', 'ListQuery'], project.io)).toBe(0);
    const payload = jsonOut(project);
    expect(payload['document']).toMatchObject({
      name: 'ListQuery',
      policy: 'CacheOnly',
      partial: true,
      variables: [{ name: 'limit', type: 'Int', hasDefault: true }],
      lists: [{ name: 'AllSpecies', type: 'Species', connection: false }],
    });
  });

  it('exits 3 when called with no target', async () => {
    const project = await fixture();
    expect(await run(['explain'], project.io)).toBe(3);
    expect(project.out).toEqual([]);
  });
});

describe('flamme refs', () => {
  it('prints the reverse spread index in the golden form with --human', async () => {
    const project = await fixture();
    expect(await run(['refs', 'SpeciesPreview', '--human'], project.io)).toBe(0);
    expect(project.err).toEqual([]);
    await expectGolden('refs.txt', out(project));
    expect(await project.exists('.flamme')).toBe(false);
  });

  it('renders a fragment with no spread sites', () => {
    const text = formatReferences({
      fragment: 'SpeciesPreview',
      definition: { file: 'src/SpeciesPreview.gql', line: 1, column: 1, onType: 'Species' },
      references: [],
    });
    expect(text).toEqual([
      'SpeciesPreview — fragment on Species',
      'definition  src/SpeciesPreview.gql:1:1',
      'spreads     0',
    ]);
  });

  it('names an unknown fragment and exits 1, or exits 3 when omitted', async () => {
    const project = await fixture();
    expect(await run(['refs', 'Nope', '--human'], project.io)).toBe(1);
    expect(project.out.join('\n')).toContain('no fragment named "Nope"');
    project.clear();
    expect(await run(['refs'], project.io)).toBe(3);
  });

  it('reports compile errors and exits 1', async () => {
    const project = await fixture({
      'src/Broken.gql': 'query Broken { species(id: 1) { nope } }\n',
    });
    expect(await run(['refs', 'SpeciesPreview', '--human'], project.io)).toBe(1);
    const lines = project.out.join('\n').split('\n');
    expect(
      lines.some((line) => /^src\/Broken\.gql:\d+:\d+ {2}error {2}FLM1007 {2}/.test(line)),
    ).toBe(true);
    expect(lines.at(-1)).toBe('flamme: 1 error diagnostic(s).');
  });
});

describe('flamme check --human', () => {
  it('prints each diagnostic with severity, without duplicated location prefixes, and a summary line', async () => {
    const project = await fixture({
      'src/Broken.gql': 'query Broken { species(id: 1) { nope } }\n',
      'src/BadParse.gql': 'query BadParse {\n',
      'src/TwoOps.gql': 'query One { favorites { id } }\nquery Two { favorites { id } }\n',
      'src/SchemaDoc.gql': 'type NotAnOp { id: ID! }\n',
    });
    expect(await run(['check', '--human'], project.io)).toBe(1);
    const lines = project.out.join('\n').split('\n');
    expect(lines).toContainEqual(
      expect.stringMatching(
        /^src\/Broken\.gql:1:33 {2}error {2}FLM1007 {2}Cannot query field "nope"/,
      ),
    );
    expect(lines).toContainEqual(
      expect.stringMatching(
        /^src\/BadParse\.gql:\d+:\d+ {2}error {2}FLM1011 {2}cannot parse the document:/,
      ),
    );
    expect(lines).toContainEqual(
      expect.stringMatching(
        /^src\/TwoOps\.gql:1:1 {2}error {2}FLM1064 {2}a document must contain exactly one/,
      ),
    );
    expect(lines).toContainEqual(
      expect.stringMatching(
        /^src\/SchemaDoc\.gql:1:1 {2}error {2}FLM1065 {2}only operations and fragments/,
      ),
    );
    expect(lines.at(-1)).toBe('flamme: 4 error diagnostic(s).');
  });

  it('keeps unrelated project warnings out of --human stdout on inspection commands', async () => {
    const project = await fixture({
      'src/warn.ts': 'export const doc = graphql`query Warn { species(id: 1) { id } }`;\n',
    });
    const runs = await Promise.all(
      [
        ['explain', 'Favorites', '--human'],
        ['refs', 'SpeciesPreview', '--human'],
        ['usage', 'Species', '--human'],
        ['fixture', 'Favorites', '--human'],
        ['impact', 'server/schema.graphql', '--human'],
      ].map(async (argv) => {
        const stdoutLines: string[] = [];
        const code = await run(argv, {
          cwd: project.root,
          stdout: (line) => stdoutLines.push(line),
          stderr: () => {},
        });
        return { argv, code, output: stdoutLines.join('\n') };
      }),
    );
    for (const { code, output } of runs) {
      expect(code).toBe(0);
      expect(output).not.toContain('FLM1068');
      expect(output).not.toContain('src/warn.ts');
    }

    await project.write('src/BadParse.gql', 'query BadParse {\n');
    project.clear();
    expect(await run(['impact', 'server/schema.graphql', '--human'], project.io)).toBe(0);
    const impactOutput = project.out.join('\n');
    expect(impactOutput).toContain('error  FLM1011');
    expect(impactOutput).not.toContain('FLM1068');

    const failedRuns = await Promise.all(
      [
        ['explain', 'Favorites', '--human'],
        ['refs', 'SpeciesPreview', '--human'],
        ['fixture', 'Favorites', '--human'],
        ['usage', 'Species', '--human'],
      ].map(async (argv) => {
        const stdoutLines: string[] = [];
        const code = await run(argv, {
          cwd: project.root,
          stdout: (line) => stdoutLines.push(line),
          stderr: () => {},
        });
        return { argv, code, output: stdoutLines.join('\n') };
      }),
    );
    for (const { code, output } of failedRuns) {
      expect(code).toBe(1);
      expect(output).toContain('error  FLM1011');
      expect(output).not.toContain('FLM1068');
      expect(output).not.toContain('src/warn.ts');
    }
  });
});

describe('persisted queries on the command line', () => {
  it('writes and registers persisted.json with generate --persisted', async () => {
    const project = await fixture();
    expect(await run(['generate', '--persisted'], project.io)).toBe(0);
    expect(jsonOut(project)['written']).toContain('.flamme/persisted.json');
    const manifest: {
      readonly idRule: string;
      readonly operations: readonly { readonly name: string; readonly id: string }[];
    } = JSON.parse(await project.read('.flamme/persisted.json'));
    expect(manifest.idRule).toBe('sha256(raw)');
    expect(manifest.operations.map((entry) => entry.name)).toEqual(['Favorites', 'Info']);
    const tree: { readonly persisted?: { readonly file: string } } = JSON.parse(
      await project.read('.flamme/manifest.json'),
    );
    expect(tree.persisted?.file).toBe('persisted.json');
  });

  it('leaves a plain generate byte-for-byte unchanged', async () => {
    const project = await fixture();
    expect(await run(['generate'], project.io)).toBe(0);
    expect(await project.exists('.flamme/persisted.json')).toBe(false);
    expect(await project.read('.flamme/manifest.json')).not.toContain('persisted');
  });

  it('fails check --persisted when the manifest is missing or stale', async () => {
    const project = await fixture();
    expect(await run(['check', '--persisted'], project.io)).toBe(1);
    expect(project.out.join('\n')).toContain('FLM1025');
    expect(project.out.join('\n')).toContain('is missing');
    expect(await project.exists('.flamme')).toBe(false);

    expect(await run(['generate', '--persisted'], project.io)).toBe(0);
    project.clear();
    expect(await run(['check', '--persisted'], project.io)).toBe(0);
    expect(jsonOut(project)['ok']).toBe(true);

    await project.write(
      '.flamme/persisted.json',
      `${JSON.stringify({ operations: [{ id: 'f'.repeat(64), name: 'Favorites' }] }, null, 2)}\n`,
    );
    project.clear();
    expect(await run(['check', '--persisted'], project.io)).toBe(1);
    expect(project.out.join('\n')).toContain('is stale');
    expect(project.out.join('\n')).toContain('Favorites');
    expect(jsonOut(project)['diagnostics']).toMatchObject([
      { code: 'FLM1025', hint: expect.stringContaining('flamme generate --persisted') },
    ]);
  });
});

describe('command-line validation via AcidCat', () => {
  it('rejects a flag that belongs to another command with exit 3', async () => {
    const project = await fixture();
    expect(await run(['refs', '--persisted', 'X'], project.io)).toBe(3);
    expect(project.err.join('\n')).toContain('--persisted');
  });

  it('rejects leftover positional arguments with exit 3', async () => {
    const cases: readonly (readonly string[])[] = [
      ['generate', 'extra'],
      ['check', 'extra'],
      ['init', 'extra'],
      ['explain', 'Favorites', 'SpeciesPreview'],
      ['refs', 'SpeciesPreview', 'extra'],
    ];
    const outcomes = await Promise.all(
      cases.map(async (argv) => {
        const created = await fixture();
        const code = await run(argv, created.io);
        return { argv, code };
      }),
    );
    for (const { argv, code } of outcomes) {
      expect(`${argv.join(' ')} => ${code}`).toBe(`${argv.join(' ')} => 3`);
    }
  });
});

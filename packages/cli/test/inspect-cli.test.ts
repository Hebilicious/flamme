/**
 * The agent-facing CLI surfaces (`research/answers-report.md` Q1 option (d)):
 * `flamme explain`, `flamme refs`, `flamme check --json` and the persisted-query
 * modes. The fixture is a real temp project; `explain` and `refs` are read-only
 * and are pinned with goldens so the text stays stable for agents.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { formatReferences, run } from '../src/index.js';
import { createFixture, type CliFixture, type FixtureOverrides } from './fixture.js';

const GOLDEN_DIR = fileURLToPath(new URL('./golden', import.meta.url));
const UPDATE = process.env['UPDATE_GOLDENS'] === '1';

/** The fixture schema: one query field, one keyed type, one embedded type. */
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

/** The overrides every test starts from. */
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

/** The object view of a parsed JSON value; `{}` for anything else. */
function recordOf(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return {};
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a parsed JSON object is a plain record
  return value as Record<string, unknown>;
}

/** The whole stdout of a run, as one string. */
function out(project: CliFixture): string {
  return `${project.out.join('\n')}\n`;
}

describe('flamme explain', () => {
  it('prints the document explanation in the golden form', async () => {
    const project = await fixture();
    expect(await run(['explain', 'Favorites'], project.io)).toBe(0);
    expect(project.err).toEqual([]);
    await expectGolden('explain.txt', out(project));
    // It is read-only: nothing was generated.
    expect(await project.exists('.flamme')).toBe(false);
  });

  it('explains a fragment through --fragment', async () => {
    const project = await fixture();
    expect(await run(['explain', '--fragment', 'SpeciesPreview'], project.io)).toBe(0);
    const text = out(project);
    expect(text.startsWith('SpeciesPreview — fragment\n')).toBe(true);
    expect(text).toContain('rootType    Species');
    expect(text).toContain('[injected]');
    expect(text).toContain('SpeciesPreview$data, SpeciesPreview$key, SpeciesPreview$artifact');
  });

  it('prints every document name when the name is unknown', async () => {
    const project = await fixture();
    expect(await run(['explain', 'Nope'], project.io)).toBe(2);
    expect(project.out).toEqual([]);
    expect(project.err.join('\n')).toContain('no document named "Nope"');
    expect(project.err.join('\n')).toContain('Favorites, Info, SpeciesPreview');
  });

  it('rejects an operation passed to --fragment', async () => {
    const project = await fixture();
    expect(await run(['explain', '--fragment', 'Favorites'], project.io)).toBe(2);
    expect(project.err.join('\n')).toContain('no fragment named "Favorites"');
  });

  it('reports compile errors and exits 1', async () => {
    const project = await fixture({ 'src/Broken.gql': 'query Broken { species(id: 1) { nope } }\n' });
    expect(await run(['explain', 'Favorites'], project.io)).toBe(1);
    expect(project.out.some((line) => /^src\/Broken\.gql:\d+:\d+ {2}FLM1007 {2}/.test(line))).toBe(
      true,
    );
    expect(project.out.at(-1)).toBe('flamme: 1 error diagnostic(s).');
  });

  it('rejects a call with no target and a call with both targets', async () => {
    const project = await fixture();
    expect(await run(['explain'], project.io)).toBe(2);
    expect(project.err.join('\n')).toContain('needs a document name or --fragment');
    project.clear();
    expect(await run(['explain', 'Favorites', '--fragment', 'SpeciesPreview'], project.io)).toBe(2);
    expect(project.err.join('\n')).toContain('not both');
  });

  it('exits 3 for a schema failure, the same code check uses', async () => {
    const project = await fixture({
      'flamme.config.ts': `export default { schemaPath: './server/missing.graphql' };\n`,
    });
    expect(await run(['explain', 'Favorites'], project.io)).toBe(3);
    expect(project.out.join('\n')).toContain('FLM2002');
  });
});

describe('flamme refs', () => {
  it('prints the reverse spread index in the golden form', async () => {
    const project = await fixture();
    expect(await run(['refs', 'SpeciesPreview'], project.io)).toBe(0);
    expect(project.err).toEqual([]);
    await expectGolden('refs.txt', out(project));
    expect(await project.exists('.flamme')).toBe(false);
  });

  it('renders a fragment with no spread sites', () => {
    // A project cannot reach this state: an unspread fragment is FLM1002, which
    // is why `refs` reports the compiler's own diagnostics first. The formatter
    // still has to render the empty index, so it is pinned directly.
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

  it('names an unknown fragment and exits 2', async () => {
    const project = await fixture();
    expect(await run(['refs', 'Nope'], project.io)).toBe(2);
    expect(project.err.join('\n')).toContain('no fragment named "Nope"');
    expect(await run(['refs'], project.io)).toBe(2);
    expect(project.err.join('\n')).toContain('needs a fragment name');
  });

  it('reports compile errors and exits 1', async () => {
    const project = await fixture({ 'src/Broken.gql': 'query Broken { species(id: 1) { nope } }\n' });
    expect(await run(['refs', 'SpeciesPreview'], project.io)).toBe(1);
    expect(project.out.some((line) => /^src\/Broken\.gql:\d+:\d+ {2}FLM1007 {2}/.test(line))).toBe(
      true,
    );
    expect(project.out.at(-1)).toBe('flamme: 1 error diagnostic(s).');
  });

  it('exits 3 for a schema failure, the same code check uses', async () => {
    const project = await fixture({
      'flamme.config.ts': `export default { schemaPath: './server/missing.graphql' };\n`,
    });
    expect(await run(['refs', 'SpeciesPreview'], project.io)).toBe(3);
    expect(project.out.join('\n')).toContain('FLM2002');
  });
});

describe('flamme check --json', () => {
  it('prints an empty array for a clean project', async () => {
    const project = await fixture();
    expect(await run(['check', '--json'], project.io)).toBe(0);
    expect(project.out.join('\n')).toBe('[]');
    expect(project.err).toEqual([]);
  });

  it('prints diagnostics as objects with a stable shape', async () => {
    const project = await fixture({ 'src/Broken.gql': 'query Broken { species(id: 1) { nope } }\n' });
    expect(await run(['check', '--json'], project.io)).toBe(1);
    const parsed: unknown = JSON.parse(out(project));
    const entries = Array.isArray(parsed) ? parsed : [];
    expect(entries).toHaveLength(1);
    const entry = recordOf(entries[0]);
    expect(entry['code']).toBe('FLM1007');
    expect(entry['severity']).toBe('error');
    expect(entry['file']).toBe('src/Broken.gql');
    expect(entry['line']).toBe(1);
    expect(entry['column']).toBe(33);
    expect(entry['hint']).toBeNull();
    expect(String(entry['message'])).toContain('Cannot query field "nope" on type "Species"');
    // Exactly the documented members, in a stable order.
    expect(Object.keys(entry).toSorted()).toEqual([
      'code',
      'column',
      'file',
      'hint',
      'line',
      'message',
      'severity',
    ]);
    // No human lines in JSON mode.
    expect(project.out.some((line) => line.startsWith('flamme:'))).toBe(false);
  });

  it('uses exit code 3 for a schema failure', async () => {
    const project = await fixture({ 'server/schema.graphql': 'type Query { broken' });
    expect(await run(['check', '--json'], project.io)).toBe(3);
    const parsed: unknown = JSON.parse(out(project));
    const entries = Array.isArray(parsed) ? parsed : [];
    expect(recordOf(entries[0])['code']).toBe('FLM2002');
  });

  it('carries the hint when a diagnostic has one', async () => {
    const project = await fixture();
    await run(['generate', '--persisted'], project.io);
    project.clear();
    await project.write('.flamme/persisted.json', '{"operations":[]}\n');
    expect(await run(['check', '--json', '--persisted'], project.io)).toBe(1);
    const parsed: unknown = JSON.parse(out(project));
    const entries = Array.isArray(parsed) ? parsed : [];
    const entry = recordOf(entries[0]);
    expect(entry['code']).toBe('FLM1025');
    expect(String(entry['hint'])).toContain('flamme generate --persisted');
  });

  it('keeps the human format when --json is absent', async () => {
    const project = await fixture({ 'src/Broken.gql': 'query Broken { species(id: 1) { nope } }\n' });
    expect(await run(['check'], project.io)).toBe(1);
    expect(project.out).toHaveLength(2);
    expect(project.out[0]).toMatch(
      /^src\/Broken\.gql:1:33 {2}FLM1007 {2}src\/Broken\.gql:1:33 Cannot query field "nope"/,
    );
    expect(project.out[1]).toBe('flamme: 1 error diagnostic(s).');
  });
});

describe('persisted queries on the command line', () => {
  it('writes and registers persisted.json with generate --persisted', async () => {
    const project = await fixture();
    expect(await run(['generate', '--persisted'], project.io)).toBe(0);
    expect(project.out).toContain('.flamme/persisted.json');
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
    expect(project.out).toEqual([]);

    await project.write(
      '.flamme/persisted.json',
      `${JSON.stringify({ operations: [{ id: 'f'.repeat(64), name: 'Favorites' }] }, null, 2)}\n`,
    );
    project.clear();
    expect(await run(['check', '--persisted'], project.io)).toBe(1);
    expect(project.out.join('\n')).toContain('is stale');
    expect(project.out.join('\n')).toContain('"Favorites"');
  });

  it('leaves plain check untouched when the manifest is absent', async () => {
    const project = await fixture();
    expect(await run(['check'], project.io)).toBe(0);
    expect(project.out).toEqual([]);
  });
});

describe('the new command lines are parsed, not guessed', () => {
  it('rejects a flag that belongs to another command', async () => {
    const project = await fixture();
    expect(await run(['generate', '--json'], project.io)).toBe(2);
    expect(project.err.join('\n')).toContain('--json');
    project.clear();
    expect(await run(['refs', '--fragment', 'X'], project.io)).toBe(2);
    expect(project.err.join('\n')).toContain('--fragment');
  });

  it('rejects a leftover positional argument', async () => {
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
        return { argv, code, err: created.err.join('\n') };
      }),
    );
    for (const outcome of outcomes) {
      expect(`${outcome.argv.join(' ')} => ${outcome.code}`).toBe(`${outcome.argv.join(' ')} => 2`);
      expect(outcome.err.length).toBeGreaterThan(0);
    }
  });

  it('lists every command in the help text', async () => {
    const project = await fixture();
    expect(await run(['--help'], project.io)).toBe(0);
    const help = out(project);
    for (const command of ['generate', 'check', 'explain', 'refs', 'init']) {
      expect(help).toContain(`flamme ${command}`);
    }
    expect(help).toContain('--persisted');
    expect(help).toContain('--json');
  });
});

/**
 * The JSON-first machine-readable contract (`apps/docs/content/agents-and-ci.md`):
 * default stdout is one structured JSON object for every command, `--json` stays
 * accepted as an explicit flag, and `--human` switches to human-formatted lines.
 */
import { afterEach, describe, expect, it } from 'vitest';

import { run } from '../src/index.js';
import { createFixture, type CliFixture, type FixtureOverrides } from './fixture.js';

const fixtures: CliFixture[] = [];

async function fixture(overrides: FixtureOverrides = {}): Promise<CliFixture> {
  const created = await createFixture(overrides);
  fixtures.push(created);
  return created;
}

afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((created) => created.dispose()));
});

/** True when `value` is a plain object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** One parsed JSON value as a record; throws when it is not a plain object. */
function asRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error(
      `expected a JSON object, received ${Array.isArray(value) ? 'an array' : typeof value}`,
    );
  }
  return value;
}

/** One parsed JSON value as an array of records. */
function asRecords(value: unknown): readonly Record<string, unknown>[] {
  if (!Array.isArray(value)) {
    throw new Error(`expected a JSON array, received ${typeof value}`);
  }
  return value.map((entry: unknown) => asRecord(entry));
}

/** The single JSON object printed on stdout. */
function objectOf(project: CliFixture): Record<string, unknown> {
  expect(project.out).toHaveLength(1);
  const text = project.out[0] ?? '';
  try {
    const parsed: unknown = JSON.parse(text);
    return asRecord(parsed);
  } catch (error) {
    throw new Error(`stdout is not JSON: ${text}`, { cause: error });
  }
}

/** One member of a record, as a record. */
function memberOf(record: Record<string, unknown>, key: string): Record<string, unknown> {
  return asRecord(record[key]);
}

/** One member of a record, as an array of records. */
function membersOf(
  record: Record<string, unknown>,
  key: string,
): readonly Record<string, unknown>[] {
  return asRecords(record[key]);
}

/** Every key of a record, sorted. */
function keysOf(value: object): readonly string[] {
  return Object.keys(value).toSorted();
}

const RECORD_KEYS = ['code', 'column', 'file', 'hint', 'line', 'message', 'severity'];

const DEPRECATED_SCHEMA = `type Query {
  species(id: Int!): Species
}

type Species {
  id: ID!
  name: String!
  oldName: String @deprecated(reason: "Use name instead.")
}
`;

const DEPRECATED_QUERY = 'query Info { species(id: 1) { id oldName } }\n';
const FRAGMENT_QUERY = 'fragment Sprite on Species { id name }\n';
const FRAGMENT_PARENT = 'query Info { species(id: 1) { id ...Sprite } }\n';

describe('check JSON-first output', () => {
  it('prints a clean report object by default and with --json, exiting 0', async () => {
    const project = await fixture();
    expect(await run(['check'], project.io)).toBe(0);
    expect(project.err).toEqual([]);
    expect(objectOf(project)).toEqual({ ok: true, documents: 1, diagnostics: [] });

    project.clear();
    expect(await run(['check', '--json'], project.io)).toBe(0);
    expect(objectOf(project)).toEqual({ ok: true, documents: 1, diagnostics: [] });
  });

  it('does not fail the run for a warning, and reports it with a location', async () => {
    const project = await fixture({
      'server/schema.graphql': DEPRECATED_SCHEMA,
      'src/Info.gql': DEPRECATED_QUERY,
    });
    expect(await run(['check'], project.io)).toBe(0);
    const report = objectOf(project);
    expect(report['ok']).toBe(true);
    const records = membersOf(report, 'diagnostics');
    expect(records).toHaveLength(1);
    const record = records[0] ?? {};
    expect(keysOf(record)).toEqual(RECORD_KEYS);
    expect(record['code']).toBe('FLM1031');
    expect(record['severity']).toBe('warning');
    expect(record['message']).toBe('The field Species.oldName is deprecated. Use name instead.');
    expect(record['file']).toBe('src/Info.gql');
    expect(record['line']).toBe(1);
    expect(record['column']).toBe(DEPRECATED_QUERY.indexOf('oldName') + 1);
    expect(record['hint']).toBeNull();
  });

  it('exits 1 with negative verdict on an error diagnostic and carries its location', async () => {
    const project = await fixture({ 'src/Info.gql': 'query Info { species(id: 1) { nope } }\n' });
    expect(await run(['check'], project.io)).toBe(1);
    expect(project.err).toEqual([]);
    const report = objectOf(project);
    expect(report['ok']).toBe(false);
    expect(report['documents']).toBe(1);
    const records = membersOf(report, 'diagnostics');
    expect(records).toHaveLength(1);
    const record = records[0] ?? {};
    expect(keysOf(record)).toEqual(RECORD_KEYS);
    expect(record['code']).toBe('FLM1007');
    expect(record['severity']).toBe('error');
    expect(String(record['message'])).toContain('nope');
    expect(record['file']).toBe('src/Info.gql');
    expect(record['line']).toBe(1);
    expect(typeof record['column']).toBe('number');
    expect(record['column']).toBeGreaterThanOrEqual(1);
    expect(record['hint']).toBeNull();
  });

  it('reports both severities in one array, sorted, and exits 1', async () => {
    const project = await fixture({
      'server/schema.graphql': DEPRECATED_SCHEMA,
      'src/Info.gql': DEPRECATED_QUERY,
      'src/Broken.gql': 'query Broken { nope }\n',
    });
    expect(await run(['check'], project.io)).toBe(1);
    const report = objectOf(project);
    expect(report['ok']).toBe(false);
    expect(report['documents']).toBe(2);
    const records = membersOf(report, 'diagnostics');
    expect(records.map((record) => record['severity'])).toEqual(['error', 'warning']);
    const files = records.map((record) => String(record['file']));
    expect(files).toEqual([...files].toSorted((a, b) => a.localeCompare(b)));
  });

  it('carries an actionable hint when the compiler has one', async () => {
    const project = await fixture({
      'src/warn.ts': 'export const doc = graphql`query Warn { species(id: 1) { id } }`;\n',
    });
    expect(await run(['check'], project.io)).toBe(0);
    const record = membersOf(objectOf(project), 'diagnostics')[0] ?? {};
    expect(record['code']).toBe('FLM1068');
    expect(record['severity']).toBe('warning');
    expect(record['hint']).toBe("import { graphql } from '$flamme'");
  });

  it('reports FLM2002 in diagnostics with exit 1 on schema failure', async () => {
    const project = await fixture({
      'flamme.config.ts': `export default { schemaPath: './server/missing.graphql' };\n`,
    });
    expect(await run(['check'], project.io)).toBe(1);
    const record = membersOf(objectOf(project), 'diagnostics')[0] ?? {};
    expect(record['code']).toBe('FLM2002');
    expect(record['severity']).toBe('error');
    expect(record['file']).toBe('flamme.config.ts');
    expect(record['line']).toBe(1);
    expect(record['column']).toBe(1);
  });
});

describe('AcidCat error envelopes', () => {
  it('reports a config-load failure as ConfigError JSON on stdout with exit 1', async () => {
    const project = await fixture();
    expect(await run(['check', '--config', './nope.ts'], project.io)).toBe(1);
    expect(objectOf(project)).toEqual({
      _tag: 'ConfigError',
      code: 'FLM2001',
      message: 'config file not found: ./nope.ts',
    });
    expect(project.err).toEqual([]);
  });

  it('reports an unknown option on stderr with exit 3', async () => {
    const project = await fixture();
    expect(await run(['check', '--bogus'], project.io)).toBe(3);
    expect(project.out).toEqual([]);
    expect(project.err.join('\n')).toContain('--bogus');
  });

  it('reports missing required positional arguments on stderr with exit 3', async () => {
    const project = await fixture();
    expect(await run(['explain'], project.io)).toBe(3);
    expect(project.out).toEqual([]);
    expect(project.err.join('\n')).toContain('--name');

    project.clear();
    expect(await run(['refs', 'Info', 'extra'], project.io)).toBe(3);
    expect(project.out).toEqual([]);
    expect(project.err.join('\n').length).toBeGreaterThan(0);
  });

  it('reports ConfigError JSON for explain and refs too', async () => {
    const outcomes = await Promise.all(
      [
        ['explain', 'Info', '--config', './nope.ts'],
        ['refs', 'Info', '--config', './nope.ts'],
      ].map(async (argv) => {
        const project = await fixture();
        const code = await run(argv, project.io);
        return { code, payload: objectOf(project) };
      }),
    );
    for (const { code, payload } of outcomes) {
      expect(code).toBe(1);
      expect(payload).toEqual({
        _tag: 'ConfigError',
        code: 'FLM2001',
        message: 'config file not found: ./nope.ts',
      });
    }
  });
});

describe('explain JSON-first output', () => {
  it('prints the explanation and diagnostics in one JSON object by default', async () => {
    const project = await fixture();
    expect(await run(['explain', 'Info'], project.io)).toBe(0);
    expect(project.err).toEqual([]);
    const report = objectOf(project);
    expect(keysOf(report)).toEqual(['diagnostics', 'document']);
    expect(report['diagnostics']).toEqual([]);

    const document = memberOf(report, 'document');
    expect(document['name']).toBe('Info');
    expect(document['kind']).toBe('query');
    expect(document['rootType']).toBe('Query');
    expect(document['source']).toBe('src/Info.gql');
    expect(String(document['raw'])).toContain('query Info');
    expect(document['types']).toEqual([
      'Info$result',
      'Info$input',
      'Info$unmasked',
      'Info$artifact',
    ]);
    expect(Array.isArray(document['selection'])).toBe(true);
    expect(Array.isArray(document['keys'])).toBe(true);
  });

  it('explains a fragment through --fragment', async () => {
    const project = await fixture({
      'src/Frag.gql': FRAGMENT_QUERY,
      'src/Info.gql': FRAGMENT_PARENT,
    });
    expect(await run(['explain', 'Sprite', '--fragment'], project.io)).toBe(0);
    const document = memberOf(objectOf(project), 'document');
    expect(document['name']).toBe('Sprite');
    expect(document['kind']).toBe('fragment');
    expect(document['types']).toEqual(['Sprite$data', 'Sprite$key', 'Sprite$artifact']);
  });

  it('returns NotFound with candidate names and exits 1 for an unknown name', async () => {
    const project = await fixture();
    expect(await run(['explain', 'Nope'], project.io)).toBe(1);
    expect(project.err).toEqual([]);
    expect(objectOf(project)).toEqual({
      _tag: 'NotFound',
      kind: 'document',
      name: 'Nope',
      available: ['Info'],
    });
  });

  it('returns CompileFailed with diagnostics and exits 1 when the project does not compile', async () => {
    const project = await fixture({ 'src/Info.gql': 'query Info { nope }\n' });
    expect(await run(['explain', 'Info'], project.io)).toBe(1);
    const failure = objectOf(project);
    expect(failure['_tag']).toBe('CompileFailed');
    const diagnostics = membersOf(failure, 'diagnostics');
    expect(diagnostics.map((record) => record['code'])).toEqual(['FLM1007']);
    expect(keysOf(diagnostics[0] ?? {})).toEqual(RECORD_KEYS);
    expect(diagnostics[0]?.['file']).toBe('src/Info.gql');
  });

  it('returns SchemaError with FLM2002 and exits 1 on schema failure', async () => {
    const project = await fixture({
      'flamme.config.ts': `export default { schemaPath: './server/missing.graphql' };\n`,
    });
    expect(await run(['explain', 'Info'], project.io)).toBe(1);
    expect(objectOf(project)).toMatchObject({ _tag: 'SchemaError', code: 'FLM2002' });
  });
});

describe('refs JSON-first output', () => {
  it('prints the definition, spread sites, and diagnostics by default', async () => {
    const project = await fixture({
      'src/Frag.gql': FRAGMENT_QUERY,
      'src/Info.gql': FRAGMENT_PARENT,
    });
    expect(await run(['refs', 'Sprite'], project.io)).toBe(0);
    expect(project.err).toEqual([]);
    const report = objectOf(project);
    expect(keysOf(report)).toEqual(['definition', 'diagnostics', 'fragment', 'references']);
    expect(report['fragment']).toBe('Sprite');
    expect(report['diagnostics']).toEqual([]);
    expect(report['definition']).toEqual({
      file: 'src/Frag.gql',
      line: 1,
      column: 1,
      onType: 'Species',
    });
    expect(report['references']).toEqual([
      {
        document: 'Info',
        kind: 'query',
        file: 'src/Info.gql',
        line: 1,
        column: FRAGMENT_PARENT.indexOf('...Sprite') + 1,
      },
    ]);
  });

  it('returns NotFound and exits 1 for an unknown fragment', async () => {
    const project = await fixture();
    expect(await run(['refs', 'Nope'], project.io)).toBe(1);
    expect(project.err).toEqual([]);
    expect(objectOf(project)).toEqual({
      _tag: 'NotFound',
      kind: 'fragment',
      name: 'Nope',
      available: [],
    });
  });

  it('returns SchemaError with FLM2002 and exits 1 on schema failure', async () => {
    const project = await fixture({
      'flamme.config.ts': `export default { schemaPath: './server/missing.graphql' };\n`,
    });
    expect(await run(['refs', 'Info'], project.io)).toBe(1);
    expect(objectOf(project)).toMatchObject({ _tag: 'SchemaError', code: 'FLM2002' });
  });
});

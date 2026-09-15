/**
 * The machine-readable contract (`apps/docs/content/agents-and-ci.md`): the exact keys of a `--json`
 * record, the exit codes a caller may conclude from, and the location every diagnostic carries. These
 * tests are the stability guarantee: a key that moves, a record that stops carrying a location, or a
 * warning that starts failing the run has to break one of them.
 *
 * `check --json` is the gating channel; `explain --json` and `refs --json` are the two read-only
 * reports, and they print one JSON object on stdout and nothing else, so a caller parses one value
 * per invocation whichever way the run ends.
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

/** True when `value` is a plain object, which is what every JSON record of a report is. */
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

/** One parsed JSON value as an array of records; throws when it is not an array. */
function asRecords(value: unknown): readonly Record<string, unknown>[] {
  if (!Array.isArray(value)) {
    throw new Error(`expected a JSON array, received ${typeof value}`);
  }
  return value.map((entry: unknown) => asRecord(entry));
}

/** The one JSON value a `--json` run prints, parsed; fails when stdout is not exactly one value. */
function jsonOf(project: CliFixture): unknown {
  expect(project.out).toHaveLength(1);
  const text = project.out[0] ?? '';
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed;
  } catch (error) {
    throw new Error(`stdout is not JSON: ${text}`, { cause: error });
  }
}

/** `JSON.parse` of a `check --json` run, as an array of records. */
function recordsOf(project: CliFixture): readonly Record<string, unknown>[] {
  return asRecords(jsonOf(project));
}

/** The one JSON object of an `explain --json`/`refs --json` run. */
function objectOf(project: CliFixture): Record<string, unknown> {
  return asRecord(jsonOf(project));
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

/** Every key of a record, sorted, which is what a caller may read. */
function keysOf(value: object): readonly string[] {
  return Object.keys(value).toSorted();
}

const RECORD_KEYS = ['code', 'column', 'file', 'hint', 'line', 'message', 'severity'];

/** The one JSON error value of a `--json` run that stops before it can report. */
function errorOf(project: CliFixture): Record<string, unknown> {
  return memberOf(objectOf(project), 'error');
}

/** A schema whose one extra field is deprecated, so a document can produce a warning and nothing else. */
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

const FRAGMENT_QUERY = `fragment Sprite on Species { id name }
`;

const FRAGMENT_PARENT = 'query Info { species(id: 1) { id ...Sprite } }\n';

describe('check --json', () => {
  it('prints one empty array and exits 0 for a clean project', async () => {
    const project = await fixture();
    expect(await run(['check', '--json'], project.io)).toBe(0);
    expect(project.err).toEqual([]);
    expect(jsonOf(project)).toEqual([]);
  });

  it('does not fail the run for a warning, and reports it with a location', async () => {
    const project = await fixture({
      'server/schema.graphql': DEPRECATED_SCHEMA,
      'src/Info.gql': DEPRECATED_QUERY,
    });
    // A deprecation is a warning: `flamme check` exits 0, so CI cannot be broken by a schema that
    // merely declares a deprecated field (apps/docs/content/types.md).
    expect(await run(['check', '--json'], project.io)).toBe(0);
    const records = recordsOf(project);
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

  it('exits 1 on an error diagnostic and carries its location', async () => {
    const project = await fixture({ 'src/Info.gql': 'query Info { species(id: 1) { nope } }\n' });
    expect(await run(['check', '--json'], project.io)).toBe(1);
    expect(project.err).toEqual([]);
    const records = recordsOf(project);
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

  it('reports both severities in one array, sorted, and still exits 1', async () => {
    const project = await fixture({
      'server/schema.graphql': DEPRECATED_SCHEMA,
      'src/Info.gql': DEPRECATED_QUERY,
      'src/Broken.gql': 'query Broken { nope }\n',
    });
    expect(await run(['check', '--json'], project.io)).toBe(1);
    const records = recordsOf(project);
    expect(records.map((record) => record['severity'])).toEqual(['error', 'warning']);
    const files = records.map((record) => String(record['file']));
    expect(files).toEqual([...files].toSorted((a, b) => a.localeCompare(b)));
  });

  it('carries an actionable hint when the compiler has one', async () => {
    const project = await fixture({
      'src/warn.ts': 'export const doc = graphql`query Warn { species(id: 1) { id } }`;\n',
    });
    expect(await run(['check', '--json'], project.io)).toBe(0);
    const record = recordsOf(project)[0] ?? {};
    expect(record['code']).toBe('FLM1011');
    expect(record['severity']).toBe('warning');
    expect(record['hint']).toBe("import { graphql } from '$flamme'");
  });

  it('keeps the schema exit code 3 in JSON mode', async () => {
    const project = await fixture({
      'flamme.config.ts': `export default { schemaPath: './server/missing.graphql' };\n`,
    });
    expect(await run(['check', '--json'], project.io)).toBe(3);
    const record = recordsOf(project)[0] ?? {};
    expect(record['code']).toBe('FLM2002');
    expect(record['severity']).toBe('error');
    expect(record['file']).toBe('flamme.config.ts');
    expect(record['line']).toBe(1);
    expect(record['column']).toBe(1);
  });
});

describe('the JSON error value of an exit-2 run', () => {
  it('reports a config-load failure as one JSON value on stdout', async () => {
    const project = await fixture();
    expect(await run(['check', '--json', '--config', './nope.ts'], project.io)).toBe(2);
    expect(errorOf(project)).toEqual({
      code: 'FLM2001',
      message: 'config file not found: ./nope.ts',
    });
    // stderr keeps the one human line, so a person sees the same failure.
    expect(project.err).toEqual(['flamme: FLM2001: config file not found: ./nope.ts']);
  });

  it('reports an unknown option after --json, and leaves the usage on stderr', async () => {
    const project = await fixture();
    expect(await run(['check', '--json', '--bogus'], project.io)).toBe(2);
    expect(errorOf(project)).toEqual({
      code: 'FLM2001',
      message: 'unknown option "--bogus" for "flamme check".',
    });
    expect(project.err.join('\n')).toContain('unknown option "--bogus"');
    expect(project.err.join('\n')).toContain('Usage:');
  });

  it('reports a missing explain target as one JSON value on stdout', async () => {
    const project = await fixture();
    expect(await run(['explain', '--json'], project.io)).toBe(2);
    expect(errorOf(project)).toEqual({
      code: 'FLM2001',
      message: 'explain needs a document name or --fragment <Name>.',
    });
    expect(project.err.join('\n')).toContain('Usage:');
  });

  it('reports an extra refs positional as one JSON value on stdout', async () => {
    const project = await fixture();
    expect(await run(['refs', 'Info', '--json', 'extra'], project.io)).toBe(2);
    expect(errorOf(project)).toEqual({
      code: 'FLM2001',
      message: 'refs takes one fragment name, not "extra".',
    });
    expect(project.err.join('\n')).toContain('Usage:');
  });

  it('leaves stdout empty when the line is malformed before --json is recognised', async () => {
    const project = await fixture();
    // The parser stops at the first malformed token, so a `--json` that follows it is never seen;
    // that is the one exit-2 shape `apps/docs/content/agents-and-ci.md` excludes from the JSON
    // promise.
    expect(await run(['check', '--bogus', '--json'], project.io)).toBe(2);
    expect(project.out).toEqual([]);
    expect(project.err.join('\n')).toContain('Usage:');
  });

  it('prints one JSON error value for a config-load failure in explain and refs too', async () => {
    const cases: readonly (readonly string[])[] = [
      ['explain', 'Info', '--json', '--config', './nope.ts'],
      ['refs', 'Info', '--json', '--config', './nope.ts'],
    ];
    const outcomes = await Promise.all(
      cases.map(async (argv) => {
        const project = await fixture();
        const code = await run(argv, project.io);
        return { argv, code, error: errorOf(project) };
      }),
    );
    for (const outcome of outcomes) {
      expect(`${outcome.argv.join(' ')} => ${outcome.code}`).toBe(`${outcome.argv.join(' ')} => 2`);
      expect(outcome.error).toEqual({
        code: 'FLM2001',
        message: 'config file not found: ./nope.ts',
      });
    }
  });
});

describe('explain --json', () => {
  it('prints the explanation, the candidate names and the diagnostics in one object', async () => {
    const project = await fixture();
    expect(await run(['explain', 'Info', '--json'], project.io)).toBe(0);
    expect(project.err).toEqual([]);
    const report = objectOf(project);
    expect(keysOf(report)).toEqual(['diagnostics', 'document', 'names']);
    expect(report['diagnostics']).toEqual([]);
    expect(report['names']).toEqual(['Info']);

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

  it('explains a fragment through --json too', async () => {
    const project = await fixture({
      'src/Frag.gql': FRAGMENT_QUERY,
      'src/Info.gql': FRAGMENT_PARENT,
    });
    expect(await run(['explain', '--fragment', 'Sprite', '--json'], project.io)).toBe(0);
    const document = memberOf(objectOf(project), 'document');
    expect(document['name']).toBe('Sprite');
    expect(document['kind']).toBe('fragment');
    expect(document['types']).toEqual(['Sprite$data', 'Sprite$key', 'Sprite$artifact']);
  });

  it('prints a null document and the real names, and exits 2, for an unknown name', async () => {
    const project = await fixture();
    expect(await run(['explain', 'Nope', '--json'], project.io)).toBe(2);
    // The report is the only thing on stdout; the "no such document" line is a human message and
    // must not be interleaved with the JSON a caller parses.
    expect(project.err).toEqual([]);
    const report = objectOf(project);
    expect(report['document']).toBeNull();
    expect(report['names']).toEqual(['Info']);
    expect(report['diagnostics']).toEqual([]);
  });

  it('exits 1 and reports the diagnostics for a project that does not compile', async () => {
    const project = await fixture({ 'src/Info.gql': 'query Info { nope }\n' });
    expect(await run(['explain', 'Info', '--json'], project.io)).toBe(1);
    const report = objectOf(project);
    expect(report['document']).toBeNull();
    const diagnostics = membersOf(report, 'diagnostics');
    expect(diagnostics.map((record) => record['code'])).toEqual(['FLM1007']);
    expect(keysOf(diagnostics[0] ?? {})).toEqual(RECORD_KEYS);
    expect(diagnostics[0]?.['file']).toBe('src/Info.gql');
  });

  it('exits 3 for a schema failure, the same code check uses', async () => {
    const project = await fixture({
      'flamme.config.ts': `export default { schemaPath: './server/missing.graphql' };\n`,
    });
    expect(await run(['explain', 'Info', '--json'], project.io)).toBe(3);
    const report = objectOf(project);
    expect(report['document']).toBeNull();
    expect(membersOf(report, 'diagnostics').map((record) => record['code'])).toEqual(['FLM2002']);
  });
});

describe('refs --json', () => {
  it('prints the definition, the spread sites and the diagnostics in one object', async () => {
    const project = await fixture({
      'src/Frag.gql': FRAGMENT_QUERY,
      'src/Info.gql': FRAGMENT_PARENT,
    });
    expect(await run(['refs', 'Sprite', '--json'], project.io)).toBe(0);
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

  it('prints a null definition and exits 2 for an unknown fragment', async () => {
    const project = await fixture();
    expect(await run(['refs', 'Nope', '--json'], project.io)).toBe(2);
    expect(project.err).toEqual([]);
    const report = objectOf(project);
    expect(report['definition']).toBeNull();
    expect(report['references']).toEqual([]);
    expect(keysOf(report)).toEqual(['definition', 'diagnostics', 'fragment', 'references']);
  });

  it('exits 3 for a schema failure, the same code check uses', async () => {
    const project = await fixture({
      'flamme.config.ts': `export default { schemaPath: './server/missing.graphql' };\n`,
    });
    expect(await run(['refs', 'Info', '--json'], project.io)).toBe(3);
    const report = objectOf(project);
    expect(report['definition']).toBeNull();
    expect(membersOf(report, 'diagnostics').map((record) => record['code'])).toEqual(['FLM2002']);
  });
});

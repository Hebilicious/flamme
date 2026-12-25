/**
 * `explain` and `refs` read the same compiler `generate` and `check` run.
 *
 * The invariant: the diagnostics a read-only inspection reports are the diagnostics
 * the compiling command reports.
 */

import { afterEach, describe, expect, it } from 'vitest';

import { run } from '../src/index.js';
import { createFixture, type CliFixture, type FixtureOverrides } from './fixture.js';

const SCHEMA = `type Query {
  species(id: Int!): Species
}

type Species {
  id: ID!
  name: String!
}
`;

const OVERLAP = `query Overlap {
\ta: species(id: 1) { id ...Sp }
\ta: species(id: 2) { id ...Sp }
}
`;

const SPREAD = `fragment Sp on Species {
\tname
}
`;

const DOCUMENTS: FixtureOverrides = {
  'server/schema.graphql': SCHEMA,
  'src/Overlap.gql': OVERLAP,
  'src/Sp.gql': SPREAD,
};

const fixtures: CliFixture[] = [];

async function fixture(): Promise<CliFixture> {
  const created = await createFixture(DOCUMENTS);
  fixtures.push(created);
  return created;
}

afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((created) => created.dispose()));
});

function json(project: CliFixture): unknown {
  return JSON.parse(project.out.join('\n'));
}

function member(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  return Reflect.get(value, key);
}

function reportedDiagnostics(project: CliFixture): unknown {
  return member(json(project), 'diagnostics');
}

function codeOf(entry: unknown): string | undefined {
  const code = member(entry, 'code');
  return typeof code === 'string' ? code : undefined;
}

function codesOf(value: unknown): readonly (string | undefined)[] {
  if (!Array.isArray(value)) {
    throw new Error(`expected a JSON array of diagnostics, got ${typeof value}`);
  }
  return value.map((entry: unknown) => codeOf(entry));
}

describe('the inspection commands read the same compiler as check', () => {
  it('reports exactly the diagnostics check reports', async () => {
    const project = await fixture();
    const checkedCode = await run(['check'], project.io);
    const checkedDiagnostics = reportedDiagnostics(project);
    project.clear();

    const explainedCode = await run(['explain', 'Overlap'], project.io);
    expect(reportedDiagnostics(project)).toEqual(checkedDiagnostics);
    expect(explainedCode).toBe(checkedCode);
    expect(member(json(project), '_tag')).toBe('CompileFailed');
  });

  it('reports the same diagnostics through refs', async () => {
    const project = await fixture();
    const checkedCode = await run(['check'], project.io);
    const checkedDiagnostics = reportedDiagnostics(project);
    project.clear();

    const refsCode = await run(['refs', 'Sp'], project.io);
    expect(reportedDiagnostics(project)).toEqual(checkedDiagnostics);
    expect(refsCode).toBe(checkedCode);
  });

  it('reports the overlapping-fields rule through both commands', async () => {
    const project = await fixture();
    await run(['check'], project.io);
    const checked = codesOf(reportedDiagnostics(project));
    expect(checked).toContain('FLM1007');
    project.clear();

    await run(['explain', 'Overlap'], project.io);
    const explained = codesOf(reportedDiagnostics(project));
    expect(explained).toContain('FLM1007');
    for (const code of explained) {
      expect(checked).toContain(code);
    }
  });
});

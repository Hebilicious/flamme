/**
 * `explain` and `refs` read the same compiler `generate` and `check` run.
 *
 * Both commands used to call the TypeScript pipeline directly, whatever the config
 * asked for, so a project on the Rust backend could see `generate` write a tree with
 * no diagnostics while `explain` reported `FLM1007` for the same documents: the
 * unported `OverlappingFieldsCanBeMergedRule` is the one rule the two backends
 * disagree on, and overlapping aliases are what makes it visible.
 *
 * The invariant is backend agnostic: the diagnostics a read-only inspection reports
 * are the diagnostics the compiling command reports. It holds on the oracle too,
 * where both sides run the TypeScript pipeline.
 */

import { afterEach, describe, expect, it } from 'vitest';

import { run } from '../src/index.js';
import { createFixture, type CliFixture, type FixtureOverrides } from './fixture.js';

/** The fixture schema: one query field and one keyed type. */
const SCHEMA = `type Query {
  species(id: Int!): Species
}

type Species {
  id: ID!
  name: String!
}
`;

/**
 * Two selections under one response key with different arguments. That is
 * `OverlappingFieldsCanBeMergedRule`'s canonical finding: the oracle reports
 * `FLM1007`, the Rust backend's port does not implement the rule.
 */
const OVERLAP = `query Overlap {
\ta: species(id: 1) { id ...Sp }
\ta: species(id: 2) { id ...Sp }
}
`;

/** The fragment the overlapping selections spread, so `refs` has a target. */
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

/** The one JSON value the run printed, whatever shape it has. */
function json(project: CliFixture): unknown {
  return JSON.parse(project.out.join('\n'));
}

/** One object member of a JSON report, or `undefined`. */
function member(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  return Reflect.get(value, key);
}

/** The `diagnostics` member of an `explain --json` or `refs --json` report. */
function reportedDiagnostics(project: CliFixture): unknown {
  return member(json(project), 'diagnostics');
}

/** The `code` of one JSON diagnostic, or `undefined` for a shape this test does not know. */
function codeOf(entry: unknown): string | undefined {
  const code = member(entry, 'code');
  return typeof code === 'string' ? code : undefined;
}

/** Every code in one JSON diagnostics array. */
function codesOf(value: unknown): readonly (string | undefined)[] {
  if (!Array.isArray(value)) {
    throw new Error(`expected a JSON array of diagnostics, got ${typeof value}`);
  }
  return value.map((entry: unknown) => codeOf(entry));
}

describe('the inspection commands read the configured backend', () => {
  it('reports exactly the diagnostics check reports', async () => {
    const project = await fixture();
    // The exit code is part of the answer, and it is backend dependent on purpose:
    // the Rust backend does not implement `OverlappingFieldsCanBeMergedRule`, so
    // `check` is clean there and fails under the oracle. What must never differ is
    // the two commands of one run.
    const checkedCode = await run(['check', '--json'], project.io);
    const checked = json(project);
    project.clear();

    const explainedCode = await run(['explain', 'Overlap', '--json'], project.io);
    expect(reportedDiagnostics(project)).toEqual(checked);
    expect(explainedCode).toBe(checkedCode);
    // Agreement is not silence: a project that compiles is explained, and one that
    // does not has no explanation to give, on either backend. The Rust backend does
    // not implement the overlapping-fields rule, so which of the two this run is
    // depends on the backend; that the two commands agree does not.
    // A run that compiles explains the document; one that does not has no explanation
    // to give. Which of the two this run is stays backend dependent (the Rust backend
    // does not implement the overlapping-fields rule); that the two commands agree
    // does not.
    const document = member(json(project), 'document');
    expect(document === null).toBe(checkedCode !== 0);
  });

  it('reports the same diagnostics through refs', async () => {
    const project = await fixture();
    const checkedCode = await run(['check', '--json'], project.io);
    const checked = json(project);
    project.clear();

    const refsCode = await run(['refs', 'Sp', '--json'], project.io);
    expect(reportedDiagnostics(project)).toEqual(checked);
    expect(refsCode).toBe(checkedCode);
  });

  it('does not report a rule the compiling command does not report', async () => {
    const project = await fixture();
    await run(['check', '--json'], project.io);
    const checked = codesOf(json(project));
    project.clear();

    await run(['explain', 'Overlap', '--json'], project.io);
    for (const code of codesOf(reportedDiagnostics(project))) {
      expect(checked).toContain(code);
    }
  });
});

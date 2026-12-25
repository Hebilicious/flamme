import { afterEach, describe, expect, it } from 'vitest';

import { run } from '../src/index.js';
import { createFixture, type CliFixture } from './fixture.js';

const fixtures: CliFixture[] = [];

const BASE_SCHEMA = `type Query {
  species(id: Int! = 1): Species
  region(id: ID!): Region
}

type Species {
  id: ID!
  name: String!
  flavor: String!
  unusedField: String
}

enum Region {
  KANTO
  JOHTO
}
`;

async function impactFixture(
  extraFiles: Readonly<Record<string, string | null>> = {},
): Promise<CliFixture> {
  const created = await createFixture({
    'server/schema.graphql': BASE_SCHEMA,
    'src/Info.gql': null,
    'src/GetSpecies.gql': 'query GetSpecies {\n  species(id: 1) {\n    name\n    flavor\n  }\n}\n',
    ...extraFiles,
  });
  fixtures.push(created);
  return created;
}

afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((created) => created.dispose()));
});

describe('flamme impact', () => {
  it('exits 1 with structured JSON on breaking changes and 0 when changes are safe or unaffected', async () => {
    const project = await impactFixture({
      'server/safe-next.graphql': `type Query {
  species(id: Int! = 1): Species
  region(id: ID!): Region
  addedField: String
}
type Species {
  id: ID!
  name: String!
  flavor: String!
}
enum Region {
  KANTO
  JOHTO
}
`,
      'server/breaking-next.graphql': `type Query {
  species(id: Int! = 1): Species
  region(id: ID!): Region
}
type Species {
  id: ID!
  flavor: String!
}
enum Region {
  KANTO
  JOHTO
}
`,
    });

    expect(await run(['impact', 'server/safe-next.graphql'], project.io)).toBe(0);
    expect(project.err).toEqual([]);
    const safeJson: Record<string, unknown> = JSON.parse(project.out.join('\n'));
    expect(safeJson).toMatchObject({
      ok: true,
      failOn: 'breaking',
      summary: {
        breaking: 0,
        risk: 0,
        deprecated: 0,
        safe: 2,
      },
    });

    project.clear();
    expect(
      await run(['impact', 'server/breaking-next.graphql', '--fail-on', 'breaking'], project.io),
    ).toBe(1);
    expect(project.err).toEqual([]);
    const breakingJson: Record<string, unknown> = JSON.parse(project.out.join('\n'));
    expect(breakingJson).toMatchObject({
      ok: false,
      failOn: 'breaking',
      summary: {
        breaking: 1,
      },
      changes: expect.arrayContaining([
        expect.objectContaining({
          severity: 'breaking',
          kind: 'field-removed',
          coordinate: 'Species.name',
          affectedSource: [
            expect.objectContaining({
              document: 'GetSpecies',
              file: 'src/GetSpecies.gql',
              line: 3,
              column: 5,
              operations: ['GetSpecies'],
            }),
          ],
        }),
      ]),
    });

    project.clear();
    expect(await run(['impact', 'server/breaking-next.graphql', '--human'], project.io)).toBe(1);
    expect(project.out.join('\n')).toContain('Species.name');

    await project.write(
      'server/risk-next.graphql',
      `type Query {
  species(id: Int! = 1): Species
  region(id: ID!): Region
}
type Species {
  id: ID!
  name: String
  flavor: String!
}
enum Region {
  KANTO
  JOHTO
}
`,
    );
    project.clear();
    expect(
      await run(['impact', 'server/risk-next.graphql', '--fail-on', 'breaking'], project.io),
    ).toBe(0);
    project.clear();
    expect(await run(['impact', 'server/risk-next.graphql', '--fail-on', 'risk'], project.io)).toBe(
      1,
    );
    expect(JSON.parse(project.out.join('\n'))).toMatchObject({
      ok: false,
      failOn: 'risk',
      summary: { breaking: 0, risk: 1 },
    });
  });

  it('validates repeatable --manifest files, marks deployed-only operations, and fails cleanly on malformed manifests', async () => {
    const project = await impactFixture({
      'server/next.graphql': `type Query {
  species(id: Int! = 1): Species
  region(id: ID!): Region
}
type Species {
  id: ID!
  name: String!
  flavor: String!
}
enum Region {
  KANTO
  JOHTO
}
`,
      'deployed/v1.json': JSON.stringify({
        operations: [
          {
            id: 'op-v1',
            name: 'LegacyIosQuery',
            body: 'query LegacyIosQuery { species(id: 1) { unusedField } }',
          },
        ],
      }),
      'deployed/v2.json': JSON.stringify({
        operations: [
          {
            id: 'op-v2',
            name: 'GetSpecies',
            body: 'query GetSpecies { species(id: 1) { name flavor } }',
          },
        ],
      }),
      'deployed/bad.json': '{"operations": "not-an-array"}',
    });

    expect(
      await run(
        [
          'impact',
          'server/next.graphql',
          '--manifest',
          'deployed/v1.json',
          '--manifest',
          'deployed/v2.json',
        ],
        project.io,
      ),
    ).toBe(1);
    const json: Record<string, unknown> = JSON.parse(project.out.join('\n'));
    expect(json).toMatchObject({
      ok: false,
      summary: {
        breaking: 1,
        deployedOperations: 2,
        deployedOnlyOperations: 1,
      },
      changes: [
        expect.objectContaining({
          severity: 'breaking',
          coordinate: 'Species.unusedField',
          affectedDeployed: [
            expect.objectContaining({
              manifest: 'deployed/v1.json',
              operation: 'LegacyIosQuery',
              id: 'op-v1',
              deployedOnly: true,
            }),
          ],
        }),
      ],
    });

    project.clear();
    expect(
      await run(['impact', 'server/next.graphql', '--manifest', 'deployed/bad.json'], project.io),
    ).toBe(1);
    expect(project.err).toEqual([]);
    expect(JSON.parse(project.out.join('\n'))).toMatchObject({
      _tag: 'ManifestError',
      code: 'FLM2013',
    });

    project.clear();
    expect(
      await run(
        ['impact', 'server/next.graphql', '--manifest', 'deployed/bad.json', '--human'],
        project.io,
      ),
    ).toBe(1);
    expect([...project.out, ...project.err].join('\n')).toContain('FLM2013');
  });
});

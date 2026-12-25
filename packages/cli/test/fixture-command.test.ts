import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { run } from '../src/index.js';
import { createFixture, type CliFixture } from './fixture.js';

const fixtures: CliFixture[] = [];

async function makeFixture(
  files: Readonly<Record<string, string | null>> = {},
): Promise<CliFixture> {
  const created = await createFixture(files);
  fixtures.push(created);
  return created;
}

afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((created) => created.dispose()));
});

const RICH_SCHEMA = `
scalar DateTime

enum Role {
  ADMIN
  MEMBER
}

union SearchResult = Species | Trainer

type Query {
  species(id: Int!): Species
  search(term: String!): [SearchResult!]!
}

type Species {
  id: Int!
  name: String!
  role: Role!
  createdAt: DateTime!
}

type Trainer {
  id: Int!
  name: String!
  badgeCount: Int!
}
`;

describe('flamme fixture', () => {
  it('emits deterministic JSON and --human output for operations and fragments without writing files', async () => {
    const project = await makeFixture({
      'server/schema.graphql': RICH_SCHEMA,
      'src/Info.gql': null,
      'src/SpeciesCard.gql': 'fragment SpeciesCard on Species { id name role createdAt }\n',
      'src/GetSpecies.gql': 'query GetSpecies($id: Int!) { species(id: $id) { ...SpeciesCard } }\n',
      'src/SearchCard.gql':
        'fragment SearchCard on SearchResult { __typename ... on Species { id name } ... on Trainer { id name badgeCount } }\n',
      'src/Search.gql': 'query Search($term: String!) { search(term: $term) { ...SearchCard } }\n',
    });

    const first = await run(['fixture', 'GetSpecies'], project.io);
    expect(first).toBe(0);
    const firstPayload = JSON.parse(project.out.join('\n'));
    expect(firstPayload).toMatchObject({
      name: 'GetSpecies',
      kind: 'query',
      rootType: 'Query',
      seed: 1,
      diagnostics: [],
    });
    expect(firstPayload.data.species.name).toEqual(expect.any(String));
    expect(['ADMIN', 'MEMBER']).toContain(firstPayload.data.species.role);
    expect(firstPayload.customScalars).toEqual([expect.objectContaining({ name: 'DateTime' })]);
    expect(existsSync(join(project.root, '.flamme'))).toBe(false);

    project.out.length = 0;
    const second = await run(['fixture', 'GetSpecies'], project.io);
    expect(second).toBe(0);
    expect(JSON.parse(project.out.join('\n'))).toEqual(firstPayload);

    project.out.length = 0;
    const seeded = await run(['fixture', 'GetSpecies', '--seed', '42'], project.io);
    expect(seeded).toBe(0);
    const seededPayload = JSON.parse(project.out.join('\n'));
    expect(seededPayload.seed).toBe(42);
    expect(seededPayload.data).not.toEqual(firstPayload.data);

    project.out.length = 0;
    const fragCode = await run(
      ['fixture', 'SearchCard', '--fragment', '--type', 'Trainer', '--human'],
      project.io,
    );
    expect(fragCode).toBe(0);
    const humanOut = project.out.join('\n');
    expect(humanOut).toContain('SearchCard — fragment fixture');
    expect(humanOut).toContain('$root=Trainer');
    expect(humanOut).toContain('"__typename": "Trainer"');
    expect(humanOut).toContain('"badgeCount"');
  });

  it('returns NotFound for unknown documents, fragments, and invalid --type overrides', async () => {
    const project = await makeFixture({
      'server/schema.graphql': RICH_SCHEMA,
      'src/Info.gql': null,
      'src/SearchCard.gql':
        'fragment SearchCard on SearchResult { __typename ... on Species { id name } ... on Trainer { id badgeCount } }\n',
      'src/Search.gql': 'query Search($term: String!) { search(term: $term) { ...SearchCard } }\n',
    });

    const missingDoc = await run(['fixture', 'MissingOp'], project.io);
    expect(missingDoc).toBe(1);
    expect(JSON.parse(project.out.join('\n'))).toMatchObject({
      _tag: 'NotFound',
      kind: 'document',
      name: 'MissingOp',
      available: ['Search', 'SearchCard'],
    });

    project.out.length = 0;
    const badType = await run(
      ['fixture', 'SearchCard', '--fragment', '--type', 'Bogus'],
      project.io,
    );
    expect(badType).toBe(1);
    expect(JSON.parse(project.out.join('\n'))).toMatchObject({
      _tag: 'NotFound',
      kind: 'type',
      name: 'Bogus',
      available: ['Species', 'Trainer'],
    });
  });

  it('scopes fixture generation with --client in multi-client projects', async () => {
    const project = await makeFixture({
      'flamme.config.ts': `export default {
  clients: {
    shop: { schemaPath: './server/shop.graphql', include: ['src/shop/**/*.gql'] },
    admin: { schemaPath: './server/admin.graphql', include: ['src/admin/**/*.gql'] },
  },
};\n`,
      'server/schema.graphql': null,
      'src/Info.gql': null,
      'server/shop.graphql': 'type Query { cart: Cart }\ntype Cart { id: ID! total: Int! }\n',
      'server/admin.graphql': 'type Query { audit: Audit }\ntype Audit { id: ID! count: Int! }\n',
      'src/shop/Cart.gql': 'query GetCart { cart { id total } }\n',
      'src/admin/Audit.gql': 'query GetAudit { audit { id count } }\n',
    });

    const code = await run(['fixture', 'GetCart', '--client', 'shop'], project.io);
    expect(code).toBe(0);
    expect(JSON.parse(project.out.join('\n'))).toMatchObject({
      name: 'GetCart',
      kind: 'query',
      client: 'shop',
      data: { cart: { id: expect.any(String), total: expect.any(Number) } },
    });
  });
});

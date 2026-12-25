import { afterEach, describe, expect, it } from 'vitest';

import { analyzeSchemaUsage, resolveConfig } from '../src/index.js';
import { createFixtureProject, type FixtureProject } from './fixtures.js';

const projects: FixtureProject[] = [];

afterEach(async () => {
  await Promise.all(projects.splice(0).map((project) => project.dispose()));
});

describe('analyzeSchemaUsage', () => {
  it('bridges NAPI usage analysis for type filtering, --unused caveat, and overlaps', async () => {
    const project = await createFixtureProject({
      'schema.graphql':
        'type Query { favorites: [Species!]! species(id: Int!): Species }\ntype Species { id: ID! name: String! unusedField: String }\n',
      'src/Home.gql': 'query Home { favorites { name } species(id: 1) { name } }\n',
      'src/Detail.gql':
        'query Detail($id: Int!) { favorites { name } species(id: $id) { name } }\n',
    });
    projects.push(project);

    const config = resolveConfig(
      { schemaPath: './schema.graphql', include: ['src/**/*.gql'], fragmentOwnership: 'off' },
      project.root,
    );

    const report = await analyzeSchemaUsage(config, { overlaps: true });
    expect(report.diagnostics).toEqual([]);
    expect(report.documents).toBe(2);
    expect(report.overlaps).toEqual([
      expect.objectContaining({ field: 'favorites', equality: 'exact', canonicalArgs: '' }),
      expect.objectContaining({
        field: 'species',
        equality: 'conditional',
        canonicalArgs: 'id: <variable>',
      }),
    ]);

    const unused = await analyzeSchemaUsage(config, { type: 'Species', unused: true });
    expect(unused.unusedOnly).toBe(true);
    expect(unused.unusedNote).toContain('not globally safe to delete');
    expect(unused.entries.map((entry) => entry.coordinate)).toEqual([
      'Species.id',
      'Species.unusedField',
    ]);
  });

  it('scopes usage and Query root overlaps per client in multi-client projects', async () => {
    const project = await createFixtureProject({
      'shop.graphql': 'type Query { ping: String! shopOnly: String }\n',
      'admin.graphql': 'type Query { ping: String! adminOnly: String }\n',
      'src/shop/Q1.gql': 'query ShopA { ping }\n',
      'src/admin/Q2.gql': 'query AdminA { ping }\n',
    });
    projects.push(project);

    const config = resolveConfig(
      {
        fragmentOwnership: 'off',
        clients: {
          shop: { schemaPath: './shop.graphql', include: ['src/shop/**/*.gql'] },
          admin: { schemaPath: './admin.graphql', include: ['src/admin/**/*.gql'] },
        },
      },
      project.root,
    );

    const report = await analyzeSchemaUsage(config, { overlaps: true });
    expect(report.clients).toEqual(['shop', 'admin']);
    expect(report.overlaps).toEqual([]);
    expect(report.entries.filter((entry) => entry.coordinate === 'Query.ping')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ client: 'shop', used: true, operations: ['ShopA'] }),
        expect.objectContaining({ client: 'admin', used: true, operations: ['AdminA'] }),
      ]),
    );
  });

  it('reports FLM2007 when two clients claim the same document during multi-client usage', async () => {
    const project = await createFixtureProject({
      'shop.graphql': 'type Query { ping: String! }\n',
      'admin.graphql': 'type Query { ping: String! }\n',
      'src/shared/Both.gql': 'query Both { ping }\n',
    });
    projects.push(project);

    const config = resolveConfig(
      {
        fragmentOwnership: 'off',
        clients: {
          shop: { schemaPath: './shop.graphql', include: ['src/**/*.gql'] },
          admin: { schemaPath: './admin.graphql', include: ['src/shared/**/*.gql'] },
        },
      },
      project.root,
    );

    const report = await analyzeSchemaUsage(config);
    expect(report.diagnostics.map((d) => d.code)).toContain('FLM2007');
  });
});

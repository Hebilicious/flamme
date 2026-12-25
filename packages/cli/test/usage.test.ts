import { afterEach, describe, expect, it } from 'vitest';

import { run } from '../src/index.js';
import { createFixture, type CliFixture } from './fixture.js';

const fixtures: CliFixture[] = [];

afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((created) => created.dispose()));
});

describe('flamme usage', () => {
  it('prints JSON usage filtered by type, --unused with caveat, --overlaps, and --human', async () => {
    const project = await createFixture({
      'server/schema.graphql': `type Query {
  species(id: Int!): Species
  favorites: [Species!]!
}

type Species {
  id: ID!
  name: String!
  unusedField: String
}
`,
      'src/Info.gql': null,
      'src/Card.gql': 'fragment Card on Species {\n  label: name\n}\n',
      'src/Home.gql': 'query Home {\n  favorites { ...Card }\n  species(id: 1) { name }\n}\n',
      'src/Detail.gql':
        'query Detail($id: Int!) {\n  favorites { name }\n  species(id: $id) { name }\n}\n',
    });
    fixtures.push(project);

    expect(await run(['usage', 'Species'], project.io)).toBe(0);
    expect(JSON.parse(project.out.join('\n'))).toMatchObject({
      documents: 3,
      unusedOnly: false,
      entries: expect.arrayContaining([
        expect.objectContaining({
          coordinate: 'Species.name',
          used: true,
          aliases: ['label'],
          operations: ['Detail', 'Home'],
        }),
      ]),
    });

    project.clear();
    expect(await run(['usage', 'Species', '--unused'], project.io)).toBe(0);
    expect(JSON.parse(project.out.join('\n'))).toMatchObject({
      unusedOnly: true,
      unusedNote: expect.stringContaining('not globally safe to delete'),
      entries: [
        expect.objectContaining({ coordinate: 'Species.id', used: false }),
        expect.objectContaining({ coordinate: 'Species.unusedField', used: false }),
      ],
    });

    project.clear();
    expect(await run(['usage', '--overlaps'], project.io)).toBe(0);
    expect(JSON.parse(project.out.join('\n'))).toMatchObject({
      overlaps: expect.arrayContaining([
        expect.objectContaining({ field: 'favorites', equality: 'exact' }),
        expect.objectContaining({ field: 'species', equality: 'conditional' }),
      ]),
    });

    project.clear();
    expect(await run(['usage', 'Species', '--overlaps', '--human'], project.io)).toBe(0);
    const humanOut = project.out.join('\n');
    expect(humanOut).toContain('Species.name');
    expect(humanOut).toContain('aliases=label');
    expect(humanOut).toContain('overlaps:');
    expect(humanOut).toContain('Query.favorites');
    expect(humanOut).toContain('[conditional]');

    project.clear();
    expect(await run(['usage', 'NoSuchType'], project.io)).toBe(1);
    expect(JSON.parse(project.out.join('\n'))).toMatchObject({
      _tag: 'NotFound',
      kind: 'type',
      name: 'NoSuchType',
    });
  });
});

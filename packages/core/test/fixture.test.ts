import { describe, expect, it } from 'vitest';

import type { Artifact } from '@flamme-graphql/runtime';
import { createMockClient, mockFragment } from '@flamme-graphql/runtime/testing';

import { generateDocumentFixture, type DocumentFixtureOptions } from '../src/fixture.js';
import type { IrDocument } from '../src/ir.js';
import { compileFixture } from './harness.js';

const FIXTURE_SCHEMA = `
scalar DateTime
scalar URL
scalar HexColor

enum ElementType {
  GRASS
  FIRE
  WATER
}

interface Node {
  id: ID!
}

union SearchResult = Species | Trainer

type Query {
  species(id: ID!): Species
  search(term: String!): [SearchResult!]!
  node(id: ID!): Node
  user(id: ID!): User
  speciesConnection(first: Int, after: String): SpeciesConnection!
}

type Species implements Node {
  id: ID!
  name: String!
  power: Int!
  weight: Float!
  favorite: Boolean!
  element: ElementType!
  createdAt: DateTime!
  homepage: URL!
  color: HexColor!
  tags: [[String!]!]!
}

type Trainer implements Node {
  id: ID!
  name: String!
  badgeCount: Int!
}

type User {
  id: ID!
  name: String!
  bestFriend: User
  friends: [User!]!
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
`;

const DATE_TIME_SCALAR = {
  type: 'Date',
  marshal: (value: unknown) => (value instanceof Date ? value.toISOString() : String(value)),
  unmarshal: (value: unknown) => new Date(String(value)),
};

function toArtifact<K extends Artifact['kind']>(
  doc: IrDocument,
  kind: K,
): Artifact<K, Record<string, unknown>> {
  expect(doc.kind).toBe(kind);
  return {
    name: doc.name,
    kind,
    hash: doc.hash,
    raw: doc.raw,
    rootType: doc.rootType,
    selection: doc.selection,
    input: doc.input,
    stripVariables: [],
    pluginData: doc.pluginData,
  };
}

describe('generateDocumentFixture', () => {
  it('generates fixtures that pass runtime/testing createMockClient and mockFragment unedited', async () => {
    const compiled = await compileFixture(
      {
        'schema.graphql': FIXTURE_SCHEMA,
        'src/SpeciesBadge.gql': 'fragment SpeciesBadge on Species { element color }\n',
        'src/SpeciesCard.gql':
          'fragment SpeciesCard on Species { id name power weight favorite createdAt homepage tags ...SpeciesBadge }\n',
        'src/SpeciesDetail.gql':
          'query SpeciesDetail($id: ID!) { species(id: $id) { ...SpeciesCard } }\n',
        'src/SearchCard.gql':
          'fragment SearchCard on SearchResult { __typename ... on Species { id name element } ... on Trainer { id name badgeCount } }\n',
        'src/Search.gql':
          'query Search($term: String!) { search(term: $term) { ...SearchCard } }\n',
        'src/SearchInline.gql':
          'query SearchInline($term: String!) { search(term: $term) { __typename ... on Species { id name element } ... on Trainer { id name badgeCount } } }\n',
        'src/NodeCard.gql':
          'fragment NodeCard on Node { id ... on Species { name element } ... on Trainer { name badgeCount } }\n',
        'src/GetNode.gql': 'query GetNode($id: ID!) { node(id: $id) { ...NodeCard } }\n',
        'src/CyclicUser.gql':
          'query CyclicUser($id: ID!) { user(id: $id) { id name bestFriend { id name bestFriend { id name } friends { id name } } friends { id name friends { id name } } } }\n',
        'src/ListSpecies.gql':
          'query ListSpecies($first: Int = 10) { speciesConnection(first: $first) @paginate(name: "SpeciesConnection") { edges { cursor node { id name element } } pageInfo { hasNextPage hasPreviousPage startCursor endCursor } } }\n',
      },
      { scalars: { DateTime: DATE_TIME_SCALAR } },
    );

    try {
      const mock = createMockClient({
        keys: { Species: ['id'], Trainer: ['id'], User: ['id'] },
        scalars: { DateTime: DATE_TIME_SCALAR },
      });

      const runQueryFixture = async (name: string, options?: DocumentFixtureOptions) => {
        const res = await generateDocumentFixture(compiled.config, name, options);
        expect(res.diagnostics).toEqual([]);
        const artifact = toArtifact(compiled.document(name), 'query');
        mock.respond(artifact, { data: res.fixture!.data });
        const result = await mock.client.query(artifact, {
          ...(res.fixture!.variables === undefined ? {} : { variables: res.fixture!.variables }),
          policy: 'NetworkOnly',
        });
        expect(result.errors).toBeNull();
        expect(result.data).toBeTruthy();
        return res.fixture!;
      };

      await runQueryFixture('SpeciesDetail');
      await runQueryFixture('Search', { type: 'Species' });
      const searchInline = await runQueryFixture('SearchInline', { type: 'Trainer' });
      expect(searchInline.selectedTypes).toEqual({ 'search.0': 'Trainer' });
      expect(searchInline.data['search']).toEqual([
        expect.objectContaining({ __typename: 'Trainer', badgeCount: expect.any(Number) }),
      ]);
      await runQueryFixture('CyclicUser');
      await runQueryFixture('ListSpecies');

      const cardRes = await generateDocumentFixture(compiled.config, 'SpeciesCard', {
        fragment: true,
      });
      const badgeArtifact = toArtifact(compiled.document('SpeciesBadge'), 'fragment');
      const cardArtifact = toArtifact(compiled.document('SpeciesCard'), 'fragment');
      const cardKey = mockFragment(mock, cardArtifact, cardRes.fixture!.data, {
        fragments: [badgeArtifact],
      });
      const readCard = mock.client.readFragment(cardArtifact, cardKey);
      expect(readCard.partial).toBe(false);
      expect(readCard.data?.['createdAt']).toBeInstanceOf(Date);

      const searchTrainer = await generateDocumentFixture(compiled.config, 'SearchCard', {
        fragment: true,
        type: 'Trainer',
      });
      expect(searchTrainer.fixture?.data['__typename']).toBe('Trainer');
      const searchCardArtifact = toArtifact(compiled.document('SearchCard'), 'fragment');
      const trainerKey = mockFragment(mock, searchCardArtifact, searchTrainer.fixture!.data);
      const readTrainer = mock.client.readFragment(searchCardArtifact, trainerKey);
      expect(readTrainer.partial).toBe(false);
      expect(readTrainer.data?.['badgeCount']).toEqual(expect.any(Number));

      const nodeCard = await generateDocumentFixture(compiled.config, 'NodeCard', {
        fragment: true,
        type: 'Species',
      });
      expect(nodeCard.fixture?.data['__typename']).toBe('Species');
      const nodeCardArtifact = toArtifact(compiled.document('NodeCard'), 'fragment');
      const nodeKey = mockFragment(mock, nodeCardArtifact, nodeCard.fixture!.data);
      const readNode = mock.client.readFragment(nodeCardArtifact, nodeKey);
      expect(readNode.partial).toBe(false);
      expect(readNode.data?.['element']).toEqual(expect.any(String));

      mock.dispose();
    } finally {
      await compiled.dispose();
    }
  });
});

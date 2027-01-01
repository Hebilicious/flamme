// @vitest-environment node
/**
 * Compiler capability manifest detection tests for FLM-316.
 *
 * Verifies that `crates/flamme-core/src/emit.rs` emits accurate `runtimeCapabilities` and
 * `capabilities` wiring in `.flamme/runtime/index.ts` based on the actual directives, document
 * kinds, and config options present in the compiled project.
 */

import { describe, expect, it } from 'vitest';

import {
  EMPTY_PROJECT_RUNTIME_CAPABILITIES,
  mergeProjectRuntimeCapabilities,
  parseRuntimeCapabilities,
} from '../src/index.js';
import { compileFixture } from './harness.js';

const BASE_SCHEMA = `
scalar Upload

interface Node {
  id: ID!
}

type User {
  id: ID!
  name: String!
  bio: String
  posts(first: Int, after: String): PostConnection!
}

type Post {
  id: ID!
  title: String!
}

type PostEdge {
  cursor: String!
  node: Post!
}

type PageInfo {
  hasNextPage: Boolean!
  hasPreviousPage: Boolean!
  startCursor: String
  endCursor: String
}

type PostConnection {
  edges: [PostEdge!]!
  pageInfo: PageInfo!
}

type Query {
  user(id: ID!): User
  posts(first: Int, after: String): PostConnection!
}

type Mutation {
  renameUser(id: ID!, name: String!): User!
  uploadAvatar(file: Upload!): User!
}

type Subscription {
  userUpdated(id: ID!): User!
}
`;

async function compileDocs(
  documents: Readonly<Record<string, string>>,
  schema: string = BASE_SCHEMA,
): Promise<string> {
  const compiled = await compileFixture({
    'schema.graphql': schema,
    ...documents,
  });
  try {
    const errors = compiled.diagnostics.filter((entry) => entry.severity === 'error');
    expect(errors).toEqual([]);
    return compiled.file('runtime/index.ts');
  } finally {
    await compiled.dispose();
  }
}

describe('FLM-316: compiler-detected runtime capability manifest', () => {
  it('emits all-false capabilities and empty hook wiring for a plain query+mutation+fragment project', async () => {
    const runtimeIndex = await compileDocs({
      'src/UserCard.gql': 'fragment UserCard on User { id name }',
      'src/UserQuery.gql': 'query UserQuery($id: ID!) { user(id: $id) { ...UserCard } }',
      'src/RenameUser.gql':
        'mutation RenameUser($id: ID!, $name: String!) { renameUser(id: $id, name: $name) { id name } }',
    });

    expect(parseRuntimeCapabilities(runtimeIndex)).toEqual(EMPTY_PROJECT_RUNTIME_CAPABILITIES);
    expect(runtimeIndex).toContain(
      "import type { RuntimeCapabilities } from '@flamme-graphql/runtime'",
    );
    expect(runtimeIndex).toContain(
      'export const capabilities: RuntimeCapabilities = /* @__PURE__ */ Object.freeze({})',
    );
  });

  it('enables only loadingCapability when a document uses @loading', async () => {
    const runtimeIndex = await compileDocs({
      'src/UserQuery.gql':
        'query UserQuery($id: ID!) @loading { user(id: $id) { id name @loading } }',
    });

    expect(parseRuntimeCapabilities(runtimeIndex)).toEqual({
      ...EMPTY_PROJECT_RUNTIME_CAPABILITIES,
      loading: true,
    });
    expect(runtimeIndex).toContain('loadingCapability');
    expect(runtimeIndex).toContain('loading: loadingCapability,');
    expect(runtimeIndex).not.toContain('deferReadCapability');
    expect(runtimeIndex).not.toContain('pagesCapability');
    expect(runtimeIndex).not.toContain('requiredReadCapability');
  });

  it('enables only defer capabilities when a document uses @defer', async () => {
    const runtimeIndex = await compileDocs({
      'src/UserBio.gql': 'fragment UserBio on User { bio }',
      'src/UserQuery.gql':
        'query UserQuery($id: ID!) { user(id: $id) { id ...UserBio @defer(label: "bio") } }',
    });

    expect(parseRuntimeCapabilities(runtimeIndex)).toEqual({
      ...EMPTY_PROJECT_RUNTIME_CAPABILITIES,
      defer: true,
    });
    expect(runtimeIndex).toContain('clientDeferCapability');
    expect(runtimeIndex).toContain('deferReadCapability');
    expect(runtimeIndex).not.toContain('loadingCapability');
    expect(runtimeIndex).not.toContain('pagesCapability');
    expect(runtimeIndex).not.toContain('requiredReadCapability');
  });

  it('enables only pagination capabilities when a document uses @paginate', async () => {
    const runtimeIndex = await compileDocs({
      'src/PostsQuery.gql':
        'query PostsQuery { posts(first: 10) @paginate { edges { node { id title } } } }',
    });

    expect(parseRuntimeCapabilities(runtimeIndex)).toEqual({
      ...EMPTY_PROJECT_RUNTIME_CAPABILITIES,
      paginate: true,
    });
    expect(runtimeIndex).toContain('clientPagesCapability');
    expect(runtimeIndex).toContain('pagesCapability');
    expect(runtimeIndex).not.toContain('loadingCapability');
    expect(runtimeIndex).not.toContain('deferReadCapability');
    expect(runtimeIndex).not.toContain('requiredReadCapability');
  });

  it('enables only requiredReadCapability when a document uses @required', async () => {
    const runtimeIndex = await compileDocs({
      'src/UserQuery.gql': 'query UserQuery($id: ID!) { user(id: $id) { id bio @required } }',
    });

    expect(parseRuntimeCapabilities(runtimeIndex)).toEqual({
      ...EMPTY_PROJECT_RUNTIME_CAPABILITIES,
      required: true,
    });
    expect(runtimeIndex).toContain('requiredReadCapability');
    expect(runtimeIndex).toContain('required: requiredReadCapability,');
    expect(runtimeIndex).not.toContain('loadingCapability');
    expect(runtimeIndex).not.toContain('deferReadCapability');
    expect(runtimeIndex).not.toContain('pagesCapability');
  });

  it('detects @list, subscriptions, Upload inputs, directives, and @as aliases independently', async () => {
    const runtimeIndex = await compileDocs({
      'src/UserCard.gql': 'fragment UserCard on User { id name }',
      'src/AllFeatures.gql': [
        'query AllFeatures($id: ID!, $withName: Boolean!) {',
        '  user(id: $id) {',
        '    id',
        '    ...UserCard @as(name: "card")',
        '    name @include(if: $withName)',
        '  }',
        '  posts(first: 5) @list(name: "AllPosts") { edges { node { id title } } }',
        '}',
      ].join('\n'),
      'src/Upload.gql': 'mutation Upload($file: Upload!) { uploadAvatar(file: $file) { id } }',
      'src/OnUser.gql': 'subscription OnUser($id: ID!) { userUpdated(id: $id) { id name } }',
    });

    expect(parseRuntimeCapabilities(runtimeIndex)).toEqual({
      ...EMPTY_PROJECT_RUNTIME_CAPABILITIES,
      directives: true,
      fragmentAliases: true,
      lists: true,
      subscriptions: true,
      uploads: true,
    });
    expect(runtimeIndex).toContain('listsCapability');
    expect(runtimeIndex).toContain('clientSubscriptionsCapability');
  });

  it('merges per-client manifests with logical OR', () => {
    const merged = mergeProjectRuntimeCapabilities([
      { ...EMPTY_PROJECT_RUNTIME_CAPABILITIES, loading: true },
      { ...EMPTY_PROJECT_RUNTIME_CAPABILITIES, defer: true, required: true },
    ]);
    expect(merged).toEqual({
      ...EMPTY_PROJECT_RUNTIME_CAPABILITIES,
      loading: true,
      defer: true,
      required: true,
    });
  });
});

// @vitest-environment node
/**
 * Compiler capability manifest detection tests for FLM-316.
 *
 * Verifies that `crates/flamme-core/src/emit.rs` emits accurate `runtimeCapabilities` flags in
 * `.flamme/runtime/index.ts` for every directive, document kind, embedded composite selection, and
 * config entry, and imports only the corresponding capability hooks.
 */

import { describe, expect, it } from 'vitest';

import {
  hasRuntimeModuleImport,
  mergeProjectRuntimeCapabilities,
  parseRuntimeCapabilities,
} from '../src/index.js';
import { EMPTY_PROJECT_RUNTIME_CAPABILITIES } from '../src/runtime-capabilities.js';
import { compileFixture } from './harness.js';

const BASE_SCHEMA = `
scalar Upload

type UserMeta {
  front: String
  back: String
}

type User {
  id: ID!
  name: String!
  bio: String
  meta: UserMeta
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

function compileDocs(
  documents: Readonly<Record<string, string>>,
  schema: string = BASE_SCHEMA,
): Promise<string> {
  return compileFixture({
    'schema.graphql': schema,
    ...documents,
  }).then(async (compiled) => {
    try {
      const errors = compiled.diagnostics.filter((entry) => entry.severity === 'error');
      expect(errors).toEqual([]);
      return compiled.file('runtime/index.ts');
    } finally {
      await compiled.dispose();
    }
  });
}

describe('FLM-316: compiler-detected runtime capability manifest', () => {
  it('emits all-false capabilities for a plain query+mutation+fragment project', async () => {
    const runtimeIndex = await compileDocs({
      'src/UserCard.gql': 'fragment UserCard on User { id name }',
      'src/UserQuery.gql': 'query UserQuery($id: ID!) { user(id: $id) { ...UserCard } }',
      'src/RenameUser.gql':
        'mutation RenameUser($id: ID!, $name: String!) { renameUser(id: $id, name: $name) { id name } }',
    });

    expect(parseRuntimeCapabilities(runtimeIndex)).toEqual(EMPTY_PROJECT_RUNTIME_CAPABILITIES);
  });

  it('enables only loading when a document uses @loading', async () => {
    const runtimeIndex = await compileDocs({
      'src/UserQuery.gql':
        'query UserQuery($id: ID!) @loading { user(id: $id) { id name @loading } }',
    });

    expect(parseRuntimeCapabilities(runtimeIndex)).toEqual({
      ...EMPTY_PROJECT_RUNTIME_CAPABILITIES,
      loading: true,
    });
  });

  it('enables only defer when a document uses @defer', async () => {
    const runtimeIndex = await compileDocs({
      'src/UserBio.gql': 'fragment UserBio on User { bio }',
      'src/UserQuery.gql':
        'query UserQuery($id: ID!) { user(id: $id) { id ...UserBio @defer(label: "bio") } }',
    });

    expect(parseRuntimeCapabilities(runtimeIndex)).toEqual({
      ...EMPTY_PROJECT_RUNTIME_CAPABILITIES,
      defer: true,
    });
  });

  it('enables paginate and embeddedMerge when a document paginates an embedded connection', async () => {
    const runtimeIndex = await compileDocs({
      'src/PostsQuery.gql':
        'query PostsQuery { posts(first: 10) @paginate { edges { node { id title } } } }',
    });

    expect(parseRuntimeCapabilities(runtimeIndex)).toEqual({
      ...EMPTY_PROJECT_RUNTIME_CAPABILITIES,
      embeddedMerge: true,
      paginate: true,
    });
  });

  it('enables embeddedMerge when any document selects an unconfigured embedded composite object', async () => {
    const runtimeIndex = await compileDocs({
      'src/UserMeta.gql': 'query UserMeta($id: ID!) { user(id: $id) { id meta { front back } } }',
    });

    expect(parseRuntimeCapabilities(runtimeIndex)).toEqual({
      ...EMPTY_PROJECT_RUNTIME_CAPABILITIES,
      embeddedMerge: true,
    });
  });

  it('enables only required when a document uses @required', async () => {
    const runtimeIndex = await compileDocs({
      'src/UserQuery.gql': 'query UserQuery($id: ID!) { user(id: $id) { id bio @required } }',
    });

    expect(parseRuntimeCapabilities(runtimeIndex)).toEqual({
      ...EMPTY_PROJECT_RUNTIME_CAPABILITIES,
      required: true,
    });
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
      embeddedMerge: true,
      fragmentAliases: true,
      lists: true,
      subscriptions: true,
      uploads: true,
    });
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

  it('detects real runtime module imports while ignoring comments, strings, types, and concatenated dynamic imports', () => {
    const specs = new Set(['virtual:flamme/runtime', '$flamme', '$flamme/runtime']);

    expect(
      hasRuntimeModuleImport('src/ambient.d.ts', "import 'virtual:flamme/runtime';", specs),
    ).toBe(false);
    expect(
      hasRuntimeModuleImport(
        'src/main.ts',
        [
          "import type { RuntimeCapabilities } from 'virtual:flamme/runtime';",
          "import { type ProjectRuntimeCapabilities } from 'virtual:flamme/runtime';",
          "export type { RuntimeCapabilities as RC } from 'virtual:flamme/runtime';",
          "type Caps = typeof import('virtual:flamme/runtime').capabilities;",
          "type Mod = import('virtual:flamme/runtime');",
          "// import('virtual:flamme/runtime')",
          'const text = "import(\'virtual:flamme/runtime\')";',
          "const dynamicRoutes = (s: string) => import('$flamme' + s);",
          'export { text, dynamicRoutes };',
          'export type { Caps, Mod, ProjectRuntimeCapabilities };',
        ].join('\n'),
        specs,
      ),
    ).toBe(false);

    expect(
      hasRuntimeModuleImport(
        'src/a.ts',
        "import {\n  cacheKeys,\n  defaultKeys,\n} from 'virtual:flamme/runtime';",
        specs,
      ),
    ).toBe(true);
    expect(hasRuntimeModuleImport('src/b.ts', "import 'virtual:flamme/runtime';", specs)).toBe(
      true,
    );
    expect(
      hasRuntimeModuleImport('src/c.ts', "export { cacheKeys } from '$flamme/runtime';", specs),
    ).toBe(true);
    expect(
      hasRuntimeModuleImport(
        'src/d.ts',
        "export const load = () => import('virtual:flamme/runtime', { with: {} });",
        specs,
      ),
    ).toBe(true);
    expect(
      hasRuntimeModuleImport(
        'src/App.vue',
        '<script setup lang="ts">\nimport { cacheKeys } from \'virtual:flamme/runtime\';\n</script>\n<template><div /></template>',
        specs,
      ),
    ).toBe(true);
    expect(
      hasRuntimeModuleImport(
        'src/TypeOnly.vue',
        '<script setup lang="ts">\nimport type { RuntimeCapabilities } from \'virtual:flamme/runtime\';\n</script>\n<template><div /></template>',
        specs,
      ),
    ).toBe(false);
    expect(
      hasRuntimeModuleImport(
        'src/CommentedScript.vue',
        "<!-- <script>import '$flamme'</script> -->\n<template><div><!-- <script lang=\"ts\">import { cacheKeys } from 'virtual:flamme/runtime'</script> --></div></template>",
        specs,
      ),
    ).toBe(false);
    expect(hasRuntimeModuleImport('src/escaped.ts', "import '\\u0024flamme';", specs)).toBe(true);
    expect(hasRuntimeModuleImport('src/unrelated.ts', 'export const answer = 42;\n', specs)).toBe(
      false,
    );
  });
});

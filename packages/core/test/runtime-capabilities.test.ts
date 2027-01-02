// @vitest-environment node
/**
 * Compiler capability manifest detection tests for FLM-316.
 *
 * Verifies that `crates/flamme-core/src/emit.rs` emits accurate `runtimeCapabilities` flags in
 * `.flamme/runtime/index.ts` for every directive, document kind, embedded composite selection, and
 * config entry, and imports only the corresponding capability hooks.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  hasRuntimeModuleImport,
  inspectRuntimeCapabilities,
  mergeProjectRuntimeCapabilities,
  parseRuntimeCapabilities,
  resolveConfig,
  scanProjectRuntimeCapabilities,
} from '../src/index.js';
import { EMPTY_PROJECT_RUNTIME_CAPABILITIES } from '../src/runtime-capabilities.js';
import { compileFixture } from './harness.js';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const TMP_ROOT = join(REPO_ROOT, '.tmp');

async function withTempProject<T>(
  prefix: string,
  files: Readonly<Record<string, string>>,
  run: (dir: string) => Promise<T>,
): Promise<T> {
  await mkdir(TMP_ROOT, { recursive: true });
  const dir = await mkdtemp(join(TMP_ROOT, prefix));
  try {
    await Promise.all(
      Object.entries(files).map(async ([relPath, content]) => {
        const absPath = join(dir, relPath);
        await mkdir(dirname(absPath), { recursive: true });
        await writeFile(absPath, content, 'utf8');
      }),
    );
    return await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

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

describe('FLM-316 / FLM-319: compiler-detected runtime capability manifest and attribution', () => {
  it('emits all-false capabilities for a plain 0-fragment query+mutation project', async () => {
    const runtimeIndex = await compileDocs({
      'src/UserQuery.gql': 'query UserQuery($id: ID!) { user(id: $id) { id name } }',
      'src/RenameUser.gql':
        'mutation RenameUser($id: ID!, $name: String!) { renameUser(id: $id, name: $name) { id name } }',
    });

    expect(parseRuntimeCapabilities(runtimeIndex)).toEqual(EMPTY_PROJECT_RUNTIME_CAPABILITIES);
  });

  it('enables only fragments for a plain query+mutation+fragment project', async () => {
    const runtimeIndex = await compileDocs({
      'src/UserCard.gql': 'fragment UserCard on User { id name }',
      'src/UserQuery.gql': 'query UserQuery($id: ID!) { user(id: $id) { ...UserCard } }',
      'src/RenameUser.gql':
        'mutation RenameUser($id: ID!, $name: String!) { renameUser(id: $id, name: $name) { id name } }',
    });

    expect(parseRuntimeCapabilities(runtimeIndex)).toEqual({
      ...EMPTY_PROJECT_RUNTIME_CAPABILITIES,
      fragments: true,
    });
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
      fragments: true,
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
      fragments: true,
      lists: true,
      subscriptions: true,
      uploads: true,
    });
  });

  it('attributes enabled and pruned capabilities with first-cause files and directives via inspectRuntimeCapabilities', async () => {
    const compiled = await compileFixture({
      'schema.graphql': BASE_SCHEMA,
      'src/PostsQuery.gql':
        'query PostsQuery { posts(first: 10) @paginate { edges { node { id title } } } }',
      'src/App.vue': [
        '<script setup lang="ts">',
        "import { cacheKeys } from 'virtual:flamme/runtime';",
        'const opts = { pollInterval: 5000, keys: cacheKeys };',
        'void opts;',
        '</script>',
        '<template><div /></template>',
      ].join('\n'),
    });
    try {
      const report = await inspectRuntimeCapabilities(compiled.config);
      expect(report.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
      expect(report.usesVirtualRuntime).toBe(true);
      expect(report.virtualRuntimeFile).toBe('src/App.vue');

      const byCap = new Map(report.capabilities.map((entry) => [entry.capability, entry]));
      expect(byCap.get('paginate')).toMatchObject({
        enabled: true,
        define: 'FLAMME_CAP_PAGINATE',
        cause: {
          source: 'compiler',
          file: 'src/PostsQuery.gql',
          document: 'PostsQuery',
        },
      });
      expect(byCap.get('polling')).toMatchObject({
        enabled: true,
        define: 'FLAMME_CAP_POLLING',
        cause: {
          source: 'source',
          file: 'src/App.vue',
        },
      });
      expect(byCap.get('fragments')).toEqual({
        capability: 'fragments',
        define: 'FLAMME_CAP_FRAGMENTS',
        enabled: false,
      });
      expect(byCap.get('local')).toEqual({
        capability: 'local',
        define: 'FLAMME_CAP_LOCAL',
        enabled: false,
      });
      expect(report.enabledCount + report.prunedCount).toBe(report.capabilities.length);
    } finally {
      await compiled.dispose();
    }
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
    expect(
      hasRuntimeModuleImport('src/User.d.gql.ts', "import 'virtual:flamme/runtime';", specs),
    ).toBe(false);
    expect(
      hasRuntimeModuleImport('src/User.d.graphql.ts', "import '$flamme/runtime';", specs),
    ).toBe(false);
  });

  it('FLM-321: excludes declaration sidecars (*.d.*.ts) and test files before scanning capabilities and virtual:flamme/runtime', async () => {
    await withTempProject(
      'flamme-flm321-decl-test-',
      {
        'schema.graphql': BASE_SCHEMA,
        'src/main.ts': 'export const ok = true;\n',
        'src/UserQuery.d.gql.ts': [
          "import 'virtual:flamme/runtime';",
          'export type UserQuery$optimistic = { readonly id: string };',
          'export declare function serialize(): string;',
        ].join('\n'),
        'src/GetUser.d.graphql.ts': 'export type GetUser$optimistic = { readonly name: string };\n',
        'src/ambient.d.mts': 'export declare const pollInterval: number;\n',
        'src/ambient.d.cts': 'export declare const persistedQueries: boolean;\n',
        'src/__test__/cache.ts': [
          "import { cacheKeys } from 'virtual:flamme/runtime';",
          'export const dump = (cache: { serialize(): string }) => [cacheKeys, cache.serialize()];',
        ].join('\n'),
        'src/__tests__/optimistic.ts':
          'export const opts = { optimistic: { id: "1" }, pollInterval: 1000 };\n',
        'src/client.test.ts':
          "import { cacheKeys } from 'virtual:flamme/runtime';\nexport const snap = () => [cacheKeys, serialize()];\n",
        'src/client.spec.ts':
          'export const r = { refetchOnFocus: true, persistedQueries: true };\n',
        'src/App.spec.vue':
          '<script setup lang="ts">\nimport { cacheKeys } from \'virtual:flamme/runtime\';\nconst x = { pollInterval: 1000, keys: cacheKeys };\n</script>\n<template><div /></template>\n',
      },
      async (dir) => {
        const config = resolveConfig(
          { schemaPath: './schema.graphql', include: ['src/**/*.{gql,vue,ts}'] },
          dir,
        );
        const scanned = await scanProjectRuntimeCapabilities(config);
        expect(scanned.usesVirtualRuntime).toBe(false);
        expect(scanned.virtualRuntimeFile).toBeUndefined();
        expect(scanned.snapshot).toBe(false);
        expect(scanned.optimisticLayers).toBe(false);
        expect(scanned.polling).toBe(false);
        expect(scanned.windowRefetch).toBe(false);
        expect(scanned.apq).toBe(false);
        expect(scanned.local).toBe(false);
        expect(scanned.multiClient).toBe(false);
      },
    );
  });

  it('FLM-321: strips JS/TS comments and Vue template text and requires Flamme context for bare local:/clients:', async () => {
    await withTempProject(
      'flamme-flm321-comments-context-',
      {
        'schema.graphql': BASE_SCHEMA,
        'src/helpers.ts': [
          '// Suite-level hooks never serialize cache snapshots or pollInterval',
          '/**',
          ' * Handles optimistic updates, hydrateJSON, and persistedQueries in docs.',
          ' */',
          'export interface CollectionPair {',
          '  local: string;',
          '  clients: Record<string, unknown>;',
          '}',
          'export function mergeCollections(local: CollectionPair, clients: Record<string, string>) {',
          '  const url = "https://example.com/api";',
          '  return { local: true, clients: {}, pair: local, list: clients, url };',
          '}',
        ].join('\n'),
        'src/App.vue': [
          '<script setup lang="ts">',
          "import { useQuery } from '@flamme-graphql/vue';",
          '// Never serialize or use optimistic layers here',
          '/* refetchOnFocus is not enabled */',
          'type HoppCollection = { id: string };',
          'function diff(local: HoppCollection) {',
          '  return { local: true, clients: {}, item: local };',
          '}',
          'const pair = { local: { id: "1" }, remote: { id: "2" } };',
          'const analytics = { clients: ["browser"] };',
          'void [useQuery, diff, pair, analytics];',
          '</script>',
          '<template>',
          '  <!-- serialize optimistic pollInterval local: true -->',
          '  <p>optimistic updates and serialize helper with local: enabled and clients: list</p>',
          '</template>',
        ].join('\n'),
        'src/setup-with-unrelated.ts': [
          "import { createFlamme } from '@flamme-graphql/vue';",
          'const outerOpts = { local: { id: "outer" }, clients: { a: 1 } };',
          'export function setupClient() {',
          '  const opts = { fetch: async () => ({ data: { local: { id: "row" } } }) };',
          '  return createFlamme(opts);',
          '}',
          'export function shadowedSetup(outerOpts: { fetch: () => Promise<{ data: object }> }) {',
          '  return createFlamme(outerOpts);',
          '}',
          'export function forwardParamShadow(make = () => createFlamme(outerOpts), outerOpts = { fetch: async () => ({ data: {} }) }) {',
          '  return [make(), outerOpts];',
          '}',
          'export function unrelatedHelper() {',
          '  const opts = { local: { id: "1" }, clients: { a: 1 } };',
          '  return [opts, outerOpts];',
          '}',
        ].join('\n'),
      },
      async (dir) => {
        const config = resolveConfig(
          { schemaPath: './schema.graphql', include: ['src/**/*.{gql,vue,ts}'] },
          dir,
        );
        const scanned = await scanProjectRuntimeCapabilities(config);
        expect(scanned.snapshot).toBe(false);
        expect(scanned.optimisticLayers).toBe(false);
        expect(scanned.polling).toBe(false);
        expect(scanned.windowRefetch).toBe(false);
        expect(scanned.apq).toBe(false);
        expect(scanned.local).toBe(false);
        expect(scanned.multiClient).toBe(false);
      },
    );

    await withTempProject(
      'flamme-flm321-flamme-context-',
      {
        'schema.graphql': BASE_SCHEMA,
        'src/flamme-local.ts': [
          "import { createFlamme } from '@flamme-graphql/vue';",
          'declare const myStore: unknown;',
          'export function makeApp(enabled: boolean) {',
          '  if (enabled) {',
          '    var opts = { local: myStore };',
          '  }',
          '  return createFlamme(opts);',
          '}',
        ].join('\n'),
        'src/flamme-clients.ts': [
          "import { createFlamme } from '@flamme-graphql/vue';",
          'export const multi = createFlamme({ clients: { shop: { fetch: async () => ({ data: {} }) } } });',
        ].join('\n'),
      },
      async (dir) => {
        const config = resolveConfig(
          { schemaPath: './schema.graphql', include: ['src/**/*.ts'] },
          dir,
        );
        const scanned = await scanProjectRuntimeCapabilities(config);
        expect(scanned.local).toBe(true);
        expect(scanned.snapshot).toBe(true);
        expect(scanned.optimisticLayers).toBe(true);
        expect(scanned.multiClient).toBe(true);
      },
    );

    await withTempProject(
      'flamme-flm321-client-named-local-',
      {
        'schema.graphql': BASE_SCHEMA,
        'src/client-named-local.ts': [
          "import { createFlamme } from '@flamme-graphql/vue';",
          'export const multi = createFlamme({ clients: { local: { fetch: async () => ({ data: {} }) } } });',
          'export const frozen = createFlamme({ clients: Object.freeze({ local: { fetch: async () => ({ data: {} }) } }) });',
          'export const assigned = createFlamme({ clients: Object.assign({}, { local: { fetch: async () => ({ data: {} }) } }) });',
          'export const iifeMap = createFlamme({ clients: (() => ({ local: { fetch: async () => ({ data: {} }) } }))() });',
        ].join('\n'),
      },
      async (dir) => {
        const config = resolveConfig(
          { schemaPath: './schema.graphql', include: ['src/**/*.ts'] },
          dir,
        );
        const scanned = await scanProjectRuntimeCapabilities(config);
        expect(scanned.multiClient).toBe(true);
        expect(scanned.local).toBe(false);
      },
    );

    await withTempProject(
      'flamme-flm321-from-entries-clients-local-',
      {
        'schema.graphql': BASE_SCHEMA,
        'src/from-entries-clients.ts': [
          "import { createFlamme } from '@flamme-graphql/vue';",
          'declare const store: unknown;',
          'export const multi = createFlamme({ clients: Object.fromEntries([["shop", { fetch: async () => ({ data: {} }), local: store }]]) });',
        ].join('\n'),
      },
      async (dir) => {
        const config = resolveConfig(
          { schemaPath: './schema.graphql', include: ['src/**/*.ts'] },
          dir,
        );
        const scanned = await scanProjectRuntimeCapabilities(config);
        expect(scanned.multiClient).toBe(true);
        expect(scanned.local).toBe(true);
      },
    );

    await withTempProject(
      'flamme-flm321-flamme-context-edges-',
      {
        'schema.graphql': BASE_SCHEMA,
        'src/default-param.ts': [
          "import { createFlamme } from '@flamme-graphql/vue';",
          'declare const myStore: unknown;',
          'const opts = { local: myStore };',
          'export function setup(app = createFlamme(opts)) {',
          '  const opts = {};',
          '  return [app, opts];',
          '}',
        ].join('\n'),
        'src/iife-clients.ts': [
          "import { createFlamme } from '@flamme-graphql/vue';",
          'export const app = createFlamme((() => ({ clients: { shop: { fetch: async () => ({ data: {} }) } } }))());',
        ].join('\n'),
      },
      async (dir) => {
        const config = resolveConfig(
          { schemaPath: './schema.graphql', include: ['src/**/*.ts'] },
          dir,
        );
        const scanned = await scanProjectRuntimeCapabilities(config);
        expect(scanned.local).toBe(true);
        expect(scanned.multiClient).toBe(true);
      },
    );

    await withTempProject(
      'flamme-flm321-chained-only-',
      {
        'schema.graphql': BASE_SCHEMA,
        'src/chained-local.ts': [
          "import { createFlamme } from '@flamme-graphql/vue';",
          'declare const builder: { configure(o: unknown): { build(): unknown } };',
          'declare const store: unknown;',
          'export const chained = createFlamme(builder.configure({ local: store }).build());',
        ].join('\n'),
      },
      async (dir) => {
        const config = resolveConfig(
          { schemaPath: './schema.graphql', include: ['src/**/*.ts'] },
          dir,
        );
        const scanned = await scanProjectRuntimeCapabilities(config);
        expect(scanned.local).toBe(true);
      },
    );

    await withTempProject(
      'flamme-flm321-mapped-factory-',
      {
        'schema.graphql': BASE_SCHEMA,
        'src/mapped-local.ts': [
          "import { createFlamme } from '@flamme-graphql/vue';",
          'declare const store: unknown;',
          'export const app = createFlamme([store].map((local) => ({ local }))[0]!);',
        ].join('\n'),
      },
      async (dir) => {
        const config = resolveConfig(
          { schemaPath: './schema.graphql', include: ['src/**/*.ts'] },
          dir,
        );
        const scanned = await scanProjectRuntimeCapabilities(config);
        expect(scanned.local).toBe(true);
      },
    );

    await withTempProject(
      'flamme-flm321-explicit-symbols-',
      {
        'schema.graphql': BASE_SCHEMA,
        'src/local-store.ts':
          "import { createLocalFirst } from './wrapper';\nexport const s = createLocalFirst();\n",
        'src/named-client.ts': "export const c = useFlamme('admin');\n",
      },
      async (dir) => {
        const config = resolveConfig(
          { schemaPath: './schema.graphql', include: ['src/**/*.ts'] },
          dir,
        );
        const scanned = await scanProjectRuntimeCapabilities(config);
        expect(scanned.local).toBe(true);
        expect(scanned.snapshot).toBe(true);
        expect(scanned.optimisticLayers).toBe(true);
        expect(scanned.multiClient).toBe(true);
      },
    );
  });

  it('FLM-321: scans sibling ../ workspace roots referenced in config.include for virtual:flamme/runtime and capabilities', async () => {
    await withTempProject(
      'flamme-flm321-sibling-',
      {
        'packages/selfhost-web/package.json': JSON.stringify({ name: 'selfhost-web' }),
        'packages/selfhost-web/schema.graphql': BASE_SCHEMA,
        'packages/selfhost-web/src/main.ts': 'export const boot = () => true;\n',
        'packages/common/package.json': JSON.stringify({ name: 'common' }),
        'packages/common/src/helpers/backend/gql/User.graphql':
          'query User($id: ID!) { user(id: $id) { id name } }\n',
        'packages/common/src/helpers/backend/gql/GQLClient.ts': [
          "import { cacheKeys } from 'virtual:flamme/runtime';",
          'export const opts = { keys: cacheKeys, pollInterval: 5000 };',
        ].join('\n'),
        'packages/common/src/helpers/backend/gql/User.d.graphql.ts':
          'export type User$optimistic = { id: string };\n',
        'packages/backend/package.json': JSON.stringify({ name: 'backend' }),
        'packages/backend/src/server.ts':
          'export const dump = (c: { serialize(): string }) => c.serialize();\n',
      },
      async (dir) => {
        const appDir = join(dir, 'packages/selfhost-web');
        const config = resolveConfig(
          {
            schemaPath: './schema.graphql',
            include: ['../common/src/helpers/backend/gql/**/*.graphql'],
          },
          appDir,
        );
        const scanned = await scanProjectRuntimeCapabilities(config);
        expect(scanned.usesVirtualRuntime).toBe(true);
        expect(scanned.virtualRuntimeFile).toBe('../common/src/helpers/backend/gql/GQLClient.ts');
        expect(scanned.polling).toBe(true);
        expect(scanned.optimisticLayers).toBe(false);
        expect(scanned.snapshot).toBe(false);
      },
    );
  });

  it('FLM-321: scopes multi-package root configs to included packages while keeping single-package src/ and root files covered', async () => {
    await withTempProject(
      'flamme-flm321-monorepo-root-',
      {
        'package.json': JSON.stringify({ name: 'monorepo' }),
        'schema.graphql': BASE_SCHEMA,
        'packages/frontend-shared/package.json': JSON.stringify({ name: 'frontend-shared' }),
        'packages/frontend-shared/src/gql/client.ts':
          "import { cacheKeys } from 'virtual:flamme/runtime';\nexport const keys = cacheKeys;\n",
        'packages/app/package.json': JSON.stringify({ name: 'app' }),
        'packages/app/src/User.gql': 'query User($id: ID!) { user(id: $id) { id name } }\n',
        'packages/app/src/App.vue':
          '<script setup lang="ts">\nexport const opts = { pollInterval: 3000 };\n</script>\n<template><div /></template>\n',
        'packages/server/package.json': JSON.stringify({ name: 'server' }),
        'packages/server/src/index.ts':
          'export const s = (cache: { serialize(): string }) => ({ snap: cache.serialize(), optimistic: true });\n',
        'packages/proxy/package.json': JSON.stringify({ name: 'proxy' }),
        'packages/proxy/src/proxy.ts':
          'export const p = { refetchOnFocus: true, persistedQueries: true };\n',
      },
      async (dir) => {
        const config = resolveConfig(
          {
            schemaPath: './schema.graphql',
            include: [
              'packages/frontend-shared/src/**/*.{vue,ts,gql}',
              'packages/app/src/**/*.{vue,ts,gql}',
            ],
          },
          dir,
        );
        const scanned = await scanProjectRuntimeCapabilities(config);
        expect(scanned.usesVirtualRuntime).toBe(true);
        expect(scanned.virtualRuntimeFile).toBe('packages/frontend-shared/src/gql/client.ts');
        expect(scanned.polling).toBe(true);
        expect(scanned.snapshot).toBe(false);
        expect(scanned.optimisticLayers).toBe(false);
        expect(scanned.windowRefetch).toBe(false);
        expect(scanned.apq).toBe(false);
      },
    );

    await withTempProject(
      'flamme-flm321-single-pkg-nested-gql-',
      {
        'package.json': JSON.stringify({ name: 'single-app' }),
        'schema.graphql': BASE_SCHEMA,
        'src/graphql/User.gql': 'query User($id: ID!) { user(id: $id) { id name } }\n',
        'src/client.ts':
          "import { cacheKeys } from 'virtual:flamme/runtime';\nexport const k = cacheKeys;\n",
        'plugins/polling.ts': 'export const cfg = { pollInterval: 4000 };\n',
        'main.ts': 'export const refetch = { refetchOnFocus: true };\n',
      },
      async (dir) => {
        const config = resolveConfig(
          {
            schemaPath: './schema.graphql',
            include: ['src/graphql/**/*.gql'],
          },
          dir,
        );
        const scanned = await scanProjectRuntimeCapabilities(config);
        expect(scanned.usesVirtualRuntime).toBe(true);
        expect(scanned.virtualRuntimeFile).toBe('src/client.ts');
        expect(scanned.polling).toBe(true);
        expect(scanned.windowRefetch).toBe(true);
      },
    );

    await withTempProject(
      'flamme-flm321-wildcard-workspace-',
      {
        'package.json': JSON.stringify({ name: 'monorepo' }),
        'schema.graphql': BASE_SCHEMA,
        'packages/frontend-shared/package.json': JSON.stringify({ name: 'frontend-shared' }),
        'packages/frontend-shared/src/client.ts':
          "import { cacheKeys } from 'virtual:flamme/runtime';\nexport const k = cacheKeys;\n",
        'src/extra.ts': 'export const cfg = { pollInterval: 2000 };\n',
        'packages/server/package.json': JSON.stringify({ name: 'server' }),
        'packages/server/src/index.ts':
          'export const s = (c: { serialize(): string }) => c.serialize();\n',
      },
      async (dir) => {
        const config = resolveConfig(
          {
            schemaPath: './schema.graphql',
            include: [
              'packages/frontend-*/src/**/*.{gql,ts}',
              'packages/missing-*/src/**/*.gql',
              'src/**/*.gql',
            ],
          },
          dir,
        );
        const scanned = await scanProjectRuntimeCapabilities(config);
        expect(scanned.usesVirtualRuntime).toBe(true);
        expect(scanned.virtualRuntimeFile).toBe('packages/frontend-shared/src/client.ts');
        expect(scanned.polling).toBe(true);
        expect(scanned.snapshot).toBe(false);

        const missingOnly = resolveConfig(
          {
            schemaPath: './schema.graphql',
            include: ['packages/missing-*/src/**/*.gql'],
          },
          dir,
        );
        const scannedMissing = await scanProjectRuntimeCapabilities(missingOnly);
        expect(scannedMissing.snapshot).toBe(false);
      },
    );

    await withTempProject(
      'flamme-flm321-sibling-wildcard-',
      {
        'app/schema.graphql': BASE_SCHEMA,
        'app/src/main.ts': 'export const ok = true;\n',
        'shared-common/src/gql/User.graphql':
          'query User($id: ID!) { user(id: $id) { id name } }\n',
        'shared-common/src/client.ts':
          "import { cacheKeys } from 'virtual:flamme/runtime';\nexport const k = cacheKeys;\n",
      },
      async (dir) => {
        const config = resolveConfig(
          { schemaPath: './schema.graphql', include: ['../shared-*/src/gql/**/*.graphql'] },
          join(dir, 'app'),
        );
        const scanned = await scanProjectRuntimeCapabilities(config);
        expect(scanned.usesVirtualRuntime).toBe(true);
        expect(scanned.virtualRuntimeFile).toBe('../shared-common/src/client.ts');
      },
    );

    await withTempProject(
      'flamme-flm321-sibling-no-pkg-',
      {
        'app/schema.graphql': BASE_SCHEMA,
        'app/src/main.ts': 'export const ok = true;\n',
        'shared/src/gql/User.graphql': 'query User($id: ID!) { user(id: $id) { id name } }\n',
        'shared/src/client.ts':
          "import { cacheKeys } from 'virtual:flamme/runtime';\nexport const k = cacheKeys;\n",
      },
      async (dir) => {
        const config = resolveConfig(
          { schemaPath: './schema.graphql', include: ['../shared/src/gql/**/*.graphql'] },
          join(dir, 'app'),
        );
        const scanned = await scanProjectRuntimeCapabilities(config);
        expect(scanned.usesVirtualRuntime).toBe(true);
        expect(scanned.virtualRuntimeFile).toBe('../shared/src/client.ts');
      },
    );
  });
});

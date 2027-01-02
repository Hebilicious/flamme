// @vitest-environment node
/**
 * End-to-end Vite 8 capability manifest & bundle-size verification tests for FLM-316.
 *
 * Verifies that:
 * 1. A Vue 3 SPA using `@flamme-graphql/vite` + `virtual:flamme/runtime` + `@flamme-graphql/vue`
 *    (queries, mutations, fragments; no `@loading`/`@defer`/`@paginate`/`@list`/`@required`/SSR)
 *    ships <= 30 kB gz combined eager `@flamme-graphql/runtime` + `@flamme-graphql/vue` with zero
 *    manual configuration, installs via `app.use(flamme.plugin)`, and renders live data.
 * 2. Adding `@loading`, `@defer`, `@paginate`, or `@required` to any document automatically
 *    includes only that capability in the emitted runtime wiring and passes runtime behavior tests
 *    against the built Vite 8 production bundle.
 * 3. Direct `new Client()` / `createFlamme()` without `virtual:flamme/runtime` (and `capabilities:
 *    false`) retains full default capabilities; unconfigured embedded objects preserve sibling
 *    fields; and `@flamme-graphql/local` / `@flamme-graphql/nuxt` dependencies preserve snapshots.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

import { resolveConfig } from '@flamme-graphql/core';
import vue from '@vitejs/plugin-vue';
import { build } from 'vite';
import { describe, expect, it } from 'vitest';
import { renderToString } from 'vue/server-renderer';

import { resolveBuildCapabilityDefines } from '../src/capabilities.js';
import { flamme, type FlammePluginOptions } from '../src/index.js';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const TMP_ROOT = join(REPO_ROOT, '.tmp');
const RUNTIME_ENTRY = join(REPO_ROOT, 'packages/runtime/src/index.ts');
const VUE_ENTRY = join(REPO_ROOT, 'packages/vue/src/index.ts');

const BASE_SCHEMA = `
type UserMeta {
  front: String
  back: String
}

type User {
  id: ID!
  name: String!
  bio: String
  meta: UserMeta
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
}
`;

interface BuiltBundleStats {
  readonly eagerRawBytes: number;
  readonly eagerGzipBytes: number;
  readonly runtimeVueRawBytes: number;
  readonly runtimeVueGzipBytes: number;
  readonly eagerModules: ReadonlyMap<string, number>;
  readonly allModules: ReadonlyMap<string, number>;
  readonly entryFile: string;
}

async function withProdDir<T>(prefix: string, run: (dir: string) => Promise<T>): Promise<T> {
  mkdirSync(TMP_ROOT, { recursive: true });
  const dir = mkdtempSync(join(TMP_ROOT, prefix));
  const previousNodeEnv = process.env['NODE_ENV'];
  process.env['NODE_ENV'] = 'production';
  try {
    return await run(dir);
  } finally {
    if (previousNodeEnv === undefined) {
      delete process.env['NODE_ENV'];
    } else {
      process.env['NODE_ENV'] = previousNodeEnv;
    }
    rmSync(dir, { recursive: true, force: true });
  }
}

async function buildSpaFixture(params: {
  readonly dir: string;
  readonly files: Readonly<Record<string, string>>;
  readonly pluginOptions?: FlammePluginOptions;
  readonly writeOutput?: boolean;
  readonly externalVue?: boolean;
  readonly splitRuntimeVue?: boolean;
}): Promise<BuiltBundleStats> {
  for (const [relPath, content] of Object.entries(params.files)) {
    const absPath = join(params.dir, relPath);
    mkdirSync(dirname(absPath), { recursive: true });
    writeFileSync(absPath, content, 'utf8');
  }
  const external = params.externalVue === false ? [] : ['vue'];
  const useManualChunk = params.splitRuntimeVue === true;
  const result = await build({
    root: params.dir,
    configFile: false,
    logLevel: 'silent',
    mode: 'production',
    plugins: [
      {
        name: 'flamme-workspace-resolve',
        enforce: 'pre',
        resolveId(id) {
          if (id === '@flamme-graphql/runtime') {
            return RUNTIME_ENTRY;
          }
          if (id === '@flamme-graphql/vue') {
            return VUE_ENTRY;
          }
          return null;
        },
      },
      ...flamme({
        config: {
          schemaPath: './schema.graphql',
          include: ['src/**/*.{vue,ts,gql}'],
        },
        ...params.pluginOptions,
      }),
      vue(),
    ],
    build: {
      outDir: 'dist',
      write: params.writeOutput === true,
      minify: true,
      modulePreload: false,
      target: 'esnext',
      rollupOptions: {
        input: join(params.dir, 'src/main.ts'),
        ...(params.writeOutput === true
          ? { preserveEntrySignatures: 'allow-extension' as const }
          : {}),
        external,
        ...(useManualChunk
          ? {
              output: {
                manualChunks(id) {
                  const normalized = id.replaceAll('\\', '/');
                  if (
                    normalized.includes('/packages/runtime/src/') ||
                    normalized.includes('/packages/vue/src/')
                  ) {
                    return 'flamme-runtime-vue';
                  }
                  return undefined;
                },
              },
            }
          : {}),
      },
    },
  });

  const output = Array.isArray(result) ? result[0]! : result;
  if (!('output' in output)) {
    throw new Error('Expected RollupOutput from Vite build');
  }
  const chunks = output.output.filter((item) => item.type === 'chunk');
  const eagerNames = new Set<string>();
  const stack = chunks.filter((chunk) => chunk.isEntry);
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (eagerNames.has(current.fileName)) {
      continue;
    }
    eagerNames.add(current.fileName);
    for (const imp of current.imports) {
      const target = chunks.find((candidate) => candidate.fileName === imp);
      if (target !== undefined) {
        stack.push(target);
      }
    }
  }
  const eagerChunks = chunks.filter((chunk) => eagerNames.has(chunk.fileName));
  const eagerRawBytes = eagerChunks.reduce((sum, chunk) => sum + Buffer.byteLength(chunk.code), 0);
  const eagerGzipBytes = eagerChunks.reduce((sum, chunk) => sum + gzipSync(chunk.code).length, 0);
  const runtimeVueChunks = eagerChunks.filter((chunk) => chunk.name === 'flamme-runtime-vue');
  const runtimeVueRawBytes = runtimeVueChunks.reduce(
    (sum, chunk) => sum + Buffer.byteLength(chunk.code),
    0,
  );
  const runtimeVueGzipBytes = runtimeVueChunks.reduce(
    (sum, chunk) => sum + gzipSync(chunk.code).length,
    0,
  );
  const eagerModules = new Map<string, number>();
  const allModules = new Map<string, number>();
  for (const chunk of chunks) {
    for (const [id, info] of Object.entries(chunk.modules)) {
      const rel = id.replace(`${REPO_ROOT}/`, '').replaceAll('\\', '/');
      allModules.set(rel, (allModules.get(rel) ?? 0) + info.renderedLength);
      if (eagerNames.has(chunk.fileName)) {
        eagerModules.set(rel, (eagerModules.get(rel) ?? 0) + info.renderedLength);
      }
    }
  }
  const entryChunk = chunks.find((chunk) => chunk.isEntry);
  return {
    eagerRawBytes,
    eagerGzipBytes,
    runtimeVueRawBytes,
    runtimeVueGzipBytes,
    eagerModules,
    allModules,
    entryFile: join(params.dir, 'dist', entryChunk?.fileName ?? 'entry.mjs'),
  };
}

function callProbe(mod: unknown, name: string, ...args: unknown[]): Promise<unknown> {
  const fn: unknown = typeof mod === 'object' && mod !== null ? Reflect.get(mod, name) : undefined;
  if (typeof fn !== 'function') {
    throw new Error(`Built bundle did not export ${name}`);
  }
  return Promise.resolve(Reflect.apply(fn, undefined, args));
}

function mockSpaFetch(): Promise<Response> {
  return Promise.resolve(
    new Response(JSON.stringify({ data: { user: { id: '1', name: 'Ada' } } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }),
  );
}

function isRenderableApp(value: unknown): value is Parameters<typeof renderToString>[0] {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'use') === 'function' &&
    typeof Reflect.get(value, 'mount') === 'function'
  );
}

describe('FLM-316: Vite 8 compiler-driven capability pruning and runtime behavior', () => {
  it('ships <= 30 kB gz combined eager @flamme-graphql/runtime + @flamme-graphql/vue for a Vue 3 SPA and installs cleanly', async () => {
    await withProdDir('flamme-flm316-spa-', async (dir) => {
      const stats = await buildSpaFixture({
        dir,
        writeOutput: true,
        splitRuntimeVue: true,
        files: {
          'schema.graphql': BASE_SCHEMA,
          'src/UserCard.gql': 'fragment UserCard on User { id name }\n',
          'src/UserQuery.gql': 'query UserQuery($id: ID!) { user(id: $id) { ...UserCard } }\n',
          'src/RenameUser.gql':
            'mutation RenameUser($id: ID!, $name: String!) { renameUser(id: $id, name: $name) { id name } }\n',
          'src/main.ts': [
            "import { createApp, h } from 'vue';",
            "import { createFetchTransport } from '@flamme-graphql/runtime';",
            "import { createFlamme, useFragment, useMutation, useQuery } from '@flamme-graphql/vue';",
            "import { cacheKeys, cacheMerge, defaultKeys, snapshotScope } from 'virtual:flamme/runtime';",
            "import UserQuery from './UserQuery.gql';",
            "import RenameUser from './RenameUser.gql';",
            "import UserCard from './UserCard.gql';",
            'export async function boot(fetchImpl?: typeof fetch) {',
            '  const flammeApp = createFlamme({',
            "    fetch: createFetchTransport({ url: '/graphql', ...(fetchImpl ? { fetch: fetchImpl } : {}) }),",
            '    keys: cacheKeys,',
            '    mergeTypes: cacheMerge,',
            '    defaultKeys,',
            '    scope: snapshotScope,',
            '  });',
            "  await flammeApp.client.query(UserQuery, { variables: { id: '1' } });",
            '  const app = createApp({',
            '    setup() {',
            "      const q = useQuery(UserQuery, () => ({ id: '1' }), { policy: 'CacheOnly' });",
            '      const m = useMutation(RenameUser);',
            '      const f = useFragment(() => q.data.value?.user, UserCard);',
            "      return () => h('div', [f.data.value?.name ?? 'missing', String(m.fetching.value)]);",
            '    },',
            '  });',
            '  app.use(flammeApp.plugin);',
            '  return { app, flammeApp, RenameUser, UserCard, UserQuery };',
            '}',
          ].join('\n'),
        },
      });

      const runtimeVueGzKb = stats.runtimeVueGzipBytes / 1024;
      expect(runtimeVueGzKb).toBeGreaterThan(0);
      expect(runtimeVueGzKb).toBeLessThanOrEqual(30);

      for (const pruned of [
        'packages/runtime/src/cache/snapshot.ts',
        'packages/runtime/src/cache/read-loading.ts',
        'packages/runtime/src/cache/read-defer.ts',
        'packages/runtime/src/cache/read-required.ts',
        'packages/runtime/src/cache/lists-capability.ts',
        'packages/runtime/src/cache/page-store.ts',
        'packages/runtime/src/cache/optimistic-capability.ts',
        'packages/runtime/src/cache/write-merge.ts',
        'packages/runtime/src/client-subscriptions.ts',
        'packages/runtime/src/client-window-refetch.ts',
      ]) {
        expect(stats.allModules.get(pruned) ?? 0).toBe(0);
      }

      const mod: unknown = await import(pathToFileURL(stats.entryFile).href);
      const booted = await callProbe(mod, 'boot', mockSpaFetch);
      if (typeof booted !== 'object' || booted === null) {
        throw new Error('Expected booted app object');
      }
      const app: unknown = Reflect.get(booted, 'app');
      if (!isRenderableApp(app)) {
        throw new Error('Expected Vue App instance');
      }
      const html = await renderToString(app);
      expect(html).toContain('Ada');
    });
  }, 60_000);

  const SELECTIVE_CAP_MODULES = [
    'packages/runtime/src/cache/read-loading.ts',
    'packages/runtime/src/cache/read-defer.ts',
    'packages/runtime/src/cache/page-store.ts',
    'packages/runtime/src/cache/read-required.ts',
    'packages/runtime/src/cache/snapshot.ts',
  ] as const;

  async function runSelectiveDirectiveProbe(params: {
    readonly prefix: string;
    readonly includedModule: (typeof SELECTIVE_CAP_MODULES)[number];
    readonly files: Readonly<Record<string, string>>;
  }): Promise<unknown> {
    return withProdDir(params.prefix, async (dir) => {
      const stats = await buildSpaFixture({
        dir,
        writeOutput: true,
        files: { 'schema.graphql': BASE_SCHEMA, ...params.files },
      });
      expect(stats.eagerModules.get(params.includedModule) ?? 0).toBeGreaterThan(0);
      for (const modPath of SELECTIVE_CAP_MODULES.filter((m) => m !== params.includedModule)) {
        expect(stats.allModules.get(modPath) ?? 0).toBe(0);
      }
      const mod: unknown = await import(pathToFileURL(stats.entryFile).href);
      return callProbe(mod, 'runProbe');
    });
  }

  it('selectively includes only @loading when a document uses @loading and renders loading frames', async () => {
    const outcome = await runSelectiveDirectiveProbe({
      prefix: 'flamme-flm316-loading-',
      includedModule: 'packages/runtime/src/cache/read-loading.ts',
      files: {
        'src/UserQuery.gql':
          'query UserQuery($id: ID!) @loading { user(id: $id) { id name @loading } }\n',
        'src/main.ts': [
          "import { createClient, isPending } from '@flamme-graphql/runtime';",
          "import { cacheKeys, capabilities, defaultKeys } from 'virtual:flamme/runtime';",
          "import UserQuery from './UserQuery.gql';",
          'export async function runProbe() {',
          "  const client = createClient({ fetch: async () => ({ data: { user: { id: '1', name: 'Ada' } } }), keys: cacheKeys, defaultKeys });",
          "  const frame = client.cache.read({ selection: UserQuery.selection, variables: { id: '1' }, loading: true }).data as { user?: { name?: unknown } } | null;",
          '  return { hasLoadingHook: capabilities.loading !== undefined, hasDeferHook: capabilities.defer !== undefined, isPendingName: isPending(frame?.user?.name) };',
          '}',
        ].join('\n'),
      },
    });
    expect(outcome).toEqual({ hasLoadingHook: true, hasDeferHook: false, isPendingName: true });
  }, 60_000);

  it('selectively includes only @required when a document uses @required and bubbles nulls', async () => {
    const outcome = await runSelectiveDirectiveProbe({
      prefix: 'flamme-flm316-required-',
      includedModule: 'packages/runtime/src/cache/read-required.ts',
      files: {
        'src/UserQuery.gql': 'query UserQuery($id: ID!) { user(id: $id) { id bio @required } }\n',
        'src/main.ts': [
          "import { createClient } from '@flamme-graphql/runtime';",
          "import { cacheKeys, capabilities, defaultKeys } from 'virtual:flamme/runtime';",
          "import UserQuery from './UserQuery.gql';",
          'export async function runProbe() {',
          "  const client = createClient({ fetch: async () => ({ data: { user: { id: '1', bio: null } } }), keys: cacheKeys, defaultKeys });",
          "  const res = await client.query(UserQuery, { variables: { id: '1' } });",
          '  return { hasRequiredHook: capabilities.required !== undefined, hasLoadingHook: capabilities.loading !== undefined, user: res.data?.user ?? null };',
          '}',
        ].join('\n'),
      },
    });
    expect(outcome).toEqual({ hasRequiredHook: true, hasLoadingHook: false, user: null });
  }, 60_000);

  it('selectively includes only @defer when a document uses @defer and handles incremental patches', async () => {
    const outcome = await runSelectiveDirectiveProbe({
      prefix: 'flamme-flm316-defer-',
      includedModule: 'packages/runtime/src/cache/read-defer.ts',
      files: {
        'src/UserBio.gql': 'fragment UserBio on User { bio }\n',
        'src/UserQuery.gql':
          'query UserQuery($id: ID!) { user(id: $id) { id ...UserBio @defer(label: "bio") } }\n',
        'src/main.ts': [
          "import { createClient } from '@flamme-graphql/runtime';",
          "import { cacheKeys, capabilities, defaultKeys } from 'virtual:flamme/runtime';",
          "import UserQuery from './UserQuery.gql';",
          "import UserBio from './UserBio.gql';",
          'export async function runProbe() {',
          '  const client = createClient({',
          '    fetch: async () => ({',
          "      data: { user: { id: '1' } },",
          '      hasNext: true,',
          '      patches: (async function* () {',
          "        yield { label: 'bio', path: ['user'], data: { bio: 'Hello defer' }, hasNext: false };",
          '      })(),',
          '    }),',
          '    keys: cacheKeys,',
          '    defaultKeys,',
          '  });',
          "  const res = await client.query(UserQuery, { variables: { id: '1' } });",
          '  const bio = client.readFragment(UserBio, res.data?.user);',
          '  return { hasDeferHook: capabilities.defer !== undefined && capabilities.clientDefer !== undefined, hasLoadingHook: capabilities.loading !== undefined, bio: bio.data?.bio ?? null };',
          '}',
        ].join('\n'),
      },
    });
    expect(outcome).toEqual({ hasDeferHook: true, hasLoadingHook: false, bio: 'Hello defer' });
  }, 60_000);

  it('selectively includes only @paginate when a document uses @paginate and loads subsequent pages', async () => {
    const outcome = await runSelectiveDirectiveProbe({
      prefix: 'flamme-flm316-paginate-',
      includedModule: 'packages/runtime/src/cache/page-store.ts',
      files: {
        'src/PostsQuery.gql':
          'query PostsQuery { posts(first: 1) @paginate { edges { node { id title } } } }\n',
        'src/main.ts': [
          "import { createClient, cursorHandlers } from '@flamme-graphql/runtime';",
          "import { cacheKeys, capabilities, defaultKeys } from 'virtual:flamme/runtime';",
          "import PostsQuery from './PostsQuery.gql';",
          'export async function runProbe() {',
          '  let call = 0;',
          '  const client = createClient({',
          '    fetch: async () => {',
          '      call += 1;',
          '      return call === 1',
          "        ? { data: { posts: { edges: [{ cursor: 'c1', node: { id: 'p1', title: 'First' } }], pageInfo: { hasNextPage: true, hasPreviousPage: false, startCursor: 'c1', endCursor: 'c1' } } } }",
          "        : { data: { posts: { edges: [{ cursor: 'c2', node: { id: 'p2', title: 'Second' } }], pageInfo: { hasNextPage: false, hasPreviousPage: true, startCursor: 'c2', endCursor: 'c2' } } } };",
          '    },',
          '    keys: cacheKeys,',
          '    defaultKeys,',
          '  });',
          '  await client.query(PostsQuery);',
          '  await cursorHandlers(PostsQuery, client).loadNextPage({});',
          '  const after = client.readQuery(PostsQuery).data;',
          '  return { hasPaginateHook: capabilities.pages !== undefined && capabilities.clientPages !== undefined, hasLoadingHook: capabilities.loading !== undefined, titles: (after?.posts?.edges ?? []).map((edge: { node: { title: string } }) => edge.node.title) };',
          '}',
        ].join('\n'),
      },
    });
    expect(outcome).toEqual({
      hasPaginateHook: true,
      hasLoadingHook: false,
      titles: ['First', 'Second'],
    });
  }, 60_000);

  it('preserves unconfigured embedded sibling fields, direct new Client() defaults without virtual:flamme/runtime, and integration-owned hydration', async () => {
    await withProdDir('flamme-flm316-embedded-', async (dir) => {
      const stats = await buildSpaFixture({
        dir,
        writeOutput: true,
        files: {
          'schema.graphql': BASE_SCHEMA,
          'src/FullMeta.gql':
            'query FullMeta($id: ID!) { user(id: $id) { id meta { front back } } }\n',
          'src/FrontMeta.gql':
            'query FrontMeta($id: ID!) { user(id: $id) { id meta { front } } }\n',
          'src/main.ts': [
            "import { createClient } from '@flamme-graphql/runtime';",
            "import { cacheKeys, defaultKeys } from 'virtual:flamme/runtime';",
            "import FullMeta from './FullMeta.gql';",
            "import FrontMeta from './FrontMeta.gql';",
            'export async function runProbe() {',
            '  let step = 0;',
            '  const client = createClient({',
            '    fetch: async () => {',
            '      step += 1;',
            "      return step === 1 ? { data: { user: { id: '1', meta: { front: 'f', back: 'b' } } } } : { data: { user: { id: '1', meta: { front: 'f' } } } };",
            '    },',
            '    keys: cacheKeys,',
            '    defaultKeys,',
            '  });',
            "  await client.query(FullMeta, { variables: { id: '1' } });",
            "  await client.query(FrontMeta, { variables: { id: '1' }, policy: 'NetworkOnly' });",
            "  return client.readQuery(FullMeta, { id: '1' }).data?.user?.meta ?? null;",
            '}',
          ].join('\n'),
        },
      });
      const mod: unknown = await import(pathToFileURL(stats.entryFile).href);
      expect(await callProbe(mod, 'runProbe')).toEqual({ front: 'f', back: 'b' });
    });

    await withProdDir('flamme-flm316-snapshot-json-', async (dir) => {
      const stats = await buildSpaFixture({
        dir,
        writeOutput: true,
        files: {
          'schema.graphql': BASE_SCHEMA,
          'src/UserQuery.gql': 'query UserQuery($id: ID!) { user(id: $id) { id name } }\n',
          'src/main.ts': [
            "import { createClient } from '@flamme-graphql/runtime';",
            "import { cacheKeys, defaultKeys } from 'virtual:flamme/runtime';",
            "import UserQuery from './UserQuery.gql';",
            'export async function runProbe() {',
            "  const server = createClient({ fetch: async () => ({ data: { user: { id: '1', name: 'Ada' } } }), keys: cacheKeys, defaultKeys });",
            "  await server.query(UserQuery, { variables: { id: '1' } });",
            '  const json = server.cache.serializeJSON();',
            '  const browser = createClient({ fetch: async () => ({ data: {} }), keys: cacheKeys, defaultKeys });',
            '  browser.cache.hydrateJSON(json);',
            "  return { name: browser.readQuery(UserQuery, { id: '1' }).data?.user?.name ?? null };",
            '}',
          ].join('\n'),
        },
      });
      expect(stats.eagerModules.get('packages/runtime/src/cache/snapshot.ts') ?? 0).toBeGreaterThan(
        0,
      );
      const mod: unknown = await import(pathToFileURL(stats.entryFile).href);
      expect(await callProbe(mod, 'runProbe')).toEqual({ name: 'Ada' });
    });

    await withProdDir('flamme-flm316-direct-client-', async (dir) => {
      const stats = await buildSpaFixture({
        dir,
        writeOutput: true,
        files: {
          'schema.graphql': BASE_SCHEMA,
          'src/UserQuery.gql': 'query UserQuery($id: ID!) { user(id: $id) { id name } }\n',
          'src/main.ts': [
            "import { Client, isPending } from '@flamme-graphql/runtime';",
            'export async function runProbe() {',
            "  const client = new Client({ fetch: async () => ({ data: { user: { id: '1', name: 'Direct' } } }) });",
            '  const frame = client.cache.read<{ name: unknown }>({',
            '    selection: {',
            '      fields: {',
            "        name: { type: 'String', keyRaw: 'name', visible: true, modifiers: 'String', loading: { kind: 'value' } },",
            '      },',
            '    },',
            '    loading: true,',
            '  }).data;',
            '  return { loadingWorked: isPending(frame?.name) };',
            '}',
          ].join('\n'),
        },
      });
      expect(
        stats.eagerModules.get('packages/runtime/src/cache/read-loading.ts') ?? 0,
      ).toBeGreaterThan(0);
      const mod: unknown = await import(pathToFileURL(stats.entryFile).href);
      expect(await callProbe(mod, 'runProbe')).toEqual({ loadingWorked: true });
    });

    const emptyManifest = new Map([
      [
        'runtime/index.ts',
        [
          'export const runtimeCapabilities = {',
          '  abstract: false, defer: false, directives: false, embeddedMerge: false,',
          '  fragmentAliases: false, fragments: false, lists: false, loading: false,',
          '  multiClient: false, optimistic: false, paginate: false, refetch: false,',
          '  required: false, scalars: false, subscriptions: false, uploads: false,',
          '} as const;',
        ].join('\n'),
      ],
    ]);

    await withProdDir('flamme-flm316-defines-scan-', async (dir) => {
      mkdirSync(join(dir, 'src'), { recursive: true });
      const config = resolveConfig(
        { schemaPath: './schema.graphql', include: ['src/**/*.ts'] },
        dir,
      );

      writeFileSync(
        join(dir, 'src/main.ts'),
        [
          "import { Client } from '@flamme-graphql/runtime';",
          "import type { RuntimeCapabilities } from 'virtual:flamme/runtime';",
          "type Caps = typeof import('virtual:flamme/runtime').capabilities;",
          "export const fn = (s: string) => [Client, import('$flamme' + s)];",
          'export type { RuntimeCapabilities, Caps };',
        ].join('\n'),
        'utf8',
      );
      expect(
        await resolveBuildCapabilityDefines({
          config,
          emittedFiles: emptyManifest,
          option: undefined,
          existingDefine: undefined,
        }),
      ).toEqual({});

      writeFileSync(
        join(dir, 'src/main.ts'),
        "import { cacheKeys } from 'virtual:flamme/runtime';\nexport const k = cacheKeys;\n",
        'utf8',
      );
      expect(
        await resolveBuildCapabilityDefines({
          config,
          emittedFiles: emptyManifest,
          option: false,
          existingDefine: undefined,
        }),
      ).toEqual({});

      writeFileSync(
        join(dir, 'package.json'),
        JSON.stringify({
          name: 'local-consumer',
          dependencies: { '@flamme-graphql/local': '0.0.0' },
        }),
        'utf8',
      );
      expect(
        (
          await resolveBuildCapabilityDefines({
            config,
            emittedFiles: emptyManifest,
            option: undefined,
            existingDefine: undefined,
          })
        )['FLAMME_CAP_SNAPSHOT'],
      ).toBe('true');

      rmSync(join(dir, 'package.json'));
      writeFileSync(
        join(dir, 'src/main.ts'),
        "import { cacheKeys } from 'virtual:flamme/runtime';\nimport { createLocalFirst } from './local';\nexport const x = [cacheKeys, createLocalFirst];\n",
        'utf8',
      );
      expect(
        (
          await resolveBuildCapabilityDefines({
            config,
            emittedFiles: emptyManifest,
            option: undefined,
            existingDefine: undefined,
          })
        )['FLAMME_CAP_SNAPSHOT'],
      ).toBe('true');
    });
  }, 60_000);

  it('clears stale top-level and environment FLAMME_CAP_* defines when another plugin moves Vite root', async () => {
    await withProdDir('flamme-flm316-root-a-', async (dirA) => {
      await withProdDir('flamme-flm316-root-b-', async (dirB) => {
        mkdirSync(join(dirA, 'src'), { recursive: true });
        writeFileSync(join(dirA, 'schema.graphql'), BASE_SCHEMA, 'utf8');
        writeFileSync(
          join(dirA, 'src/UserQuery.gql'),
          'query UserQuery($id: ID!) { user(id: $id) { id name } }\n',
          'utf8',
        );
        writeFileSync(
          join(dirA, 'src/main.ts'),
          "import { cacheKeys } from 'virtual:flamme/runtime';\nexport const k = cacheKeys;\n",
          'utf8',
        );

        mkdirSync(join(dirB, 'src'), { recursive: true });
        writeFileSync(join(dirB, 'schema.graphql'), BASE_SCHEMA, 'utf8');
        writeFileSync(
          join(dirB, 'src/UserQuery.gql'),
          'query UserQuery($id: ID!) @loading { user(id: $id) { id name @loading } }\n',
          'utf8',
        );
        writeFileSync(
          join(dirB, 'src/main.ts'),
          [
            "import { createClient, isPending } from '@flamme-graphql/runtime';",
            "import { cacheKeys, defaultKeys } from 'virtual:flamme/runtime';",
            "import UserQuery from './UserQuery.gql';",
            'declare const FLAMME_CAP_REQUIRED: boolean | undefined;',
            'export async function runProbe() {',
            '  const client = createClient({',
            "    fetch: async () => ({ data: { user: { id: '1', name: 'Ada' } } }),",
            '    keys: cacheKeys,',
            '    defaultKeys,',
            '  });',
            "  const frame = client.cache.read<{ user?: { name?: unknown } }>({ selection: UserQuery.selection, variables: { id: '1' }, loading: true }).data;",
            "  const preservedRequired = typeof FLAMME_CAP_REQUIRED !== 'undefined' && FLAMME_CAP_REQUIRED === false;",
            '  return { loadingWorked: isPending(frame?.user?.name), preservedRequired };',
            '}',
          ].join('\n'),
          'utf8',
        );

        const result = await build({
          root: dirA,
          configFile: false,
          logLevel: 'silent',
          mode: 'production',
          environments: {
            client: {
              define: {
                __CUSTOM_CLIENT_ENV__: '"yes"',
                FLAMME_CAP_REQUIRED: 'false',
              },
            },
          },
          plugins: [
            {
              name: 'flamme-workspace-resolve',
              enforce: 'pre',
              resolveId(id) {
                if (id === '@flamme-graphql/runtime') {
                  return RUNTIME_ENTRY;
                }
                return null;
              },
            },
            ...flamme({
              config: { schemaPath: './schema.graphql', include: ['src/**/*.{ts,gql}'] },
            }),
            {
              name: 'move-root-to-b',
              config() {
                return { root: dirB };
              },
            },
          ],
          build: {
            outDir: 'dist',
            write: true,
            minify: true,
            modulePreload: false,
            target: 'esnext',
            rollupOptions: {
              input: join(dirB, 'src/main.ts'),
              preserveEntrySignatures: 'allow-extension',
            },
          },
        });
        const output = Array.isArray(result) ? result[0]! : result;
        if (!('output' in output)) {
          throw new Error('Expected RollupOutput from Vite build');
        }
        const entryChunk = output.output.find((item) => item.type === 'chunk' && item.isEntry);
        if (entryChunk === undefined || entryChunk.type !== 'chunk') {
          throw new Error('Expected entry chunk');
        }
        const mod: unknown = await import(
          pathToFileURL(join(dirB, 'dist', entryChunk.fileName)).href
        );
        expect(await callProbe(mod, 'runProbe')).toEqual({
          loadingWorked: true,
          preservedRequired: true,
        });
      });
    });
  }, 30_000);

  it('FLM-319: ships <= 20 kB gz combined eager runtime+vue for a normalized query+mutation SPA and restores polling/optimistic on demand', async () => {
    await withProdDir('flamme-flm319-wave2-spa-', async (dir) => {
      const stats = await buildSpaFixture({
        dir,
        writeOutput: true,
        splitRuntimeVue: true,
        files: {
          'schema.graphql': BASE_SCHEMA,
          'src/UserQuery.gql': 'query UserQuery($id: ID!) { user(id: $id) { id name } }\n',
          'src/RenameUser.gql':
            'mutation RenameUser($id: ID!, $name: String!) { renameUser(id: $id, name: $name) { id name } }\n',
          'src/main.ts': [
            "import { createApp, h } from 'vue';",
            "import { createFetchTransport } from '@flamme-graphql/runtime';",
            "import { createFlamme, useMutation, useQuery } from '@flamme-graphql/vue';",
            "import { cacheKeys, cacheMerge, defaultKeys, snapshotScope } from 'virtual:flamme/runtime';",
            "import UserQuery from './UserQuery.gql';",
            "import RenameUser from './RenameUser.gql';",
            'export async function boot(fetchImpl?: typeof fetch) {',
            '  const flammeApp = createFlamme({',
            "    fetch: createFetchTransport({ url: '/graphql', ...(fetchImpl ? { fetch: fetchImpl } : {}) }),",
            '    keys: cacheKeys,',
            '    mergeTypes: cacheMerge,',
            '    defaultKeys,',
            '    scope: snapshotScope,',
            '  });',
            "  await flammeApp.client.query(UserQuery, { variables: { id: '1' } });",
            "  await flammeApp.client.mutate(RenameUser, { variables: { id: '1', name: 'Grace' } });",
            '  const app = createApp({',
            '    setup() {',
            "      const q = useQuery(UserQuery, () => ({ id: '1' }), { policy: 'CacheOnly' });",
            '      const m = useMutation(RenameUser);',
            "      return () => h('div', [q.data.value?.user?.name ?? 'missing', String(m.fetching.value)]);",
            '    },',
            '  });',
            '  app.use(flammeApp.plugin);',
            '  return { app, dispose: () => flammeApp.dispose() };',
            '}',
          ].join('\n'),
        },
      });

      expect(stats.runtimeVueGzipBytes).toBeGreaterThan(0);
      expect(stats.runtimeVueGzipBytes).toBeLessThanOrEqual(20 * 1024);
      expect(stats.eagerModules.get('packages/runtime/src/fragment-status.ts') ?? 0).toBe(0);
      expect(stats.eagerModules.get('packages/runtime/src/plugins/fragment.ts') ?? 0).toBe(0);
      expect(stats.eagerModules.get('packages/vue/src/refresh.ts') ?? 0).toBe(0);

      const mod: unknown = await import(pathToFileURL(stats.entryFile).href);
      const booted = await callProbe(mod, 'boot', async (_input: unknown, init?: RequestInit) => {
        const body = typeof init?.body === 'string' ? init.body : '';
        if (body.includes('RenameUser')) {
          return new Response(
            JSON.stringify({ data: { renameUser: { id: '1', name: 'Grace' } } }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return mockSpaFetch();
      });
      if (typeof booted !== 'object' || booted === null) {
        throw new Error('Expected boot() to return { app, dispose }');
      }
      const app: unknown = Reflect.get(booted, 'app');
      const dispose: unknown = Reflect.get(booted, 'dispose');
      if (!isRenderableApp(app) || typeof dispose !== 'function') {
        throw new Error('Expected renderable Vue app and dispose()');
      }
      try {
        expect(await renderToString(app)).toContain('Grace');
      } finally {
        Reflect.apply(dispose, undefined, []);
      }
    });

    await withProdDir('flamme-flm319-poll-restore-', async (dir) => {
      const stats = await buildSpaFixture({
        dir,
        writeOutput: true,
        splitRuntimeVue: true,
        files: {
          'schema.graphql': BASE_SCHEMA,
          'src/UserQuery.gql': 'query UserQuery($id: ID!) { user(id: $id) { id name } }\n',
          'src/main.ts': [
            "import { createApp, h } from 'vue';",
            "import { createFetchTransport } from '@flamme-graphql/runtime';",
            "import { createFlamme, useQuery } from '@flamme-graphql/vue';",
            "import { cacheKeys } from 'virtual:flamme/runtime';",
            "import UserQuery from './UserQuery.gql';",
            'export function boot() {',
            "  const f = createFlamme({ fetch: createFetchTransport({ url: '/graphql' }), keys: cacheKeys });",
            "  return createApp({ setup() { const q = useQuery(UserQuery, () => ({ id: '1' }), { pollInterval: 5000 }); return () => h('div', q.data.value?.user?.name); } }).use(f.plugin);",
            '}',
          ].join('\n'),
        },
      });
      expect(stats.eagerModules.get('packages/vue/src/refresh.ts') ?? 0).toBeGreaterThan(0);
    });
  }, 60_000);

  it('FLM-321: enables accurate FLAMME_CAP_* defines across sibling ../ packages and ignores declarations, tests, comments, and unrelated monorepo packages', async () => {
    const emptyManifest = new Map([
      [
        'runtime/index.ts',
        [
          'export const runtimeCapabilities = {',
          '  abstract: false, defer: false, directives: false, embeddedMerge: false,',
          '  fragmentAliases: false, fragments: false, lists: false, loading: false,',
          '  multiClient: false, optimistic: false, paginate: false, refetch: false,',
          '  required: false, scalars: false, subscriptions: false, uploads: false,',
          '} as const;',
        ].join('\n'),
      ],
    ]);

    await withProdDir('flamme-flm321-vite-sibling-', async (dir) => {
      const appDir = join(dir, 'packages/web');
      const commonDir = join(dir, 'packages/common');
      mkdirSync(join(appDir, 'src/__tests__'), { recursive: true });
      mkdirSync(join(commonDir, 'src/gql'), { recursive: true });
      writeFileSync(join(appDir, 'package.json'), JSON.stringify({ name: 'web' }), 'utf8');
      writeFileSync(join(commonDir, 'package.json'), JSON.stringify({ name: 'common' }), 'utf8');
      writeFileSync(join(appDir, 'schema.graphql'), BASE_SCHEMA, 'utf8');
      writeFileSync(
        join(commonDir, 'src/gql/GQLClient.ts'),
        "import { cacheKeys } from 'virtual:flamme/runtime';\n// never serialize or optimistic\nexport function sync(local: { id: string }) { return { local: true, clients: {}, keys: cacheKeys, item: local }; }\n",
        'utf8',
      );
      writeFileSync(
        join(commonDir, 'src/gql/User.d.graphql.ts'),
        'export type User$optimistic = { id: string };\n',
        'utf8',
      );
      writeFileSync(
        join(appDir, 'src/__tests__/snapshot.test.ts'),
        'export const dump = (c: { serialize(): string }) => c.serialize();\n',
        'utf8',
      );

      const config = resolveConfig(
        { schemaPath: './schema.graphql', include: ['../common/src/gql/**/*.graphql'] },
        appDir,
      );
      const defines = await resolveBuildCapabilityDefines({
        config,
        emittedFiles: emptyManifest,
        option: undefined,
        existingDefine: undefined,
      });
      expect(defines['FLAMME_CAP_SNAPSHOT']).toBe('false');
      expect(defines['FLAMME_CAP_OPTIMISTIC_LAYERS']).toBe('false');
      expect(defines['FLAMME_CAP_LOCAL']).toBe('false');
      expect(defines['FLAMME_CAP_MULTI_CLIENT']).toBe('false');
      expect(Object.keys(defines).length).toBeGreaterThan(0);
    });

    await withProdDir('flamme-flm321-vite-monorepo-scope-', async (dir) => {
      mkdirSync(join(dir, 'packages/app/src'), { recursive: true });
      mkdirSync(join(dir, 'packages/server/src'), { recursive: true });
      writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'mono' }), 'utf8');
      writeFileSync(
        join(dir, 'packages/app/package.json'),
        JSON.stringify({ name: 'app' }),
        'utf8',
      );
      writeFileSync(
        join(dir, 'packages/server/package.json'),
        JSON.stringify({ name: 'server' }),
        'utf8',
      );
      writeFileSync(join(dir, 'schema.graphql'), BASE_SCHEMA, 'utf8');
      writeFileSync(
        join(dir, 'packages/app/src/main.ts'),
        "import { cacheKeys } from 'virtual:flamme/runtime';\nexport const k = cacheKeys;\n",
        'utf8',
      );
      writeFileSync(
        join(dir, 'packages/server/src/index.ts'),
        'export const snap = (c: { serialize(): string }) => c.serialize();\n',
        'utf8',
      );

      const config = resolveConfig(
        { schemaPath: './schema.graphql', include: ['packages/app/src/**/*.{gql,ts}'] },
        dir,
      );
      const defines = await resolveBuildCapabilityDefines({
        config,
        emittedFiles: emptyManifest,
        option: undefined,
        existingDefine: undefined,
      });
      expect(defines['FLAMME_CAP_SNAPSHOT']).toBe('false');
      expect(defines['FLAMME_CAP_OPTIMISTIC_LAYERS']).toBe('false');
    });
  });
});

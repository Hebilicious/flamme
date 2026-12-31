import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { build } from 'vite';
import { afterEach, describe, expect, it } from 'vitest';

import {
  createPluginState,
  runBuildStart,
  runConfig,
  runConfigResolved,
  runConfigureServer,
  runHotUpdate,
  runLoad,
  runResolveId,
} from '../src/actions.js';
import { flamme } from '../src/plugin.js';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function writeFiles(root: string, files: Readonly<Record<string, string>>): Promise<void> {
  await Promise.all(
    Object.entries(files).map(async ([rel, text]) => {
      const target = join(root, rel);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, text, 'utf8');
    }),
  );
}

describe('@flamme-graphql/vite virtual in-memory .gql loader', () => {
  it('bundles .gql operations, fragments, @defer helpers, @paginate companions, and virtual:flamme/runtime with zero .flamme/ files on disk', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'flamme-vite-virtual-'));
    tempDirs.push(dir);

    await writeFiles(dir, {
      'package.json': '{"type":"module"}\n',
      'schema.graphql': `
        type Query {
          viewer: User
          posts(first: Int, after: String): PostConnection!
        }
        type User {
          id: ID!
          name: String!
          bio: String
        }
        type PostConnection {
          edges: [PostEdge!]!
          pageInfo: PageInfo!
        }
        type PostEdge {
          cursor: String!
          node: Post!
        }
        type PageInfo {
          hasNextPage: Boolean!
          endCursor: String
        }
        type Post {
          id: ID!
          title: String!
        }
      `,
      'flamme.config.ts': `export default {
        schemaPath: './schema.graphql',
        include: ['src/**/*.gql'],
      };\n`,
      'src/UserCard.gql': `
        fragment UserCard on User {
          id
          name
        }
      `,
      'src/Home.gql': `
        query Home @loading {
          viewer {
            id
            ...UserCard
            ... @defer(label: "bio") {
              bio
            }
          }
          posts(first: 5) @paginate(name: "Posts") {
            edges {
              cursor
              node {
                id
                title
              }
            }
            pageInfo {
              hasNextPage
              endCursor
            }
          }
        }
      `,
      'src/entry.ts': `
        import HomeDefault, { Home, isBioReady, hasBio } from './Home.gql';
        import UserCardDefault, { UserCard } from './UserCard.gql';
        import { cacheKeys } from 'virtual:flamme/runtime';
        import '../schema.graphql';

        export { HomeDefault, Home, isBioReady, hasBio, UserCardDefault, UserCard, cacheKeys };
      `,
    });

    await build({
      root: dir,
      logLevel: 'silent',
      plugins: [flamme({ virtual: true })],
      build: {
        outDir: join(dir, 'dist'),
        lib: {
          entry: join(dir, 'src/entry.ts'),
          formats: ['es'],
          fileName: 'entry',
        },
        rollupOptions: {
          external: ['@flamme-graphql/runtime', '@flamme-graphql/vue', 'vue'],
        },
      },
    });

    expect(existsSync(join(dir, '.flamme'))).toBe(false);

    const bundled: unknown = await import(pathToFileURL(join(dir, 'dist/entry.js')).href);
    const home = Reflect.get(Object(bundled), 'Home');
    const userCard = Reflect.get(Object(bundled), 'UserCard');
    expect(Reflect.get(Object(bundled), 'HomeDefault')).toBe(home);
    expect(Reflect.get(Object(bundled), 'UserCardDefault')).toBe(userCard);
    expect(typeof Reflect.get(Object(bundled), 'isBioReady')).toBe('function');
    expect(typeof Reflect.get(Object(bundled), 'hasBio')).toBe('function');
    expect(Reflect.get(Object(bundled), 'cacheKeys')).toBeDefined();
    expect(Reflect.get(Object(home), 'name')).toBe('Home');
    expect(Reflect.get(Object(home), 'enableLoadingState')).toBe('global');
  }, 30_000);

  it('exports the fragment by default when the compiler adds its refetch query to the file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'flamme-vite-companion-'));
    tempDirs.push(dir);
    await writeFiles(dir, {
      'package.json': '{"type":"module"}\n',
      'schema.graphql':
        'type Query { user(id: ID!): User }\ntype User { id: ID! name: String! posts(first: Int): [String!]! }\n',
      'flamme.config.ts': `export default {
        schemaPath: './schema.graphql',
        include: ['src/**/*.gql'],
        types: { User: { resolveQuery: 'user' } },
      };\n`,
      'src/UserName.gql': 'fragment UserName on User { name }\n',
      'src/UserPosts.gql':
        'fragment UserPosts($first: Int = 3) on User @refetchable(queryName: "MorePosts") { posts(first: $first) }\n',
      'src/Home.gql': 'query Home { user(id: 1) { id ...UserName ...UserPosts } }\n',
      'src/entry.ts': `
        import Home from './Home.gql';
        import UserName from './UserName.gql';
        import * as userNameModule from './UserName.gql';
        import UserPosts from './UserPosts.gql';
        import * as userPostsModule from './UserPosts.gql';
        export { Home, UserName, UserPosts, userNameModule, userPostsModule };
      `,
    });
    await build({
      root: dir,
      logLevel: 'silent',
      plugins: [flamme({ virtual: true })],
      build: {
        outDir: join(dir, 'dist'),
        lib: { entry: join(dir, 'src/entry.ts'), formats: ['es'], fileName: 'entry' },
        rollupOptions: { external: ['@flamme-graphql/runtime', '@flamme-graphql/vue', 'vue'] },
      },
    });
    const bundled: unknown = await import(pathToFileURL(join(dir, 'dist/entry.js')).href);
    const named = (key: string) => {
      const artifact: unknown = Reflect.get(Object(bundled), key);
      return [Reflect.get(Object(artifact), 'kind'), Reflect.get(Object(artifact), 'name')];
    };
    expect(named('Home')).toEqual(['query', 'Home']);
    expect(named('UserName')).toEqual(['fragment', 'UserName']);
    expect(named('UserPosts')).toEqual(['fragment', 'UserPosts']);
    const refetchArtifact: unknown = Reflect.get(
      Object(Reflect.get(Object(bundled), 'UserPosts')),
      'refetchArtifact',
    );
    expect([
      Reflect.get(Object(refetchArtifact), 'kind'),
      Reflect.get(Object(refetchArtifact), 'name'),
    ]).toEqual(['query', 'MorePosts']);
    const userNameExports = Object.keys(Object(Reflect.get(Object(bundled), 'userNameModule')));
    expect(userNameExports.toSorted()).toEqual(['UserName', 'default']);
    const userPostsExports = Object.keys(Object(Reflect.get(Object(bundled), 'userPostsModule')));
    expect(userPostsExports.toSorted()).toEqual(['UserPosts', 'default']);
  });

  it('exports default documents from ../ sibling .graphql files while excluding companion queries', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'flamme-vite-sibling-'));
    tempDirs.push(dir);
    await writeFiles(dir, {
      'shared/UserName.graphql': 'fragment UserName on User { name }\n',
      'shared/GetUser.graphql': 'query GetUser { user(id: "1") { id ...UserName } }\n',
      'app/package.json': '{"type":"module"}\n',
      'app/schema.graphql':
        'type Query { user(id: ID!): User }\ntype User { id: ID! name: String! }\n',
      'app/flamme.config.ts': `export default {
        schemaPath: './schema.graphql',
        include: ['../shared/**/*.graphql'],
        types: { User: { resolveQuery: 'user' } },
      };\n`,
      'app/src/entry.ts': `
        import GetUser from '../../shared/GetUser.graphql';
        import UserName from '../../shared/UserName.graphql';
        import * as userNameModule from '../../shared/UserName.graphql';
        export { GetUser, UserName, userNameModule };
      `,
    });
    const appDir = join(dir, 'app');
    await build({
      root: appDir,
      logLevel: 'silent',
      plugins: [flamme({ virtual: true })],
      build: {
        outDir: join(appDir, 'dist'),
        lib: { entry: join(appDir, 'src/entry.ts'), formats: ['es'], fileName: 'entry' },
        rollupOptions: { external: ['@flamme-graphql/runtime', '@flamme-graphql/vue', 'vue'] },
      },
    });
    const bundled: unknown = await import(pathToFileURL(join(appDir, 'dist/entry.js')).href);
    const named = (key: string) => {
      const artifact: unknown = Reflect.get(Object(bundled), key);
      return [Reflect.get(Object(artifact), 'kind'), Reflect.get(Object(artifact), 'name')];
    };
    expect(named('GetUser')).toEqual(['query', 'GetUser']);
    expect(named('UserName')).toEqual(['fragment', 'UserName']);
    const userNameExports = Object.keys(Object(Reflect.get(Object(bundled), 'userNameModule')));
    expect(userNameExports.toSorted()).toEqual(['UserName', 'default']);
  });

  it('invalidates HMR on @loading metadata edits even when the wire hash stays identical', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'flamme-vite-hmr-loading-'));
    tempDirs.push(dir);

    const queryFile = join(dir, 'src/Ping.gql');
    await writeFiles(dir, {
      'schema.graphql': 'type Query { ping: String! }\n',
      'flamme.config.ts': `export default {
        schemaPath: './schema.graphql',
        include: ['src/**/*.gql'],
      };\n`,
      'src/Ping.gql': 'query Ping { ping }\n',
    });

    const state = createPluginState();
    await runConfig(state, { root: dir });
    await runConfigResolved(state, {
      root: dir,
      command: 'serve',
      isProduction: false,
      plugins: [],
      logger: { warn: () => {}, info: () => {} },
    });

    const invalidated: string[] = [];
    const sent: unknown[] = [];
    const server = {
      watcher: { on: () => {} },
      moduleGraph: {
        invalidateModule: (mod: unknown) => {
          invalidated.push(String(mod));
        },
        getModulesByFile: (file: string) => new Set([`file:${file}`]),
        getModuleById: (id: string) => `id:${id}`,
      },
      ws: {
        send: (payload: unknown) => {
          sent.push(payload);
        },
      },
    };
    const ctx = {
      warn: () => {},
      error: (msg: string): never => {
        throw new Error(msg);
      },
      addWatchFile: () => {},
    };

    await runConfigureServer(state, server, ctx);
    expect(existsSync(join(dir, '.flamme'))).toBe(false);

    const beforeHash = state.hashes.get(':Ping');
    const beforeContentHash = state.contentHashes.get(':Ping');
    expect(beforeHash).toBeDefined();
    expect(beforeContentHash).toBeDefined();

    await writeFile(queryFile, 'query Ping @loading { ping }\n', 'utf8');
    await runHotUpdate(state, {
      type: 'update',
      file: queryFile,
      timestamp: Date.now(),
      read: () => 'query Ping @loading { ping }\n',
    });
    await state.runner?.flush();

    expect(state.hashes.get(':Ping')).toBe(beforeHash);
    expect(state.contentHashes.get(':Ping')).not.toBe(beforeContentHash);
    expect(invalidated.some((entry) => entry.includes(queryFile))).toBe(true);
    expect(invalidated.some((entry) => entry.includes('id:\0flamme:mem:artifacts/Ping.ts'))).toBe(
      true,
    );
    expect(sent.length).toBeGreaterThan(0);

    const loaded = await runLoad(state, ctx, queryFile);
    expect(loaded).toContain("export { default as Ping } from '\0flamme:mem:artifacts/Ping.ts';");
    expect(loaded).toContain("export { default } from '\0flamme:mem:artifacts/Ping.ts';");

    const resolvedRuntime = runResolveId(state, 'virtual:flamme/runtime');
    expect(resolvedRuntime).toBe('\0flamme:runtime.ts');
    const runtimeCode = await runLoad(state, ctx, resolvedRuntime ?? '');
    expect(runtimeCode).toContain('cacheKeys');

    const resolvedRoutes = runResolveId(state, 'virtual:flamme/routes');
    expect(resolvedRoutes).toBe('\0flamme:routes.ts');
    expect(await runLoad(state, ctx, resolvedRoutes ?? '')).toContain('routes');

    const resolvedAutoRoutes = runResolveId(state, '$flamme/auto-routes');
    expect(await runLoad(state, ctx, resolvedAutoRoutes ?? '')).toBeTruthy();

    const resolvedManifest = runResolveId(state, 'virtual:flamme/manifest');
    expect(await runLoad(state, ctx, resolvedManifest ?? '')).toContain('export default');

    await rm(queryFile, { force: true });
    await runHotUpdate(state, {
      type: 'delete',
      file: queryFile,
      timestamp: Date.now(),
      read: () => '',
    });
    await state.runner?.flush();
    expect(state.emittedFiles.has('artifacts/Ping.ts')).toBe(false);
    expect(state.documentFiles.has(queryFile)).toBe(false);
  });

  it('isolates same-named documents across multiple clients in virtual mode', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'flamme-vite-multi-virtual-'));
    tempDirs.push(dir);

    await writeFiles(dir, {
      'package.json': '{"type":"module"}\n',
      'shop.graphql': 'type Query { sku: String! }\n',
      'cms.graphql': 'type Query { headline: String! }\n',
      'flamme.config.ts': `export default {
        clients: {
          shop: { schemaPath: './shop.graphql', include: ['src/shop/**/*.gql'] },
          cms: { schemaPath: './cms.graphql', include: ['src/cms/**/*.gql'] },
        },
      };\n`,
      'src/shop/Info.gql': 'query Info { sku }\n',
      'src/cms/Info.gql': 'query Info { headline }\n',
      'src/entry.ts': `
        import ShopInfo from './shop/Info.gql';
        import CmsInfo from './cms/Info.gql';
        export { ShopInfo, CmsInfo };
      `,
    });

    await build({
      root: dir,
      logLevel: 'silent',
      plugins: [flamme({ virtual: true })],
      build: {
        outDir: join(dir, 'dist'),
        lib: {
          entry: join(dir, 'src/entry.ts'),
          formats: ['es'],
          fileName: 'entry',
        },
        rollupOptions: {
          external: ['@flamme-graphql/runtime', 'vue'],
        },
      },
    });

    expect(existsSync(join(dir, '.flamme'))).toBe(false);
    const mod: unknown = await import(pathToFileURL(join(dir, 'dist/entry.js')).href);
    const shopInfo = Reflect.get(Object(mod), 'ShopInfo');
    const cmsInfo = Reflect.get(Object(mod), 'CmsInfo');
    expect(String(Reflect.get(Object(shopInfo), 'raw'))).toContain('sku');
    expect(String(Reflect.get(Object(cmsInfo), 'raw'))).toContain('headline');
  }, 30_000);

  it('rejects cross-component fragment imports with FLM1076 in resolveId', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'flamme-vite-ownership-'));
    tempDirs.push(dir);

    await writeFiles(dir, {
      'package.json': '{"type":"module"}\n',
      'schema.graphql': 'type Query { item: Item }\ntype Item { id: ID! name: String! }\n',
      'flamme.config.ts': "export default { schemaPath: './schema.graphql' };\n",
      'src/pages/+page.gql': 'query Home { item { id ...ItemCard } }\n',
      'src/components/ItemCard/ItemCard.vue': '<template><div /></template>\n',
      'src/components/ItemCard/ItemCard.gql': 'fragment ItemCard on Item { name }\n',
      'src/components/Other.vue': '<template><div /></template>\n',
    });

    const state = createPluginState();
    const ctx = {
      warn: () => undefined,
      error: (message: string): never => {
        throw new Error(message);
      },
      addWatchFile: () => undefined,
    };

    await runConfig(state, { root: dir });
    await runConfigResolved(state, {
      root: dir,
      command: 'build',
      isProduction: true,
      plugins: [],
      logger: { info: () => undefined, warn: () => undefined },
    });
    await runBuildStart(state, ctx);

    const ownerVue = join(dir, 'src/components/ItemCard/ItemCard.vue');
    const otherVue = join(dir, 'src/components/Other.vue');
    expect(() => runResolveId(state, './ItemCard.gql', ownerVue)).not.toThrow();
    expect(() => runResolveId(state, './ItemCard/ItemCard.gql', otherVue)).toThrow(/FLM1076/u);
  });

  it('keeps Node fragment *_Refetch_Query companions strictly lazy with zero INEFFECTIVE_DYNAMIC_IMPORT warnings', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'flamme-vite-lazy-refetch-'));
    tempDirs.push(dir);

    await writeFiles(dir, {
      'package.json': '{"type":"module"}\n',
      'schema.graphql': `
        interface Node {
          id: ID!
        }
        type Query {
          node(id: ID!): Node
          viewer: User
        }
        type User implements Node {
          id: ID!
          name: String!
          bio: String
        }
      `,
      'flamme.config.ts': `export default {
        schemaPath: './schema.graphql',
        include: ['src/**/*.gql'],
      };\n`,
      'src/UserCard.gql': 'fragment UserCard on User { id name }\n',
      'src/UserBio.gql': 'fragment UserBio on User { id bio }\n',
      'src/Home.gql': 'query Home { viewer { id ...UserCard ...UserBio } }\n',
      'src/entry.ts': `
        import Home from './Home.gql';
        import UserCard from './UserCard.gql';
        import { UserBio } from '$flamme';
        globalThis.__flammeLazyCheck = [Home, UserCard, UserBio];
      `,
    });

    const warnings: { readonly code?: string; readonly message: string }[] = [];
    const output = await build({
      root: dir,
      logLevel: 'silent',
      plugins: [flamme({ virtual: true })],
      build: {
        outDir: join(dir, 'dist'),
        minify: false,
        rollupOptions: {
          input: join(dir, 'src/entry.ts'),
          external: ['@flamme-graphql/runtime', '@flamme-graphql/vue', 'vue'],
          onwarn(warning) {
            warnings.push({
              ...(warning.code === undefined ? {} : { code: warning.code }),
              message: warning.message,
            });
          },
        },
      },
    });

    const ineffective = warnings.filter(
      (warning) =>
        warning.code === 'INEFFECTIVE_DYNAMIC_IMPORT' ||
        warning.message.includes('INEFFECTIVE_DYNAMIC_IMPORT') ||
        warning.message.includes('dynamically imported'),
    );
    expect(ineffective).toEqual([]);

    const bundles = Array.isArray(output) ? output : [output];
    const chunks = bundles.flatMap((bundle) =>
      'output' in bundle ? bundle.output.filter((item) => item.type === 'chunk') : [],
    );
    const entryChunk = chunks.find((chunk) => chunk.isEntry);
    expect(entryChunk).toBeDefined();
    if (entryChunk === undefined) {
      throw new Error('expected an entry chunk');
    }

    const byFile = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
    const staticClosure = new Set<string>([entryChunk.fileName]);
    const queue = [entryChunk.fileName];
    for (let i = 0; i < queue.length; i++) {
      const current = byFile.get(queue[i] ?? '');
      if (current === undefined) {
        continue;
      }
      for (const dep of current.imports) {
        if (!staticClosure.has(dep)) {
          staticClosure.add(dep);
          queue.push(dep);
        }
      }
    }

    const dynamicTargets = new Set<string>();
    for (const file of staticClosure) {
      const current = byFile.get(file);
      if (current === undefined) {
        continue;
      }
      for (const dep of current.dynamicImports) {
        dynamicTargets.add(dep);
      }
    }

    const staticChunks = [...staticClosure]
      .map((file) => byFile.get(file))
      .filter((chunk) => chunk !== undefined);
    expect(staticChunks.some((chunk) => chunk.code.includes('query UserCard_Refetch_Query'))).toBe(
      false,
    );
    expect(staticChunks.some((chunk) => chunk.code.includes('query UserBio_Refetch_Query'))).toBe(
      false,
    );

    const cardCompanion = chunks.find((chunk) =>
      chunk.code.includes('query UserCard_Refetch_Query'),
    );
    const bioCompanion = chunks.find((chunk) => chunk.code.includes('query UserBio_Refetch_Query'));
    expect(cardCompanion).toBeDefined();
    expect(bioCompanion).toBeDefined();
    expect(staticClosure.has(cardCompanion?.fileName ?? '')).toBe(false);
    expect(staticClosure.has(bioCompanion?.fileName ?? '')).toBe(false);
    expect(dynamicTargets.has(cardCompanion?.fileName ?? '')).toBe(true);
    expect(dynamicTargets.has(bioCompanion?.fileName ?? '')).toBe(true);
  }, 30_000);
});

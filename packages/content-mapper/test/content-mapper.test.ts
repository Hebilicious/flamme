import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { afterEach, describe, expect, it } from 'vitest';

import { createContentMapper } from '../src/mapper.js';
import { FrameDecoder, encodeFrame } from '../src/protocol.js';

const execFileAsync = promisify(execFile);
const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const TSC = join(REPO_ROOT, 'node_modules/.bin/tsc');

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

async function linkWorkspaceDeps(root: string): Promise<void> {
  await mkdir(join(root, 'node_modules/@flamme-graphql'), { recursive: true });
  await symlink(
    join(REPO_ROOT, 'packages/content-mapper'),
    join(root, 'node_modules/@flamme-graphql/content-mapper'),
  );
  await symlink(
    join(REPO_ROOT, 'packages/runtime'),
    join(root, 'node_modules/@flamme-graphql/runtime'),
  );
  await symlink(join(REPO_ROOT, 'packages/vue'), join(root, 'node_modules/@flamme-graphql/vue'));
  await symlink(join(REPO_ROOT, 'packages/core'), join(root, 'node_modules/@flamme-graphql/core'));
  await symlink(join(REPO_ROOT, 'node_modules/vue'), join(root, 'node_modules/vue'));
  await symlink(join(REPO_ROOT, 'node_modules/@vue'), join(root, 'node_modules/@vue'));
  await symlink(join(REPO_ROOT, 'node_modules/typescript'), join(root, 'node_modules/typescript'));
}

async function runTsc(
  tsconfigPath: string,
): Promise<{ readonly code: number; readonly output: string }> {
  try {
    const res = await execFileAsync(TSC, ['--runExternalCode', '--noEmit', '-p', tsconfigPath], {
      cwd: dirname(tsconfigPath),
      maxBuffer: 16 * 1024 * 1024,
    });
    return { code: 0, output: `${res.stdout}${res.stderr}` };
  } catch (error) {
    const code = typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : 1;
    const stdout = typeof error === 'object' && error !== null ? Reflect.get(error, 'stdout') : '';
    const stderr = typeof error === 'object' && error !== null ? Reflect.get(error, 'stderr') : '';
    return {
      code: typeof code === 'number' ? code : 1,
      output: `${typeof stdout === 'string' ? stdout : ''}${typeof stderr === 'string' ? stderr : ''}`,
    };
  }
}

describe('protocol framing', () => {
  it('encodes and decodes split Content-Length frames cleanly', () => {
    const decoder = new FrameDecoder();
    const frameA = encodeFrame({ jsonrpc: '2.0', id: 1, result: { ok: true } });
    const frameB = encodeFrame({ jsonrpc: '2.0', id: 2, result: null });
    const combined = Buffer.concat([frameA, frameB]);

    const part1 = decoder.push(combined.subarray(0, 10));
    expect(part1).toEqual([]);
    const part2 = decoder.push(combined.subarray(10));
    expect(part2).toHaveLength(2);
    expect(JSON.parse(part2[0] ?? '')).toEqual({ jsonrpc: '2.0', id: 1, result: { ok: true } });
    expect(JSON.parse(part2[1] ?? '')).toEqual({ jsonrpc: '2.0', id: 2, result: null });
  });

  it('skips malformed headers without a Content-Length field', () => {
    const decoder = new FrameDecoder();
    const bad = Buffer.from('X-Custom: 1\r\n\r\n', 'ascii');
    const good = encodeFrame({ jsonrpc: '2.0', id: 3, result: 'ok' });
    const out = decoder.push(Buffer.concat([bad, good]));
    expect(out).toHaveLength(1);
    expect(JSON.parse(out[0] ?? '')).toEqual({ jsonrpc: '2.0', id: 3, result: 'ok' });
  });
});

describe('createContentMapper unit behavior', () => {
  it('negotiates utf-16, opens/transforms/closes a project, and handles unknown methods', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'flamme-cm-unit-'));
    tempDirs.push(dir);
    const sdl = 'type Query { ping: String! }\n';
    await writeFiles(dir, {
      'schema.graphql': sdl,
      'flamme.config.json': JSON.stringify({
        schemaPath: './schema.graphql',
        include: ['src/**/*.gql'],
      }),
    });

    const mapper = createContentMapper({
      loadProjectConfig: async () => ({
        projectDir: dir,
        watchedFiles: [join(dir, 'schema.graphql')],
        optionDiagnostics: [],
        clients: [
          {
            name: 'default',
            schemaSdl: sdl,
            schemaPath: join(dir, 'schema.graphql'),
            config: {
              projectDir: dir,
              runtimeDir: join(dir, '.flamme'),
              include: ['src/**/*.gql'],
              exclude: [],
              scalars: {},
              types: {},
              defaultKeys: ['id'],
              defaultCachePolicy: 'CacheOrNetwork',
              defaultPaginateMode: 'Infinite',
              defaultListPosition: 'last',
              defaultListTarget: 'all',
              defaultFragmentMasking: 'enable',
              inlineLeafFragments: false,
              defer: 'server',
              logLevel: 'normal',
              routing: {},
            },
          },
        ],
      }),
    });

    const init = await mapper.handleRequest({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { positionEncodings: ['utf-8', 'utf-16'] },
    });
    expect(init?.result).toEqual({ positionEncoding: 'utf-16', diagnosticSource: 'FLM' });

    const opened = await mapper.handleRequest({
      jsonrpc: '2.0',
      id: 2,
      method: 'openProject',
      params: {
        configFileName: join(dir, 'tsconfig.json'),
        projectHandle: 'p1',
        compilerOptions: {},
      },
    });
    expect(opened?.error).toBeUndefined();

    const transformed = await mapper.handleRequest({
      jsonrpc: '2.0',
      id: 3,
      method: 'transform',
      params: {
        projectHandle: 'p1',
        fileName: join(dir, 'src/Ping.gql'),
        content: 'query Ping { ping }\n',
      },
    });
    const result = transformed?.result;
    if (typeof result !== 'object' || result === null || !('text' in result)) {
      throw new Error('expected TransformResult');
    }
    const text = String(result.text);
    expect(text).toContain('export type Ping$result =');
    expect(text).toContain('readonly ping: string;');
    expect(text).toContain('export default Ping;');

    const unknown = await mapper.handleRequest({
      jsonrpc: '2.0',
      id: 4,
      method: 'doesNotExist',
      params: {},
    });
    expect(unknown?.error?.code).toBe(-32601);

    const closed = await mapper.handleRequest({
      jsonrpc: '2.0',
      id: 5,
      method: 'closeProject',
      params: { projectHandle: 'p1' },
    });
    expect(closed?.result).toBeNull();
    mapper.dispose();
  });

  it('reports config load errors via optionDiagnostics without crashing', async () => {
    const mapper = createContentMapper({
      loadProjectConfig: async () => {
        throw new Error('broken config');
      },
    });
    const res = await mapper.openProject({
      configFileName: '/tmp/fake/tsconfig.json',
      projectHandle: 'bad',
      compilerOptions: {},
    });
    expect(res.optionDiagnostics?.[0]?.messageText).toContain('broken config');
    expect(
      mapper.transform({ projectHandle: 'bad', fileName: '/tmp/fake/a.gql', content: '' }).text,
    ).toBe('export {};\n');
    mapper.dispose();
  });

  it('reloads an explicit JSON config and watches its schema relative to the config', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'flamme-cm-json-'));
    tempDirs.push(dir);
    const config = join(dir, 'flamme.config.json');
    const schema = join(dir, 'schema.graphql');
    await writeFiles(dir, {
      'flamme.config.json': JSON.stringify({ schemaPath: './schema.graphql' }),
      'schema.graphql': 'type Query { ping: String! }',
    });
    const mapper = createContentMapper();
    const project = {
      configFileName: join(dir, 'src/tsconfig.json'),
      projectHandle: 'json',
      compilerOptions: {},
      options: { config: '../flamme.config.json' },
    };
    try {
      const first = await mapper.openProject(project);
      expect(first.optionDiagnostics).toBeUndefined();
      expect(first.watchedFiles).toEqual([config, schema]);
      await writeFile(
        config,
        JSON.stringify({
          clients: {
            local: { schema: 'type Query { pong: Int }', include: ['src/local/**'] },
            remote: { url: 'https://example.org/graphql', include: ['src/remote/**'] },
          },
        }),
      );
      const second = await mapper.openProject(project);
      expect(second.configIdentity).not.toBe(first.configIdentity);
      expect(second.watchedFiles).toEqual([config]);
      expect(second.optionDiagnostics?.[0]?.messageText).toContain('does not fetch remote schema');
    } finally {
      mapper.dispose();
    }
  });

  it('supports schema-only projects and reports a missing local schema', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'flamme-cm-schema-'));
    tempDirs.push(dir);
    const mapper = createContentMapper();
    const project = {
      configFileName: join(dir, 'tsconfig.json'),
      projectHandle: 'schema',
      compilerOptions: {},
    };
    try {
      const missing = await mapper.openProject(project);
      expect(missing.optionDiagnostics?.[0]?.code).toBe(2002);
      await writeFiles(dir, { 'local.graphql': 'type Query { ping: String! }' });
      const local = await mapper.openProject({
        ...project,
        options: { schema: 'local.graphql', include: ['src/**/*.gql'] },
      });
      expect(local.optionDiagnostics).toBeUndefined();
      expect(local.watchedFiles).toEqual([join(dir, 'local.graphql')]);
    } finally {
      mapper.dispose();
    }
  });

  it('covers worker config loading, re-opening handles, rootDir options, error handling, and dispose', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'flamme-cm-worker-'));
    tempDirs.push(dir);
    await writeFiles(dir, {
      'schema.graphql': 'type Query { ping: String! }\n',
      'flamme.config.ts': `export default { schemaPath: './schema.graphql', include: ['src/**/*.gql'] };\n`,
    });

    const mapper = createContentMapper();
    expect(mapper.initialize({ positionEncodings: ['utf-8'] })).toEqual({
      positionEncoding: 'utf-8',
      diagnosticSource: 'FLM',
    });
    expect(mapper.initialize({ positionEncodings: [] })).toEqual({
      positionEncoding: 'utf-16',
      diagnosticSource: 'FLM',
    });

    const opened1 = await mapper.openProject({
      configFileName: join(dir, 'tsconfig.json'),
      projectHandle: 'w1',
      compilerOptions: { rootDir: './src' },
      options: {
        config: './flamme.config.ts',
        schema: './schema.graphql',
        include: ['src/**/*.gql', 123],
      },
    });
    expect(opened1.optionDiagnostics).toBeUndefined();
    expect(opened1.watchedFiles?.some((f) => f.endsWith('schema.graphql'))).toBe(true);

    const opened2 = await mapper.openProject({
      configFileName: join(dir, 'tsconfig.json'),
      projectHandle: 'w1',
      compilerOptions: { rootDir: dir },
      options: 'not-an-object',
    });
    expect(opened2.configIdentity).toBe(opened1.configIdentity);

    const stringThrowMapper = createContentMapper({
      loadProjectConfig: async () => {
        throw 'string-failure';
      },
    });
    const strRes = await stringThrowMapper.openProject({
      configFileName: '',
      projectHandle: 'str-err',
      compilerOptions: {},
    });
    expect(strRes.optionDiagnostics?.[0]?.messageText).toContain('string-failure');
    expect(strRes.watchedFiles).toEqual([]);
    stringThrowMapper.dispose();

    const badSchemaMapper = createContentMapper({
      loadProjectConfig: async () => ({
        projectDir: dir,
        watchedFiles: [],
        optionDiagnostics: [],
        clients: [
          {
            name: 'default',
            schemaSdl: 'type Query { broken',
            schemaPath: null,
            config: { include: ['src/**/*.gql'], exclude: [] },
          },
        ],
      }),
    });
    const badSchemaRes = await badSchemaMapper.openProject({
      configFileName: '',
      projectHandle: 'bad-sdl',
      compilerOptions: {},
    });
    expect(badSchemaRes.optionDiagnostics?.[0]?.code).toBe(2002);
    badSchemaMapper.dispose();

    const noNativeMapper = createContentMapper({
      loadNative: () => {
        throw new Error('missing native binary');
      },
    });
    const errResp = await noNativeMapper.handleRequest({
      jsonrpc: '2.0',
      id: 99,
      method: 'openProject',
      params: {
        configFileName: join(dir, 'tsconfig.json'),
        projectHandle: 'x',
        compilerOptions: {},
      },
    });
    expect(errResp?.error?.code).toBe(-32603);
    expect(await noNativeMapper.handleRequest({ jsonrpc: '2.0', id: 100 })).toBeNull();
    noNativeMapper.dispose();

    const incompleteNative = createContentMapper({
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- minimal mock testing missing entry points
      loadNative: () => ({ version: () => '0.0.0' }) as never,
    });
    const missingEntryResp = await incompleteNative.handleRequest({
      jsonrpc: '2.0',
      id: 101,
      method: 'openProject',
      params: {
        configFileName: join(dir, 'tsconfig.json'),
        projectHandle: 'y',
        compilerOptions: {},
      },
    });
    expect(missingEntryResp?.error?.message).toContain('content-mapper entry points');
    incompleteNative.dispose();

    const badConfigDir = await mkdtemp(join(tmpdir(), 'flamme-cm-badcfg-'));
    tempDirs.push(badConfigDir);
    await writeFiles(badConfigDir, {
      'flamme.config.ts': 'export default 42;\n',
    });
    const badCfgRes = await mapper.openProject({
      configFileName: join(badConfigDir, 'tsconfig.json'),
      projectHandle: 'badcfg',
      compilerOptions: {},
    });
    expect(badCfgRes.optionDiagnostics?.[0]?.code).toBe(2001);

    mapper.dispose();
  });

  it('handles partial multi-chunk Content-Length frames cleanly', () => {
    const decoder = new FrameDecoder();
    const frame = encodeFrame({ jsonrpc: '2.0', id: 7, result: { long: 'x'.repeat(200) } });
    const headerEnd = frame.indexOf('\r\n\r\n') + 4;
    expect(decoder.push(frame.subarray(0, headerEnd + 5))).toEqual([]);
    const out = decoder.push(frame.subarray(headerEnd + 5));
    expect(out).toHaveLength(1);
    expect(JSON.parse(out[0] ?? '')).toMatchObject({ id: 7 });
  });
});

describe('TypeScript 7.1 real `tsc --runExternalCode` integration', () => {
  it('matches compiled runtime artifacts across @loading, @required, @include/@skip, @as, @list, @paginate, @defer/@stream, and custom scalars', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'flamme-cm-parity-'));
    tempDirs.push(dir);
    await linkWorkspaceDeps(dir);

    await writeFiles(dir, {
      'schema.graphql': `
        scalar DateTime
        enum Status { ACTIVE ARCHIVED }
        type Query {
          viewer: User
          feed(first: Int, after: String): PostConnection!
        }
        type Mutation {
          addPost(title: String!): Post!
        }
        type User {
          id: ID!
          name: String!
          createdAt: DateTime!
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
          status: Status!
        }
      `,
      'src/scalars.ts': 'export type IsoDate = string & { readonly __iso?: true };\n',
      'flamme.config.ts': `export default {
        schemaPath: './schema.graphql',
        include: ['src/**/*.gql'],
        scalars: {
          DateTime: { type: 'IsoDate', module: './src/scalars.ts' },
        },
      };\n`,
      'tsconfig.json': JSON.stringify(
        {
          compilerOptions: {
            target: 'ES2023',
            lib: ['ES2023', 'DOM'],
            module: 'ESNext',
            moduleResolution: 'bundler',
            strict: true,
            noEmit: true,
            skipLibCheck: true,
          },
          contentMappers: [
            { package: '@flamme-graphql/content-mapper', extensions: ['.gql', '.graphql'] },
          ],
          include: ['schema.graphql', 'src/**/*.ts', 'src/**/*.gql'],
        },
        null,
        2,
      ),
      'src/UserCard.gql': `
        fragment UserCard on User {
          id
          name
          createdAt
        }
      `,
      'src/Home.gql': `
        query Home($withBio: Boolean = false) @loading {
          viewer {
            id
            bio @include(if: $withBio) @required(action: NONE)
            ...UserCard @as(name: "card")
            ... @defer(label: "extra") {
              name
            }
          }
          feed(first: 10) @paginate(name: "Feed") @list(name: "FeedPosts") {
            edges {
              cursor
              node {
                id
                title
                status
              }
            }
            pageInfo {
              hasNextPage
              endCursor
            }
          }
        }
      `,
      'src/AddPost.gql': `
        mutation AddPost($title: String!) {
          addPost(title: $title) {
            id
            title
            ...FeedPosts_insert
          }
        }
      `,
      'src/check.ts': `
        import { isLoaded } from '@flamme-graphql/runtime';
        import type { IsoDate } from './scalars.js';
        import type { Home$input, Home$result, isExtraReady, hasExtra } from './Home.gql';
        import type { UserCard$data } from './UserCard.gql';
        import type { AddPost$optimistic } from './AddPost.gql';

        const vars: Home$input = { withBio: true, first: 20, after: null };
        declare const res: Home$result;
        declare const card: UserCard$data;
        const created: IsoDate = card.createdAt;
        const opt: AddPost$optimistic = { addPost: { id: '1', title: 'Hi' } };
        if (isLoaded(res) && res.viewer !== null) {
          const id: string = res.viewer.id;
          const status = res.feed.edges[0]?.node.status;
          void [id, status, res.viewer.card];
        }
        export type Checks = [typeof isExtraReady, typeof hasExtra];
        export { vars, created, opt };
      `,
    });

    const check = await runTsc(join(dir, 'tsconfig.json'));
    expect(check.output).toBe('');
    expect(check.code).toBe(0);
  }, 30_000);
  it('typechecks .gql + .vue with ambient cross-file fragments, fragmentProp, masking, and schema enums without .flamme/', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'flamme-cm-e2e-'));
    tempDirs.push(dir);
    await linkWorkspaceDeps(dir);

    await writeFiles(dir, {
      'schema.graphql': `
        enum ElementType { FIRE WATER GRASS }
        input SpeciesFilter { element: ElementType }
        type Query {
          species(id: Int! = 1, filter: SpeciesFilter): Species
        }
        type Mutation {
          renameSpecies(id: Int!, name: String!): Species
        }
        type Species {
          id: ID!
          name: String!
          element: ElementType!
          flavor: String
        }
      `,
      'flamme.config.ts': `export default {
        schemaPath: './schema.graphql',
        include: ['src/**/*.{gql,graphql}'],
      };\n`,
      'tsconfig.json': JSON.stringify(
        {
          compilerOptions: {
            target: 'ES2023',
            lib: ['ES2023', 'DOM'],
            module: 'ESNext',
            moduleResolution: 'bundler',
            strict: true,
            exactOptionalPropertyTypes: true,
            noEmit: true,
            skipLibCheck: true,
          },
          contentMappers: [
            { package: '@vue/content-mapper', extensions: ['.vue'] },
            { package: '@flamme-graphql/content-mapper', extensions: ['.gql', '.graphql'] },
          ],
          include: ['schema.graphql', 'src/**/*.ts', 'src/**/*.vue', 'src/**/*.gql'],
        },
        null,
        2,
      ),
      'src/SpriteInfo.gql': `
        fragment SpriteInfo on Species {
          id
          name
        }
      `,
      'src/Info.gql': `
        query Info($id: Int! = 1, $filter: SpeciesFilter) @loading {
          species(id: $id, filter: $filter) {
            id
            element
            ...SpriteInfo
          }
        }
      `,
      'src/Rename.gql': `
        mutation Rename($id: Int!, $name: String!) {
          renameSpecies(id: $id, name: $name) {
            id
            name
          }
        }
      `,
      'src/SpriteCard.vue': `
        <script setup lang="ts">
        import { fragmentProp, useFragment } from '@flamme-graphql/vue';
        import SpriteInfo from './SpriteInfo.gql';

        const props = defineProps({
          species: fragmentProp(SpriteInfo, { nullable: true }),
        });
        const { data } = useFragment(() => props.species, SpriteInfo);
        </script>
        <template>
          <p v-if="data">{{ data.name }}</p>
        </template>
      `,
      'src/consumer.ts': `
        import { isLoaded } from '@flamme-graphql/runtime';
        import type { ElementType } from '../schema.graphql';
        import Info, { type Info$input, type Info$result, type Info$unmasked } from './Info.gql';
        import Rename, { type Rename$optimistic } from './Rename.gql';
        import SpriteInfo, { type SpriteInfo$key } from './SpriteInfo.gql';

        const vars: Info$input = { id: 1, filter: { element: 'FIRE' } };
        const el: ElementType = 'WATER';
        const opt: Rename$optimistic = { renameSpecies: { id: '1', name: 'Charizard' } };
        declare const result: Info$result;
        declare const unmasked: Info$unmasked;

        if (isLoaded(result) && result.species !== null) {
          const id: string = result.species.id;
          const key: SpriteInfo$key = result.species;
          // @ts-expect-error masked parent cannot read child fragment field \`name\`
          const leaked: string = result.species.name;
          void [id, key, leaked];
        }
        const unmaskedName: string | undefined = unmasked.species?.name;
        export { Info, Rename, SpriteInfo, vars, el, opt, unmaskedName };
      `,
    });

    const check = await runTsc(join(dir, 'tsconfig.json'));
    expect(check.output).toBe('');
    expect(check.code).toBe(0);
  }, 30_000);

  it('reports GraphQL syntax errors as FLM1011 diagnostics and isolates multi-client same-name files', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'flamme-cm-multi-'));
    tempDirs.push(dir);
    await linkWorkspaceDeps(dir);

    await writeFiles(dir, {
      'shop.graphql': 'type Query { sku: String! }\n',
      'cms.graphql': 'type Query { headline: String! }\n',
      'flamme.config.ts': `export default {
        clients: {
          shop: { schemaPath: './shop.graphql', include: ['src/shop/**/*.gql'] },
          cms: { schemaPath: './cms.graphql', include: ['src/cms/**/*.gql'] },
        },
      };\n`,
      'tsconfig.json': JSON.stringify(
        {
          compilerOptions: {
            target: 'ES2023',
            lib: ['ES2023'],
            module: 'ESNext',
            moduleResolution: 'bundler',
            strict: true,
            noEmit: true,
            skipLibCheck: true,
          },
          contentMappers: [
            { package: '@flamme-graphql/content-mapper', extensions: ['.gql', '.graphql'] },
          ],
          include: ['shop.graphql', 'cms.graphql', 'src/**/*.ts', 'src/**/*.gql'],
        },
        null,
        2,
      ),
      'src/shop/Info.gql': 'query Info { sku }\n',
      'src/cms/Info.gql': 'query Info { headline }\n',
      'src/use.ts': `
        import type { Info$result as ShopInfo } from './shop/Info.gql';
        import type { Info$result as CmsInfo } from './cms/Info.gql';
        declare const s: ShopInfo;
        declare const c: CmsInfo;
        export const out: [string, string] = [s.sku, c.headline];
      `,
    });

    const ok = await runTsc(join(dir, 'tsconfig.json'));
    expect(ok.output).toBe('');
    expect(ok.code).toBe(0);

    await writeFile(join(dir, 'src/shop/Broken.gql'), 'query Broken { sku \n', 'utf8');
    const broken = await runTsc(join(dir, 'tsconfig.json'));
    expect(broken.code).not.toBe(0);
    expect(broken.output).toContain('FLM1011');
    expect(broken.output).toContain('Broken.gql');
  }, 30_000);

  it('honors embedded keyability, @mask_disable, @mask_enable, and defaultFragmentMasking in content-mapper and --declarations', async () => {
    const { emitDeclarations, loadConfig } = await import('@flamme-graphql/core');

    async function assertBothModesPass(
      prefix: string,
      files: Readonly<Record<string, string>>,
    ): Promise<void> {
      const dir = await mkdtemp(join(tmpdir(), prefix));
      tempDirs.push(dir);
      await linkWorkspaceDeps(dir);
      const baseCompilerOptions = {
        target: 'ES2023',
        lib: ['ES2023', 'DOM'],
        module: 'ESNext',
        moduleResolution: 'bundler',
        strict: true,
        exactOptionalPropertyTypes: true,
        noEmit: true,
        skipLibCheck: true,
      };
      await writeFiles(dir, {
        ...files,
        'tsconfig.json': JSON.stringify(
          {
            compilerOptions: baseCompilerOptions,
            contentMappers: [
              { package: '@flamme-graphql/content-mapper', extensions: ['.gql', '.graphql'] },
            ],
            include: ['schema.graphql', 'src/**/*.ts', 'src/**/*.gql'],
          },
          null,
          2,
        ),
        'tsconfig.decls.json': JSON.stringify(
          {
            compilerOptions: {
              ...baseCompilerOptions,
              allowArbitraryExtensions: true,
              skipLibCheck: false,
            },
            include: ['schema.d.graphql.ts', 'src/**/*.ts'],
          },
          null,
          2,
        ),
      });

      const cmCheck = await runTsc(join(dir, 'tsconfig.json'));
      expect(cmCheck.output).toBe('');
      expect(cmCheck.code).toBe(0);

      await emitDeclarations(await loadConfig(dir));
      const declCheck = await runTsc(join(dir, 'tsconfig.decls.json'));
      expect(declCheck.output).toBe('');
      expect(declCheck.code).toBe(0);
    }

    await assertBothModesPass('flamme-cm-mask-emb-', {
      'schema.graphql': `
        type Query {
          species: Species
        }
        type Species {
          id: ID!
          name: String!
          flavor: String
          stats: Stats!
        }
        type Stats {
          hp: Int!
          attack: Int!
        }
      `,
      'flamme.config.ts': `export default {
        schemaPath: './schema.graphql',
        include: ['src/**/*.gql'],
      };\n`,
      'src/SpeciesName.gql': 'fragment SpeciesName on Species { name }\n',
      'src/SpeciesFlavor.gql': 'fragment SpeciesFlavor on Species { flavor }\n',
      'src/SpeciesGroup.gql': `
        fragment SpeciesGroup on Species {
          name
          ...SpeciesFlavor
        }
      `,
      'src/SpeciesOuter.gql': `
        fragment SpeciesOuter on Species {
          id
          ...SpeciesGroup @mask_disable
        }
      `,
      'src/StatsAttack.gql': 'fragment StatsAttack on Stats { attack }\n',
      'src/Info.gql': `
        query Info {
          species {
            id
            ...SpeciesName @mask_disable
            ...SpeciesFlavor @mask_enable
            stats {
              hp
              ...StatsAttack
            }
          }
        }
      `,
      'src/ConditionalOnly.gql': `
        query ConditionalOnly($show: Boolean!) {
          species {
            id
            ...SpeciesGroup @mask_disable @include(if: $show)
          }
        }
      `,
      'src/ConditionalMasked.gql': `
        query ConditionalMasked($show: Boolean!) {
          species {
            id
            ...SpeciesGroup @include(if: $show)
          }
        }
      `,
      'src/StatsUnmasked.gql': `
        query StatsUnmasked {
          species {
            id
            stats {
              hp
              ...StatsAttack @mask_disable
            }
          }
        }
      `,
      'src/check.ts': `
        import type { ConditionalMasked$result } from './ConditionalMasked.gql';
        import type { ConditionalOnly$result } from './ConditionalOnly.gql';
        import type { Info$result } from './Info.gql';
        import type { StatsUnmasked$result } from './StatsUnmasked.gql';
        import type { SpeciesFlavor$key } from './SpeciesFlavor.gql';
        import type { SpeciesName$key } from './SpeciesName.gql';
        import type { SpeciesOuter$key } from './SpeciesOuter.gql';
        import type { StatsAttack$key } from './StatsAttack.gql';

        declare const info: Info$result;
        declare const conditionalOnly: ConditionalOnly$result;
        declare const conditionalMasked: ConditionalMasked$result;
        declare const unmaskedStats: StatsUnmasked$result;
        declare const outerKey: SpeciesOuter$key;
        const transitiveFlavorKey: SpeciesFlavor$key = outerKey;
        if (conditionalOnly.species !== null) {
          const condFlavorKey: SpeciesFlavor$key = conditionalOnly.species;
          void condFlavorKey;
        }
        if (conditionalMasked.species !== null) {
          const maskedFlavorKey: SpeciesFlavor$key = conditionalMasked.species;
          void maskedFlavorKey;
        }
        if (info.species !== null) {
          const name: string = info.species.name;
          const flavorKey: SpeciesFlavor$key = info.species;
          // @ts-expect-error @mask_disable removes SpeciesName from $fragments
          const nameKey: SpeciesName$key = info.species;
          // @ts-expect-error embedded Stats must not carry $fragments
          const statsKey: StatsAttack$key = info.species.stats;
          void [name, flavorKey, nameKey, statsKey, transitiveFlavorKey];
        }
        if (unmaskedStats.species !== null) {
          const atk: number = unmaskedStats.species.stats.attack;
          void atk;
        }
      `,
    });

    await assertBothModesPass('flamme-cm-mask-disable-', {
      'schema.graphql':
        'type Query { species: Species }\ntype Species { id: ID! name: String! flavor: String }\n',
      'flamme.config.ts': `export default {
        schemaPath: './schema.graphql',
        include: ['src/**/*.gql'],
        defaultFragmentMasking: 'disable',
      };\n`,
      'src/SpeciesName.gql': 'fragment SpeciesName on Species { name }\n',
      'src/SpeciesFlavor.gql': 'fragment SpeciesFlavor on Species { flavor }\n',
      'src/Info.gql': `
        query Info {
          species {
            id
            ...SpeciesName
            ...SpeciesFlavor @mask_enable
          }
        }
      `,
      'src/check.ts': `
        import type { Info$result } from './Info.gql';
        import type { SpeciesFlavor$key } from './SpeciesFlavor.gql';
        import type { SpeciesName$key } from './SpeciesName.gql';

        declare const info: Info$result;
        if (info.species !== null) {
          const name: string = info.species.name;
          const flavorKey: SpeciesFlavor$key = info.species;
          // @ts-expect-error defaultFragmentMasking: disable unmasks bare spreads
          const nameKey: SpeciesName$key = info.species;
          // @ts-expect-error @mask_enable hides flavor from parent
          const leakedFlavor: string | null = info.species.flavor;
          void [name, flavorKey, nameKey, leakedFlavor];
        }
      `,
    });

    await assertBothModesPass('flamme-cm-root-abstract-merge-', {
      'schema.graphql': `
        schema {
          query: Queries
          mutation: Mutations
          subscription: Subscriptions
        }
        type Queries {
          projectLike: ProjectLike
          search: SearchResult
          project: Project
        }
        type Mutations {
          renameProject(id: ID!, name: String!): Project!
        }
        type Subscriptions {
          projectChanged(id: ID!): Project!
        }
        interface ProjectLike {
          id: ID!
          author: Author!
        }
        union SearchResult = Project | Group
        type Project implements ProjectLike {
          id: ID!
          name: String!
          author: Author!
        }
        type Group implements ProjectLike {
          id: ID!
          path: String!
          author: Author!
        }
        type Author {
          id: ID!
          name: String!
          email: String!
        }
      `,
      'flamme.config.ts': `export default {
        schemaPath: './schema.graphql',
        include: ['src/**/*.gql'],
      };\n`,
      'src/Ops.gql': `
        query BareAndMerged($a: Boolean!, $b: Boolean!) {
          projectLike {
            __typename
            id
          }
          narrowedLike: projectLike {
            __typename
            author { name }
            ... on Project {
              __typename
              name
              author { id }
            }
            ... on ProjectLike {
              author { email }
            }
          }
          search {
            __typename
            ... on Project {
              __typename
              name
              author { id }
            }
            ... on ProjectLike {
              author { email }
            }
          }
          project {
            id
            author { id name }
            author { email }
            condAuthor: author @include(if: $a) { id name }
            condAuthor: author @include(if: $b) { id email }
          }
        }
        mutation RenameProject($id: ID!, $name: String!) {
          renameProject(id: $id, name: $name) { id name }
        }
        subscription WatchProject($id: ID!) {
          projectChanged(id: $id) { id name }
        }
      `,
      'src/check.ts': `
        import type {
          BareAndMerged$result,
          RenameProject$result,
          WatchProject$result,
        } from './Ops.gql';

        declare const q: BareAndMerged$result;
        declare const m: RenameProject$result;
        declare const s: WatchProject$result;

        const renamed: string = m.renameProject.name;
        const watched: string = s.projectChanged.name;
        if (q.projectLike !== null) {
          const tn: 'Project' | 'Group' = q.projectLike.__typename;
          // @ts-expect-error interface name must never be emitted as __typename
          const wrong: 'ProjectLike' = q.projectLike.__typename;
          void [tn, wrong];
        }
        if (q.narrowedLike !== null && q.narrowedLike.__typename === 'Project') {
          const pName: string = q.narrowedLike.name;
          const aId: string = q.narrowedLike.author.id;
          const aName: string = q.narrowedLike.author.name;
          const aEmail: string = q.narrowedLike.author.email;
          void [pName, aId, aName, aEmail];
        }
        if (q.search !== null && q.search.__typename === 'Project') {
          const sName: string = q.search.name;
          const sId: string = q.search.author.id;
          const sEmail: string = q.search.author.email;
          void [sName, sId, sEmail];
        }
        if (q.project !== null) {
          const merged: [string, string, string] = [
            q.project.author.id,
            q.project.author.name,
            q.project.author.email,
          ];
          if (q.project.condAuthor !== undefined) {
            const sharedId: string = q.project.condAuthor.id;
            const optName: string | undefined = q.project.condAuthor.name;
            const optEmail: string | undefined = q.project.condAuthor.email;
            // @ts-expect-error disjoint conditional repeated composite child must stay optional
            const reqEmail: string = q.project.condAuthor.email;
            void [sharedId, optName, optEmail, reqEmail];
          }
          void merged;
        }
        void [renamed, watched];
      `,
    });
  }, 30_000);
});

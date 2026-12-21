import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

import { emitDeclarations, loadConfig } from '@flamme-graphql/core';
import { afterEach, describe, expect, it } from 'vitest';

import { createNodeLoaderHooks, registerFlammeNodeLoader } from '../src/node-loader.js';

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
  await symlink(join(REPO_ROOT, 'packages/core'), join(root, 'node_modules/@flamme-graphql/core'));
  await symlink(join(REPO_ROOT, 'node_modules/typescript'), join(root, 'node_modules/typescript'));
}

function fallbackResolve(specifier: string): { readonly url: string } {
  return { url: `fallback:${specifier}` };
}

function fallbackLoad(url: string): { readonly source: string } {
  return { source: `fallback:${url}` };
}

describe('registerFlammeNodeLoader and declarations emit', () => {
  it('loads .gql documents, helpers, and virtual:flamme/runtime in Node with zero .flamme/ and matches TS 7.1 content mapper types', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'flamme-node-loader-'));
    tempDirs.push(dir);
    await linkWorkspaceDeps(dir);

    await writeFiles(dir, {
      'schema.graphql': `
        enum Role { ADMIN MEMBER }
        type Query {
          viewer: User
        }
        type User {
          id: ID!
          name: String!
          role: Role!
          bio: String
        }
      `,
      'flamme.config.ts': `export default {
        schemaPath: './schema.graphql',
        include: ['src/**/*.gql'],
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
      'src/UserBadge.gql': `
        fragment UserBadge on User {
          id
          name
          role
        }
      `,
      'src/Viewer.gql': `
        query Viewer {
          viewer {
            id
            ...UserBadge
            ... @defer(label: "bio") {
              bio
            }
          }
        }
      `,
      'src/run.ts': `
        import ViewerDefault, { Viewer, isBioReady, hasBio } from './Viewer.gql';
        import UserBadgeDefault, { UserBadge } from './UserBadge.gql';
        import type { Role } from '../schema.graphql';

        export const role: Role = 'ADMIN';
        export { ViewerDefault, Viewer, isBioReady, hasBio, UserBadgeDefault, UserBadge };
      `,
      'src/probe.mjs': `
        import ViewerDefault, { Viewer, isBioReady, hasBio } from './Viewer.gql';
        import UserBadgeDefault, { UserBadge } from './UserBadge.gql';
        import * as schemaMod from '../schema.graphql';
        import { cacheKeys } from 'virtual:flamme/runtime';
        import AliasViewer from '$flamme/artifacts/Viewer';
        console.log(JSON.stringify({
          same: ViewerDefault === Viewer && AliasViewer === Viewer,
          badgeSame: UserBadgeDefault === UserBadge,
          name: Viewer.name,
          badgeKind: UserBadge.kind,
          helpers: [typeof isBioReady, typeof hasBio],
          schemaKeys: Object.keys(schemaMod),
          hasCacheKeys: Boolean(cacheKeys),
        }));
      `,
    });

    const check = await execFileAsync(
      TSC,
      ['--runExternalCode', '--noEmit', '-p', join(dir, 'tsconfig.json')],
      { cwd: dir },
    );
    expect(check.stderr).toBe('');

    const config = await loadConfig(dir);
    const loader = await registerFlammeNodeLoader({ projectDir: dir, config });
    try {
      expect(existsSync(join(dir, '.flamme'))).toBe(false);
      const hooks = createNodeLoaderHooks(config, loader.artifacts, loader.files);

      expect(hooks.resolve('virtual:flamme/runtime', {}, fallbackResolve)).toEqual({
        url: 'flamme-mem:///runtime/index.ts',
        shortCircuit: true,
      });
      expect(hooks.resolve('$flamme/artifacts/Viewer', {}, fallbackResolve)).toEqual({
        url: 'flamme-mem:///artifacts/Viewer.ts',
        shortCircuit: true,
      });
      expect(
        hooks.resolve(
          '../runtime',
          { parentURL: 'flamme-mem:///artifacts/Viewer.ts' },
          fallbackResolve,
        ),
      ).toEqual({
        url: 'flamme-mem:///runtime/index.ts',
        shortCircuit: true,
      });
      expect(hooks.resolve('flamme-mem:///runtime/index.ts', {}, fallbackResolve)).toEqual({
        url: 'flamme-mem:///runtime/index.ts',
        shortCircuit: true,
      });
      expect(
        hooks.resolve(
          './Viewer.js',
          { parentURL: 'flamme-mem:///artifacts/Other.ts' },
          fallbackResolve,
        ),
      ).toEqual({
        url: 'flamme-mem:///artifacts/Viewer.ts',
        shortCircuit: true,
      });
      expect(
        hooks.resolve(
          './Viewer.mjs',
          { parentURL: 'flamme-mem:///artifacts/Other.ts' },
          fallbackResolve,
        ),
      ).toEqual({
        url: 'flamme-mem:///artifacts/Viewer.ts',
        shortCircuit: true,
      });
      expect(
        hooks.resolve(
          '@flamme-graphql/runtime',
          { parentURL: 'flamme-mem:///artifacts/Viewer.ts' },
          fallbackResolve,
        ),
      ).toEqual({
        url: 'fallback:@flamme-graphql/runtime',
      });
      expect(hooks.resolve('$flamme/does-not-exist', {}, fallbackResolve)).toEqual({
        url: 'fallback:$flamme/does-not-exist',
      });
      expect(hooks.resolve('node:fs', {}, fallbackResolve)).toEqual({ url: 'fallback:node:fs' });

      const viewerLoaded = hooks.load(
        pathToFileURL(join(dir, 'src/Viewer.gql')).href,
        {},
        fallbackLoad,
      );
      expect(String(Reflect.get(Object(viewerLoaded), 'source'))).toContain(
        "export { default as Viewer } from 'flamme-mem:///artifacts/Viewer.ts';",
      );
      expect(String(Reflect.get(Object(viewerLoaded), 'source'))).toContain(
        "export { isBioReady, hasBio } from 'flamme-mem:///artifacts/Viewer.ts';",
      );

      const badgeLoaded = hooks.load(
        pathToFileURL(join(dir, 'src/UserBadge.gql')).href,
        {},
        fallbackLoad,
      );
      expect(String(Reflect.get(Object(badgeLoaded), 'source'))).toContain(
        "export { default } from 'flamme-mem:///artifacts/UserBadge.ts';",
      );

      const schemaLoaded = hooks.load(
        pathToFileURL(join(dir, 'schema.graphql')).href,
        {},
        fallbackLoad,
      );
      expect(Reflect.get(Object(schemaLoaded), 'source')).toBe('export {};\n');

      const memLoaded = hooks.load('flamme-mem:///artifacts/Viewer.ts', {}, fallbackLoad);
      expect(String(Reflect.get(Object(memLoaded), 'source'))).toContain('export default');
      expect(hooks.load('file:///other.js', {}, fallbackLoad)).toEqual({
        source: 'fallback:file:///other.js',
      });
    } finally {
      loader.deregister();
    }

    const registerEntry = join(REPO_ROOT, 'packages/content-mapper/register.mjs');
    const sub = await execFileAsync(
      process.execPath,
      ['--import', pathToFileURL(registerEntry).href, join(dir, 'src/probe.mjs')],
      { cwd: dir, env: { ...process.env, FLAMME_PROJECT_DIR: dir } },
    );
    expect(JSON.parse(sub.stdout.trim())).toEqual({
      same: true,
      badgeSame: true,
      name: 'Viewer',
      badgeKind: 'fragment',
      helpers: ['function', 'function'],
      schemaKeys: [],
      hasCacheKeys: true,
    });
    expect(existsSync(join(dir, '.flamme'))).toBe(false);

    const decls = await emitDeclarations(config);
    expect(decls.written.length).toBeGreaterThanOrEqual(3);
    const viewerDts = await readFile(join(dir, 'src/Viewer.d.gql.ts'), 'utf8');
    expect(viewerDts).toContain('export type Viewer$result =');
    expect(viewerDts).toContain('export default Viewer;');
    const schemaDts = await readFile(join(dir, 'schema.d.graphql.ts'), 'utf8');
    expect(schemaDts).toContain('export type Role = "ADMIN" | "MEMBER";');

    const secondPass = await emitDeclarations(config);
    expect(secondPass.written).toEqual([]);
  }, 30_000);

  it('throws CompileError on invalid GraphQL and supports multi-client projects', async () => {
    const badDir = await mkdtemp(join(tmpdir(), 'flamme-node-loader-bad-'));
    tempDirs.push(badDir);
    await writeFiles(badDir, {
      'schema.graphql': 'type Query { ok: String! }\n',
      'flamme.config.ts': `export default { schemaPath: './schema.graphql', include: ['src/**/*.gql'] };\n`,
      'src/Bad.gql': 'query Bad { doesNotExist }\n',
    });
    await expect(registerFlammeNodeLoader({ projectDir: badDir })).rejects.toThrow(
      /FLM1|doesNotExist/u,
    );

    const multiDir = await mkdtemp(join(tmpdir(), 'flamme-node-loader-multi-'));
    tempDirs.push(multiDir);
    await writeFiles(multiDir, {
      'shop.graphql': 'type Query { sku: String! }\n',
      'cms.graphql': 'type Query { title: String! }\n',
      'flamme.config.ts': `export default {
        clients: {
          shop: { schema: './shop.graphql', include: ['src/shop/**/*.gql'] },
          cms: { schemaPath: './cms.graphql', include: ['src/cms/**/*.gql'] },
        },
      };\n`,
      'src/shop/Info.gql': 'query Info { sku }\n',
      'src/cms/Info.gql': 'query Info { title }\n',
    });
    const multiLoader = await registerFlammeNodeLoader({ projectDir: multiDir });
    try {
      const cfg = await loadConfig(multiDir);
      const hooks = createNodeLoaderHooks(cfg, multiLoader.artifacts, multiLoader.files);
      const loadedShop = hooks.load(
        pathToFileURL(join(multiDir, 'src/shop/Info.gql')).href,
        {},
        fallbackLoad,
      );
      expect(String(Reflect.get(Object(loadedShop), 'source'))).toContain(
        'flamme-mem:///shop/artifacts/Info.ts',
      );
      const loadedSchema = hooks.load(
        pathToFileURL(join(multiDir, 'shop.graphql')).href,
        {},
        fallbackLoad,
      );
      expect(Reflect.get(Object(loadedSchema), 'source')).toBe('export {};\n');
    } finally {
      multiLoader.deregister();
    }
  }, 30_000);
});

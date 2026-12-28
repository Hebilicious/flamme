import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  DEFAULT_EXCLUDE,
  DEFAULT_INCLUDE,
  ConfigError,
  defineConfig,
  documentExtensionsOf,
  documentFileNames,
  findConfigFile,
  hasDocumentExtension,
  loadConfig,
  resolveConfig,
  runtimeDirRelative,
} from '../src/config.js';
import type { Diagnostic } from '../src/diagnostics.js';
import { readFixtureSchema } from './fixtures.js';

let root = '';

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'flamme-config-'));
  await writeFile(join(root, 'schema.graphql'), await readFixtureSchema(), 'utf8');
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

/** Writes a config file into a fresh directory and loads it. */
async function loadWith(contents: string): Promise<ReturnType<typeof resolveConfig>> {
  const directory = await mkdtemp(join(root, 'project-'));
  await writeFile(join(directory, 'schema.graphql'), 'type Query { a: Int! }', 'utf8');
  await writeFile(join(directory, 'flamme.config.ts'), contents, 'utf8');
  return loadConfig(directory);
}

describe('config', () => {
  it('applies every documented default', () => {
    const config = resolveConfig({ schemaPath: './schema.graphql' }, root);
    expect(config.projectDir).toBe(root);
    expect(config.runtimeDir).toBe(join(root, '.flamme'));
    expect(config.include).toEqual([
      ...DEFAULT_INCLUDE,
      'src/pages/**/+page.gql',
      'src/pages/**/+page.graphql',
      'src/pages/**/+layout.gql',
      'src/pages/**/+layout.graphql',
      'src/pages/**/+page.ts',
      'src/pages/**/+layout.ts',
    ]);
    expect(config.exclude).toEqual(
      DEFAULT_EXCLUDE.map((pattern) => pattern.replaceAll('<runtimeDir>', '.flamme')),
    );
    expect(config.defaultKeys).toEqual(['id']);
    expect(config.defaultCachePolicy).toBe('CacheOrNetwork');
    expect(config.defaultPaginateMode).toBe('Infinite');
    expect(config.defaultListPosition).toBe('last');
    expect(config.defaultListTarget).toBe('single');
    expect(config.defaultFragmentMasking).toBe('enable');
    expect(config.logLevel).toBe('info');
    expect(config.plugins).toEqual([]);
    expect(config.scalars).toEqual({});
    expect(config.types).toEqual({});
    expect(runtimeDirRelative(config)).toBe('.flamme');
  });

  it('honours overrides and keeps defineConfig an identity function', () => {
    const user = defineConfig({
      include: ['app/**/*.gql'],
      runtimeDir: 'gen/out',
      logLevel: 'debug',
    });
    expect(user.include).toEqual(['app/**/*.gql']);
    const config = resolveConfig(user, root);
    expect(config.include).toEqual([
      'app/**/*.gql',
      'src/pages/**/+page.gql',
      'src/pages/**/+page.graphql',
      'src/pages/**/+layout.gql',
      'src/pages/**/+layout.graphql',
      'src/pages/**/+page.ts',
      'src/pages/**/+layout.ts',
    ]);
    expect(config.runtimeDir).toBe(join(root, 'gen/out'));
    expect(runtimeDirRelative(config)).toBe('gen/out');
    expect(config.logLevel).toBe('debug');
  });

  it('treats .gql and .graphql as documents by default', () => {
    const config = resolveConfig({ schemaPath: './schema.graphql' }, root);
    expect(config.routing?.documentExtensions).toEqual(['.gql', '.graphql']);
    expect(documentFileNames(config.routing, 'page')).toEqual(['+page.gql', '+page.graphql']);
    expect(documentFileNames(config.routing, 'layout')).toEqual(['+layout.gql', '+layout.graphql']);
    expect(documentExtensionsOf(config.routing)).toEqual(['.gql', '.graphql']);
    expect(hasDocumentExtension('src/pages/index/+page.graphql', ['.gql', '.graphql'])).toBe(true);
    expect(hasDocumentExtension('src/pages/index/+page.graphql', ['.gql'])).toBe(false);
  });

  it('narrows and extends routing.documentExtensions, and the globs follow', () => {
    const narrowed = resolveConfig(
      { schemaPath: './schema.graphql', routing: { documentExtensions: ['.gql'] } },
      root,
    );
    expect(narrowed.include).toEqual([
      'src/**/*.{gql,vue}',
      'src/pages/**/+page.gql',
      'src/pages/**/+layout.gql',
      'src/pages/**/+page.ts',
      'src/pages/**/+layout.ts',
    ]);
    expect(documentFileNames(narrowed.routing, 'page')).toEqual(['+page.gql']);
    const extended = resolveConfig(
      {
        schemaPath: './schema.graphql',
        routing: { documentExtensions: ['gql', '.graphql', '.graphqls'] },
      },
      root,
    );
    expect(extended.routing?.documentExtensions).toEqual(['.gql', '.graphql', '.graphqls']);
    expect(extended.include[0]).toBe('src/**/*.{gql,graphql,graphqls,vue}');
    expect(documentFileNames(extended.routing, 'page')).toEqual([
      '+page.gql',
      '+page.graphql',
      '+page.graphqls',
    ]);
    const custom = resolveConfig(
      {
        schemaPath: './schema.graphql',
        routing: { documentFile: 'query.gql', documentExtensions: ['.graphqls'] },
      },
      root,
    );
    expect(documentFileNames(custom.routing, 'page')).toEqual(['query.graphqls']);
  });

  it('carries routing.loaders through resolution, defaulting to await', () => {
    const config = resolveConfig({ schemaPath: './schema.graphql' }, root);
    expect(config.routing?.loaders).toBe('await');

    const background = resolveConfig(
      { schemaPath: './schema.graphql', routing: { loaders: 'background' } },
      root,
    );
    expect(background.routing?.loaders).toBe('background');
  });

  it('carries routing.convention through resolution, and Nuxt includes *.page.{gql,graphql,ts} and *.layout.{gql,graphql,ts}', () => {
    const config = resolveConfig({ schemaPath: './schema.graphql' }, root);
    expect(config.routing?.convention).toBe('flamme');

    const nuxt = resolveConfig(
      {
        schemaPath: './schema.graphql',
        include: ['app/**/*.{vue,ts}'],
        routing: { pagesDir: 'app/pages', convention: 'nuxt' },
      },
      root,
    );
    expect(nuxt.routing?.convention).toBe('nuxt');
    expect(nuxt.routing?.layoutsDir).toBe('app/layouts');
    expect(nuxt.include).toEqual([
      'app/**/*.{vue,ts}',
      'app/pages/**/*.page.gql',
      'app/pages/**/*.page.graphql',
      'app/pages/**/*.page.ts',
      'app/layouts/**/*.layout.gql',
      'app/layouts/**/*.layout.graphql',
      'app/layouts/**/*.layout.ts',
    ]);
  });

  it('falls back to ./schema.graphql when it exists and fails without a schema source', () => {
    const fallback = resolveConfig({}, root);
    expect(fallback.schemaPath).toBe('./schema.graphql');
    expect(() => resolveConfig({}, join(root, 'empty'))).toThrow(ConfigError);
  });

  it('rejects invalid options with FLM2001', () => {
    const cases: readonly Record<string, unknown>[] = [
      { include: 'src' },
      { include: [1] },
      { exclude: 'src' },
      { defaultKeys: 'id' },
      { headers: { a: 1 } },
      { scalars: { Date: { type: 1 } } },
      { scalars: { Date: { type: 'Date', module: 1 } } },
      { types: { Thing: 'nope' } },
      { types: { Thing: { keys: 'id' } } },
      { defaultCachePolicy: 'Sometimes' },
      { defaultPaginateMode: 'Never' },
      { defaultListPosition: 'middle' },
      { defaultListTarget: 'some' },
      { defaultFragmentMasking: 'maybe' },
      { inlineLeafFragments: 'true' },
      { logLevel: 'loud' },
      { plugins: 'plugin' },
      { routing: { documentExtensions: [] } },
      { routing: { documentExtensions: ['.gql', 'not an extension'] } },
      { routing: { documentExtensions: '.gql' } },
      { routing: { documentExtensions: [1] } },
      { routing: { loaders: 'immediate' } },
      { routing: { convention: 'next' } },
    ];
    for (const config of cases) {
      expect(() => resolveConfig(config, root)).toThrow(ConfigError);
    }
    expect(() => resolveConfig({ schemaPath: './schema.graphql' }, '')).toThrow(ConfigError);
  });

  it('loads a config file, runs plugin hooks and reports a missing default export', async () => {
    const config = await loadWith(`import { defineConfig } from '@flamme-graphql/core'
export default defineConfig({
  schemaPath: './schema.graphql',
  plugins: [
    { name: 'rewrite', config: (current) => ({ ...current, logLevel: 'debug' }) },
    { name: 'noop', config: () => undefined },
  ],
})
`);
    expect(config.logLevel).toBe('debug');
    expect(config.plugins).toHaveLength(2);

    await expect(loadWith('export const notDefault = 1\n')).rejects.toThrow(ConfigError);
    await expect(loadWith('export default "not an object"\n')).rejects.toThrow(ConfigError);
    await expect(loadWith('export default { schemaPath: 1 }\n')).rejects.toThrow(ConfigError);
  });

  it('awaits an async config hook and orders the hooks by enforce', async () => {
    const config = await loadWith(`import { defineConfig } from '@flamme-graphql/core'
export default defineConfig({
  schemaPath: './schema.graphql',
  plugins: [
    { name: 'post', enforce: 'post', config: (current) => ({ ...current, logLevel: 'error' }) },
    {
      name: 'pre',
      enforce: 'pre',
      async config(current) {
        await Promise.resolve()
        return { ...current, logLevel: 'debug', defaultPaginateMode: 'Infinite' }
      },
    },
    { name: 'plain', config: (current) => ({ ...current, logLevel: 'warn' }) },
  ],
})
`);
    expect(config.logLevel).toBe('error');
    expect(config.defaultPaginateMode).toBe('Infinite');
  });

  it('reports a throwing config hook as FLM2005, and runs the rest', async () => {
    const directory = await mkdtemp(join(root, 'plugins-'));
    await writeFile(join(directory, 'schema.graphql'), 'type Query { a: Int! }', 'utf8');
    await writeFile(
      join(directory, 'flamme.config.ts'),
      `export default {
  schemaPath: './schema.graphql',
  plugins: [
    { name: 'broken', async config() { throw new Error('kaboom') } },
    { name: 'later', config: (current) => { return { ...current, logLevel: 'warn' } } },
  ],
}
`,
      'utf8',
    );
    const diagnostics: Diagnostic[] = [];
    const config = await loadConfig(directory, { diagnostics });
    expect(diagnostics.map((entry) => entry.code)).toEqual(['FLM2005']);
    expect(diagnostics[0]?.severity).toBe('error');
    expect(diagnostics[0]?.message).toContain('broken');
    expect(diagnostics[0]?.message).toContain('config');
    expect(diagnostics[0]?.message).toContain('kaboom');
    expect(config.logLevel).toBe('warn');

    await expect(loadConfig(directory)).rejects.toThrow(ConfigError);
    await expect(loadConfig(directory)).rejects.toMatchObject({ code: 'FLM2005' });
  });

  it('finds config files by name and by explicit path', async () => {
    const withConfig = await mkdtemp(join(root, 'found-'));
    await writeFile(join(withConfig, 'graphql.config.ts'), 'export default {}', 'utf8');
    expect(findConfigFile(withConfig)).toBe(join(withConfig, 'graphql.config.ts'));
    expect(findConfigFile(withConfig, './graphql.config.ts')).toBe(
      join(withConfig, 'graphql.config.ts'),
    );
    expect(findConfigFile(withConfig, './missing.config.ts')).toBeUndefined();
    expect(findConfigFile(root)).toBeUndefined();

    const loaded = await loadConfig(root, {
      fallback: { schemaPath: './schema.graphql' },
      overrides: { logLevel: 'warn' },
    });
    expect(loaded.logLevel).toBe('warn');
    await expect(loadConfig(root)).rejects.toThrow(ConfigError);
  });

  it('validates types.<Type>.merge and rejects combining merge: true with non-empty keys', () => {
    const valid = resolveConfig(
      {
        schemaPath: './schema.graphql',
        types: {
          SpeciesSprites: { merge: true },
          SpeciesMedia: { keys: [], merge: true },
          Species: { keys: ['id'], merge: false },
        },
      },
      root,
    );
    expect(valid.types['SpeciesSprites']?.merge).toBe(true);
    expect(valid.types['SpeciesMedia']?.merge).toBe(true);
    expect(valid.types['Species']?.merge).toBe(false);

    expect(() =>
      resolveConfig(
        {
          schemaPath: './schema.graphql',
          types: {
            Species: { keys: ['id'], merge: true },
          },
        },
        root,
      ),
    ).toThrow(ConfigError);

    expect(() =>
      resolveConfig(
        {
          schemaPath: './schema.graphql',
          types: {
            // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- verifying runtime validation of invalid config input
            SpeciesSprites: { merge: 'yes' as unknown as boolean },
          },
        },
        root,
      ),
    ).toThrow(ConfigError);
  });

  it('honors explicit config.projectDir and defaults loadConfig to dirname(configFile)', async () => {
    const repo = await mkdtemp(join(root, 'monorepo-'));
    const frontend = join(repo, 'app', 'frontend');
    const customTarget = join(repo, 'packages', 'web');
    await mkdir(frontend, { recursive: true });
    await mkdir(customTarget, { recursive: true });
    await writeFile(join(repo, 'schema.graphql'), 'type Query { ok: Boolean! }', 'utf8');
    await writeFile(
      join(repo, 'flamme.config.ts'),
      "export default { schemaPath: './schema.graphql', runtimeDir: '.flamme' };\n",
      'utf8',
    );
    await writeFile(
      join(repo, 'custom-dir.config.ts'),
      "export default { projectDir: './packages/web', schemaPath: '../../schema.graphql', runtimeDir: '.flamme' };\n",
      'utf8',
    );

    const direct = resolveConfig(
      { projectDir: './packages/web', schemaPath: '../../schema.graphql' },
      repo,
    );
    expect(direct.projectDir).toBe(customTarget);
    expect(direct.runtimeDir).toBe(join(customTarget, '.flamme'));
    expect(() =>
      resolveConfig({ projectDir: '   ', schemaPath: './schema.graphql' }, repo),
    ).toThrow(ConfigError);

    const fromSubdir = await loadConfig(frontend, { configFile: '../../flamme.config.ts' });
    expect(fromSubdir.projectDir).toBe(repo);
    expect(fromSubdir.runtimeDir).toBe(join(repo, '.flamme'));

    const withExplicitDir = await loadConfig(frontend, {
      configFile: '../../custom-dir.config.ts',
    });
    expect(withExplicitDir.projectDir).toBe(customTarget);
    expect(withExplicitDir.runtimeDir).toBe(join(customTarget, '.flamme'));
  });
});

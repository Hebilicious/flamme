import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  DEFAULT_EXCLUDE,
  DEFAULT_INCLUDE,
  ConfigError,
  defineConfig,
  findConfigFile,
  loadConfig,
  resolveConfig,
  runtimeDirRelative,
} from '../src/config.js';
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
    // the routing convention's page-query surfaces are compiler inputs by convention, so the
    // resolved include is the defaults plus one glob per surface file name
    expect(config.include).toEqual([
      ...DEFAULT_INCLUDE,
      'src/pages/**/+page.gql',
      'src/pages/**/+layout.gql',
      'src/pages/**/+page.ts',
      'src/pages/**/+layout.ts',
      // a page may declare more than one document; `+page.<handle>.gql` is the same kind of input
      'src/pages/**/+page.*.gql',
      'src/pages/**/+layout.*.gql',
    ]);
    expect(config.exclude).toEqual(
      DEFAULT_EXCLUDE.map((pattern) => pattern.replaceAll('<runtimeDir>', '.flamme')),
    );
    expect(config.defaultKeys).toEqual(['id']);
    expect(config.defaultCachePolicy).toBe('CacheOrNetwork');
    expect(config.defaultPartial).toBe(false);
    expect(config.defaultPaginateMode).toBe('SinglePage');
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
    const user = defineConfig({ include: ['app/**/*.gql'], runtimeDir: 'gen/out', logLevel: 'debug' });
    expect(user.include).toEqual(['app/**/*.gql']);
    const config = resolveConfig(user, root);
    // the user's glob stays first, and the convention adds its page-query globs under the default
    // `routing.pagesDir`
    expect(config.include).toEqual([
      'app/**/*.gql',
      'src/pages/**/+page.gql',
      'src/pages/**/+layout.gql',
      'src/pages/**/+page.ts',
      'src/pages/**/+layout.ts',
      'src/pages/**/+page.*.gql',
      'src/pages/**/+layout.*.gql',
    ]);
    expect(config.runtimeDir).toBe(join(root, 'gen/out'));
    expect(runtimeDirRelative(config)).toBe('gen/out');
    expect(config.logLevel).toBe('debug');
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
      { logLevel: 'loud' },
      { plugins: 'plugin' },
    ];
    for (const config of cases) {
      expect(() => resolveConfig(config, root)).toThrow(ConfigError);
    }
    expect(() => resolveConfig({ schemaPath: './schema.graphql' }, '')).toThrow(ConfigError);
  });

  it('loads a config file, runs plugin hooks and reports a missing default export', async () => {
    const config = await loadWith(`import { defineConfig } from '@flamme/core'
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
});

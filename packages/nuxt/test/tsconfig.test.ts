import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { resolveConfig } from '@flamme-graphql/core';
import { afterEach, describe, expect, it } from 'vitest';

import { configureNuxtContentMappers } from '../src/tsconfig.js';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function mappersOf(tsConfig: Record<string, unknown>): readonly Record<string, unknown>[] {
  const raw = tsConfig['contentMappers'];
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.filter(
    (entry): entry is Record<string, unknown> => typeof entry === 'object' && entry !== null,
  );
}

describe('configureNuxtContentMappers', () => {
  it('registers @vue/content-mapper with vue-plugin when installed and omits it when absent', async () => {
    const installedDir = await mkdtemp(join(tmpdir(), 'flamme-nuxt-tsconfig-yes-'));
    const emptyDir = await mkdtemp(join(tmpdir(), 'flamme-nuxt-tsconfig-no-'));
    tempDirs.push(installedDir, emptyDir);

    const vueMapperDir = join(installedDir, 'node_modules/@vue/content-mapper');
    await mkdir(vueMapperDir, { recursive: true });
    await writeFile(
      join(vueMapperDir, 'package.json'),
      JSON.stringify({ name: '@vue/content-mapper', main: 'index.js' }),
    );
    await writeFile(join(vueMapperDir, 'index.js'), '');

    const installedTsConfig: Record<string, unknown> = {};
    configureNuxtContentMappers({
      tsConfig: installedTsConfig,
      rootDir: installedDir,
      buildDir: join(installedDir, '.nuxt'),
      config: resolveConfig({ schemaPath: './server/schema.graphql' }, installedDir),
    });

    expect(
      mappersOf(installedTsConfig).find((entry) => entry['package'] === '@vue/content-mapper'),
    ).toMatchObject({
      package: '@vue/content-mapper',
      extensions: ['.vue'],
      options: {
        plugins: [{ name: '@flamme-graphql/content-mapper/vue-plugin' }],
      },
    });
    expect(
      mappersOf(installedTsConfig).find(
        (entry) => entry['package'] === '@flamme-graphql/content-mapper',
      ),
    ).toMatchObject({
      package: '@flamme-graphql/content-mapper',
      extensions: ['.gql', '.graphql'],
    });

    const emptyTsConfig: Record<string, unknown> = {};
    configureNuxtContentMappers({
      tsConfig: emptyTsConfig,
      rootDir: emptyDir,
      buildDir: join(emptyDir, '.nuxt'),
      config: resolveConfig({ schemaPath: './schema.graphql' }, emptyDir),
    });

    expect(
      mappersOf(emptyTsConfig).some((entry) => entry['package'] === '@vue/content-mapper'),
    ).toBe(false);
    expect(
      mappersOf(emptyTsConfig).some(
        (entry) => entry['package'] === '@flamme-graphql/content-mapper',
      ),
    ).toBe(true);
  });

  it('merges vue-plugin into existing object and string @vue/content-mapper entries without duplicating', () => {
    const rootDir = '/proj';
    const buildDir = '/proj/.nuxt';
    const config = resolveConfig({ schemaPath: './schema.graphql' }, rootDir);
    const tsConfig: Record<string, unknown> = {
      contentMappers: [
        {
          package: '@vue/content-mapper',
          extensions: ['.vue'],
          options: {
            target: 3.6,
            plugins: ['@vue/language-plugin-pug'],
          },
        },
      ],
    };

    configureNuxtContentMappers({
      tsConfig,
      rootDir,
      buildDir,
      config,
      configFile: 'config/flamme.config.ts',
    });
    configureNuxtContentMappers({
      tsConfig,
      rootDir,
      buildDir,
      config,
      configFile: 'config/flamme.config.ts',
    });

    const mappers = mappersOf(tsConfig);
    expect(mappers.filter((entry) => entry['package'] === '@vue/content-mapper')).toHaveLength(1);
    expect(mappers.find((entry) => entry['package'] === '@vue/content-mapper')).toMatchObject({
      options: {
        target: 3.6,
        plugins: [
          '@vue/language-plugin-pug',
          {
            name: '@flamme-graphql/content-mapper/vue-plugin',
            config: '../config/flamme.config.ts',
          },
        ],
      },
    });

    const stringTsConfig: Record<string, unknown> = {
      contentMappers: ['@vue/content-mapper'],
    };
    configureNuxtContentMappers({ tsConfig: stringTsConfig, rootDir, buildDir, config });
    expect(
      mappersOf(stringTsConfig).find((entry) => entry['package'] === '@vue/content-mapper'),
    ).toMatchObject({
      package: '@vue/content-mapper',
      options: {
        plugins: [{ name: '@flamme-graphql/content-mapper/vue-plugin' }],
      },
    });
  });
});

import { resolveConfig } from '@flamme-graphql/core';
import { describe, expect, it } from 'vitest';

import { configureNuxtContentMappers } from '../src/tsconfig.js';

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
  it('registers @vue/content-mapper with vue-plugin and @flamme-graphql/content-mapper when @vue/content-mapper is installed', () => {
    const rootDir = '/proj';
    const buildDir = '/proj/.nuxt';
    const config = resolveConfig(
      {
        schemaPath: './server/schema.graphql',
        defaultFragmentMasking: 'disable',
      },
      rootDir,
    );
    const tsConfig: Record<string, unknown> = {};

    configureNuxtContentMappers({
      tsConfig,
      rootDir,
      buildDir,
      config,
      hasPackage: (pkg) => pkg === '@vue/content-mapper',
    });

    const mappers = mappersOf(tsConfig);
    const vueMapper = mappers.find((entry) => entry['package'] === '@vue/content-mapper');
    const flammeMapper = mappers.find(
      (entry) => entry['package'] === '@flamme-graphql/content-mapper',
    );
    expect(vueMapper).toMatchObject({
      package: '@vue/content-mapper',
      extensions: ['.vue'],
      options: {
        plugins: [
          {
            name: '@flamme-graphql/content-mapper/vue-plugin',
            schema: '../server/schema.graphql',
            defaultFragmentMasking: 'disable',
          },
        ],
      },
    });
    expect(flammeMapper).toMatchObject({
      package: '@flamme-graphql/content-mapper',
      extensions: ['.gql', '.graphql'],
    });
  });

  it('merges vue-plugin into an existing @vue/content-mapper entry while preserving user options without duplicating', () => {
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
      hasPackage: () => false,
    });
    configureNuxtContentMappers({
      tsConfig,
      rootDir,
      buildDir,
      config,
      configFile: 'config/flamme.config.ts',
      hasPackage: () => true,
    });

    const mappers = mappersOf(tsConfig);
    expect(mappers.filter((entry) => entry['package'] === '@vue/content-mapper')).toHaveLength(1);
    const vueMapper = mappers.find((entry) => entry['package'] === '@vue/content-mapper');
    expect(vueMapper).toMatchObject({
      options: {
        target: 3.6,
        plugins: [
          '@vue/language-plugin-pug',
          {
            name: '@flamme-graphql/content-mapper/vue-plugin',
            schema: '../schema.graphql',
            config: '../config/flamme.config.ts',
          },
        ],
      },
    });
  });

  it('normalizes string @vue/content-mapper entries and omits schema for multi-client configs', () => {
    const rootDir = '/proj';
    const buildDir = '/proj/.nuxt';
    const config = resolveConfig(
      {
        clients: {
          shop: { schemaPath: './shop.graphql', include: ['app/shop/**'] },
        },
      },
      rootDir,
    );
    const tsConfig: Record<string, unknown> = {
      contentMappers: ['@vue/content-mapper'],
    };

    configureNuxtContentMappers({
      tsConfig,
      rootDir,
      buildDir,
      config,
    });

    const vueMapper = mappersOf(tsConfig).find(
      (entry) => entry['package'] === '@vue/content-mapper',
    );
    expect(vueMapper).toMatchObject({
      package: '@vue/content-mapper',
      options: {
        plugins: [
          {
            name: '@flamme-graphql/content-mapper/vue-plugin',
            defaultFragmentMasking: 'enable',
          },
        ],
      },
    });
    const opts = vueMapper?.['options'];
    const plugins =
      typeof opts === 'object' && opts !== null ? Reflect.get(opts, 'plugins') : undefined;
    expect(
      Array.isArray(plugins) && typeof plugins[0] === 'object' && plugins[0] !== null
        ? Reflect.get(plugins[0], 'schema')
        : undefined,
    ).toBeUndefined();
  });

  it('omits @vue/content-mapper when not installed and not already configured', () => {
    const rootDir = '/proj';
    const buildDir = '/proj/.nuxt';
    const config = resolveConfig({ schemaPath: './schema.graphql' }, rootDir);
    const tsConfig: Record<string, unknown> = {};

    configureNuxtContentMappers({
      tsConfig,
      rootDir,
      buildDir,
      config,
      hasPackage: () => false,
    });

    const mappers = mappersOf(tsConfig);
    expect(mappers.some((entry) => entry['package'] === '@vue/content-mapper')).toBe(false);
    expect(mappers.some((entry) => entry['package'] === '@flamme-graphql/content-mapper')).toBe(
      true,
    );
  });
});

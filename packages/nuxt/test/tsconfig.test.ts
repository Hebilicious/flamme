import { resolveConfig } from '@flamme-graphql/core';
import { describe, expect, it } from 'vitest';

import { configureNuxtContentMappers } from '../src/tsconfig.js';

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

    expect(tsConfig['contentMappers']).toEqual([
      {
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
      },
      {
        package: '@flamme-graphql/content-mapper',
        extensions: ['.gql', '.graphql'],
      },
    ]);
  });

  it('merges vue-plugin into an existing @vue/content-mapper entry without duplicating it', () => {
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

    const expected = [
      {
        package: '@vue/content-mapper',
        extensions: ['.vue'],
        options: {
          target: 3.6,
          plugins: [
            '@vue/language-plugin-pug',
            {
              name: '@flamme-graphql/content-mapper/vue-plugin',
              schema: '../schema.graphql',
              defaultFragmentMasking: 'enable',
              config: '../config/flamme.config.ts',
            },
          ],
        },
      },
      {
        package: '@flamme-graphql/content-mapper',
        extensions: ['.gql', '.graphql'],
      },
    ];
    expect(tsConfig['contentMappers']).toEqual(expected);

    configureNuxtContentMappers({
      tsConfig,
      rootDir,
      buildDir,
      config,
      hasPackage: () => true,
    });
    expect(tsConfig['contentMappers']).toEqual(expected);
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

    expect(tsConfig['contentMappers']).toEqual([
      {
        package: '@vue/content-mapper',
        extensions: ['.vue'],
        options: {
          plugins: [
            {
              name: '@flamme-graphql/content-mapper/vue-plugin',
              defaultFragmentMasking: 'enable',
            },
          ],
        },
      },
      {
        package: '@flamme-graphql/content-mapper',
        extensions: ['.gql', '.graphql'],
      },
    ]);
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

    expect(tsConfig['contentMappers']).toEqual([
      {
        package: '@flamme-graphql/content-mapper',
        extensions: ['.gql', '.graphql'],
      },
    ]);
  });
});

/**
 * Configures TypeScript 7.1 `contentMappers` entries during Nuxt's `prepare:types` hook so `.gql`
 * / `.graphql` documents and Vue SFC `<fragment lang="graphql">` blocks resolve out of the box.
 */

import { createRequire } from 'node:module';
import { join, relative, resolve } from 'node:path';

import { toPosix, type ResolvedConfig } from '@flamme-graphql/core';

const VUE_MAPPER_PKG = '@vue/content-mapper';
const FLAMME_MAPPER_PKG = '@flamme-graphql/content-mapper';
const FLAMME_VUE_PLUGIN = '@flamme-graphql/content-mapper/vue-plugin';

/** Inputs for {@link configureNuxtContentMappers}. */
export interface ConfigureContentMappersInput {
  readonly tsConfig: object;
  readonly rootDir: string;
  readonly buildDir: string;
  readonly config: ResolvedConfig;
  readonly configFile?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasVueContentMapper(rootDir: string): boolean {
  try {
    createRequire(join(rootDir, 'package.json')).resolve(VUE_MAPPER_PKG);
    return true;
  } catch {
    return false;
  }
}

function isPackageEntry(entry: unknown, pkg: string): boolean {
  return entry === pkg || (isRecord(entry) && Reflect.get(entry, 'package') === pkg);
}

function hasPlugin(plugins: readonly unknown[], name: string): boolean {
  return plugins.some(
    (entry) => entry === name || (isRecord(entry) && Reflect.get(entry, 'name') === name),
  );
}

function buildVuePluginEntry(input: ConfigureContentMappersInput): Record<string, unknown> {
  const configSpecifier =
    input.configFile === undefined
      ? undefined
      : toPosix(relative(input.buildDir, resolve(input.rootDir, input.configFile)));
  return {
    name: FLAMME_VUE_PLUGIN,
    ...(configSpecifier === undefined
      ? {}
      : { config: configSpecifier.startsWith('.') ? configSpecifier : `./${configSpecifier}` }),
  };
}

function attachVuePlugin(
  entry: unknown,
  pluginEntry: Record<string, unknown>,
): Record<string, unknown> {
  const base: Record<string, unknown> =
    entry === VUE_MAPPER_PKG
      ? { package: VUE_MAPPER_PKG, extensions: ['.vue'] }
      : isRecord(entry)
        ? { ...entry }
        : { package: VUE_MAPPER_PKG, extensions: ['.vue'] };
  const rawOptions = Reflect.get(base, 'options');
  const options: Record<string, unknown> = isRecord(rawOptions) ? { ...rawOptions } : {};
  const rawPlugins = Reflect.get(options, 'plugins');
  const plugins: unknown[] = Array.isArray(rawPlugins) ? [...rawPlugins] : [];
  if (!hasPlugin(plugins, FLAMME_VUE_PLUGIN)) {
    plugins.push(pluginEntry);
  }
  options['plugins'] = plugins;
  base['options'] = options;
  return base;
}

/**
 * Registers `@flamme-graphql/content-mapper` for `.gql`/`.graphql` files and configures
 * `@flamme-graphql/content-mapper/vue-plugin` inside `@vue/content-mapper` when `@vue/content-mapper`
 * is already configured or installed in the project.
 */
export function configureNuxtContentMappers(input: ConfigureContentMappersInput): void {
  const rawMappers = Reflect.get(input.tsConfig, 'contentMappers');
  const next: unknown[] = Array.isArray(rawMappers) ? [...rawMappers] : [];
  const pluginEntry = buildVuePluginEntry(input);

  const vueIndex = next.findIndex((entry) => isPackageEntry(entry, VUE_MAPPER_PKG));
  if (vueIndex >= 0) {
    next[vueIndex] = attachVuePlugin(next[vueIndex], pluginEntry);
  } else if (hasVueContentMapper(input.rootDir)) {
    next.unshift({
      package: VUE_MAPPER_PKG,
      extensions: ['.vue'],
      options: {
        plugins: [pluginEntry],
      },
    });
  }

  if (!next.some((entry) => isPackageEntry(entry, FLAMME_MAPPER_PKG))) {
    const extensions = input.config.routing?.documentExtensions;
    next.push({
      package: FLAMME_MAPPER_PKG,
      extensions:
        extensions !== undefined && extensions.length > 0 ? [...extensions] : ['.gql', '.graphql'],
    });
  }

  Reflect.set(input.tsConfig, 'contentMappers', next);
}

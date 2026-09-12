/**
 * Plugin options, config loading and the plugin-order check (`spec/spec.md`
 * §10.1, §10.2 `configResolved`).
 */

import { resolve } from 'node:path';

import {
  ConfigError,
  DEFAULT_RUNTIME_DIR,
  loadConfig,
  resolveConfig,
  type HoudiniVueConfig,
  type ResolvedConfig,
} from '@houdini-vue/core';

import { CODEGEN_PLUGIN_NAME, TRANSFORM_PLUGIN_NAME } from './names.js';

/** Options accepted by `houdiniVue()` (`spec/spec.md` §10.1). */
export interface HoudiniVuePluginOptions {
  /** Overrides for the config file (mainly for tests and a second PoC config). */
  readonly config?: HoudiniVueConfig;
  /** Path to the config file. Default `<root>/houdini-vue.config.ts`. */
  readonly configFile?: string;
  /** Force the SFC analyzer. Default: Vize when installed and `vize()` is present, else `@vue/compiler-sfc`. */
  readonly sfc?: 'auto' | 'vize' | 'vue-compiler';
  /** Skip codegen entirely (CI already ran the CLI). */
  readonly skipCodegen?: boolean;
}

/** The runtime directory a project root implies before the config file is read. */
export function defaultRuntimeDir(root: string, options: HoudiniVuePluginOptions): string {
  const configured = options.config?.runtimeDir ?? DEFAULT_RUNTIME_DIR;
  return resolve(root, configured);
}

/** The project directory a Vite root and the plugin options imply. */
export function projectDirOf(root: string, options: HoudiniVuePluginOptions): string {
  const configured = options.config?.projectDir;
  return configured === undefined ? resolve(root) : resolve(root, configured);
}

/**
 * Loads `houdini-vue.config.ts` for a project, merging `options.config` the way
 * `HoudiniVuePluginOptions` documents. Throws `ConfigError` (HV2004) with a
 * clear message when neither a config file nor `options.config` exists.
 */
export async function loadProjectConfig(
  root: string,
  options: HoudiniVuePluginOptions,
): Promise<ResolvedConfig> {
  const projectDir = projectDirOf(root, options);
  const fallback = options.config;
  const resolved = await loadConfig(projectDir, {
    ...(options.configFile === undefined ? {} : { configFile: options.configFile }),
    ...(fallback === undefined ? {} : { fallback, overrides: fallback }),
  });
  return resolved.projectDir === projectDir
    ? resolved
    : resolveConfig(resolved, projectDir);
}

/**
 * A resolved config for `skipCodegen` runs that could not load one. The
 * placeholder schema is required by `resolveConfig`'s validation and is never
 * read, because this config only supplies paths for the alias and the manifest.
 */
export function fallbackConfig(root: string, options: HoudiniVuePluginOptions): ResolvedConfig {
  return resolveConfig(
    { schemaPath: './schema.graphql', ...options.config },
    projectDirOf(root, options),
  );
}

/** The plugin names that mean "a Vue compiler owns the `.vue` files". */
const VUE_COMPILER_PLUGINS = ['vite:vue', 'vize', 'vize:post-transform'];

/** Warns when a Vue compiler plugin is listed before ours (`spec/spec.md` §10.1). */
export function warnOnPluginOrder(
  plugins: readonly { readonly name: string }[],
  warn: (message: string) => void,
): void {
  const ours = plugins.findIndex(
    (plugin) => plugin.name === TRANSFORM_PLUGIN_NAME || plugin.name === CODEGEN_PLUGIN_NAME,
  );
  if (ours === -1) {
    return;
  }
  const compiler = plugins.findIndex((plugin) =>
    VUE_COMPILER_PLUGINS.some((name) => plugin.name === name || plugin.name.startsWith(`${name}:`)),
  );
  if (compiler === -1 || compiler > ours) {
    return;
  }
  const name = plugins[compiler]?.name ?? 'a Vue compiler plugin';
  warn(
    `${name} is listed before houdiniVue(); put houdiniVue() first so the document ` +
      'rewrite sees the SFC source instead of compiled JavaScript ' +
      '(plugins: [houdiniVue(), vue()]).',
  );
}

/** The clear, actionable message for a missing config (`HV2004`). */
export function missingConfigError(root: string, cause: unknown): ConfigError {
  return new ConfigError(
    'HV2004',
    `No houdini-vue.config.ts could be loaded from "${root}": ` +
      `${cause instanceof Error ? cause.message : String(cause)}. ` +
      'Create one with `houdini-vue init` or pass `config` to houdiniVue().',
  );
}

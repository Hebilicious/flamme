/**
 * The mutable state the two plugins share (`spec/spec.md` §10.1). One factory
 * call owns one state, so two `houdiniVue()` plugins in one config never share a
 * config, an index or an HMR queue.
 */

import { DEFAULT_INCLUDE, type ResolvedConfig, type SfcAnalyzer } from '@houdini-vue/core';

import { createVueAnalyzer } from './analyzer.js';
import type { AnalyzerReason } from './analyzer.js';
import type { DevServerLike } from './context.js';
import type { HmrRunner } from './hmr.js';
import { createArtifactIndex, type ArtifactIndex } from './indexes.js';
import type { HoudiniVuePluginOptions } from './options.js';

/** The `<gql>` block names of one `.vue` file, per request index. */
export interface BlockNames {
  /** Names keyed by the per-type index our own imports use. */
  readonly byType: ReadonlyMap<number, string | undefined>;
  /** Names keyed by the global custom-block index plugin-vue uses. */
  readonly byGlobal: ReadonlyMap<number, string | undefined>;
}

/** Shared plugin state, created by {@link createPluginState}. */
export interface PluginState {
  /** The user's plugin options. */
  readonly options: HoudiniVuePluginOptions;
  /** Project root, known after `config`/`configResolved`. */
  root: string;
  /** Whether Vite is building or serving. */
  command: 'build' | 'serve';
  /** The resolved config, or `undefined` when it could not be loaded. */
  config: ResolvedConfig | undefined;
  /** The load failure, re-thrown from `configResolved` unless codegen is skipped. */
  configError: unknown;
  /** The chosen SFC analyzer. */
  analyzer: SfcAnalyzer;
  /** Why the analyzer was chosen, for the one-time log line. */
  analyzerReason: AnalyzerReason;
  /** The installed Vize version, named by the seam guard. */
  vizeVersion: string | undefined;
  /** Whether a Vize plugin was found in the resolved plugin list. */
  hasVizePlugin: boolean;
  /** The artifact lookup the transform consults. */
  index: ArtifactIndex;
  /** `<gql>` block names per `.vue` file. */
  blocks: Map<string, BlockNames>;
  /** Hash per document name, for changed-artifact detection. */
  hashes: Map<string, string>;
  /** `.vue` files the codegen pass found `<gql>` blocks in. */
  gqlBlockFiles: Set<string>;
  /** `.vue` files at least one strategy handled. */
  handled: Set<string>;
  /** Document names per source file, for the HMR ownership rule. */
  documentFiles: Map<string, Set<string>>;
  /** Files the plugin wrote itself, with timestamps. */
  ownWrites: Map<string, number>;
  /** Where non-fatal diagnostics are printed, once a hook supplied a logger. */
  warn: ((message: string) => void) | undefined;
  /** The dev server, once `configureServer` ran. */
  server: DevServerLike | undefined;
  /** The HMR runner, once `configureServer` ran. */
  runner: HmrRunner | undefined;
}

/** Creates the shared state for one `houdiniVue()` call. */
export function createPluginState(options: HoudiniVuePluginOptions = {}): PluginState {
  return {
    options,
    root: process.cwd(),
    command: 'build',
    config: undefined,
    configError: undefined,
    analyzer: createVueAnalyzer(),
    analyzerReason: 'vize-not-in-plugin-list',
    vizeVersion: undefined,
    hasVizePlugin: false,
    index: createArtifactIndex([]),
    blocks: new Map(),
    hashes: new Map(),
    gqlBlockFiles: new Set(),
    handled: new Set(),
    documentFiles: new Map(),
    ownWrites: new Map(),
    warn: undefined,
    server: undefined,
    runner: undefined,
  };
}

/** The include globs the HMR ownership rule uses, with the config's own. */
export function includeGlobs(state: PluginState): readonly string[] {
  return state.config?.include ?? DEFAULT_INCLUDE;
}

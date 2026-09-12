/**
 * Real-build helpers for the fixture projects: `mkdtemp` + `vite.build()` with
 * `plugins: [houdiniVue({ config }), vue()]`, the shape the adversarial review
 * used for its Vite probes (`research/review-slice25-adversarial.md` §1.3).
 */

import { readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import { TraceMap } from '@jridgewell/trace-mapping';
import vue from '@vitejs/plugin-vue';
import { build, type Plugin } from 'vite';

import { houdiniVue, type HoudiniVuePluginOptions } from '../../src/index.js';

import type { TempProject } from './fixtures.js';

/** The directory of the workspace's `vue` package, for the fixture's alias. */
export function vueDirectory(): string {
  const entry = createRequire(import.meta.url).resolve('vue');
  return dirname(entry).endsWith('dist') ? dirname(dirname(entry)) : dirname(entry);
}

/** What one fixture build served, as seen from the module graph. */
export interface BuildRecord {
  /** Every module id the build graph holds that our plugin owns. */
  readonly ids: readonly string[];
  /** The served code per id, when the bundler exposes it. */
  readonly code: ReadonlyMap<string, string>;
}

/** Options for {@link buildProject}. */
export interface BuildProjectOptions {
  /** Entry point, project-relative. Defaults to `src/main.ts`. */
  readonly input?: string;
  /** Emit source maps, so {@link readBundleWithMap} can read them. */
  readonly sourcemap?: boolean;
  /** Options handed to `houdiniVue()`; the fixture project config by default. */
  readonly pluginOptions?: HoudiniVuePluginOptions;
}

/**
 * Builds a fixture project into `dist` with the two plugins, exactly as an app
 * would, and returns what our block modules served. A third pass-through plugin
 * records the graph: the fixture app cannot assert on a document binding the
 * rewrite left unused, so the served module is inspected directly.
 */
export async function buildProject(
  project: TempProject,
  options: BuildProjectOptions = {},
): Promise<BuildRecord> {
  const ids: string[] = [];
  const code = new Map<string, string>();
  const recorder: Plugin = {
    name: 'houdini-vue:test-recorder',
    generateBundle() {
      for (const id of this.getModuleIds()) {
        // Vite's own resolver usually claims the `?vue&type=gql` request first
        // and keeps the file-with-query id, so both id shapes are recorded.
        if (!id.includes('houdini-vue:block:') && !/[?&]type=gql(?:&|$)/.test(id)) {
          continue;
        }
        ids.push(id);
        const served = this.getModuleInfo(id)?.code;
        if (typeof served === 'string') {
          code.set(id, served);
        }
      }
    },
  };

  await build({
    root: project.dir,
    configFile: false,
    logLevel: 'silent',
    plugins: [
      houdiniVue(options.pluginOptions ?? { config: { schema: './schema.graphql' } }),
      vue(),
      recorder,
    ],
    resolve: { alias: { vue: vueDirectory() } },
    build: {
      outDir: 'dist',
      minify: false,
      sourcemap: options.sourcemap === true,
      rollupOptions: { input: join(project.dir, options.input ?? 'src/main.ts') },
    },
  });

  return { ids, code };
}

/** The project-relative posix paths of a fixture build's JS chunks. */
async function jsChunks(project: TempProject): Promise<readonly string[]> {
  const assets = await readdir(join(project.dir, 'dist/assets')).catch(() => [] as string[]);
  const files = await readdir(join(project.dir, 'dist')).catch(() => [] as string[]);
  return [
    ...files.filter((file) => file.endsWith('.js')).map((file) => `dist/${file}`),
    ...assets.filter((file) => file.endsWith('.js')).map((file) => `dist/assets/${file}`),
  ];
}

/** Reads the single JS chunk a fixture build produced. */
export async function readBundle(project: TempProject): Promise<string> {
  const first = (await jsChunks(project))[0];
  if (first === undefined) {
    throw new Error('the fixture build produced no JS chunk');
  }
  return project.read(first);
}

/** One JS chunk and the source map a `sourcemap: true` build wrote next to it. */
export interface BundleWithMap {
  /** The chunk's code. */
  readonly code: string;
  /** The chunk's source map, ready for `originalPositionFor`. */
  readonly map: TraceMap;
}

/** Reads the JS chunk and its source map from a `sourcemap: true` fixture build. */
export async function readBundleWithMap(project: TempProject): Promise<BundleWithMap> {
  const first = (await jsChunks(project))[0];
  if (first === undefined) {
    throw new Error('the fixture build produced no JS chunk');
  }
  return { code: await project.read(first), map: new TraceMap(await project.read(`${first}.map`)) };
}

/** How often `needle` occurs in `haystack`. */
export function countOccurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

/** The hash of a generated artifact, read from disk. */
export function hashOf(artifact: string): string {
  const match = /"hash": "(?<hash>[0-9a-f]+)"/.exec(artifact);
  if (match?.groups?.['hash'] === undefined) {
    throw new Error('the artifact has no hash');
  }
  return match.groups['hash'];
}

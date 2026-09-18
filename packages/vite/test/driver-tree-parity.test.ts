/**
 * The two drivers write one tree.
 *
 * `@flamme/vite`'s codegen pass (`runCodegen` + `writeRoutes`, what `flamme()` runs)
 * and `flamme generate` (the CLI, which drives `generate()`) must produce the same
 * `.flamme`, byte for byte: a dev-server run and a CLI run of the same project are
 * interchangeable, and a tree one of them leaves behind has to type-check.
 *
 * The route modules are the Vite plugin's own output. A project gets them from
 * `flamme generate` too when its `flamme.config.ts` registers `flammeRoutesPlugin()`
 * (both apps do): the plugin's `routeDocuments` and `beforeEmit` hooks plan the same
 * table the Vite driver writes. Without that registration the CLI has no route pass at
 * all - `vite.config.ts` is not read by the CLI - so a project that relies on
 * `flamme()` for `$flamme/routes` must register the plugin; the second test pins that
 * difference so it cannot become a silent one.
 */

import { readdir, readFile, rm } from 'node:fs/promises';
import { join, relative } from 'node:path';

import { generate, loadConfig } from '@flamme/core';
import { describe, expect, it } from 'vitest';

import { runCodegen } from '../src/codegen.js';
import { writeRoutes } from '../src/routes.js';
import { FIXTURE_SCHEMA, createTempProject, type TempProject } from './helpers/fixtures.js';

const PAGE = [
  '<script setup lang="ts">',
  'const page = {}',
  '</script>',
  '',
  '<template><div /></template>',
  '',
].join('\n');

const PAGE_QUERY = ['query Home {', '  species(id: 1) {', '    id', '    name', '  }', '}', ''].join(
  '\n',
);

/** The fixture config, with or without the routes plugin the two apps register. */
function configSource(withRoutesPlugin: boolean): string {
  return [
    "import { flammeRoutesPlugin } from '@flamme/vite'",
    'export default {',
    "  schema: './schema.graphql',",
    "  include: ['src/**/*.{vue,ts,gql}'],",
    "  runtimeDir: '.flamme',",
    ...(withRoutesPlugin ? ['  plugins: [flammeRoutesPlugin()],'] : []),
    '}',
    '',
  ].join('\n');
}

/** Orders `[path, contents]` pairs by path, so two trees compare entry for entry. */
function byPath(left: [string, string], right: [string, string]): number {
  return left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0;
}

/** One generated tree, keyed by path relative to `runtimeDir`. */
async function tree(root: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  const visit = async (directory: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
      const absolute = join(directory, entry.name);
      if (entry.isDirectory()) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- one small tree per test
        await visit(absolute);
      } else {
        files.set(
          relative(root, absolute).replaceAll('\\', '/'),
          // oxlint-disable-next-line eslint/no-await-in-loop -- one small tree per test
          await readFile(absolute, 'utf8'),
        );
      }
    }
  };
  await visit(root);
  return files;
}

/** A project with one page, its document and the schema. */
async function project(withRoutesPlugin: boolean): Promise<TempProject> {
  return createTempProject([
    { path: 'flamme.config.ts', content: configSource(withRoutesPlugin) },
    { path: 'schema.graphql', content: FIXTURE_SCHEMA },
    { path: 'src/pages/index/+page.vue', content: PAGE },
    { path: 'src/pages/index/+page.gql', content: PAGE_QUERY },
  ]);
}

describe('the Vite driver and the CLI driver', () => {
  it('write the same tree for a project that registers the routes plugin', async () => {
    const created = await project(true);
    try {
      const config = await loadConfig(created.dir);
      const run = await runCodegen({ config, cache: {} });
      await writeRoutes(run.routes, config.runtimeDir);
      const viteTree = await tree(config.runtimeDir);
      // The route table is what this comparison is about: without it the comparison
      // would pass on an empty diff of the wrong thing.
      expect([...viteTree.keys()]).toContain('routes.ts');
      expect([...viteTree.keys()]).toContain('auto-routes.ts');

      await rm(config.runtimeDir, { recursive: true, force: true });
      await generate(config);
      const cliTree = await tree(config.runtimeDir);
      expect([...cliTree.keys()].toSorted()).toEqual([...viteTree.keys()].toSorted());
      expect([...cliTree.entries()].toSorted(byPath)).toEqual([...viteTree.entries()].toSorted(byPath));
    } finally {
      await created.cleanup();
    }
  });

  it('leaves the route modules to the Vite driver when the config does not register it', async () => {
    const created = await project(false);
    try {
      const config = await loadConfig(created.dir);
      const run = await runCodegen({ config, cache: {} });
      await writeRoutes(run.routes, config.runtimeDir);
      const viteTree = await tree(config.runtimeDir);

      await rm(config.runtimeDir, { recursive: true, force: true });
      await generate(config);
      const cliTree = await tree(config.runtimeDir);

      const routeFiles = ['routes.ts', 'auto-routes.ts', 'records.ts'];
      for (const file of routeFiles) {
        expect(viteTree.has(file)).toBe(true);
        expect(cliTree.has(file)).toBe(false);
      }
      // The Vite driver also owns the per-record modules of the records that declare a query, and
      // the composed artifact of every composing record: the CLI driver without the routes plugin
      // runs neither pass.
      const routeOwned = (key: string): boolean =>
        routeFiles.includes(key) ||
        key.startsWith('records/') ||
        /^artifacts\/Route[^/]*\.ts$/u.test(key);
      const routeOwnedFiles = [...viteTree.keys()].filter((key) => routeOwned(key));
      expect(routeOwnedFiles.length).toBeGreaterThan(0);
      expect(routeOwnedFiles.filter((key) => cliTree.has(key))).toEqual([]);
      // Everything else is the compiler's, and it is identical.
      const rest = [...viteTree.keys()].filter((key) => !routeOwned(key)).toSorted();
      expect([...cliTree.keys()].toSorted()).toEqual(rest);
    } finally {
      await created.cleanup();
    }
  });
});

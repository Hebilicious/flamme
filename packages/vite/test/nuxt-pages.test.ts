/**
 * The Vite half of a Nuxt pages tree (`routing.convention: 'nuxt'`).
 *
 * Two jobs: the transform adds a page's generated loaders to the page component's non-setup
 * `<script>` block (where vue-router's `DataLoaderPlugin` collects a lazy page's loaders), and one
 * codegen pass over a real Nuxt-shaped project writes the page modules, the registry and the inert
 * `auto-routes` shim, then prunes the page module of a page that lost its document.
 */
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  createPluginState,
  generateProject,
  runBuildStart,
  runConfig,
  runConfigResolved,
  runConfigureServer,
  runTransform,
} from '../src/actions.js';
import type { DevServerLike, PluginContextLike } from '../src/context.js';
import { projectDocuments, runCodegen } from '../src/codegen.js';
import { loadProjectConfig } from '../src/options.js';
import { rewriteFile } from '../src/rewrite.js';
import { index } from './helpers/fixtures.js';

const EXPORTS = { specifier: '$flamme/pages/species__id_', names: ['useFlammePage'] } as const;

describe('rewriteFile: the loaders a Nuxt page exports', () => {
  it('adds the export to the page’s own non-setup <script> block', () => {
    const page = [
      '<script lang="ts">',
      "import { useNote } from '~/loaders/note'",
      'export { useNote }',
      '</script>',
      '',
      '<script setup lang="ts">',
      'const { data } = usePageQuery()',
      '</script>',
      '',
    ].join('\n');
    const result = rewriteFile(page, {
      filename: '/app/app/pages/species/[id].vue',
      relativePath: 'app/pages/species/[id].vue',
      index: index(),
      pageExports: EXPORTS,
    });
    expect(result.changed).toBe(true);
    expect(result.code).toBe(
      page.replace(
        'export { useNote }\n</script>',
        "export { useNote }\n\nimport { useFlammePage } from '$flamme/pages/species__id_'\nexport { useFlammePage }\n</script>",
      ),
    );
  });

  it('creates a <script> block in the setup block’s language when the page has none', () => {
    const page = '<script setup lang="ts">\nconst { data } = usePageQuery()\n</script>\n';
    const result = rewriteFile(page, {
      filename: '/app/app/pages/species/[id].vue',
      relativePath: 'app/pages/species/[id].vue',
      index: index(),
      pageExports: { specifier: EXPORTS.specifier, names: ['useFlammePage', 'useFlammePage2'] },
    });
    expect(result.code).toBe(
      '<script lang="ts">\nimport { useFlammePage, useFlammePage2 } from \'$flamme/pages/species__id_\'\n' +
        `export { useFlammePage, useFlammePage2 }\n</script>\n${page}`,
    );
  });

  it('writes a plain <script> for a page with no script at all, and appends to a compiled module', () => {
    const template = '<template><p /></template>\n';
    const plain = rewriteFile(template, {
      filename: '/app/app/pages/about.vue',
      relativePath: 'app/pages/about.vue',
      index: index(),
      pageExports: EXPORTS,
    });
    expect(plain.code.startsWith('<script>\nimport { useFlammePage }')).toBe(true);

    const compiled = rewriteFile('export default {}\n', {
      filename: '/app/app/pages/about.vue.ts',
      relativePath: 'app/pages/about.vue',
      index: index(),
      pageExports: EXPORTS,
    });
    expect(compiled.code).toBe(
      "export default {}\n\nimport { useFlammePage } from '$flamme/pages/species__id_'\nexport { useFlammePage }\n",
    );
  });

  it('changes nothing without exports to add', () => {
    const page = '<template><p /></template>\n';
    const result = rewriteFile(page, {
      filename: '/app/app/pages/about.vue',
      relativePath: 'app/pages/about.vue',
      index: index(),
      pageExports: { specifier: EXPORTS.specifier, names: [] },
    });
    expect(result.changed).toBe(false);
  });
});

/** The temp projects this suite creates, removed after each test. */
const created: string[] = [];

afterEach(async () => {
  await Promise.all(created.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const SCHEMA =
  'type Query { species(id: Int!): Species site: String }\ntype Species { id: ID! name: String! }\n';

/** Writes a Nuxt-shaped project into a temp directory. */
async function project(files: Readonly<Record<string, string>>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'flamme-nuxt-'));
  created.push(dir);
  await Promise.all(
    Object.entries(files).map(async ([path, content]) => {
      const target = join(dir, path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, content, 'utf8');
    }),
  );
  return dir;
}

describe('one codegen pass over a Nuxt pages tree', () => {
  it('writes the page modules, the registry and the inert shim, then prunes a page that lost its document', async () => {
    const dir = await project({
      'schema.graphql': SCHEMA,
      'flamme.config.ts':
        "export default { schemaPath: './schema.graphql', include: ['app/**/*.{vue,gql}'], routing: { pagesDir: 'app/pages', convention: 'nuxt' } }\n",
      'app/layouts/default.vue': '<template><slot /></template>\n',
      'app/layouts/default.layout.gql': 'query LayoutChrome { site }\n',
      'app/pages/index.vue': '<template><p /></template>\n',
      'app/pages/index.page.ts':
        "import { graphql } from '$flamme';\nexport const Page = graphql`query Home { species(id: 1) { id } }`;\n",
      'app/pages/species/[id].vue': '<template><p /></template>\n',
      'app/pages/species/[id].page.gql':
        'query Species($id: Int!) { species(id: $id) { id name } }\n',
      'app/pages/moves/[id].vue': '<template><p /></template>\n',
      'app/pages/moves/[id].page.gql': 'query Move($id: Int!) { species(id: $id) { id } }\n',
      'app/pages/blank.vue': '<script setup>definePageMeta({ layout: false })</script>\n',
    });
    const run = await generateProject(dir);
    expect([...run.routes.records.values()].map((record) => record.specifier).toSorted()).toEqual([
      '$flamme/pages/index',
      '$flamme/pages/moves__id_',
      '$flamme/pages/species__id_',
    ]);
    const runtime = join(dir, '.flamme');
    expect((await readdir(join(runtime, 'pages'))).toSorted()).toEqual([
      'index.ts',
      'moves__id_.ts',
      'species__id_.ts',
    ]);
    expect(await readFile(join(runtime, 'pages/index.ts'), 'utf8')).toContain(
      "['LayoutChrome', 'Home']",
    );
    expect(await readFile(join(runtime, 'routes.ts'), 'utf8')).toContain(
      'registerFlammePages(flammePages)',
    );
    expect(await readFile(join(runtime, 'auto-routes.ts'), 'utf8')).toContain('export {}');

    await rm(join(dir, 'app/pages/moves/[id].page.gql'));
    await rm(join(dir, 'app/layouts/default.layout.gql'));
    await generateProject(dir);
    expect((await readdir(join(runtime, 'pages'))).toSorted()).toEqual([
      'index.ts',
      'species__id_.ts',
    ]);
  });
});

describe('a change-set pass', () => {
  it('plans the pages from the whole project, not from the changed file alone', async () => {
    const dir = await project({
      'schema.graphql': SCHEMA,
      'flamme.config.ts':
        "export default { schemaPath: './schema.graphql', include: ['app/**/*.{vue,gql}'], routing: { pagesDir: 'app/pages', convention: 'nuxt' } }\n",
      'app/pages/index.vue': '<template><p /></template>\n',
      'app/pages/index.page.gql': 'query Home { site }\n',
      'app/pages/species/[id].vue': '<template><p /></template>\n',
      'app/pages/species/[id].page.gql':
        'query Species($id: Int!) { species(id: $id) { id name } }\n',
    });
    const config = await loadProjectConfig(dir, {});
    const cache = {};
    await runCodegen({ config, cache });
    await writeFile(
      join(dir, 'app/pages/species/[id].page.gql'),
      'query Species($id: Int!) { species(id: $id) { id } }\n',
      'utf8',
    );
    const changed = await runCodegen({
      config,
      cache,
      files: ['app/pages/species/[id].page.gql'],
    });
    expect(changed.routes.plan.routes.map((route) => [route.name, route.loaders.length])).toEqual([
      ['index.vue', 1],
      ['species/[id].vue', 1],
    ]);
    expect([...changed.routes.files.keys()]).toContain('pages/index.ts');
  });

  it('replaces the changed files’ documents and keeps the rest', () => {
    const home = { relativePath: 'a.gql', name: 'Home' };
    const old = { relativePath: 'b.gql', name: 'Old' };
    const fresh = { relativePath: 'b.gql', name: 'New' };
    const gone = { relativePath: 'c.gql', name: 'Gone' };
    const previous = [home, old, gone];
    const extracted = [fresh];
    expect(projectDocuments(previous, extracted, ['b.gql', 'c.gql'])).toEqual([home, fresh]);
    expect(projectDocuments(undefined, extracted, ['b.gql'])).toBe(extracted);
    expect(projectDocuments(previous, extracted, undefined)).toBe(extracted);
  });
});

function expectInjectedLoader(code: string | undefined, specifier: string): void {
  expect(code).toMatch(
    new RegExp(`import\\s*\\{\\s*useFlammePage\\s*\\}\\s*from\\s*['"]${specifier}['"]`, 'u'),
  );
  expect(code).toMatch(/export\s*\{\s*useFlammePage\s*\}/u);
}

/** A plugin-context stand-in. */
function context(): PluginContextLike {
  return {
    warn: () => undefined,
    error: (message: string): never => {
      throw new Error(message);
    },
    addWatchFile: () => undefined,
    getModuleIds: () => [][Symbol.iterator](),
  };
}

describe('the plugin over a Nuxt pages tree', () => {
  it('exports a page’s loaders from its component, types its usePageQuery, and leaves a carrier untyped', async () => {
    const page =
      '<script setup lang="ts">\nimport { usePageQuery } from \'@flamme-graphql/router/auto\'\nconst { data } = usePageQuery()\n</script>\n';
    const dir = await project({
      'schema.graphql': SCHEMA,
      'flamme.config.ts':
        "export default { schemaPath: './schema.graphql', include: ['app/**/*.{vue,gql}'], routing: { pagesDir: 'app/pages', convention: 'nuxt' } }\n",
      'app/pages/species.vue': page,
      'app/pages/species.page.gql': 'query Chrome { site }\n',
      'app/pages/species/index.vue': page,
      'app/pages/species/[id].vue': page,
      'app/pages/species/[id].page.gql':
        'query Species($id: Int!) { species(id: $id) { id name } }\n',
      'app/components/Card.vue': page,
    });
    const state = createPluginState({ virtual: false });
    await runConfig(state, { root: dir });
    await runConfigResolved(state, {
      root: dir,
      command: 'build',
      isProduction: true,
      plugins: [],
      logger: { info: () => undefined, warn: () => undefined },
    });
    const ctx = context();
    await runBuildStart(state, ctx);

    const child = await runTransform(state, ctx, page, join(dir, 'app/pages/species/[id].vue'));
    expect(child?.code).toContain("import { usePageQuery } from '$flamme/pages/species__id_'");
    expect(child?.code).toContain(
      "import { useFlammePage } from '$flamme/pages/species__id_'\nexport { useFlammePage }",
    );

    const carrier = await runTransform(state, ctx, page, join(dir, 'app/pages/species/index.vue'));
    expect(carrier?.code).toContain("import { usePageQuery } from '@flamme-graphql/router/auto'");
    expect(carrier?.code).toContain("import { useFlammePage } from '$flamme/pages/species_index'");

    const component = await runTransform(state, ctx, page, join(dir, 'app/components/Card.vue'));
    expect(component).toBeNull();
  });

  it('appends exported page loaders to .ts/.tsx/.js/.jsx/.mjs Nuxt pages and excludes *.page.ts / *.layout.ts', async () => {
    const scriptPage =
      "import { usePageQuery } from '@flamme-graphql/router/auto'\nexport default { setup() { return usePageQuery() } }\n";
    const pageModule =
      "import { graphql } from '$flamme'\nexport const Page = graphql`query About { site }`\n";
    const layoutModule =
      "import { graphql } from '$flamme'\nexport const Page = graphql`query LayoutChrome { site }`\n";
    const dir = await project({
      'schema.graphql': SCHEMA,
      'flamme.config.ts':
        "export default { schemaPath: './schema.graphql', include: ['app/**/*.{vue,ts,tsx,js,jsx,mjs,gql}'], routing: { pagesDir: 'app/pages', layoutsDir: 'app/layouts', convention: 'nuxt' } }\n",
      'app/layouts/default.vue': '<template><slot /></template>\n',
      'app/layouts/default.layout.ts': layoutModule,
      'app/pages/species/[id].tsx': scriptPage,
      'app/pages/species/[id].page.gql':
        'query Species($id: Int!) { species(id: $id) { id name } }\n',
      'app/pages/about.ts': scriptPage,
      'app/pages/about.page.ts': pageModule,
      'app/pages/widget.jsx': scriptPage,
      'app/pages/widget.page.gql': 'query Widget { site }\n',
      'app/pages/legacy.js': scriptPage,
      'app/pages/legacy.page.gql': 'query Legacy { site }\n',
      'app/pages/esm.mjs': 'export default {}\n',
    });
    const state = createPluginState({ virtual: false });
    await runConfig(state, { root: dir });
    await runConfigResolved(state, {
      root: dir,
      command: 'build',
      isProduction: true,
      plugins: [],
      logger: { info: () => undefined, warn: () => undefined },
    });
    const ctx = context();
    await runBuildStart(state, ctx);

    const tsxPage = await runTransform(
      state,
      ctx,
      scriptPage,
      join(dir, 'app/pages/species/[id].tsx'),
    );
    expect(tsxPage?.code).toMatch(
      /import\s*\{\s*usePageQuery\s*\}\s*from\s*['"]\$flamme\/pages\/species__id_['"]/u,
    );
    expectInjectedLoader(tsxPage?.code, '\\$flamme/pages/species__id_');

    const tsPage = await runTransform(state, ctx, scriptPage, join(dir, 'app/pages/about.ts'));
    expect(tsPage?.code).toMatch(
      /import\s*\{\s*usePageQuery\s*\}\s*from\s*['"]\$flamme\/pages\/about['"]/u,
    );
    expectInjectedLoader(tsPage?.code, '\\$flamme/pages/about');

    const jsxPage = await runTransform(state, ctx, scriptPage, join(dir, 'app/pages/widget.jsx'));
    expect(jsxPage?.code).toMatch(
      /import\s*\{\s*usePageQuery\s*\}\s*from\s*['"]\$flamme\/pages\/widget['"]/u,
    );
    expectInjectedLoader(jsxPage?.code, '\\$flamme/pages/widget');

    const jsPage = await runTransform(state, ctx, scriptPage, join(dir, 'app/pages/legacy.js'));
    expect(jsPage?.code).toMatch(
      /import\s*\{\s*usePageQuery\s*\}\s*from\s*['"]\$flamme\/pages\/legacy['"]/u,
    );
    expectInjectedLoader(jsPage?.code, '\\$flamme/pages/legacy');

    const mjsCarrier = await runTransform(
      state,
      ctx,
      'export default {}\n',
      join(dir, 'app/pages/esm.mjs'),
    );
    expectInjectedLoader(mjsCarrier?.code, '\\$flamme/pages/esm');

    expect(state.recordModules.has(join(dir, 'app/pages/about.page.ts'))).toBe(false);
    expect(state.recordModules.has(join(dir, 'app/layouts/default.layout.ts'))).toBe(false);
  });
});

describe('a page document edited under the dev server', () => {
  it('recomposes the page’s request from the edited document and keeps every other page', async () => {
    const dir = await project({
      'schema.graphql': SCHEMA,
      'flamme.config.ts':
        "export default { schemaPath: './schema.graphql', include: ['app/**/*.{vue,gql}'], routing: { pagesDir: 'app/pages', convention: 'nuxt' } }\n",
      'app/pages/index.vue': '<template><p /></template>\n',
      'app/pages/index.page.gql': 'query Home { site }\n',
      'app/pages/species/[id].vue': '<template><p /></template>\n',
      'app/pages/species/[id].page.gql': 'query Species($id: Int!) { species(id: $id) { id } }\n',
    });
    const state = createPluginState({ virtual: false });
    await runConfig(state, { root: dir });
    await runConfigResolved(state, {
      root: dir,
      command: 'serve',
      isProduction: false,
      plugins: [],
      logger: { info: () => undefined, warn: () => undefined },
    });
    const server: DevServerLike = {
      watcher: { on: () => undefined },
      moduleGraph: { invalidateModule: () => undefined, getModulesByFile: () => undefined },
      ws: { send: () => undefined },
    };
    await runConfigureServer(state, server, context());

    const document = join(dir, 'app/pages/species/[id].page.gql');
    await writeFile(
      document,
      'query Species($id: Int!) { site species(id: $id) { id } }\n',
      'utf8',
    );
    state.runner?.enqueue({ file: document, type: 'update' });
    await state.runner?.flush();

    const pages = (await readdir(join(dir, '.flamme/pages'))).toSorted();
    expect(pages).toEqual(['index.ts', 'species__id_.ts']);
    const composed = (await readdir(join(dir, '.flamme/artifacts'))).find((file) =>
      file.startsWith('Routespecies'),
    );
    expect(await readFile(join(dir, '.flamme/artifacts', composed ?? ''), 'utf8')).toContain(
      'site',
    );
  });
});

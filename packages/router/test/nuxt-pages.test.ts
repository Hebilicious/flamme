/**
 * A Nuxt `pages/` directory, planned and emitted (`routing.convention: 'nuxt'`).
 *
 * The planner reads the tree with Nuxt's file rules: a page nests under the page named after its
 * directory, `[id]`/`[[id]]`/`[...slug]` are params, `index` and `(group)` add no segment, and a
 * page's query is the document beside it with the page's own name. The plan is the ordinary
 * `RoutePlan`, so `planComposition` merges a parent page's document with its child's unchanged. The
 * emitter writes one loader module per page and the registry that registers them.
 */
import { resolveConfig, type RawDocument } from '@flamme-graphql/core';
import { parse } from 'graphql';
import { describe, expect, it } from 'vitest';

import { emitPlanModules } from '../src/codegen.js';
import { composedRecordsOf, planComposition } from '../src/compose-documents.js';
import { emitNuxtPagesModule, pageKeyOf } from '../src/nuxt-module.js';
import { nuxtPathOf, parseNuxtSegment, staticNuxtLayoutOf } from '../src/nuxt-plan.js';
import { planRoutes, type RoutePlan } from '../src/routes-plan.js';

const SCHEMA =
  'type Query { site: String nav: String species(id: Int!): Species list(gen: Int!): [Species] } type Species { id: ID name: String }';

/** One extracted document, the way `extractProject` reports it. */
function document(relativePath: string, raw: string, client?: string): RawDocument {
  const ast = parse(raw);
  const definition = ast.definitions[0];
  const name =
    definition !== undefined && 'name' in definition && definition.name !== undefined
      ? definition.name.value
      : '';
  const kind = raw.trimStart().startsWith('fragment') ? 'fragment' : 'query';
  return {
    name,
    kind,
    raw,
    file: `/app/${relativePath}`,
    relativePath,
    surface: 'file',
    offset: 0,
    start: 0,
    end: raw.length,
    sourceOffsets: [],
    ast,
    source: raw,
    ...(client === undefined ? {} : { client }),
  };
}

const CONFIG = resolveConfig(
  {
    schema: SCHEMA,
    include: ['app/**/*'],
    routing: { pagesDir: 'app/pages', convention: 'nuxt' },
  },
  '/app',
);

/** The tree every test plans: a dex, a param page, a parent with children, a group and a catch-all. */
const FILES: Readonly<Record<string, string>> = {
  '/app/app/pages/index.vue': '<template />',
  '/app/app/pages/species/[id].vue': '<template />',
  '/app/app/pages/generation.vue': '<template />',
  '/app/app/pages/generation/index.vue': '<template />',
  '/app/app/pages/generation/[gen].vue': '<template />',
  '/app/app/pages/generation/[gen]/moves.vue': '<template />',
  '/app/app/pages/(admin)/settings.vue': '<template />',
  '/app/app/pages/[...slug].vue': '<template />',
  '/app/app/pages/about.client.vue': '<template />',
  '/app/app/pages/notes.ts': 'export default {}',
};

const DOCUMENTS: readonly RawDocument[] = [
  document('app/pages/index.page.gql', 'query Home { site }'),
  document(
    'app/pages/species/[id].page.gql',
    'query Species($id: Int!) { species(id: $id) { id name } }',
  ),
  document('app/pages/species/Search.gql', 'query SpeciesSearch { site }'),
  document('app/pages/generation.page.gql', 'query Chrome { site }'),
  document(
    'app/pages/generation/[gen].page.gql',
    'query Generation($gen: Int!) { list(gen: $gen) { id } }',
  ),
];

/** Plans {@link FILES} against the given documents. */
function planOf(
  documents: readonly RawDocument[] = DOCUMENTS,
  artifacts?: readonly string[],
): RoutePlan {
  return planRoutes({
    config: CONFIG,
    projectDir: '/app',
    runtimeDir: '/app/.flamme',
    files: FILES,
    documents,
    ...(artifacts === undefined ? {} : { artifacts }),
  });
}

describe('Nuxt segments', () => {
  it('parses every Nuxt spelling into a vue-router pattern and its params', () => {
    expect(parseNuxtSegment('[id]')).toEqual({
      pattern: ':id',
      params: [{ name: 'id', optional: false, catchAll: false }],
    });
    expect(parseNuxtSegment('[[id]]')).toEqual({
      pattern: ':id?',
      params: [{ name: 'id', optional: true, catchAll: false }],
    });
    expect(parseNuxtSegment('[...slug]')).toEqual({
      pattern: ':slug(.*)*',
      params: [{ name: 'slug', optional: false, catchAll: true }],
    });
    expect(parseNuxtSegment('post-[id]')).toEqual({
      pattern: 'post-:id',
      params: [{ name: 'id', optional: false, catchAll: false }],
    });
    expect(parseNuxtSegment('index')).toEqual({ pattern: '', params: [] });
    expect(parseNuxtSegment('(admin)')).toEqual({ pattern: '', params: [] });
    expect(parseNuxtSegment('about')).toEqual({ pattern: 'about', params: [] });
    expect(nuxtPathOf('index').path).toBe('/');
    expect(nuxtPathOf('generation/[gen]/moves').path).toBe('/generation/:gen/moves');
  });
});

describe('planning a Nuxt pages tree', () => {
  it('plans one record per page (.vue and script), nested the way Nuxt nests them', () => {
    const plan = planOf();
    expect(plan.convention).toBe('nuxt');
    expect(
      plan.routes.map((route) => [route.name, route.path, route.parent, route.segment]),
    ).toEqual([
      ['(admin)/settings.vue', '/settings', undefined, '/settings'],
      ['[...slug].vue', '/:slug(.*)*', undefined, '/:slug(.*)*'],
      ['about.client.vue', '/about', undefined, '/about'],
      ['generation.vue', '/generation', undefined, '/generation'],
      ['generation/[gen].vue', '/generation/:gen', 'generation.vue', ':gen'],
      ['generation/[gen]/moves.vue', '/generation/:gen/moves', 'generation/[gen].vue', 'moves'],
      ['generation/index.vue', '/generation', 'generation.vue', ''],
      ['index.vue', '/', undefined, '/'],
      ['notes.ts', '/notes', undefined, '/notes'],
      ['species/[id].vue', '/species/:id', undefined, '/species/:id'],
    ]);
    const generation = plan.routes.find((route) => route.name === 'generation.vue');
    expect(generation?.children).toEqual(['generation/[gen].vue', 'generation/index.vue']);
    expect(plan.roots).toContain('index.vue');
    expect(plan.warnings).toEqual([]);
  });

  it('gives a page the .page.gql beside it, ignores plain .gql, and coerces params', () => {
    const plan = planOf();
    const species = plan.routes.find((route) => route.name === 'species/[id].vue');
    expect(species?.loaders).toEqual([
      {
        document: 'Species',
        variables: [expect.objectContaining({ name: 'id', type: 'Int!' })],
        params: [{ variable: 'id', param: 'id', coercion: 'int', required: true }],
        surface: 'file',
        source: 'app/pages/species/[id].page.gql',
      },
    ]);
    const moves = plan.routes.find((route) => route.name === 'generation/[gen]/moves.vue');
    expect(moves?.loaders).toEqual([]);
    expect(moves?.params.map((param) => param.name)).toEqual(['gen']);
    const standalone = planOf([document('app/pages/index.gql', 'query Standalone { site }')]);
    expect(standalone.routes.find((route) => route.name === 'index.vue')?.loaders).toEqual([]);
  });

  it('resolves programmatic .page.ts and static app/layouts/*.layout.{gql,ts} composition', () => {
    expect(staticNuxtLayoutOf('<template />')).toEqual({ kind: 'default' });
    expect(
      staticNuxtLayoutOf('<script setup>definePageMeta({ layout: "admin" })</script>'),
    ).toEqual({
      kind: 'static',
      name: 'admin',
    });
    expect(staticNuxtLayoutOf('<script setup>definePageMeta({ layout: false })</script>')).toEqual({
      kind: 'none',
    });
    expect(
      staticNuxtLayoutOf('<script setup>definePageMeta({ layout: currentLayout })</script>'),
    ).toEqual({ kind: 'dynamic' });
    expect(staticNuxtLayoutOf('<script setup>definePageMeta({ layout })</script>')).toEqual({
      kind: 'dynamic',
    });
    expect(staticNuxtLayoutOf('<script setup>definePageMeta({ ...meta })</script>')).toEqual({
      kind: 'dynamic',
    });
    expect(
      staticNuxtLayoutOf('<script setup>definePageMeta({ layout: "admin", ...meta })</script>'),
    ).toEqual({ kind: 'dynamic' });
    expect(
      staticNuxtLayoutOf('<script setup>definePageMeta({ ...meta, layout: "admin" })</script>'),
    ).toEqual({ kind: 'static', name: 'admin' });
    expect(staticNuxtLayoutOf('<script setup>definePageMeta(meta)</script>')).toEqual({
      kind: 'dynamic',
    });
    expect(
      staticNuxtLayoutOf(
        '<template><!-- definePageMeta({ layout: "fake" }) --><p>definePageMeta({ layout: "fake" })</p></template><script setup>definePageMeta({ layout: "admin" })</script>',
      ),
    ).toEqual({ kind: 'static', name: 'admin' });
    expect(
      staticNuxtLayoutOf(
        '<script setup>\n// definePageMeta({ layout: "fake" })\nconst note = "definePageMeta({ layout: \'fake\' })";\ndefinePageMeta({ layout: "admin" });\n</script>',
      ),
    ).toEqual({ kind: 'static', name: 'admin' });

    const pageModuleSource =
      "import { graphql } from '$flamme';\nexport const Page = graphql`query AboutPage { site }`;";
    const adminLayoutModuleSource =
      "import { graphql } from '$flamme';\nexport const Page = graphql`query AdminChrome { nav }`;";
    const files: Readonly<Record<string, string>> = {
      '/app/app/layouts/default.vue': '<template><slot /></template>',
      '/app/app/layouts/admin.vue': '<template><slot /></template>',
      '/app/app/layouts/admin.layout.ts': adminLayoutModuleSource,
      '/app/app/pages/index.vue': '<template />',
      '/app/app/pages/about.vue': '<script setup>definePageMeta({ layout: "admin" })</script>',
      '/app/app/pages/about.page.ts': pageModuleSource,
      '/app/app/pages/blank.vue': '<script setup>definePageMeta({ layout: false })</script>',
      '/app/app/pages/dynamic.vue': '<script setup>definePageMeta({ layout: picked })</script>',
    };
    const docs: readonly RawDocument[] = [
      document('app/layouts/default.layout.gql', 'query DefaultChrome { site }'),
      { ...document('app/layouts/admin.layout.ts', 'query AdminChrome { nav }'), surface: 'tag' },
      document('app/pages/index.page.gql', 'query Home { nav }'),
      { ...document('app/pages/about.page.ts', 'query AboutPage { site }'), surface: 'tag' },
    ];
    const plan = planRoutes({
      config: CONFIG,
      projectDir: '/app',
      runtimeDir: '/app/.flamme',
      files,
      documents: docs,
    });
    expect(plan.warnings).toEqual([]);
    expect(plan.routes.find((route) => route.name === 'index.vue')?.parent).toBe('@layout/default');
    expect(plan.routes.find((route) => route.name === 'about.vue')?.parent).toBe('@layout/admin');
    expect(plan.routes.find((route) => route.name === 'about.vue')?.loaders[0]).toMatchObject({
      document: 'AboutPage',
      surface: 'page-module',
      source: 'app/pages/about.page.ts',
    });
    expect(plan.routes.find((route) => route.name === 'blank.vue')?.parent).toBeUndefined();
    expect(plan.routes.find((route) => route.name === 'dynamic.vue')?.parent).toBeUndefined();

    const composition = planComposition({ plan, documents: docs, config: CONFIG });
    expect(composedRecordsOf(composition, 'index.vue')[0]?.chain).toEqual([
      'DefaultChrome',
      'Home',
    ]);
    expect(composedRecordsOf(composition, 'about.vue')[0]?.chain).toEqual([
      'AdminChrome',
      'AboutPage',
    ]);

    const emitted = emitPlanModules(plan, composition);
    expect([...emitted.files.keys()]).toEqual(['pages/about.ts', 'pages/index.ts']);
    expect(emitted.files.get('pages/about.ts')).toContain("['AdminChrome', 'AboutPage']");
  });

  it('reports a second query beside a page, a variable no param drives, and a missing artifact', () => {
    const plan = planOf(
      [
        ...DOCUMENTS,
        document(
          'app/pages/species/[id].page.graphql',
          'query SpeciesAgain($id: Int!) { species(id: $id) { id } }',
        ),
        document(
          'app/pages/(admin)/settings.page.gql',
          'query Settings($id: Int!) { species(id: $id) { id } }',
        ),
        document('app/pages/[...slug].page.gql', 'fragment Slug on Species { id }'),
      ],
      ['Home', 'Species', 'SpeciesAgain', 'Chrome', 'Settings'],
    );
    expect(plan.warnings.map((warning) => [warning.code, warning.file])).toEqual([
      ['FLM3022', 'app/pages/(admin)/settings.page.gql'],
      ['FLM3021', 'app/pages/generation/[gen].page.gql'],
      ['FLM3023', 'app/pages/species/[id].page.gql'],
    ]);
    expect(plan.routes.find((route) => route.name === '[...slug].vue')?.loaders).toEqual([]);
    expect(plan.routes.find((route) => route.name === 'generation/[gen].vue')?.loaders).toEqual([]);
  });

  it('plans .ts/.tsx/.js/.jsx/.mts/.mjs pages with colocated loaders and static layout composition without FLM3017', () => {
    expect(
      staticNuxtLayoutOf("definePageMeta({ layout: 'admin' })\nexport default {}", 'a.tsx'),
    ).toEqual({
      kind: 'static',
      name: 'admin',
    });
    expect(
      staticNuxtLayoutOf('definePageMeta({ layout: false })\nexport default {}', 'a.ts'),
    ).toEqual({
      kind: 'none',
    });
    expect(
      staticNuxtLayoutOf('definePageMeta({ layout: picked })\nexport default {}', 'a.jsx'),
    ).toEqual({
      kind: 'dynamic',
    });
    expect(
      staticNuxtLayoutOf("// definePageMeta({ layout: 'fake' })\nexport default {}", 'a.js'),
    ).toEqual({
      kind: 'default',
    });

    const pageModuleSource =
      "import { graphql } from '$flamme';\nexport const Page = graphql`query TsPageQuery { site }`;";
    const files: Readonly<Record<string, string>> = {
      '/app/app/layouts/default.vue': '<template><slot /></template>',
      '/app/app/layouts/admin.tsx': 'export default {}',
      '/app/app/pages/tsx/[id].tsx': "definePageMeta({ layout: 'admin' })\nexport default {}",
      '/app/app/pages/plain.ts': 'export default {}',
      '/app/app/pages/plain.page.ts': pageModuleSource,
      '/app/app/pages/widget.jsx': 'export default {}',
      '/app/app/pages/legacy.js': 'definePageMeta({ layout: false })\nexport default {}',
      '/app/app/pages/esm.mjs': 'export default {}',
      '/app/app/pages/typed.mts': 'export default {}',
      '/app/app/pages/types.d.ts': 'export type Helper = string',
      '/app/app/pages/ignored.layout.ts': 'export const Page = null',
    };
    const docs: readonly RawDocument[] = [
      document('app/layouts/default.layout.gql', 'query DefaultChrome { nav }'),
      document('app/layouts/admin.layout.gql', 'query AdminChrome { site }'),
      document(
        'app/pages/tsx/[id].page.gql',
        'query TsxSpecies($id: Int!) { species(id: $id) { id } }',
      ),
      { ...document('app/pages/plain.page.ts', 'query TsPageQuery { site }'), surface: 'tag' },
      document('app/pages/widget.page.graphql', 'query Widget { site }'),
      document('app/pages/legacy.page.gql', 'query Legacy { site }'),
    ];
    const plan = planRoutes({
      config: CONFIG,
      projectDir: '/app',
      runtimeDir: '/app/.flamme',
      files,
      documents: docs,
    });
    expect(plan.warnings).toEqual([]);
    const routeNames = plan.routes
      .filter((route) => route.kind === 'page')
      .map((route) => route.name);
    expect(routeNames).toEqual([
      'esm.mjs',
      'legacy.js',
      'plain.ts',
      'tsx/[id].tsx',
      'typed.mts',
      'widget.jsx',
    ]);
    expect(plan.routes.find((route) => route.name === 'tsx/[id].tsx')?.parent).toBe(
      '@layout/admin',
    );
    expect(plan.routes.find((route) => route.name === 'tsx/[id].tsx')?.loaders[0]?.document).toBe(
      'TsxSpecies',
    );
    expect(plan.routes.find((route) => route.name === 'plain.ts')?.parent).toBe('@layout/default');
    expect(plan.routes.find((route) => route.name === 'plain.ts')?.loaders[0]).toMatchObject({
      document: 'TsPageQuery',
      surface: 'page-module',
      source: 'app/pages/plain.page.ts',
    });
    expect(plan.routes.find((route) => route.name === 'widget.jsx')?.parent).toBe(
      '@layout/default',
    );
    expect(plan.routes.find((route) => route.name === 'legacy.js')?.parent).toBeUndefined();

    const composition = planComposition({ plan, documents: docs, config: CONFIG });
    expect(composedRecordsOf(composition, 'tsx/[id].tsx')[0]?.chain).toEqual([
      'AdminChrome',
      'TsxSpecies',
    ]);
    expect(composedRecordsOf(composition, 'plain.ts')[0]?.chain).toEqual([
      'DefaultChrome',
      'TsPageQuery',
    ]);

    const emitted = emitPlanModules(plan, composition);
    expect([...emitted.files.keys()]).toEqual([
      'pages/esm.ts',
      'pages/legacy.ts',
      'pages/plain.ts',
      'pages/tsx__id_.ts',
      'pages/typed.ts',
      'pages/widget.ts',
    ]);
    expect(emitted.records.get('/app/app/pages/tsx/[id].tsx')).toEqual({
      specifier: '$flamme/pages/tsx__id_',
      file: 'pages/tsx__id_.ts',
      document: 'TsxSpecies',
      exports: ['useFlammePage'],
    });
    expect(emitted.code).toContain("readonly 'tsx/[id].tsx': PageData<typeof DocTsxSpecies>");
  });

  it('composes a parent page and its child into one document, and a child with none carries the parent', () => {
    const plan = planOf();
    const composition = planComposition({ plan, documents: DOCUMENTS, config: CONFIG });
    expect(composedRecordsOf(composition, 'generation/[gen].vue')[0]?.chain).toEqual([
      'Chrome',
      'Generation',
    ]);
    expect(composedRecordsOf(composition, 'generation.vue')[0]?.chain).toEqual(['Chrome']);
    expect(composedRecordsOf(composition, 'generation/index.vue')[0]?.chain).toEqual(['Chrome']);
    const composed = composition.documents.find((entry) => entry.record === 'generation/[gen].vue');
    expect(composed?.raw).toContain('site');
    expect(composed?.raw).toContain('list(gen: $gen)');
  });
});

describe('emitting a Nuxt plan', () => {
  it('writes one loader module per page with a query, and the registry that registers them', () => {
    const plan = planOf();
    const composition = planComposition({ plan, documents: DOCUMENTS, config: CONFIG });
    const emitted = emitPlanModules(plan, composition);
    expect([...emitted.files.keys()]).toEqual([
      'pages/generation.ts',
      'pages/generation__gen_.ts',
      'pages/generation__gen__moves.ts',
      'pages/generation_index.ts',
      'pages/index.ts',
      'pages/species__id_.ts',
    ]);

    const child = emitted.files.get('pages/generation__gen_.ts') ?? '';
    expect(child).toContain("key: 'generation/[gen].vue'");
    expect(child).toMatch(/createComposedPageLoader\(\s+client,\s+DocRoutegeneration__gen__vue_/u);
    expect(child).toContain("['Chrome', 'Generation']");
    expect(child).toContain('unattachedLoaders: [');
    expect(child).toContain('export const useFlammePage = flammePage.guards[0]');
    expect(child).toContain('export type PageQueryData = PageData<typeof DocGeneration>');
    expect(child).toContain("import DocGeneration from '../artifacts/Generation'");

    const carrier = emitted.files.get('pages/generation_index.ts') ?? '';
    expect(carrier).toContain("composedChain: ['Chrome']");
    expect(carrier).not.toContain('unattachedLoaders');
    expect(carrier).not.toContain('usePageQuery');

    expect(emitted.code).toContain('registerFlammePages(flammePages)');
    expect(emitted.code).toContain("readonly 'species/[id].vue': PageData<typeof DocSpecies>");
    expect(emitted.code).toContain(
      "'generation/index.vue': { path: '/generation', documents: [] },",
    );
    expect(emitted.code).not.toContain('generation_index.vue');

    const record = emitted.records.get('/app/app/pages/species/[id].vue');
    expect(record).toEqual({
      specifier: '$flamme/pages/species__id_',
      file: 'pages/species__id_.ts',
      document: 'Species',
      exports: ['useFlammePage'],
    });
    expect(emitted.records.get('/app/app/pages/generation/index.vue')?.document).toBe('');
    expect(emitted.records.has('/app/app/pages/about.client.vue')).toBe(false);
  });

  it('keys each page by its file inside the pages directory', () => {
    const plan = planOf();
    const route = plan.routes.find((entry) => entry.name === 'species/[id].vue');
    expect(route === undefined ? undefined : pageKeyOf(route, plan)).toBe('species/[id].vue');
  });

  it('emits one exported loader per client for a page whose chain spans two clients', () => {
    const plan = planOf([
      document('app/pages/generation.page.gql', 'query Chrome { site }', 'cms'),
      document(
        'app/pages/generation/[gen].page.gql',
        'query Generation($gen: Int!) { list(gen: $gen) { id } }',
        'shop',
      ),
    ]);
    const composition = planComposition({
      plan,
      documents: [],
      config: CONFIG,
      clients: [
        {
          name: 'cms',
          documents: [document('app/pages/generation.page.gql', 'query Chrome { site }', 'cms')],
        },
        {
          name: 'shop',
          documents: [
            document(
              'app/pages/generation/[gen].page.gql',
              'query Generation($gen: Int!) { list(gen: $gen) { id } }',
              'shop',
            ),
          ],
        },
      ],
    });
    const emitted = emitNuxtPagesModule(plan, composition);
    const child = emitted.files.get('pages/generation__gen_.ts') ?? '';
    expect(child).toContain('load: (client) => [');
    expect(child).toContain('export const useFlammePage2 = flammePage.guards[1]');
    expect(child).toContain("import DocShopGeneration from '../shop/artifacts/Generation'");
    expect(emitted.records.get('/app/app/pages/generation/[gen].vue')?.exports).toEqual([
      'useFlammePage',
      'useFlammePage2',
    ]);
    expect(emitted.code).toContain(
      "import type DocShopGeneration from './shop/artifacts/Generation'",
    );
  });

  it('composes a static layout, parent page, and nested child page into one document', () => {
    const files: Readonly<Record<string, string>> = {
      '/app/app/layouts/default.vue': '<template><slot /></template>',
      '/app/app/pages/generation.vue': '<template><NuxtPage /></template>',
      '/app/app/pages/generation/[gen].vue': '<template />',
    };
    const docs: readonly RawDocument[] = [
      document('app/layouts/default.layout.gql', 'query DefaultChrome { nav }'),
      document('app/pages/generation.page.gql', 'query Chrome { site }'),
      document(
        'app/pages/generation/[gen].page.gql',
        'query Generation($gen: Int!) { list(gen: $gen) { id } }',
      ),
    ];
    const plan = planRoutes({
      config: CONFIG,
      projectDir: '/app',
      runtimeDir: '/app/.flamme',
      files,
      documents: docs,
    });
    expect(plan.warnings).toEqual([]);
    expect(plan.routes.find((route) => route.name === 'generation.vue')?.parent).toBe(
      '@layout/default',
    );
    expect(plan.routes.find((route) => route.name === 'generation/[gen].vue')?.parent).toBe(
      'generation.vue',
    );

    const composition = planComposition({ plan, documents: docs, config: CONFIG });
    expect(composedRecordsOf(composition, 'generation/[gen].vue')[0]?.chain).toEqual([
      'DefaultChrome',
      'Chrome',
      'Generation',
    ]);
    const composed = composition.documents.find((entry) => entry.record === 'generation/[gen].vue');
    expect(composed?.raw).toContain('nav');
    expect(composed?.raw).toContain('site');
    expect(composed?.raw).toContain('list(gen: $gen)');
  });

  it('inherits ancestor layout loaders when compose is document', () => {
    const documentMode = resolveConfig(
      {
        schema: SCHEMA,
        include: ['app/**/*'],
        routing: {
          pagesDir: 'app/pages',
          convention: 'nuxt',
          compose: 'document',
        },
      },
      '/app',
    );
    const files: Readonly<Record<string, string>> = {
      '/app/app/layouts/default.vue': '<template><slot /></template>',
      '/app/app/pages/index.vue': '<template />',
      '/app/app/pages/about.vue': '<template />',
    };
    const docs: readonly RawDocument[] = [
      document('app/layouts/default.layout.gql', 'query DefaultChrome { nav }'),
      document('app/pages/index.page.gql', 'query Home { site }'),
    ];
    const plan = planRoutes({
      config: documentMode,
      projectDir: '/app',
      runtimeDir: '/app/.flamme',
      files,
      documents: docs,
    });
    const emitted = emitPlanModules(
      plan,
      planComposition({ plan, documents: docs, config: documentMode }),
    );
    expect([...emitted.files.keys()]).toEqual(['pages/about.ts', 'pages/index.ts']);

    const indexModule = emitted.files.get('pages/index.ts') ?? '';
    expect(indexModule).not.toContain('createComposedPageLoader');
    expect(indexModule).toContain("import DocDefaultChrome from '../artifacts/DefaultChrome'");
    expect(indexModule).toContain("import DocHome from '../artifacts/Home'");
    expect(indexModule.indexOf('createPageLoader(client, DocDefaultChrome')).toBeLessThan(
      indexModule.indexOf('createPageLoader(client, DocHome'),
    );
    expect(indexModule).toContain('export const useFlammePage = flammePage.guards[0]');
    expect(indexModule).toContain('export const useFlammePage2 = flammePage.guards[1]');

    const aboutModule = emitted.files.get('pages/about.ts') ?? '';
    expect(aboutModule).not.toContain('createComposedPageLoader');
    expect(aboutModule).toContain('createPageLoader(client, DocDefaultChrome');
    expect(aboutModule).toContain('export const useFlammePage = flammePage.guards[0]');
    expect(aboutModule).not.toContain('useFlammePage2');
  });

  it('writes background loaders when the project says so', () => {
    const background = resolveConfig(
      {
        schema: SCHEMA,
        include: ['app/**/*'],
        routing: {
          pagesDir: 'app/pages',
          convention: 'nuxt',
          loaders: 'background',
          compose: 'document',
        },
      },
      '/app',
    );
    const plan = planRoutes({
      config: background,
      projectDir: '/app',
      runtimeDir: '/app/.flamme',
      files: FILES,
      documents: DOCUMENTS,
    });
    const emitted = emitPlanModules(
      plan,
      planComposition({ plan, documents: DOCUMENTS, config: background }),
    );
    const species = emitted.files.get('pages/species__id_.ts') ?? '';
    expect(species).toContain(', undefined, true)');
    expect(species).not.toContain('createComposedPageLoader');
  });
});

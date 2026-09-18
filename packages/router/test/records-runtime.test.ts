// @vitest-environment jsdom
/**
 * The emitted record module at runtime: a page whose import the plugin rewrote to
 * `$flamme/records/<record>` still reads **its own record's** loader.
 *
 * The module under test is the one `emitRoutesModule` writes, imported verbatim from a directory
 * inside the repository (so `@flamme/router/auto` resolves to the sources). Each record's module
 * fixes a type; the runtime is the same composable, which reads the loader off the record
 * vue-router is rendering. Two records with two documents are mounted together, so a swap (the
 * page's composable reading the layout's loader, or a module that hardcodes one document) would be
 * visible: each component renders the payload only its own document's request produces.
 *
 * `packages/vite/test/records.test.ts` proves the other two halves (the plugin writes these modules,
 * and the transform points a route component's import at them); `records-types.test.ts` proves the
 * types.
 */
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { resolveConfig } from '@flamme/core';
import { emitRoutesModule, planRoutes, type RoutePlan } from '@flamme/router/codegen';
import type { TransportFn } from '@flamme/runtime';
import { createFlamme } from '@flamme/vue';
import { createApp, defineComponent, h, nextTick } from 'vue';
import { RouterView, createMemoryHistory } from 'vue-router';
import { afterEach, describe, expect, it } from 'vitest';
import { parse } from 'graphql';

import { DataLoaderPlugin } from '../src/index.js';
import { createFlammeRouter } from '../src/auto.js';
import { createPageLoader, type FlammeRoute } from '../src/define.js';
import { helloArtifact } from './fixture.js';

/**
 * The repository root, found from the working directory (a jsdom test has no `file:` module URL, so
 * `import.meta.url` cannot be used here).
 */
const REPO = findRepo();

function findRepo(): string {
  let current = process.cwd();
  for (;;) {
    if (existsSync(join(current, 'pnpm-workspace.yaml'))) {
      return current;
    }
    const parent = dirname(current);
    if (parent === current) {
      throw new Error('the repository root was not found from the working directory');
    }
    current = parent;
  }
}

/** Temp directories this suite created, removed after each test. */
const created: string[] = [];

afterEach(async () => {
  await Promise.all(created.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

/** One `RawDocument` the way extraction reports it. */
function documentOf(dir: string, relative: string, name: string, source: string) {
  return {
    name,
    kind: 'query' as const,
    raw: source,
    file: join(dir, relative),
    relativePath: relative,
    surface: 'file' as const,
    offset: 0,
    start: 0,
    end: source.length,
    sourceOffsets: [],
    ast: parse(source),
    source,
  };
}

/** The plan: a layout (no module of its own) and two page records, one document each. */
function planFor(dir: string): RoutePlan {
  const config = resolveConfig(
    {
      schema: 'type Query { message(id: Int!): String }',
      include: ['src/**/*'],
      projectDir: dir,
      runtimeDir: join(dir, '.flamme'),
    },
    dir,
  );
  const home = 'query Home { message(id: 1) }';
  const types = 'query Types { message(id: 2) }';
  return planRoutes({
    config,
    projectDir: dir,
    runtimeDir: join(dir, '.flamme'),
    files: {
      [join(dir, 'src/pages/+layout.vue')]: '<template><RouterView /></template>',
      [join(dir, 'src/pages/index.vue')]: '<template><h1>Home</h1></template>',
      [join(dir, 'src/pages/index/+page.gql')]: home,
      [join(dir, 'src/pages/(types)/panel.vue')]: '<template><p>types</p></template>',
      [join(dir, 'src/pages/(types)/panel/+page.gql')]: types,
    },
    documents: [
      documentOf(dir, 'src/pages/index/+page.gql', 'Home', home),
      documentOf(dir, 'src/pages/(types)/panel/+page.gql', 'Types', types),
    ],
    artifacts: ['Home', 'Types'],
  });
}

/**
 * The fixture artifact under a generated document name (one hash per document, so the cache cannot
 * answer one document with the other's payload).
 */
function hello(name: string) {
  return helloArtifact(name, `${name.toLowerCase()}-hash`);
}

describe('the record module the page imports', () => {
  it('resolves the record’s own loader, for the index page and the group’s page alike', async () => {
    const dir = await mkdtemp(join(REPO, 'packages/router/test/.records-'));
    created.push(dir);
    const emitted = emitRoutesModule(planFor(dir));

    // The artifact modules the record modules import (type-only), re-exported from the suite's
    // generated-shaped fixture.
    await mkdir(join(dir, 'artifacts'), { recursive: true });
    const fixture = pathToFileURL(join(REPO, 'packages/router/test/fixture.ts')).href;
    await Promise.all(
      ['Home', 'Types'].map((name) =>
        writeFile(
          join(dir, 'artifacts', `${name}.ts`),
          `export { helloArtifact as default } from ${JSON.stringify(fixture)}\n`,
          'utf8',
        ),
      ),
    );
    await mkdir(join(dir, 'records'), { recursive: true });
    await Promise.all(
      [...emitted.files]
        .filter(([file]) => file.startsWith('records/'))
        .map(([file, content]) => writeFile(join(dir, file), content, 'utf8')),
    );

    /**
     * A typed record module, as the rewritten page imports it. The specifier is built at runtime, so
     * the import is unchecked; the shape restates what the emitted module returns and what the
     * artifact stub types (`helloArtifact`'s `HelloData`).
     */
    interface RecordQuery {
      readonly usePageQuery: () => {
        readonly data: { readonly value: { readonly message: string } | null | undefined };
      };
    }
    const homeImport = await import(pathToFileURL(join(dir, 'records/index.ts')).href);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the specifier is built at runtime, so the import is unchecked; the interface restates the emitted module's shape
    const homeModule = homeImport as RecordQuery;
    const typesImport = await import(pathToFileURL(join(dir, 'records/_types__panel.ts')).href);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the same module, for the group page's record
    const typesModule = typesImport as RecordQuery;

    // The transport answers each operation with a payload only that document produces, and records
    // which operations ran.
    const calls: { readonly name: string; readonly id: unknown }[] = [];
    const idsOf = (name: string): readonly unknown[] =>
      calls.filter((call) => call.name === name).map((call) => call.id);
    const fetch: TransportFn = (request) => {
      calls.push({ name: request.operationName, id: request.variables['id'] });
      return Promise.resolve({
        data: { message: request.operationName === 'Home' ? 'home-document' : 'types-document' },
      });
    };

    const layout = defineComponent({
      name: 'LayoutComponent',
      // the layout's own component reads nothing: `usePageQuery()` skips layout records
      render: () => h(RouterView),
    });
    const page = defineComponent({
      name: 'HomePage',
      setup() {
        // the page calls **its** record module's composable, and renders the group's route
        const handle = homeModule.usePageQuery();
        return () =>
          h('div', [
            h('p', { 'data-testid': 'home' }, handle.data.value?.message ?? 'cold'),
            h(RouterView),
          ]);
      },
    });
    const panel = defineComponent({
      name: 'TypesPanel',
      setup() {
        const handle = typesModule.usePageQuery();
        return () => h('p', { 'data-testid': 'types' }, handle.data.value?.message ?? 'cold');
      },
    });
    const table: readonly FlammeRoute[] = [
      {
        name: '+layout',
        path: '/',
        component: layout,
        params: [],
        meta: { flamme: 'layout' },
        loaders: [],
      },
      {
        name: 'index',
        path: '/home',
        parent: '+layout',
        component: page,
        params: [],
        meta: { flamme: 'page' },
        loaders: [{ load: (client) => createPageLoader(client, hello('Home'), []) }],
      },
      {
        name: '(types).panel',
        // the group elides its URL segment, so the page's own path is what carries the `id` here;
        // it drives the page's document (the other page's keeps its default), so the two loaders
        // cannot share one cache entry whatever the documents look like
        path: ':id',
        parent: 'index',
        component: panel,
        params: ['id'],
        meta: { flamme: 'page' },
        loaders: [
          {
            load: (client) =>
              createPageLoader(client, hello('Types'), [
                { variable: 'id', param: 'id', coercion: 'int', required: true },
              ]),
          },
        ],
      },
    ];

    const flamme = createFlamme({ fetch });
    const createdRouter = await createFlammeRouter({
      client: flamme.client,
      history: createMemoryHistory(),
      routes: table,
    });
    const app = createApp({ render: () => h(RouterView) });
    app.use(flamme.plugin);
    app.use(DataLoaderPlugin, createdRouter.dataLoader());
    app.use(createdRouter.router);
    const container = document.createElement('div');
    app.mount(container);
    await createdRouter.router.push('/home/2');
    await createdRouter.router.isReady();
    await nextTick();

    // Each page record's component read its own record's document, in one navigation and from one
    // cache: the index page rendered Home's payload and the group's page rendered Types'.
    expect(container.querySelector('[data-testid="home"]')?.textContent).toBe('home-document');
    expect(container.querySelector('[data-testid="types"]')?.textContent).toBe('types-document');
    expect(calls.map((call) => call.name).toSorted()).toEqual(['Home', 'Types']);
    // the group page's loader ran with the route's id, the index page's with its document default:
    // two requests, one entry each
    expect(idsOf('Home')).toEqual([1]);
    expect(idsOf('Types')).toEqual([2]);
    flamme.dispose();
  });
});

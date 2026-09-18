/**
 * `+page.vue`: the record's component, colocated with its `+page.gql`.
 *
 * A directory's record has a component from one of three spellings, and all three plan the same
 * record (the directory's name and URL):
 *
 * 1. `+page.vue` in the directory, beside `+page.gql`;
 * 2. `index.vue` in the directory;
 * 3. `<directory>.vue` beside it (`[id].vue` for `[id]/`).
 *
 * `+page.vue` is the preferred spelling, so a directory that declares one beside `index.vue` plans
 * `+page.vue` and is reported (`FLM3001`, naming both files). The flat spellings stay working: both
 * apps use them for their route roots. A record may declare a component and no document, or a
 * document and no colocated `+page.vue`; neither requires the other. Inside a parenthesised route
 * group, `+page.vue` is still `FLM1050`, which the compiler reports.
 */
import { resolveConfig, type DocumentSurface, type RawDocument } from '@flamme/core';
import { parse } from 'graphql';
import { createMemoryHistory, createRouter } from 'vue-router';
import { describe, expect, it } from 'vitest';

import { nameOfPage, pathOfPage } from '../src/conventions.js';
import { defineFlammeRoutes, type FlammeRoute } from '../src/define.js';
import { emitRoutesModule } from '../src/routes-module.js';
import { planRoutes, type PlannedRoute, type RoutePlan } from '../src/routes-plan.js';

const SCHEMA = 'type Query { species(id: Int): Species } type Species { id: ID }';

/** Builds one `RawDocument` the way `extractProject` would. */
function document(
  relativePath: string,
  name: string,
  raw: string,
  surface: DocumentSurface,
): RawDocument {
  return {
    name,
    kind: 'query',
    raw,
    file: `/app/${relativePath}`,
    relativePath,
    surface,
    offset: 0,
    start: 0,
    end: raw.length,
    sourceOffsets: [],
    ast: parse(raw),
    source: raw,
  };
}

/** Plans a tree of `/app` with the router's own conventions and the given documents. */
function planOf(
  files: Readonly<Record<string, string>>,
  documents: readonly RawDocument[] = [],
): RoutePlan {
  return planRoutes({
    config: resolveConfig({ schema: SCHEMA, include: ['src/**/*'] }, '/app'),
    projectDir: '/app',
    runtimeDir: '/app/.flamme',
    files: { ...files },
    documents,
    artifacts: documents.map((entry) => entry.name),
  });
}

/** One tree with a `teams/` directory whose record uses the given component spelling. */
function RECORD_FILES(component: string): Record<string, string> {
  return {
    '/app/src/pages/+layout.vue': '<template><RouterView /></template>',
    '/app/src/pages/index.vue': '<template><h1>Home</h1></template>',
    '/app/src/pages/teams/+layout.vue': '<template><RouterView /></template>',
    [`/app/src/pages/teams/${component}`]: '<template><h1>Teams</h1></template>',
    '/app/src/pages/teams/[teamId].vue': '<template><p /></template>',
  };
}

/** One plan's route table, as the fields a spelling change must not move. */
function tableOf(planned: RoutePlan): readonly string[] {
  return planned.routes.map(
    (route) =>
      `${route.name}|${route.path}|${route.segment}|${route.parent ?? '-'}|${route.kind}`,
  );
}

/** The planned record with this name, or a thrown explanation of the whole table. */
function record(planned: RoutePlan, name: string): PlannedRoute {
  const found = planned.routes.find((route) => route.name === name);
  if (found === undefined) {
    throw new Error(
      `no route named "${name}"; planned: ${planned.routes.map((route) => route.name).join(', ')}`,
    );
  }
  return found;
}

/** The flat generated table, as the runtime records `defineFlammeRoutes` nests. */
function flatOf(planned: RoutePlan): FlammeRoute[] {
  return planned.routes.map((route) => ({
    name: route.name,
    path: route.path,
    ...(route.parent === undefined ? {} : { parent: route.parent, segment: route.segment }),
    component: { render: () => null },
    meta: { flamme: route.kind },
    params: route.params.map((param) => param.name),
    loaders: [],
  }));
}

/** The records vue-router matches for one URL of a plan, in order. */
async function matchedNames(planned: RoutePlan, url: string): Promise<readonly string[]> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: defineFlammeRoutes(flatOf(planned)),
  });
  await router.push(url).catch(() => undefined);
  await router.isReady();
  return router.currentRoute.value.matched.map((matched) => String(matched.name));
}

describe('the +page.vue spelling', () => {
  it('is the record of its directory, component and document both', () => {
    const planned = planOf(
      {
        '/app/src/pages/[[id]]/+page.vue': '<template><h1>Species</h1></template>',
        '/app/src/pages/[[id]]/+page.gql': 'query Info($id: Int) { species(id: $id) { id } }',
      },
      [
        document(
          'src/pages/[[id]]/+page.gql',
          'Info',
          'query Info($id: Int) { species(id: $id) { id } }',
          'file',
        ),
      ],
    );

    expect(planned.routes.map((route) => route.name)).toEqual(['[[id]]']);
    const page = record(planned, '[[id]]');
    expect(page.path).toBe('/:id?');
    expect(page.component).toBe('/app/src/pages/[[id]]/+page.vue');
    expect(page.loaders.map((loader) => loader.document)).toEqual(['Info']);
    expect(page.loaders[0]?.params).toEqual([
      { variable: 'id', param: 'id', coercion: 'int', required: false },
    ]);
  });

  it('plans a component with no document, and a document with no +page.vue', () => {
    const componentOnly = planOf({
      '/app/src/pages/about/+page.vue': '<template><p>about</p></template>',
    });
    expect(record(componentOnly, 'about').loaders).toEqual([]);
    expect(componentOnly.warnings).toEqual([]);

    // the flat component beside the document: `+page.gql` with no `+page.vue` is legal
    const documentOnly = planOf(
      {
        '/app/src/pages/about.vue': '<template><p>about</p></template>',
        '/app/src/pages/about/+page.gql': 'query About { species(id: 1) { id } }',
      },
      [
        document(
          'src/pages/about/+page.gql',
          'About',
          'query About { species(id: 1) { id } }',
          'file',
        ),
      ],
    );
    expect(record(documentOnly, 'about').component).toBe('/app/src/pages/about.vue');
    expect(record(documentOnly, 'about').loaders.map((loader) => loader.document)).toEqual([
      'About',
    ]);
    expect(documentOnly.warnings).toEqual([]);
  });

  it('is the record for `/` at the pages root, under the root layout', async () => {
    const planned = planOf(
      {
        '/app/src/pages/+layout.vue': '<template><RouterView /></template>',
        '/app/src/pages/+page.vue': '<template><h1>Home</h1></template>',
        '/app/src/pages/+page.gql': 'query Home { species(id: 1) { id } }',
      },
      [document('src/pages/+page.gql', 'Home', 'query Home { species(id: 1) { id } }', 'file')],
    );

    // `pages/+page.vue` is the record for `/` itself, so it is the only page that serves `/` and the
    // layout that owns it needs no redirect: it is a record whose pathless child is that page
    expect(planned.routes.map((route) => route.name)).toEqual(['+layout', 'index']);
    expect(record(planned, '+layout').indexRedirect).toBeUndefined();
    expect(record(planned, 'index').component).toBe('/app/src/pages/+page.vue');
    expect(record(planned, 'index').segment).toBe('');
    expect(record(planned, 'index').loaders.map((loader) => loader.document)).toEqual(['Home']);
    expect(await matchedNames(planned, '/')).toEqual(['+layout', 'index']);
  });

  it('reads its document from a colocated +page.ts module', () => {
    const planned = planOf(
      {
        '/app/src/pages/about/+page.vue': '<template><p>about</p></template>',
        '/app/src/pages/about/+page.ts': `import { graphql } from '$flamme'

export const Page = graphql\`query About { species(id: 1) { id } }\`
`,
      },
      [document('src/pages/about/+page.ts', 'About', 'query About { species(id: 1) { id } }', 'tag')],
    );

    expect(planned.routes.map((route) => route.name)).toEqual(['about']);
    expect(record(planned, 'about').loaders.map((loader) => loader.surface)).toEqual([
      'page-module',
    ]);
    expect(record(planned, 'about').loaders[0]?.source).toBe('src/pages/about/+page.ts');
  });

  it('reads the directory name and URL for +page.vue exactly like index.vue', () => {
    expect(nameOfPage([], '+page.vue')).toBe(nameOfPage([], 'index.vue'));
    expect(nameOfPage(['teams', '[id]'], '+page.vue')).toBe(
      nameOfPage(['teams', '[id]'], 'index.vue'),
    );
    expect(pathOfPage([], '+page.vue')).toEqual(pathOfPage([], 'index.vue'));
    expect(pathOfPage(['teams', '[id]'], '+page.vue')).toEqual(
      pathOfPage(['teams', '[id]'], 'index.vue'),
    );
    // a route group still adds no segment
    expect(pathOfPage(['(shell)', 'about'], '+page.vue').path).toBe('/about');
  });

  it('keeps the flat spellings planning exactly what they plan today', () => {
    const planned = planOf({
      '/app/src/pages/index.vue': '<template><h1>Home</h1></template>',
      '/app/src/pages/[id].vue': '<template><p /></template>',
      '/app/src/pages/dex/index.vue': '<template><p /></template>',
      '/app/src/pages/dex/[name].vue': '<template><p /></template>',
    });

    expect(planned.routes.map((route) => `${route.name} ${route.path}`)).toEqual([
      '[id] /:id',
      'dex /dex',
      'dex.[name] /dex/:name',
      'index /',
    ]);
    expect(record(planned, 'index').component).toBe('/app/src/pages/index.vue');
    expect(record(planned, 'dex').component).toBe('/app/src/pages/dex/index.vue');
  });

  it('is interchangeable with index.vue: the same record, layout chain included', () => {
    const indexed = planOf(RECORD_FILES('index.vue'));
    const colocated = planOf(RECORD_FILES('+page.vue'));

    expect(tableOf(colocated)).toEqual(tableOf(indexed));
    // both are the record of `teams`, wrapped by the root layout, with the directory's layout above
    // the pages below it
    expect(record(colocated, 'teams').parent).toBe('+layout');
    expect(record(colocated, 'teams.+layout').children).toEqual(['teams', 'teams.[teamId]']);
  });

  it('reports a directory that declares both +page.vue and index.vue, and names the winner', async () => {
    const planned = planOf({
      '/app/src/pages/teams/+page.vue': '<template><p>colocated</p></template>',
      '/app/src/pages/teams/index.vue': '<template><p>index</p></template>',
      '/app/src/pages/dex.vue': '<template><p>container</p></template>',
      '/app/src/pages/dex/+page.vue': '<template><p>colocated</p></template>',
    });

    const reported = planned.warnings.filter((warning) => warning.code === 'FLM3001');
    expect(reported.map((warning) => warning.file)).toEqual([
      'src/pages/dex.vue',
      'src/pages/teams/index.vue',
    ]);
    // both messages name the loser and the winner
    expect(reported[0]?.message).toContain('"src/pages/dex.vue"');
    expect(reported[0]?.message).toContain('"src/pages/dex/+page.vue" wins');
    expect(reported[1]?.message).toContain('"src/pages/teams/index.vue"');
    expect(reported[1]?.message).toContain('"src/pages/teams/+page.vue" wins');

    // the preferred spelling is the record, and it is the one vue-router renders
    expect(record(planned, 'teams').component).toBe('/app/src/pages/teams/+page.vue');
    expect(record(planned, 'dex').component).toBe('/app/src/pages/dex/+page.vue');
    expect(await matchedNames(planned, '/teams')).toEqual(['teams']);
  });

  it('plans the flat table record for record when every page is colocated', async () => {
    // The pokedex shape: a root layout that owns no page of its own, a dynamic root record with a
    // default and a one-segment directory record. The root layout is a record only through its
    // static anchor (`/1`, the dynamic page's own default), and the anchor has to see a record that
    // lives in a *directory* (`[[id]]/+page.vue`), not only a file in the pages root.
    const documents = [
      document(
        'src/pages/[[id]]/+page.gql',
        'Info',
        'query Info($id: Int! = 1) { species(id: $id) { id } }',
        'file',
      ),
      document('src/pages/dex/+page.gql', 'Dex', 'query Dex { species(id: 2) { id } }', 'file'),
      document(
        'src/pages/admin/settings/+page.gql',
        'Settings',
        'query Settings { species(id: 3) { id } }',
        'file',
      ),
    ];
    const flat = planOf(
      {
        '/app/src/pages/+layout.vue': '<template><RouterView /></template>',
        '/app/src/pages/[[id]].vue': '<template><h1>Species</h1></template>',
        '/app/src/pages/[[id]]/+page.gql':
          'query Info($id: Int! = 1) { species(id: $id) { id } }',
        '/app/src/pages/dex.vue': '<template><h1>Dex</h1></template>',
        '/app/src/pages/dex/+page.gql': 'query Dex { species(id: 2) { id } }',
        // a nested layout and a two-segment page, flat: `admin/settings.vue` beside its directory
        '/app/src/pages/admin/+layout.vue': '<template><RouterView /></template>',
        '/app/src/pages/admin/settings.vue': '<template><p /></template>',
        '/app/src/pages/admin/settings/+page.gql':
          'query Settings { species(id: 3) { id } }',
      },
      documents,
    );
    const colocated = planOf(
      {
        '/app/src/pages/+layout.vue': '<template><RouterView /></template>',
        '/app/src/pages/[[id]]/+page.vue': '<template><h1>Species</h1></template>',
        '/app/src/pages/[[id]]/+page.gql':
          'query Info($id: Int! = 1) { species(id: $id) { id } }',
        '/app/src/pages/dex/+page.vue': '<template><h1>Dex</h1></template>',
        '/app/src/pages/dex/+page.gql': 'query Dex { species(id: 2) { id } }',
        '/app/src/pages/admin/+layout.vue': '<template><RouterView /></template>',
        '/app/src/pages/admin/settings/+page.vue': '<template><p /></template>',
        '/app/src/pages/admin/settings/+page.gql':
          'query Settings { species(id: 3) { id } }',
      },
      documents,
    );

    expect(tableOf(colocated)).toEqual(tableOf(flat));
    expect(flat.warnings).toEqual([]);
    expect(colocated.warnings).toEqual([]);

    // The root layout is a record, `/` redirects to the page that can serve it (`[[id]]` is `/:id?`
    // with `$id: Int! = 1`, so `/1`), and the handwritten-table consumer (`parent: '+layout'`) keeps
    // working. `/dex` is a URL of its own and is never the target.
    expect(colocated.routes.map((route) => route.name)).toEqual([
      '+layout',
      '[[id]]',
      'admin.+layout',
      'admin.settings',
      'dex',
    ]);
    expect(record(colocated, '+layout').indexRedirect).toBe('/1');
    expect(record(colocated, '[[id]]').parent).toBe('+layout');
    expect(record(colocated, '[[id]]').path).toBe('/:id?');
    expect(record(colocated, '[[id]]').component).toBe('/app/src/pages/[[id]]/+page.vue');
    expect(record(colocated, 'dex').parent).toBe('+layout');
    expect(record(colocated, 'dex').path).toBe('/dex');
    expect(record(colocated, 'dex').loaders.map((loader) => loader.document)).toEqual(['Dex']);
    expect(await matchedNames(colocated, '/1')).toEqual(['+layout', '[[id]]']);
  });

  it('anchors the root layout at a dynamic directory record’s own default', () => {
    // the pokedex root: the only root page is the dynamic record, so `/` redirects to the default
    // its query declares (`$id: Int! = 1` is `/1`), and the record is read with its own directory's
    // segments
    const planned = planOf(
      {
        '/app/src/pages/+layout.vue': '<template><RouterView /></template>',
        '/app/src/pages/[[id]]/+page.vue': '<template><h1>Species</h1></template>',
        '/app/src/pages/[[id]]/+page.gql':
          'query Info($id: Int! = 1) { species(id: $id) { id } }',
      },
      [
        document(
          'src/pages/[[id]]/+page.gql',
          'Info',
          'query Info($id: Int! = 1) { species(id: $id) { id } }',
          'file',
        ),
      ],
    );

    expect(planned.warnings).toEqual([]);
    expect(record(planned, '+layout').indexRedirect).toBe('/1');
    expect(record(planned, '[[id]]').parent).toBe('+layout');
    expect(record(planned, '[[id]]').loaders[0]?.params).toEqual([
      { variable: 'id', param: 'id', coercion: 'int', required: true },
    ]);
  });

  it('still reports the root layout when a directory record leaves it no anchor', () => {
    // `[[id]]/+page.gql` declares a required `$id` with no default, so the dynamic record has no
    // static spelling and the layout has no anchor: the layout owns no page and is reported, and
    // the page renders it through `meta.layout`. The sibling scan has to see the directory record.
    const planned = planOf(
      {
        '/app/src/pages/+layout.vue': '<template><RouterView /></template>',
        '/app/src/pages/[[id]]/+page.vue': '<template><h1>Species</h1></template>',
        '/app/src/pages/[[id]]/+page.gql': 'query Info($id: Int!) { species(id: $id) { id } }',
      },
      [
        document(
          'src/pages/[[id]]/+page.gql',
          'Info',
          'query Info($id: Int!) { species(id: $id) { id } }',
          'file',
        ),
      ],
    );

    const warning = planned.warnings.find((entry) => entry.code === 'FLM3001');
    expect(warning?.file).toBe('src/pages/+layout.vue');
    expect(warning?.message).toContain('has no index page');
    expect(planned.routes.map((route) => route.name)).toEqual(['[[id]]']);
    expect(record(planned, '[[id]]').layout).toBe('/app/src/pages/+layout.vue');
  });

  it('reports a directory that declares both spellings of a record that serves `/`', () => {
    const planned = planOf(
      {
        '/app/src/pages/+layout.vue': '<template><RouterView /></template>',
        '/app/src/pages/[[id]]/+page.vue': '<template><h1>Species</h1></template>',
        '/app/src/pages/[[id]]/index.vue': '<template><h1>Species again</h1></template>',
        '/app/src/pages/[[id]]/+page.gql':
          'query Info($id: Int! = 1) { species(id: $id) { id } }',
      },
      [
        document(
          'src/pages/[[id]]/+page.gql',
          'Info',
          'query Info($id: Int! = 1) { species(id: $id) { id } }',
          'file',
        ),
      ],
    );

    // the anchor resolves once, through the record that won, and the loser is named
    expect(record(planned, '+layout').indexRedirect).toBe('/1');
    expect(record(planned, '[[id]]').component).toBe('/app/src/pages/[[id]]/+page.vue');
    const collisions = planned.warnings.filter((entry) => entry.code === 'FLM3001');
    expect(collisions.map((entry) => entry.file)).toEqual(['src/pages/[[id]]/index.vue']);
    expect(collisions[0]?.message).toContain('"src/pages/[[id]]/+page.vue" wins');
  });

  it('does not anchor the root layout at a static page that cannot serve `/`', () => {
    const planned = planOf({
      '/app/src/pages/+layout.vue': '<template><RouterView /></template>',
      '/app/src/pages/dex/+page.vue': '<template><h1>Dex</h1></template>',
    });

    // `/dex` is not `/`: the layout owns no page for `/`, plans no record, and the loss is reported
    expect(planned.routes.map((route) => route.name)).toEqual(['dex']);
    expect(record(planned, 'dex').layout).toBe('/app/src/pages/+layout.vue');
    expect(planned.warnings.map((warning) => warning.code)).toEqual(['FLM3001']);
  });

  it('plans a +page.vue below a group as an ordinary route of the group', async () => {
    const planned = planOf(
      {
        '/app/src/pages/(shell)/+layout.vue': '<template><slot /></template>',
        '/app/src/pages/(shell)/about/+page.vue': '<template><p>about</p></template>',
        '/app/src/pages/(shell)/about/+page.gql': 'query About { species(id: 1) { id } }',
      },
      [document('src/pages/(shell)/about/+page.gql', 'About', 'query About { species(id: 1) { id } }', 'file')],
    );

    // the rule is about a group's *own* directory: a page below it keeps the group's URL elision
    expect(record(planned, '(shell).about').path).toBe('/about');
    expect(record(planned, '(shell).about').component).toBe(
      '/app/src/pages/(shell)/about/+page.vue',
    );
    expect(record(planned, '(shell).about').loaders.map((loader) => loader.document)).toEqual([
      'About',
    ]);
    // `/about` is a URL of its own and `/` never reaches it, so the group's layout owns no URL and
    // plans no record: the page renders it through `meta.layout`
    expect(planned.routes.some((route) => route.name === '(shell).+layout')).toBe(false);
    expect(record(planned, '(shell).about').parent).toBeUndefined();
    expect(record(planned, '(shell).about').layout).toBe('/app/src/pages/(shell)/+layout.vue');
    expect(await matchedNames(planned, '/about')).toEqual(['(shell).about']);
  });

  it('leaves +page.vue inside a route group to the compiler: FLM1050, no record', () => {
    const planned = planOf({
      '/app/src/pages/+layout.vue': '<template><RouterView /></template>',
      '/app/src/pages/index.vue': '<template><h1>Home</h1></template>',
      '/app/src/pages/(shell)/+layout.vue': '<template><slot /></template>',
      '/app/src/pages/(shell)/+page.vue': '<template><p>fake</p></template>',
      '/app/src/pages/(shell)/+page.gql': 'query Fake { species(id: 1) { id } }',
    });

    expect(planned.routes.map((route) => route.name)).toEqual(['+layout', 'index', '(shell).+layout']);
    expect(
      planned.routes.flatMap((route) => route.loaders).map((loader) => loader.document),
    ).not.toContain('Fake');
    expect(planned.warnings.filter((warning) => warning.file.includes('(shell)/+page'))).toEqual(
      [],
    );
  });

  it('emits the colocated component as the record’s lazy import', () => {
    const planned = planOf(
      {
        '/app/src/pages/[[id]]/+page.vue': '<template><p /></template>',
        '/app/src/pages/[[id]]/+page.gql': 'query Info($id: Int) { species(id: $id) { id } }',
      },
      [
        document(
          'src/pages/[[id]]/+page.gql',
          'Info',
          'query Info($id: Int) { species(id: $id) { id } }',
          'file',
        ),
      ],
    );
    const code = emitRoutesModule(planned).code;

    expect(code).toContain("component: () => import('../src/pages/[[id]]/+page.vue')");
    expect(code).toContain("  '[[id]]': { file: 'src/pages/[[id]]/+page.vue', path: '/:id?'");
    expect(code).toContain("readonly '[[id]]': PageData<typeof DocInfo>");
    expect(emitRoutesModule(planned).records.get('/app/src/pages/[[id]]/+page.vue')?.document).toBe(
      'Info',
    );
  });
});

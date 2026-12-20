/**
 * Route groups: a `(name)` directory shares a layout without adding a URL segment.
 *
 * A group declares a layout (`(name)/+layout.vue`, with `(name)/+layout.gql`) and the routes below
 * it: `(name)/about.vue` is `/about`, wrapped by the group's layout at any depth. The group's layout
 * is planned as a **pathless layout record** (`segment: ''`) under the nearest ancestor layout
 * record, and a page that owns a URL sorts before that wrapper, so vue-router matches the page at
 * `/` and the layout at the URLs only it covers.
 *
 * A `+page.*` file directly inside a group is the pathless *page* record this shape replaced: the
 * compiler reports it (`FLM1050`) and this planner drops it. A file below a group's directory is an
 * ordinary route, not a stray.
 */
import { resolveConfig, type DocumentSurface, type RawDocument } from '@flamme-graphql/core';
import { parse } from 'graphql';
import { createMemoryHistory, createRouter } from 'vue-router';
import { describe, expect, it } from 'vitest';

import { groupNameOf, isGroupDirectory, pathOfPage } from '../src/conventions.js';
import { defineFlammeRoutes, type FlammeRoute } from '../src/define.js';
import { emitRoutesModule } from '../src/routes-module.js';
import {
  planRoutes,
  type PlannedLoader,
  type PlannedRoute,
  type RoutePlan,
} from '../src/routes-plan.js';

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
  documents: readonly RawDocument[],
  routing?: Readonly<Record<string, unknown>>,
  artifacts?: readonly string[],
): RoutePlan {
  return planRoutes({
    config: resolveConfig(
      { schema: SCHEMA, include: ['src/**/*'], ...(routing === undefined ? {} : { routing }) },
      '/app',
    ),
    projectDir: '/app',
    runtimeDir: '/app/.flamme',
    files: { ...files },
    documents,
    artifacts: artifacts ?? documents.map((entry) => entry.name),
  });
}

/** The flat generated table the module emitter writes for a plan, as runtime records. */
function flatOf(planned: RoutePlan): FlammeRoute[] {
  return planned.routes.map((route) => ({
    name: route.name,
    path: route.path,
    ...(route.parent === undefined ? {} : { parent: route.parent, segment: route.segment }),
    component: { render: () => null },
    meta: { flamme: route.kind },
    params: route.params.map((param) => param.name),
    ...(route.indexRedirect === undefined ? {} : { redirect: route.indexRedirect }),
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

/** One planned loader as the assertions below read it. */
function loaderTuple(loader: PlannedLoader): readonly unknown[] {
  return [loader.document, loader.surface, loader.source, loader.params];
}

/** A page with a `(shell)` group below it: the shell layout wraps `/about` and `/sub/note`. */
const GROUP_FILES: Readonly<Record<string, string>> = {
  '/app/src/pages/+layout.vue': '<template><RouterView /></template>',
  '/app/src/pages/index.vue': '<template><h1>Home</h1></template>',
  '/app/src/pages/index/+page.gql': 'query Home { species(id: 1) { id } }',
  '/app/src/pages/(shell)/+layout.vue': '<template><main><slot /></main></template>',
  '/app/src/pages/(shell)/+layout.gql': 'query Chrome { species(id: 2) { id } }',
  '/app/src/pages/(shell)/about.vue': '<template><h1>About</h1></template>',
  '/app/src/pages/(shell)/about/+page.gql': 'query About { species(id: 3) { id } }',
  '/app/src/pages/(shell)/sub/note.vue': '<template><p>note</p></template>',
};

const GROUP_DOCUMENTS: readonly RawDocument[] = [
  document('src/pages/index/+page.gql', 'Home', 'query Home { species(id: 1) { id } }', 'file'),
  document(
    'src/pages/(shell)/+layout.gql',
    'Chrome',
    'query Chrome { species(id: 2) { id } }',
    'file',
  ),
  document(
    'src/pages/(shell)/about/+page.gql',
    'About',
    'query About { species(id: 3) { id } }',
    'file',
  ),
];

describe('the route-group conventions', () => {
  it('reads a group name out of a parenthesised directory', () => {
    expect(groupNameOf('(types)')).toBe('types');
    expect(groupNameOf('(a-b_c)')).toBe('a-b_c');
    expect(groupNameOf('types')).toBeUndefined();
    expect(groupNameOf('(types')).toBeUndefined();
    expect(groupNameOf('()')).toBeUndefined();
    expect(isGroupDirectory('(types)')).toBe(true);
    expect(isGroupDirectory('[id]')).toBe(false);
  });

  it('elides the group from the URL and keeps it out of the params', () => {
    expect(pathOfPage(['(marketing)'], 'about.vue')).toEqual({
      path: '/about',
      params: [],
    });
    expect(pathOfPage(['(marketing)'], 'index.vue')).toEqual({ path: '/', params: [] });
    expect(pathOfPage(['[id]', '(types)'], 'index.vue')).toEqual({
      path: '/:id',
      params: [{ name: 'id', optional: false, catchAll: false }],
    });
    expect(pathOfPage(['(a)', '(b)'], '404.vue').path).toBe('/');
  });
});

describe('a route group in the plan', () => {
  it('plans the group layout as a pathless record under the nearest layout record', () => {
    const planned = planOf(GROUP_FILES, GROUP_DOCUMENTS);
    const layout = record(planned, '(shell).+layout');

    expect(layout.kind).toBe('layout');
    expect(layout.path).toBe('/');
    expect(layout.segment).toBe('');
    expect(layout.parent).toBe('+layout');
    expect(layout.component).toBe('/app/src/pages/(shell)/+layout.vue');
    expect(layout.loaders.map(loaderTuple)).toEqual([
      ['Chrome', 'file', 'src/pages/(shell)/+layout.vue', []],
    ]);
  });

  it('elides the group segment from the pages inside it, at any depth', () => {
    const planned = planOf(GROUP_FILES, GROUP_DOCUMENTS);

    expect(record(planned, '(shell).about').path).toBe('/about');
    expect(record(planned, '(shell).about').component).toBe('/app/src/pages/(shell)/about.vue');
    expect(record(planned, '(shell).about').parent).toBe('(shell).+layout');
    expect(record(planned, '(shell).sub.note').path).toBe('/sub/note');
    expect(record(planned, '(shell).sub.note').parent).toBe('(shell).+layout');
    expect(record(planned, '(shell).about').loaders.map((loader) => loader.document)).toEqual([
      'About',
    ]);
    expect(record(planned, '(shell).about').params.map((param) => param.name)).toEqual([]);
  });

  it('matches `/` with the page that owns it, not with the pathless group layout', async () => {
    const planned = planOf(GROUP_FILES, GROUP_DOCUMENTS);

    expect(record(planned, '+layout').children).toEqual(['index', '(shell).+layout']);
    expect(await matchedNames(planned, '/')).toEqual(['+layout', 'index']);
    expect(await matchedNames(planned, '/about')).toEqual([
      '+layout',
      '(shell).+layout',
      '(shell).about',
    ]);
    expect(await matchedNames(planned, '/sub/note')).toEqual([
      '+layout',
      '(shell).+layout',
      '(shell).sub.note',
    ]);
  });

  it('nests a group below a nested layout, at that layout’s URL', async () => {
    const planned = planOf(
      {
        '/app/src/pages/+layout.vue': '<template><RouterView /></template>',
        '/app/src/pages/index.vue': '<template><h1>Home</h1></template>',
        '/app/src/pages/admin/+layout.vue': '<template><RouterView /></template>',
        '/app/src/pages/admin/index.vue': '<template><h1>Admin</h1></template>',
        '/app/src/pages/admin/(panel)/+layout.vue': '<template><aside><slot /></aside></template>',
        '/app/src/pages/admin/(panel)/users.vue': '<template><p>users</p></template>',
      },
      [],
    );
    const layout = record(planned, 'admin.(panel).+layout');

    expect(layout.path).toBe('/admin');
    expect(layout.segment).toBe('');
    expect(layout.parent).toBe('admin.+layout');
    expect(record(planned, 'admin.(panel).users').path).toBe('/admin/users');
    expect(await matchedNames(planned, '/admin')).toEqual(['+layout', 'admin']);
    expect(await matchedNames(planned, '/admin/users')).toEqual([
      '+layout',
      'admin.+layout',
      'admin.(panel).+layout',
      'admin.(panel).users',
    ]);
  });

  it('elides every group of a nested group path', () => {
    const planned = planOf(
      {
        '/app/src/pages/x.vue': '<template><p /></template>',
        '/app/src/pages/x/(a)/+layout.vue': '<template><slot /></template>',
        '/app/src/pages/x/(a)/(b)/+layout.vue': '<template><slot /></template>',
        '/app/src/pages/x/(a)/(b)/deep.vue': '<template><p /></template>',
      },
      [],
    );

    expect(record(planned, 'x.(a).+layout').segment).toBe('/x');
    expect(record(planned, 'x.(a).+layout').path).toBe('/x');
    expect(record(planned, 'x.(a).+layout').parent).toBeUndefined();
    expect(record(planned, 'x.(a).(b).+layout').path).toBe('/x');
    expect(record(planned, 'x.(a).(b).deep').path).toBe('/x/deep');
    expect(record(planned, 'x.(a).(b).deep').parent).toBe('x.(a).(b).+layout');
  });

  it('drops a +page.* file directly inside a group: the compiler reports it', () => {
    const planned = planOf(
      {
        ...GROUP_FILES,
        '/app/src/pages/(shell)/+page.vue': '<template><p /></template>',
        '/app/src/pages/(shell)/+page.gql': 'query SpeciesTypes { species(id: 1) { id } }',
      },
      [
        ...GROUP_DOCUMENTS,
        document(
          'src/pages/(shell)/+page.gql',
          'SpeciesTypes',
          'query SpeciesTypes { species(id: 1) { id } }',
          'file',
        ),
      ],
    );

    expect(planned.routes.some((route) => route.name.includes('+page'))).toBe(false);
    expect(planned.routes.some((route) => route.name === '(shell)')).toBe(false);
    expect(
      planned.routes.flatMap((route) => route.loaders).map((loader) => loader.document),
    ).not.toContain('SpeciesTypes');
    expect(planned.warnings.filter((warning) => warning.file.includes('(shell)/+page'))).toEqual(
      [],
    );
  });

  it('plans the pages below a group with no layout as ordinary routes', () => {
    const planned = planOf(
      {
        '/app/src/pages/x.vue': '<template><p /></template>',
        '/app/src/pages/(plain)/about.vue': '<template><p /></template>',
      },
      [],
    );

    const about = record(planned, '(plain).about');
    expect(about.path).toBe('/about');
    expect(about.parent).toBeUndefined();
    expect(about.layout).toBeUndefined();
    expect(planned.routes.some((route) => route.name === '(plain).+layout')).toBe(false);
  });

  it('renders a root group layout through meta.layout when no ancestor layout has a record', async () => {
    const planned = planOf(
      {
        '/app/src/pages/index.vue': '<template><h1>Home</h1></template>',
        '/app/src/pages/(shell)/+layout.vue': '<template><main><slot /></main></template>',
        '/app/src/pages/(shell)/about.vue': '<template><p>about</p></template>',
      },
      [],
    );

    expect(planned.routes.some((route) => route.name === '(shell).+layout')).toBe(false);
    const about = record(planned, '(shell).about');
    expect(about.layout).toBe('/app/src/pages/(shell)/+layout.vue');
    expect(await matchedNames(planned, '/about')).toEqual(['(shell).about']);
  });

  it('reports a group layout whose document has no record, and stays quiet without one', () => {
    const planned = planOf(
      {
        '/app/src/pages/(shell)/+layout.vue': '<template><slot /></template>',
        '/app/src/pages/(shell)/+layout.gql': 'query Chrome { species(id: 2) { id } }',
        '/app/src/pages/(shell)/sub/note.vue': '<template><p /></template>',
      },
      [
        document(
          'src/pages/(shell)/+layout.gql',
          'Chrome',
          'query Chrome { species(id: 2) { id } }',
          'file',
        ),
      ],
    );

    const warning = planned.warnings.find((entry) => entry.code === 'FLM3019');
    expect(warning?.file).toBe('src/pages/(shell)/+layout.vue');
    expect(warning?.message).toContain('no record of its own');
    expect(record(planned, '(shell).sub.note').layout).toBe('/app/src/pages/(shell)/+layout.vue');

    const quiet = planOf(
      {
        '/app/src/pages/(shell)/+layout.vue': '<template><slot /></template>',
        '/app/src/pages/(shell)/about.vue': '<template><p /></template>',
      },
      [],
    );
    expect(quiet.warnings).toEqual([]);

    const root = planOf(
      {
        '/app/src/pages/+layout.vue': '<template><RouterView /></template>',
        '/app/src/pages/+layout.gql': 'query Chrome { species(id: 2) { id } }',
        '/app/src/pages/[[id]].vue': '<template><p /></template>',
      },
      [
        document(
          'src/pages/+layout.gql',
          'Chrome',
          'query Chrome { species(id: 2) { id } }',
          'file',
        ),
      ],
    );
    const rootWarnings = root.warnings.filter((entry) => entry.code === 'FLM3019');
    expect(rootWarnings).toHaveLength(1);
    expect(rootWarnings[0]?.message).toContain('has no index page');
  });

  it('gives a group layout its own index page instead of redirecting `/` away', async () => {
    const planned = planOf(
      {
        '/app/src/pages/+layout.vue': '<template><RouterView /></template>',
        '/app/src/pages/about.vue': '<template><p>about</p></template>',
        '/app/src/pages/(shell)/+layout.vue': '<template><main><slot /></main></template>',
        '/app/src/pages/(shell)/index.vue': '<template><p>home</p></template>',
      },
      [],
    );

    expect(record(planned, '(shell).+layout').indexRedirect).toBeUndefined();
    expect(record(planned, '(shell)').path).toBe('/');
    expect(record(planned, '(shell)').parent).toBe('(shell).+layout');
  });

  it('plans no group layout record when nothing in the group can serve `/`', async () => {
    const planned = planOf(
      {
        '/app/src/pages/+layout.vue': '<template><RouterView /></template>',
        '/app/src/pages/about.vue': '<template><p>about</p></template>',
        '/app/src/pages/(shell)/+layout.vue': '<template><main><slot /></main></template>',
        '/app/src/pages/(shell)/contact.vue': '<template><p>contact</p></template>',
      },
      [],
    );

    expect(planned.routes.map((route) => route.name)).toEqual(['(shell).contact', 'about']);
    expect(planned.routes.some((route) => route.name === '(shell).+layout')).toBe(false);
    expect(record(planned, 'about').layout).toBe('/app/src/pages/+layout.vue');
    expect(record(planned, '(shell).contact').layout).toBe('/app/src/pages/(shell)/+layout.vue');
    expect(planned.warnings.map((warning) => warning.code)).toContain('FLM3019');
  });
});

describe('route-group diagnostics', () => {
  it('reports the retired +page.<handle>.gql spelling without naming a group', () => {
    const planned = planOf(
      {
        '/app/src/pages/species.vue': '<template><p /></template>',
        '/app/src/pages/species/+page.gql': 'query Info($id: Int! = 1) { species(id: $id) { id } }',
        '/app/src/pages/species/+page.types.gql':
          'query SpeciesTypes($id: Int! = 1) { species(id: $id) { id } }',
      },
      [
        document(
          'src/pages/species/+page.gql',
          'Info',
          'query Info($id: Int! = 1) { species(id: $id) { id } }',
          'file',
        ),
        document(
          'src/pages/species/+page.types.gql',
          'SpeciesTypes',
          'query SpeciesTypes($id: Int! = 1) { species(id: $id) { id } }',
          'file',
        ),
      ],
    );

    const warning = planned.warnings.find((entry) => entry.code === 'FLM3007');
    expect(warning?.file).toBe('src/pages/species/+page.types.gql');
    expect(warning?.message).toContain('useFragment');
    expect(warning?.message).toContain('useQuery');
    expect(warning?.message).not.toContain('(types)');
    expect(record(planned, 'species').loaders.map((loader) => loader.document)).toEqual(['Info']);
  });

  it('reports the retired +layout.<handle>.gql spelling as a layout document', () => {
    const planned = planOf(
      {
        '/app/src/pages/+layout.vue': '<template><RouterView /></template>',
        '/app/src/pages/+layout.gql': 'query Favorites { species(id: 1) { id } }',
        '/app/src/pages/+layout.sidebar.gql': 'query Sidebar { species(id: 1) { id } }',
        '/app/src/pages/index.vue': '<template><p /></template>',
      },
      [
        document(
          'src/pages/+layout.gql',
          'Favorites',
          'query Favorites { species(id: 1) { id } }',
          'file',
        ),
        document(
          'src/pages/+layout.sidebar.gql',
          'Sidebar',
          'query Sidebar { species(id: 1) { id } }',
          'file',
        ),
      ],
    );

    const warning = planned.warnings.find((entry) => entry.code === 'FLM3007');
    expect(warning?.file).toBe('src/pages/+layout.sidebar.gql');
    expect(warning?.message).toContain('src/pages/+layout.gql');
    expect(warning?.message).not.toContain('route group');
    expect(record(planned, '+layout').loaders.map((loader) => loader.document)).toEqual([
      'Favorites',
    ]);
  });

  it('keeps FLM3021 for a document no artifact backs, the group layout included', () => {
    const planned = planOf(GROUP_FILES, GROUP_DOCUMENTS, undefined, ['Home', 'About']);
    const warnings = planned.warnings.filter((entry) => entry.code === 'FLM3021');

    expect(warnings.map((entry) => entry.file)).toEqual(['src/pages/(shell)/+layout.vue']);
    expect(warnings[0]?.message).toContain('"Chrome"');
  });
});

describe('the generated module for a route group', () => {
  it('emits the pathless layout record and the elided page paths', () => {
    const code = emitRoutesModule(planOf(GROUP_FILES, GROUP_DOCUMENTS)).code;

    expect(code).toContain("    name: '(shell).+layout',");
    expect(code).toContain("    path: '/',");
    expect(code).toContain("    segment: '',");
    expect(code).toContain("    parent: '+layout',");
    expect(code).toContain("component: () => import('../src/pages/(shell)/+layout.vue')");
    expect(code).toContain("    name: '(shell).about',");
    expect(code).toContain("    path: '/about',");
    expect(code).toContain(
      "  '(shell).about': { file: 'src/pages/(shell)/about.vue', path: '/about'",
    );
    expect(code).not.toContain('+page.vue');
  });
});

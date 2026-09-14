/**
 * Route groups: a `(name)` directory is a nested, **pathless** route record of the URL of the
 * route it sits in.
 *
 * The directory contributes no URL segment. It declares a document (`(name)/+page.gql` or the
 * `Page` export of `(name)/+page.ts`), the component that renders it (`(name)/+page.vue`) and
 * optionally a layout composed around that component (`(name)/+layout.vue`). Its record's `parent`
 * is the enclosing route's record, its `path` is `''` and its name is
 * `<enclosing record name>/(name)`, which is what makes the generated table deterministic.
 *
 * This is the replacement for the retired `+page.<handle>.gql` spelling: a route that needs a
 * second document nests a group instead of naming a handle, so the two documents have two records
 * and two components and neither can read the other's loader.
 */
import { resolveConfig, type DocumentSurface, type RawDocument } from '@flamme/core';
import { parse } from 'graphql';
import { createMemoryHistory, createRouter } from 'vue-router';
import { describe, expect, it } from 'vitest';

import { groupNameOf, isGroupDirectory, nameOfGroup } from '../src/conventions.js';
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

/**
 * The records vue-router matches for one URL of a plan, in order.
 *
 * The planner's `parent`/`path` are only correct if vue-router resolves them to the route the plan
 * describes, so the collisions the planner is supposed to prevent (two same-path siblings) are
 * asserted through the real matcher rather than by reading names back.
 */
async function matchedNames(planned: RoutePlan, url: string): Promise<readonly string[]> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: defineFlammeRoutes(flatOf(planned)),
  });
  await router.push(url).catch(() => undefined);
  await router.isReady();
  return router.currentRoute.value.matched.map((matched) => String(matched.name));
}

/** The URL one plan navigates to, after any redirect. */
async function landedPath(planned: RoutePlan, url: string): Promise<string> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: defineFlammeRoutes(flatOf(planned)),
  });
  await router.push(url).catch(() => undefined);
  await router.isReady();
  return router.currentRoute.value.fullPath;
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

/** The species page with one group: the primary document and the group's own. */
const PAGE_FILES: Readonly<Record<string, string>> = {
  '/app/src/pages/[[id]].vue': '<template><RouterView /></template>',
  '/app/src/pages/[[id]]/+page.gql': 'query Info($id: Int! = 1) { species(id: $id) { id } }',
  '/app/src/pages/[[id]]/(types)/+page.vue': '<template><ul /></template>',
  '/app/src/pages/[[id]]/(types)/+page.gql':
    'query SpeciesTypes($id: Int! = 1) { species(id: $id) { id } }',
};

const PAGE_DOCUMENTS: readonly RawDocument[] = [
  document(
    'src/pages/[[id]]/+page.gql',
    'Info',
    'query Info($id: Int! = 1) { species(id: $id) { id } }',
    'file',
  ),
  document(
    'src/pages/[[id]]/(types)/+page.gql',
    'SpeciesTypes',
    'query SpeciesTypes($id: Int! = 1) { species(id: $id) { id } }',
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

  it('names a group record after its parent record and its own directory', () => {
    expect(nameOfGroup('[[id]]', 'types')).toBe('[[id]]/(types)');
    expect(nameOfGroup('+layout/(a)', 'b')).toBe('+layout/(a)/(b)');
    // a group with no enclosing record is never planned (FLM3009); the name is the fallback spelling
    expect(nameOfGroup(undefined, 'auth')).toBe('(auth)');
  });
});

describe('a route group in the plan', () => {
  it('plans a pathless record nested under the page whose directory declares it', () => {
    const planned = planOf(PAGE_FILES, PAGE_DOCUMENTS);
    const group = record(planned, '[[id]]/(types)');

    expect(group.path).toBe('');
    expect(group.segment).toBe('');
    expect(group.parent).toBe('[[id]]');
    expect(group.kind).toBe('page');
    expect(group.component).toBe('/app/src/pages/[[id]]/(types)/+page.vue');
    expect(group.params.map((param) => param.name)).toEqual(['id']);
    expect(group.loaders.map(loaderTuple)).toEqual([
      [
        'SpeciesTypes',
        'file',
        'src/pages/[[id]]/(types)/+page.gql',
        [{ variable: 'id', param: 'id', coercion: 'int', required: true }],
      ],
    ]);
    expect(group.group).toBe('types');
  });

  it('leaves the enclosing page its own single loader and lists the group as its child', () => {
    const planned = planOf(PAGE_FILES, PAGE_DOCUMENTS);
    const page = record(planned, '[[id]]');

    expect(page.loaders.map((loader) => loader.document)).toEqual(['Info']);
    expect(page.children).toEqual(['[[id]]/(types)']);
  });

  it('reads the group’s document from a +page.ts Page export', () => {
    const planned = planOf(
      {
        '/app/src/pages/[[id]].vue': '<template><RouterView /></template>',
        '/app/src/pages/[[id]]/+page.gql': 'query Info($id: Int! = 1) { species(id: $id) { id } }',
        '/app/src/pages/[[id]]/(types)/+page.vue': '<template><ul /></template>',
        '/app/src/pages/[[id]]/(types)/+page.ts': `import { graphql } from '$flamme'

export const Page = graphql\`query SpeciesTypes($id: Int! = 1) { species(id: $id) { id } }\`
`,
      },
      PAGE_DOCUMENTS,
    );
    const group = record(planned, '[[id]]/(types)');

    expect(group.loaders.map(loaderTuple)).toEqual([
      [
        'SpeciesTypes',
        'page-module',
        'src/pages/[[id]]/(types)/+page.ts',
        [{ variable: 'id', param: 'id', coercion: 'int', required: true }],
      ],
    ]);
  });

  it('composes the group’s own +layout.vue around the group’s page component', () => {
    const planned = planOf(
      {
        ...PAGE_FILES,
        '/app/src/pages/[[id]]/(types)/+layout.vue': '<template><slot /></template>',
      },
      PAGE_DOCUMENTS,
    );

    expect(record(planned, '[[id]]/(types)').layout).toBe(
      '/app/src/pages/[[id]]/(types)/+layout.vue',
    );
  });

  it('nests a group inside a group', () => {
    const planned = planOf(
      {
        '/app/src/pages/x.vue': '<template><RouterView /></template>',
        '/app/src/pages/x/+page.gql': 'query X { species(id: 1) { id } }',
        '/app/src/pages/x/(a)/+page.vue': '<template><RouterView /></template>',
        '/app/src/pages/x/(a)/+page.gql': 'query A { species(id: 1) { id } }',
        '/app/src/pages/x/(a)/(b)/+page.vue': '<template><p /></template>',
        '/app/src/pages/x/(a)/(b)/+page.gql': 'query B($id: Int! = 1) { species(id: $id) { id } }',
      },
      [
        document('src/pages/x/+page.gql', 'X', 'query X { species(id: 1) { id } }', 'file'),
        document('src/pages/x/(a)/+page.gql', 'A', 'query A { species(id: 1) { id } }', 'file'),
        document(
          'src/pages/x/(a)/(b)/+page.gql',
          'B',
          'query B($id: Int! = 1) { species(id: $id) { id } }',
          'file',
        ),
      ],
    );

    const outer = record(planned, 'x/(a)');
    expect(outer.parent).toBe('x');
    expect(outer.children).toEqual(['x/(a)/(b)']);
    expect(record(planned, 'x/(a)/(b)').parent).toBe('x/(a)');
  });

  it('nests under the directory’s index page', async () => {
    const planned = planOf(
      {
        '/app/src/pages/x/index.vue': '<template><RouterView /></template>',
        '/app/src/pages/x/+page.gql': 'query X { species(id: 1) { id } }',
        '/app/src/pages/x/(a)/+page.vue': '<template><p /></template>',
        '/app/src/pages/x/(a)/+page.gql': 'query A { species(id: 1) { id } }',
      },
      [
        document('src/pages/x/+page.gql', 'X', 'query X { species(id: 1) { id } }', 'file'),
        document('src/pages/x/(a)/+page.gql', 'A', 'query A { species(id: 1) { id } }', 'file'),
      ],
    );

    const group = record(planned, 'x/(a)');
    expect(record(planned, 'x').component).toBe('/app/src/pages/x/index.vue');
    expect(group.parent).toBe('x');
    expect(await matchedNames(planned, '/x')).toEqual(['x', 'x/(a)']);
  });

  it('nests under the directory’s layout when the directory declares no page', async () => {
    const planned = planOf(
      {
        '/app/src/pages/+layout.vue': '<template><RouterView /></template>',
        '/app/src/pages/x/+layout.vue': '<template><RouterView /></template>',
        '/app/src/pages/x/[id].vue': '<template><p /></template>',
        '/app/src/pages/x/(a)/+page.vue': '<template><p /></template>',
        '/app/src/pages/x/(a)/+page.gql': 'query A { species(id: 1) { id } }',
      },
      [document('src/pages/x/(a)/+page.gql', 'A', 'query A { species(id: 1) { id } }', 'file')],
    );

    const group = record(planned, 'x.+layout/(a)');
    expect(group.parent).toBe('x.+layout');
    expect(record(planned, 'x.+layout').children).toContain('x.+layout/(a)');
    expect(await matchedNames(planned, '/x')).toEqual(['+layout', 'x.+layout', 'x.+layout/(a)']);
  });

  it('nests a top-level group under the root index page, which is what renders `/`', async () => {
    const planned = planOf(
      {
        '/app/src/pages/+layout.vue': '<template><RouterView /></template>',
        '/app/src/pages/index.vue': '<template><RouterView /></template>',
        '/app/src/pages/[[id]].vue': '<template><RouterView /></template>',
        '/app/src/pages/[[id]]/+page.gql': 'query Info($id: Int! = 1) { species(id: $id) { id } }',
        '/app/src/pages/(auth)/+page.vue': '<template><p /></template>',
        '/app/src/pages/(auth)/+page.gql': 'query Auth { species(id: 1) { id } }',
      },
      [
        ...PAGE_DOCUMENTS,
        document(
          'src/pages/(auth)/+page.gql',
          'Auth',
          'query Auth { species(id: 1) { id } }',
          'file',
        ),
      ],
    );

    const group = record(planned, 'index/(auth)');

    expect(group.parent).toBe('index');
    expect(group.path).toBe('');
    expect(record(planned, 'index').children).toEqual(['index/(auth)']);
    // the root layout keeps its own page: `/` renders the layout, then the index, then the group
    expect(await matchedNames(planned, '/')).toEqual(['+layout', 'index', 'index/(auth)']);
  });

  it('reports FLM3009 when a top-level group has no root index page to render `/`', async () => {
    // the redirect variant: the root layout owns `/` because no `index.vue` does, and a pathless
    // group child would be the last matched record, so vue-router would drop the layout's redirect
    const planned = planOf(
      {
        '/app/src/pages/+layout.vue': '<template><RouterView /></template>',
        '/app/src/pages/[[id]].vue': '<template><RouterView /></template>',
        '/app/src/pages/[[id]]/+page.gql': 'query Info($id: Int! = 1) { species(id: $id) { id } }',
        '/app/src/pages/(auth)/+page.vue': '<template><p /></template>',
        '/app/src/pages/(auth)/+page.gql': 'query Auth { species(id: 1) { id } }',
      },
      [
        ...PAGE_DOCUMENTS,
        document(
          'src/pages/(auth)/+page.gql',
          'Auth',
          'query Auth { species(id: 1) { id } }',
          'file',
        ),
      ],
    );

    const warning = planned.warnings.find((entry) => entry.code === 'FLM3009');
    expect(warning?.file).toBe('src/pages/(auth)');
    expect(warning?.message).toContain('src/pages/index.vue');
    expect(planned.routes.some((route) => route.name.includes('(auth)'))).toBe(false);
    // the layout's `/` redirect is still the route: the group did not silently take it
    expect(await landedPath(planned, '/')).toBe('/1');
    expect(await matchedNames(planned, '/')).toEqual(['+layout', '[[id]]']);
  });

  it('reports FLM3009 for a top-level group when no root record exists at all', () => {
    const planned = planOf(
      {
        '/app/src/pages/[[id]].vue': '<template><p /></template>',
        '/app/src/pages/[[id]]/+page.gql': 'query Info($id: Int! = 1) { species(id: $id) { id } }',
        '/app/src/pages/(auth)/+page.vue': '<template><p /></template>',
        '/app/src/pages/(auth)/+page.gql': 'query Auth { species(id: 1) { id } }',
      },
      [
        ...PAGE_DOCUMENTS,
        document(
          'src/pages/(auth)/+page.gql',
          'Auth',
          'query Auth { species(id: 1) { id } }',
          'file',
        ),
      ],
    );

    const warning = planned.warnings.find((entry) => entry.code === 'FLM3009');
    expect(warning?.file).toBe('src/pages/(auth)');
    expect(warning?.message).toContain('src/pages/index.vue');
    // `[[id]].vue` keeps `/`; the unrooted group is not a root record with `path: ''`
    expect(
      planned.routes.some((route) => route.parent === undefined && route.name === '(auth)'),
    ).toBe(false);
  });

  it('coerces the group’s variables from the enclosing route’s params, by name', () => {
    const planned = planOf(PAGE_FILES, PAGE_DOCUMENTS);
    const group = record(planned, '[[id]]/(types)');

    expect(group.loaders[0]?.variables.map((variable) => variable.name)).toEqual(['id']);
    expect(group.loaders[0]?.params).toEqual([
      { variable: 'id', param: 'id', coercion: 'int', required: true },
    ]);
  });

  it('warns FLM3003 against the enclosing route when a group variable has no param', () => {
    const planned = planOf(
      {
        ...PAGE_FILES,
        '/app/src/pages/[[id]]/(types)/+page.gql':
          'query SpeciesTypes($missing: Int!) { species(id: $missing) { id } }',
      },
      [
        ...(PAGE_DOCUMENTS.slice(0, 1) as readonly RawDocument[]),
        document(
          'src/pages/[[id]]/(types)/+page.gql',
          'SpeciesTypes',
          'query SpeciesTypes($missing: Int!) { species(id: $missing) { id } }',
          'file',
        ),
      ],
    );

    const warning = planned.warnings.find((entry) => entry.code === 'FLM3003');
    expect(warning?.file).toBe('src/pages/[[id]]/(types)/+page.gql');
    expect(warning?.message).toContain('$missing');
    expect(warning?.message).toContain('/:id?');
  });
});

describe('route-group diagnostics', () => {
  it('reports a group with no component as FLM3005, naming the missing file', () => {
    const planned = planOf(
      {
        '/app/src/pages/[[id]].vue': '<template><p /></template>',
        '/app/src/pages/[[id]]/+page.gql': 'query Info($id: Int! = 1) { species(id: $id) { id } }',
        '/app/src/pages/[[id]]/(types)/+page.gql':
          'query SpeciesTypes($id: Int! = 1) { species(id: $id) { id } }',
      },
      PAGE_DOCUMENTS,
    );

    const warning = planned.warnings.find((entry) => entry.code === 'FLM3005');
    expect(warning?.file).toBe('src/pages/[[id]]/(types)');
    expect(warning?.message).toContain('src/pages/[[id]]/(types)/+page.vue');
    expect(planned.routes.some((route) => route.name === '[[id]]/(types)')).toBe(false);
  });

  it('reports a group with no document as FLM3006, naming the missing file', () => {
    const planned = planOf(
      {
        '/app/src/pages/[[id]].vue': '<template><p /></template>',
        '/app/src/pages/[[id]]/(types)/+page.vue': '<template><p /></template>',
      },
      [],
    );

    const warning = planned.warnings.find((entry) => entry.code === 'FLM3006');
    expect(warning?.file).toBe('src/pages/[[id]]/(types)');
    expect(warning?.message).toContain('src/pages/[[id]]/(types)/+page.gql');
    expect(planned.routes.some((route) => route.name === '[[id]]/(types)')).toBe(false);
  });

  it('reports a group whose document declares no query as FLM3006', () => {
    const planned = planOf(
      {
        '/app/src/pages/x.vue': '<template><p /></template>',
        '/app/src/pages/x/(types)/+page.vue': '<template><p /></template>',
        '/app/src/pages/x/(types)/+page.gql': 'mutation Rename { species(id: 1) { id } }',
      },
      [
        {
          ...document(
            'src/pages/x/(types)/+page.gql',
            'Rename',
            'mutation Rename { species(id: 1) { id } }',
            'file',
          ),
          kind: 'mutation',
        },
      ],
    );

    const warning = planned.warnings.find((entry) => entry.code === 'FLM3006');
    expect(warning?.file).toBe('src/pages/x/(types)/+page.gql');
    expect(warning?.message).toContain('declares no query');
    expect(planned.routes.some((route) => route.name === 'x/(types)')).toBe(false);
  });

  it('reports the retired +page.<handle>.gql spelling as FLM3007 and plans no loader', () => {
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
    expect(warning?.message).toContain('src/pages/species/(types)/+page.gql');
    expect(warning?.message).toContain('src/pages/species/(types)/+page.vue');
    expect(warning?.message).toContain('usePageQuery()');
    // a doubled slash is never a path a reader can create
    expect(warning?.message).not.toContain('//');
    // the retired spelling declares no loader: the route keeps its one primary document
    expect(record(planned, 'species').loaders.map((loader) => loader.document)).toEqual(['Info']);
  });

  it('reports the retired spelling at the pages root without a doubled slash', () => {
    const planned = planOf(
      {
        '/app/src/pages/+layout.vue': '<template><RouterView /></template>',
        '/app/src/pages/+layout.gql': 'query Favorites { species(id: 1) { id } }',
        '/app/src/pages/index.vue': '<template><p /></template>',
        '/app/src/pages/+page.sidebar.gql': 'query Sidebar { species(id: 1) { id } }',
      },
      [
        document(
          'src/pages/+layout.gql',
          'Favorites',
          'query Favorites { species(id: 1) { id } }',
          'file',
        ),
        document(
          'src/pages/+page.sidebar.gql',
          'Sidebar',
          'query Sidebar { species(id: 1) { id } }',
          'file',
        ),
      ],
    );

    const warning = planned.warnings.find((entry) => entry.code === 'FLM3007');
    expect(warning?.file).toBe('src/pages/+page.sidebar.gql');
    expect(warning?.message).toContain('src/pages/(sidebar)/+page.gql');
    expect(warning?.message).toContain('src/pages/(sidebar)/+page.vue');
    expect(warning?.message).not.toContain('//');
  });

  it('reports the retired +layout.<handle>.gql spelling as a layout document, not a page one', () => {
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
    expect(warning?.message).toContain('layout');
    // the layout document's home is the layout document: a group declares no `+layout.gql`
    // (FLM3008), and a group's `+page.gql` is read by the group's component, not the layout
    expect(warning?.message).toContain('src/pages/+layout.gql');
    expect(warning?.message).toContain('not a second layout one');
    expect(warning?.message).not.toContain('//');
    expect(record(planned, '+layout').loaders.map((loader) => loader.document)).toEqual([
      'Favorites',
    ]);
  });

  it('reports a file a route group does not declare as FLM3008', () => {
    const planned = planOf(
      {
        '/app/src/pages/[[id]].vue': '<template><p /></template>',
        '/app/src/pages/[[id]]/(types)/+page.vue': '<template><p /></template>',
        '/app/src/pages/[[id]]/(types)/+page.gql':
          'query SpeciesTypes($id: Int! = 1) { species(id: $id) { id } }',
        '/app/src/pages/[[id]]/(types)/helper.vue': '<template><p /></template>',
      },
      PAGE_DOCUMENTS,
    );

    const warning = planned.warnings.find((entry) => entry.code === 'FLM3008');
    expect(warning?.file).toBe('src/pages/[[id]]/(types)/helper.vue');
    expect(planned.routes.some((route) => route.name.includes('helper'))).toBe(false);
  });

  it('reports a file below a group’s directory as FLM3008, naming the nearest group', () => {
    const planned = planOf(
      {
        '/app/src/pages/x.vue': '<template><p /></template>',
        '/app/src/pages/x/+page.gql': 'query X { species(id: 1) { id } }',
        '/app/src/pages/x/(a)/+page.vue': '<template><p /></template>',
        '/app/src/pages/x/(a)/+page.gql': 'query A { species(id: 1) { id } }',
        '/app/src/pages/x/(a)/nested/helper.vue': '<template><p /></template>',
      },
      [
        document('src/pages/x/+page.gql', 'X', 'query X { species(id: 1) { id } }', 'file'),
        document('src/pages/x/(a)/+page.gql', 'A', 'query A { species(id: 1) { id } }', 'file'),
      ],
    );

    const warning = planned.warnings.find((entry) => entry.code === 'FLM3008');
    expect(warning?.file).toBe('src/pages/x/(a)/nested/helper.vue');
    // the nearest group owns its directory: a nested directory inside it is not a route
    expect(warning?.message).toContain('src/pages/x/(a)');
    expect(planned.routes.some((route) => route.name.includes('helper'))).toBe(false);
  });
});

describe('a route group whose enclosing directory has no record', () => {
  it('reports FLM3009 instead of re-rooting the group at the URL of `/`', () => {
    const planned = planOf(
      {
        '/app/src/pages/[[id]].vue': '<template><p /></template>',
        '/app/src/pages/[[id]]/+page.gql': 'query Info($id: Int! = 1) { species(id: $id) { id } }',
        '/app/src/pages/foo/(x)/+page.vue': '<template><p /></template>',
        '/app/src/pages/foo/(x)/+page.gql': 'query X { species(id: 1) { id } }',
      },
      [
        ...PAGE_DOCUMENTS,
        document('src/pages/foo/(x)/+page.gql', 'X', 'query X { species(id: 1) { id } }', 'file'),
      ],
    );

    const warning = planned.warnings.find((entry) => entry.code === 'FLM3009');
    expect(warning?.file).toBe('src/pages/foo/(x)');
    // naming the directory and the missing page/layout is what makes it actionable
    expect(warning?.message).toContain('src/pages/foo');
    expect(warning?.message).toContain('src/pages/foo/index.vue');
    expect(warning?.message).toContain('src/pages/foo/+layout.vue');
    // the group's `/foo` URL does not silently become `/`
    expect(planned.routes.some((route) => route.name.includes('(x)'))).toBe(false);
    expect(record(planned, '[[id]]').children).toEqual([]);
  });

  it('discovers an intermediate group that holds only a nested group', () => {
    const planned = planOf(
      {
        '/app/src/pages/[[id]].vue': '<template><p /></template>',
        '/app/src/pages/[[id]]/+page.gql': 'query Info($id: Int! = 1) { species(id: $id) { id } }',
        '/app/src/pages/x/(a)/(b)/+page.vue': '<template><p /></template>',
        '/app/src/pages/x/(a)/(b)/+page.gql': 'query B { species(id: 1) { id } }',
      },
      [
        ...PAGE_DOCUMENTS,
        document('src/pages/x/(a)/(b)/+page.gql', 'B', 'query B { species(id: 1) { id } }', 'file'),
      ],
    );

    // the empty outer group is a group of its own, so the two missing-file diagnostics fire
    expect(planned.warnings.map((entry) => entry.code).toSorted()).toContain('FLM3005');
    expect(planned.warnings.map((entry) => entry.code).toSorted()).toContain('FLM3006');
    const missing = planned.warnings.filter((entry) => entry.file === 'src/pages/x/(a)');
    expect(missing.map((entry) => entry.code).toSorted()).toEqual(['FLM3005', 'FLM3006']);
    // and the nested group is not silently promoted to a root record named `(b)`
    expect(planned.warnings.some((entry) => entry.code === 'FLM3009')).toBe(true);
    expect(planned.routes.some((route) => route.name === '(b)')).toBe(false);
    expect(planned.roots).not.toContain('(b)');
  });

  it('reports each unrooted group instead of colliding two of them on one name', () => {
    const planned = planOf(
      {
        '/app/src/pages/[[id]].vue': '<template><p /></template>',
        '/app/src/pages/[[id]]/+page.gql': 'query Info($id: Int! = 1) { species(id: $id) { id } }',
        '/app/src/pages/foo/(a)/+page.vue': '<template><p /></template>',
        '/app/src/pages/foo/(a)/+page.gql': 'query FooA { species(id: 1) { id } }',
        '/app/src/pages/bar/(a)/+page.vue': '<template><p /></template>',
        '/app/src/pages/bar/(a)/+page.gql': 'query BarA { species(id: 1) { id } }',
      },
      [
        ...PAGE_DOCUMENTS,
        document(
          'src/pages/foo/(a)/+page.gql',
          'FooA',
          'query FooA { species(id: 1) { id } }',
          'file',
        ),
        document(
          'src/pages/bar/(a)/+page.gql',
          'BarA',
          'query BarA { species(id: 1) { id } }',
          'file',
        ),
      ],
    );

    const orphans = planned.warnings.filter((entry) => entry.code === 'FLM3009');
    expect(orphans.map((entry) => entry.file)).toEqual(['src/pages/bar/(a)', 'src/pages/foo/(a)']);
    // the loser's component and document are not dropped as a name collision
    expect(planned.warnings.some((entry) => entry.code === 'FLM3001')).toBe(false);
    expect(planned.routes.some((route) => route.group !== undefined)).toBe(false);
  });
});

describe('the coverage the retired named-document suites owned', () => {
  it('reads a group’s second document from a custom routing.documentFile', () => {
    const planned = planOf(
      {
        '/app/src/pages/[[id]].vue': '<template><RouterView /></template>',
        '/app/src/pages/[[id]]/+page.graphql':
          'query Info($id: Int! = 1) { species(id: $id) { id } }',
        '/app/src/pages/[[id]]/(types)/+page.vue': '<template><ul /></template>',
        '/app/src/pages/[[id]]/(types)/+page.graphql':
          'query SpeciesTypes($id: Int! = 1) { species(id: $id) { id } }',
      },
      [
        document(
          'src/pages/[[id]]/+page.graphql',
          'Info',
          'query Info($id: Int! = 1) { species(id: $id) { id } }',
          'file',
        ),
        document(
          'src/pages/[[id]]/(types)/+page.graphql',
          'SpeciesTypes',
          'query SpeciesTypes($id: Int! = 1) { species(id: $id) { id } }',
          'file',
        ),
      ],
      { documentFile: '+page.graphql' },
    );

    const group = record(planned, '[[id]]/(types)');
    expect(group.loaders.map(loaderTuple)).toEqual([
      [
        'SpeciesTypes',
        'file',
        'src/pages/[[id]]/(types)/+page.graphql',
        [{ variable: 'id', param: 'id', coercion: 'int', required: true }],
      ],
    ]);
    expect(record(planned, '[[id]]').loaders.map((loader) => loader.document)).toEqual(['Info']);
  });

  it('warns FLM3002 when a group’s document has no artifact', () => {
    const planned = planOf(PAGE_FILES, PAGE_DOCUMENTS, undefined, ['Info']);

    const warnings = planned.warnings.filter((entry) => entry.code === 'FLM3002');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.file).toBe('src/pages/[[id]]/(types)/+page.gql');
    expect(warnings[0]?.message).toContain('"SpeciesTypes"');
    // the route still declares the loader; the warning says the artifact is missing
    expect(record(planned, '[[id]]/(types)').loaders.map((loader) => loader.document)).toEqual([
      'SpeciesTypes',
    ]);
  });
});

describe('the generated module for a route group', () => {
  it('emits the pathless record and no named-document surface', () => {
    const code = emitRoutesModule(planOf(PAGE_FILES, PAGE_DOCUMENTS)).code;

    expect(code).toContain("    name: '[[id]]/(types)',");
    expect(code).toContain("    path: '',");
    expect(code).toContain("    parent: '[[id]]',");
    expect(code).toContain("component: () => import('../src/pages/[[id]]/(types)/+page.vue')");
    // the retired spelling leaves nothing behind
    expect(code).not.toContain('handle:');
    expect(code).not.toContain('FlammeGeneratedPageDocuments');
    expect(code).not.toContain('FlammeGeneratedRouteDocuments');
    // the group's document still types its own page read
    expect(code).toContain("    readonly '[[id]]/(types)': PageData<typeof DocSpeciesTypes>");
  });

  it('gives the pages map the record’s real URL, not the group’s empty segment', () => {
    const code = emitRoutesModule(planOf(PAGE_FILES, PAGE_DOCUMENTS)).code;

    // a typed-link consumer reads `pages[name].path` as the URL to navigate to; the group's own
    // record path is '' because vue-router matches it with its parent, so the entry carries the
    // enclosing route's path instead
    expect(code).toContain(
      "  '[[id]]/(types)': { file: 'src/pages/[[id]]/(types)/+page.vue', path: '/:id?', params: ['id'], documents: ['SpeciesTypes'] },",
    );
  });
});

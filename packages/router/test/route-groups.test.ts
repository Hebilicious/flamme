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
import { describe, expect, it } from 'vitest';

import { GROUP_PAGE_FILE, groupNameOf, isGroupDirectory, nameOfGroup } from '../src/conventions.js';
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
    artifacts: documents.map((entry) => entry.name),
  });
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
    expect(nameOfGroup(undefined, 'auth')).toBe('(auth)');
  });

  it('names the group component file +page.vue', () => {
    expect(GROUP_PAGE_FILE).toBe('+page.vue');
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

  it('nests a top-level group under the root record', () => {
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

    const group = record(planned, '+layout/(auth)');

    expect(group.parent).toBe('+layout');
    expect(group.path).toBe('');
    expect(record(planned, '+layout').children).toContain('+layout/(auth)');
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
    expect(warning?.message).toContain('(types)');
    expect(warning?.message).toContain('usePageQuery()');
    // the retired spelling declares no loader: the route keeps its one primary document
    expect(record(planned, 'species').loaders.map((loader) => loader.document)).toEqual(['Info']);
  });

  it('reports the retired +layout.<handle>.gql spelling as FLM3007', () => {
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
});

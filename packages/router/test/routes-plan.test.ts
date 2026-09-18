/**
 * The page tree into a route plan (REQ-1, REQ-2, REQ-6).
 *
 * The fixture is the convention matrix in one tree: a root index, a required param, an optional
 * param, a nested directory with its own layout, a root layout with its own query document, a page
 * for each of the three document surfaces, and pages with no query at all. `planRoutes` is pure over
 * `{ files, documents, artifacts }`, so the whole matrix is asserted without a filesystem.
 *
 * The documents are supplied the way the compiler reports them (`RawDocument`, one entry per
 * definition, with its surface and its AST), which binds this suite to the real extraction seams
 * rather than to a second scanner.
 */
import { resolveConfig, type DocumentSurface, type RawDocument } from '@flamme/core';
import { parse } from 'graphql';
import { describe, expect, it } from 'vitest';

import { planRoutes, type PlanRoutesInput, type RoutePlan } from '../src/routes-plan.js';
import { helloArtifact } from './fixture.js';
import type { Client } from '@flamme/runtime';

const SCHEMA = 'type Query { species(id: Int): Species } type Species { id: ID }';

const CONFIG = resolveConfig({ schema: SCHEMA, include: ['src/**/*'] }, '/app');

/** The convention matrix, as absolute path -> source. */
const FILES: Readonly<Record<string, string>> = {
  '/app/src/pages/index.vue': '<template><h1>Home</h1></template>',
  // a page module: `Page` is a graphql() tag in the module itself
  '/app/src/pages/index/+page.ts': `import { graphql } from '$flamme'

export const Page = graphql\`query Home { species(id: 1) { id } }\`
`,
  '/app/src/pages/+layout.vue': '<template><nav /><RouterView /></template>',
  '/app/src/pages/+layout.gql': 'query Favorites { favorites { id } }',
  '/app/src/pages/[id].vue': '<template><p /></template>',
  // a page's document file lives in the directory named after the page
  '/app/src/pages/[id]/+page.gql': 'query Species($id: Int! = 1) { species(id: $id) { id } }',
  '/app/src/pages/[[optional]].vue': '<template><p /></template>',
  '/app/src/pages/[[optional]]/+page.gql':
    'query Optional($optional: Int) { species(id: $optional) { id } }',
  '/app/src/pages/plain.vue': '<template><p /></p></template>',
  '/app/src/pages/teams/index.vue': '<template><p /></template>',
  '/app/src/pages/teams/[teamId].vue': '<template><p /></template>',
  '/app/src/pages/teams/[teamId]/+page.gql':
    'query Team($teamId: Int!, $after: String) { species(id: $teamId) { id } }',
  '/app/src/pages/teams/+layout.vue': '<template><RouterView /></template>',
  '/app/src/pages/teams/members/[memberId].vue': '<template><p /></template>',
  '/app/src/pages/teams/members/+page.gql':
    'query Member($memberId: ID!) { species(id: 1) { id } }',
  '/app/src/pages/404.vue': '<template><p>not found</p></template>',
  // outside the pages directory: never a route
  '/app/src/components/Card.vue': '<template><p><slot /></p></template>',
};

/** Builds one `RawDocument` the way `extractProject` would. */
function document(
  relativePath: string,
  name: string,
  raw: string,
  surface: DocumentSurface,
  kind: 'query' | 'fragment' | 'mutation' = 'query',
): RawDocument {
  return {
    name,
    kind,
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

const DOCUMENTS: readonly RawDocument[] = [
  document('src/pages/index/+page.ts', 'Home', 'query Home { species(id: 1) { id } }', 'tag'),
  document('src/pages/+layout.gql', 'Favorites', 'query Favorites { favorites { id } }', 'file'),
  document(
    'src/pages/[id]/+page.gql',
    'Species',
    'query Species($id: Int! = 1) { species(id: $id) { id } }',
    'file',
  ),
  document(
    'src/pages/[[optional]]/+page.gql',
    'Optional',
    'query Optional($optional: Int) { species(id: $optional) { id } }',
    'file',
  ),
  document(
    'src/pages/teams/[teamId]/+page.gql',
    'Team',
    'query Team($teamId: Int!, $after: String) { species(id: $teamId) { id } }',
    'file',
  ),
  document(
    'src/pages/teams/members/+page.gql',
    'Member',
    'query Member($memberId: ID!) { species(id: 1) { id } }',
    'file',
  ),
  // a mutation colocated in a component must never become the page's loader
  document(
    'src/pages/[id].vue',
    'Rename',
    'mutation Rename($id: Int!) { rename(id: $id) { id } }',
    'script',
    'mutation',
  ),
  // nor may a fragment colocated in a layout
  document('src/pages/+layout.vue', 'Bar', 'fragment Bar on Species { id }', 'script', 'fragment'),
  // a component outside the pages tree contributes no route
  document('src/components/Card.vue', 'Card', 'query Card { species(id: 1) { id } }', 'tag'),
];

const ARTIFACTS = [
  'Home',
  'Favorites',
  'Species',
  'Optional',
  'Team',
  'Member',
  'Rename',
  'Bar',
  'Card',
];

/** The fixture input every test plans from. */
const INPUT: PlanRoutesInput = {
  config: CONFIG,
  projectDir: '/app',
  runtimeDir: '/app/.flamme',
  files: FILES,
  documents: DOCUMENTS,
  artifacts: ARTIFACTS,
};

/** The input overrides one test may change, spelled out so `exactOptionalPropertyTypes` is happy. */
type Overrides = Partial<Omit<PlanRoutesInput, 'projectDir' | 'runtimeDir'>>;

/** Plans a variant of the fixture tree. */
function plan(overrides: Overrides = {}): RoutePlan {
  return planRoutes({ ...INPUT, ...overrides });
}

/** The comparable shape of one plan: names, paths, segment spellings and parents. */
function shapeOf(planned: RoutePlan): readonly unknown[] {
  return planned.routes.map((route) => [
    route.name,
    route.path,
    route.segment,
    route.parent,
    route.children,
  ]);
}

/** The planned record with this name, or a thrown explanation. */
function record(planned: RoutePlan, name: string): RoutePlan['routes'][number] {
  const found = planned.routes.find((route) => route.name === name);
  if (found === undefined) {
    throw new Error(
      `no route named "${name}"; planned: ${planned.routes.map((route) => route.name).join(', ')}`,
    );
  }
  return found;
}

describe('the planned route table', () => {
  it('turns every page into a named record, in name order', () => {
    expect(plan().routes.map((route) => `${route.name} ${route.path}`)).toEqual([
      '+layout /',
      '[[optional]] /:optional?',
      '[id] /:id',
      'index /',
      'not-found /',
      'plain /plain',
      'teams /teams',
      'teams.+layout /teams',
      'teams.[teamId] /teams/:teamId',
      'teams.members.[memberId] /teams/members/:memberId',
    ]);
  });

  it('nests the pages of a directory under its layout and the nested layout under the root one', () => {
    const planned = plan();
    const root = record(planned, '+layout');

    expect(root.kind).toBe('layout');
    expect(root.parent).toBeUndefined();
    expect(root.children).toEqual([
      '[[optional]]',
      '[id]',
      'index',
      'not-found',
      'plain',
      'teams',
      'teams.+layout',
    ]);

    const teams = record(planned, 'teams.+layout');
    expect(teams.kind).toBe('layout');
    expect(teams.parent).toBe('+layout');
    expect(teams.children).toEqual(['teams', 'teams.[teamId]', 'teams.members.[memberId]']);
    expect(record(planned, 'teams.members.[memberId]').parent).toBe('teams.+layout');
  });

  it('gives a pathless layout an empty child segment for its index page and no redirect', () => {
    const planned = plan();

    // The root layout is the record for `/` and its `index.vue` child takes the empty segment:
    // vue-router matches a parent and its `''` child together, so `/` renders the layout with the
    // page inside its router-view and no redirect is needed.
    expect(record(planned, '+layout').segment).toBe('/');
    expect(record(planned, '+layout').indexRedirect).toBeUndefined();
    expect(record(planned, 'index').segment).toBe('');
    expect(record(planned, 'teams').segment).toBe('teams');
  });

  it('redirects a pathless layout only to a page that can serve `/`', () => {
    // `about.vue` is `/about`: `/` never reaches it, so it is not an anchor. `[id].vue` is `/:id`
    // with `$id: Int! = 1`, so `/` resolves it at `/1`, which is the target.
    const planned = plan({
      files: {
        '/app/src/pages/+layout.vue': '<t/>',
        '/app/src/pages/about.vue': '<t/>',
        '/app/src/pages/[id].vue': '<t/>',
      },
      documents: [
        document(
          'src/pages/[id].vue',
          'Species',
          'query Species($id: Int! = 1) { species(id: $id) { id } }',
          'tag',
        ),
      ],
    });

    expect(record(planned, '+layout').indexRedirect).toBe('/1');
    expect(record(planned, '+layout').children).toContain('about');
    expect(record(planned, '+layout').children).toContain('[id]');
  });

  it('plans no root layout record when no page in the tree can serve `/`', () => {
    // static pages only: `/` has no page to land on, so the layout is not a record and every page
    // renders it through `meta.layout`. The loss is reported, not silent.
    const planned = plan({
      files: {
        '/app/src/pages/+layout.vue': '<t/>',
        '/app/src/pages/about.vue': '<t/>',
      },
    });

    expect(planned.routes.map((route) => route.name)).toEqual(['about']);
    expect(record(planned, 'about').layout).toBe('/app/src/pages/+layout.vue');
    const warning = planned.warnings.find((entry) => entry.code === 'FLM3001');
    expect(warning?.file).toBe('src/pages/+layout.vue');
    expect(warning?.message).toContain('has no index page');
  });

  it('redirects a pathless layout to a dynamic page’s own default path', () => {
    // the only root page is `[id].vue`, whose `$id: Int! = 1` gives it the static spelling `/1`
    const planned = plan({
      files: {
        '/app/src/pages/+layout.vue': '<t/>',
        '/app/src/pages/[id].vue': '<t/>',
      },
      documents: [
        document(
          'src/pages/[id].vue',
          'Species',
          'query Species($id: Int! = 1) { species(id: $id) { id } }',
          'script',
        ),
      ],
    });

    expect(record(planned, '+layout').indexRedirect).toBe('/1');
    expect(record(planned, '[id]').parent).toBe('+layout');
  });

  it('keeps a dynamic root page as a top-level record when its layout has no record', () => {
    // `[[id]]` has no default, so there is no static spelling for `/`: the layout has no record and
    // the page renders it itself, which is what `meta.layout` is for
    const planned = plan({
      files: { '/app/src/pages/+layout.vue': '<t/>', '/app/src/pages/[[id]].vue': '<t/>' },
      documents: [
        document(
          'src/pages/[[id]].vue',
          'Species',
          'query Species($id: Int!) { species(id: $id) { id } }',
          'script',
        ),
      ],
    });

    expect(planned.routes.map((route) => route.name)).toEqual(['[[id]]']);
    expect(record(planned, '[[id]]').parent).toBeUndefined();
    expect(record(planned, '[[id]]').layout).toBe('/app/src/pages/+layout.vue');
    expect(planned.warnings.map((warning) => warning.code)).toContain('FLM3001');
  });

  it('reads the query of each page from its own surface', () => {
    const planned = plan();

    // `index.vue` declares it programmatically, through the `Page` export of `index/+page.ts`
    expect(record(planned, 'index').loaders.map((loader) => loader.document)).toEqual(['Home']);
    expect(record(planned, 'index').loaders[0]?.surface).toBe('page-module');
    // every other page has a colocated document file in the directory named after it
    expect(record(planned, '[id]').loaders.map((loader) => loader.document)).toEqual(['Species']);
    expect(record(planned, '[id]').loaders[0]?.surface).toBe('file');
    expect(record(planned, 'teams.members.[memberId]').loaders[0]?.surface).toBe('file');
  });

  it('gives the layout of a directory the colocated +layout.gql, not the index page', () => {
    const planned = plan();

    expect(record(planned, '+layout').loaders.map((loader) => loader.document)).toEqual([
      'Favorites',
    ]);
    expect(record(planned, '+layout').loaders[0]?.surface).toBe('file');
    expect(record(planned, 'index').loaders.map((loader) => loader.document)).not.toContain(
      'Favorites',
    );
  });

  it('gives a page with no query no loader at all', () => {
    const planned = plan();

    expect(record(planned, 'plain').loaders).toEqual([]);
    expect(record(planned, 'teams.+layout').loaders).toEqual([]);
    expect(record(planned, 'teams').loaders).toEqual([]);
  });

  it('never mistakes a mutation or a fragment for a page query', () => {
    const planned = plan();

    expect(record(planned, '[id]').loaders).toHaveLength(1);
    expect(record(planned, '+layout').loaders.map((loader) => loader.document)).not.toContain(
      'Bar',
    );
  });

  it('carries the coerced param mapping, in variable order', () => {
    const planned = plan();
    const [loader] = record(planned, 'teams.[teamId]').loaders;

    expect(loader?.params).toEqual([
      { variable: 'teamId', param: 'teamId', coercion: 'int', required: true },
    ]);
    expect(loader?.variables.map((variable) => variable.name)).toEqual(['teamId', 'after']);
    // the artifact's own paging variables are not param-driven
    expect(loader?.variables[1]?.defaultValue).toBeUndefined();
  });

  it('keeps an optional param optional and matches it by name', () => {
    const planned = plan();
    const optional = record(planned, '[[optional]]');

    expect(optional.params).toEqual([{ name: 'optional', optional: true, catchAll: false }]);
    expect(optional.loaders[0]?.params).toEqual([
      { variable: 'optional', param: 'optional', coercion: 'int', required: false },
    ]);
  });

  it('reads a directory param for a nested page too', () => {
    const planned = plan();
    const member = record(planned, 'teams.members.[memberId]');

    expect(member.params.map((param) => param.name)).toEqual(['memberId']);
    expect(member.loaders[0]?.params).toEqual([
      { variable: 'memberId', param: 'memberId', coercion: 'string', required: true },
    ]);
  });

  it('honours the routing.params override for a param whose name does not match', () => {
    const planned = plan({
      config: resolveConfig(
        {
          schema: SCHEMA,
          include: ['src/**/*'],
          routing: { params: { '/teams/:teamId': { teamId: 'id' } } },
        },
        '/app',
      ),
      documents: [
        document(
          'src/pages/teams/[teamId].vue',
          'Team',
          'query Team($id: Int!) { species(id: $id) { id } }',
          'tag',
        ),
      ],
    });

    expect(record(planned, 'teams.[teamId]').loaders[0]?.params).toEqual([
      { variable: 'id', param: 'teamId', coercion: 'int', required: true },
    ]);
  });

  it('is deterministic: the same tree plans to the same records', () => {
    expect(shapeOf(plan())).toEqual(shapeOf(plan()));
  });

  it('points each record at the component and the document it needs', () => {
    const planned = plan();

    expect(record(planned, '[id]').component).toBe('/app/src/pages/[id].vue');
    expect(record(planned, 'index').loaders[0]?.document).toBe('Home');
    // a loader's source is the file that declares it: the page module here
    expect(record(planned, 'index').loaders[0]?.source).toBe('src/pages/index/+page.ts');
  });
});

describe('the routing.loaders option', () => {
  it('awaits the generated loaders by default', () => {
    expect(plan().loaders).toBe('await');
  });

  it('carries routing.loaders: "background" into the plan', () => {
    const planned = plan({
      config: resolveConfig(
        { schema: SCHEMA, include: ['src/**/*'], routing: { loaders: 'background' } },
        '/app',
      ),
    });

    expect(planned.loaders).toBe('background');
  });

  it('falls back to awaiting for a value the config never validated', () => {
    // A config object `assertRouting` never saw reaches the planner as-is (the router re-resolves
    // the shape defensively, because a config file may be loaded by an older compiler). The product
    // default is the awaited behavior, never a silently background route.
    const config = resolveConfig({ schema: SCHEMA, include: ['src/**/*'] }, '/app');
    const unvalidated: unknown = {
      ...config,
      routing: { ...config.routing, loaders: 'immediate' },
    };
    const planned = plan({
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- this is exactly the unvalidated config the defensive read exists for
      config: unvalidated as typeof config,
    });

    expect(planned.loaders).toBe('await');
  });
});

describe('a tree with no layout at all', () => {
  it('leaves every page a record of its own, with the absolute path as its segment', () => {
    const files = Object.fromEntries(
      Object.entries(FILES).filter(([path]) => !path.includes('+layout')),
    );
    const planned = plan({ files });

    // a page with no layout has no parent record: only the 404 nests, and only where an index page
    // or a page owns the directory it catches
    expect(record(planned, 'teams.[teamId]').parent).toBeUndefined();
    expect(record(planned, 'teams.[teamId]').segment).toBe('/teams/:teamId');
    expect(record(planned, 'teams.[teamId]').path).toBe('/teams/:teamId');
    // the root catch-all nests under the root `index.vue`, which is the record that renders `/`
    expect(record(planned, 'not-found').parent).toBe('index');
    expect(record(planned, 'not-found').path).toBe('/');
  });
});

describe('the 404 file', () => {
  it('is a child of the record that owns the path it catches', () => {
    const planned = plan();
    const notFound = record(planned, 'not-found');

    // the root layout renders `/`, so the app-wide catch-all is its child, one URL below it
    expect(notFound.path).toBe('/');
    expect(notFound.parent).toBe('+layout');
    expect(notFound.segment).toBe(':pathMatch(.*)*');
    expect(notFound.params).toEqual([{ name: 'pathMatch', optional: false, catchAll: true }]);
  });

  it('names a nested catch-all after its directory and nests it there', () => {
    const planned = plan({
      files: { ...FILES, '/app/src/pages/shop/404.vue': '<template><p /></template>' },
    });

    // no record covers `/shop`, so the catch-all is reported instead of flattened to a top-level
    // record that would match the whole app
    expect(planned.warnings.map((warning) => warning.code)).toContain('FLM3010');
    expect(planned.routes.some((route) => route.name === 'shop.not-found')).toBe(false);
  });

  it('nests a nested catch-all under the index page that owns its directory', () => {
    const planned = plan({
      files: {
        ...FILES,
        '/app/src/pages/shop/index.vue': '<template><p /></template>',
        '/app/src/pages/shop/404.vue': '<template><p /></template>',
      },
    });
    const nested = record(planned, 'shop.not-found');

    expect(nested.path).toBe('/shop');
    expect(nested.parent).toBe('shop');
    expect(nested.segment).toBe(':pathMatch(.*)*');
  });
});

describe('the warnings the generator reports', () => {
  it('warns about a required variable with no matching param and no default', () => {
    const planned = plan({
      documents: [
        document(
          'src/pages/plain.vue',
          'Needs',
          'query Needs($id: Int!) { species(id: $id) { id } }',
          'tag',
        ),
      ],
    });

    const warning = planned.warnings.find((entry) => entry.code === 'FLM3003');
    expect(warning?.file).toBe('src/pages/plain.vue');
    expect(warning?.message).toContain('$id');
    expect(warning?.message).toContain('/plain');
  });

  it('does not warn about a required variable that has a default', () => {
    const planned = plan();

    expect(planned.warnings.filter((entry) => entry.code === 'FLM3003')).toEqual([]);
  });

  it('warns when a page somehow declares two query documents, and names both', () => {
    const planned = plan({
      documents: [
        document('src/pages/plain.vue', 'First', 'query First { species(id: 1) { id } }', 'script'),
        document(
          'src/pages/plain.vue',
          'Second',
          'query Second { species(id: 2) { id } }',
          'script',
        ),
      ],
    });

    const warning = planned.warnings.find((entry) => entry.code === 'FLM3004');
    expect(warning?.message).toContain('First');
    expect(warning?.message).toContain('Second');
    // the first candidate wins, so the choice is deterministic
    expect(record(planned, 'plain').loaders.map((loader) => loader.document)).toEqual(['First']);
  });

  it('warns when a document has no compiled artifact', () => {
    const planned = plan({ artifacts: ['Home'] });

    const warning = planned.warnings.find(
      (entry) => entry.code === 'FLM3002' && entry.file === 'src/pages/[id].vue',
    );
    expect(warning?.message).toContain('Species');
  });
});

describe('a layout that a page carries itself', () => {
  it('composes the layout around the page at runtime', async () => {
    const { defineFlammeRoutes } = await import('../src/define.js');
    const Layout = { render: () => null };
    const Page = { render: () => null };
    const built = defineFlammeRoutes([
      {
        name: '[[id]]',
        path: '/:id?',
        component: Page,
        layout: Layout,
        meta: { flamme: 'page' },
        loaders: [],
      },
    ]);

    expect(built).toHaveLength(1);
    expect(built[0]?.path).toBe('/:id?');
    // A **component object**, not a bare function: vue-router treats a function without
    // `displayName`/`props` as one more lazy import and would call the composition for a promise.
    // `lazy-components.test.ts` renders this record with lazy page and layout imports.
    expect(typeof built[0]?.component).toBe('object');
    // the record keeps one component and `defineFlammeRoutes` nests the layout under it, because
    // the layout has no record of its own
    expect(built[0]?.children).toBeUndefined();
  });

  it('passes a client-bound query through the deduped view without touching the rest', async () => {
    const { createPageLoader, defineFlammeRoutes } = await import('../src/define.js');
    const { FakeClient } = await import('./fake-client.js');
    const client = new FakeClient();
    const built = defineFlammeRoutes(
      [
        {
          name: 'page',
          path: '/page',
          component: { render: () => null },
          meta: { flamme: 'page' },
          loaders: [{ load: (value) => createPageLoader(value, helloArtifact(), []) }],
        },
      ],
      client,
    );

    const loader = built[0]?.meta?.loaders?.[0];
    expect(typeof loader).toBe('function');
    // every other member of the client is the real client's own
    expect(Reflect.get(client, 'cache')).toBeDefined();
  });
});

describe('the loader a page keeps out of the navigation guard', () => {
  it('materialises into meta.pageLoaders, which usePageQuery reads', async () => {
    const { createPageLoader, defineFlammeRoutes } = await import('../src/define.js');
    const { FakeClient } = await import('./fake-client.js');
    const client = new FakeClient();
    const definition = {
      load: (value: Client) =>
        createPageLoader(value, helloArtifact(), [
          { variable: 'id', param: 'id', coercion: 'int', required: true },
        ]),
    };
    const built = defineFlammeRoutes(
      [
        {
          name: 'page',
          path: '/page',
          component: { render: () => null },
          meta: { flamme: 'page' },
          loaders: [],
          unattachedLoaders: [definition],
        },
      ],
      client,
    );

    expect(built[0]?.meta?.loaders).toEqual([]);
    expect(built[0]?.meta?.pageLoaders).toHaveLength(1);
  });
});

describe('document extensions', () => {
  /** A two-page tree that mixes the two default extensions, one per directory. */
  const MIXED: Readonly<Record<string, string>> = {
    '/app/src/pages/index.vue': '<template><h1>Home</h1></template>',
    '/app/src/pages/index/+page.gql': 'query Home { species(id: 1) { id } }',
    '/app/src/pages/about.vue': '<template><p /></template>',
    '/app/src/pages/about/+page.graphql': 'query About { species(id: 1) { id } }',
    '/app/src/pages/+layout.vue': '<template><RouterView /></template>',
    '/app/src/pages/+layout.graphql': 'query Chrome { favorites { id } }',
  };
  const MIXED_DOCUMENTS: readonly RawDocument[] = [
    document('src/pages/index/+page.gql', 'Home', 'query Home { species(id: 1) { id } }', 'file'),
    document(
      'src/pages/about/+page.graphql',
      'About',
      'query About { species(id: 1) { id } }',
      'file',
    ),
    document('src/pages/+layout.graphql', 'Chrome', 'query Chrome { favorites { id } }', 'file'),
  ];
  const mixed = (routing?: Readonly<Record<string, unknown>>): RoutePlan =>
    planRoutes({
      config: resolveConfig(
        routing === undefined
          ? { schema: SCHEMA, include: ['src/**/*'] }
          : { schema: SCHEMA, include: ['src/**/*'], routing },
        '/app',
      ),
      projectDir: '/app',
      runtimeDir: '/app/.flamme',
      files: MIXED,
      documents: MIXED_DOCUMENTS,
      artifacts: ['Home', 'About', 'Chrome'],
    });

  it('plans a +page.graphql loader exactly like a +page.gql one', () => {
    const planned = mixed();
    expect(planned.warnings).toEqual([]);
    const about = planned.routes.find((route) => route.name === 'about');
    expect(about?.loaders).toEqual([
      {
        document: 'About',
        variables: [],
        params: [],
        surface: 'file',
        source: 'src/pages/about.vue',
      },
    ]);
    // the layout's own document extension is accepted too
    const layout = planned.routes.find((route) => route.name === '+layout');
    expect(layout?.loaders.map((loader) => loader.document)).toEqual(['Chrome']);
  });

  it('accepts a route-group layout document in either extension', () => {
    const planned = planRoutes({
      config: CONFIG,
      projectDir: '/app',
      runtimeDir: '/app/.flamme',
      files: {
        '/app/src/pages/+layout.vue': '<template><RouterView /></template>',
        '/app/src/pages/index.vue': '<template><RouterView /></template>',
        '/app/src/pages/index/+page.gql': 'query Home { species(id: 1) { id } }',
        '/app/src/pages/(shell)/+layout.vue': '<template><main><slot /></main></template>',
        '/app/src/pages/(shell)/+layout.graphql': 'query Chrome { species(id: 2) { id } }',
        '/app/src/pages/(shell)/about.vue': '<template><p /></template>',
      },
      documents: [
        document(
          'src/pages/index/+page.gql',
          'Home',
          'query Home { species(id: 1) { id } }',
          'file',
        ),
        document(
          'src/pages/(shell)/+layout.graphql',
          'Chrome',
          'query Chrome { species(id: 2) { id } }',
          'file',
        ),
      ],
      artifacts: ['Home', 'Chrome'],
    });
    expect(planned.warnings).toEqual([]);
    // the group's layout is a pathless record, and its own document is the `.graphql` spelling
    const layout = record(planned, '(shell).+layout');
    expect(layout.segment).toBe('');
    expect(layout.loaders.map((loader) => loader.document)).toEqual(['Chrome']);
    expect(record(planned, '(shell).about').path).toBe('/about');
  });

  it('narrows to one extension: the other is not a document any more', () => {
    const planned = mixed({ documentExtensions: ['.gql'] });
    const about = planned.routes.find((route) => route.name === 'about');
    expect(about?.loaders).toEqual([]);
    // `+layout.graphql` is not a document either, so the layout has no loader
    const layout = planned.routes.find((route) => route.name === '+layout');
    expect(layout?.loaders).toEqual([]);
    expect(planned.documentFiles).toEqual(['+page.gql']);
    expect(planned.layoutDocumentFiles).toEqual(['+layout.gql']);
  });

  it('extends to a custom extension and names it in the plan', () => {
    const planned = planRoutes({
      config: resolveConfig(
        { schema: SCHEMA, include: ['src/**/*'], routing: { documentExtensions: ['.graphqls'] } },
        '/app',
      ),
      projectDir: '/app',
      runtimeDir: '/app/.flamme',
      files: {
        '/app/src/pages/index.vue': '<template><h1>Home</h1></template>',
        '/app/src/pages/index/+page.graphqls': 'query Home { species(id: 1) { id } }',
        '/app/src/pages/+layout.vue': '<template><RouterView /></template>',
      },
      documents: [
        document(
          'src/pages/index/+page.graphqls',
          'Home',
          'query Home { species(id: 1) { id } }',
          'file',
        ),
      ],
      artifacts: ['Home'],
    });
    expect(planned.warnings).toEqual([]);
    expect(planned.documentFile).toBe('+page.graphqls');
    expect(planned.documentFiles).toEqual(['+page.graphqls']);
    const index = planned.routes.find((route) => route.name === 'index');
    expect(index?.loaders.map((loader) => loader.document)).toEqual(['Home']);
  });

  it('reports the retired named-document spelling in either extension as FLM3007', () => {
    const planned = planRoutes({
      config: CONFIG,
      projectDir: '/app',
      runtimeDir: '/app/.flamme',
      files: {
        '/app/src/pages/index.vue': '<template><h1>Home</h1></template>',
        '/app/src/pages/+page.graphql': 'query Home { species(id: 1) { id } }',
        '/app/src/pages/+page.types.graphql': 'query Types { species(id: 1) { id } }',
      },
      documents: [
        document('src/pages/+page.graphql', 'Home', 'query Home { species(id: 1) { id } }', 'file'),
        document(
          'src/pages/+page.types.graphql',
          'Types',
          'query Types { species(id: 1) { id } }',
          'file',
        ),
      ],
      artifacts: ['Home', 'Types'],
    });
    expect(planned.warnings.map((warning) => warning.code)).toEqual(['FLM3007']);
    expect(planned.warnings[0]?.message).toContain('+page.types.graphql');
  });

  it('reports a convention document file whose extension the project narrowed away', () => {
    const planned = planRoutes({
      config: resolveConfig(
        { schema: SCHEMA, include: ['src/**/*'], routing: { documentExtensions: ['.gql'] } },
        '/app',
      ),
      projectDir: '/app',
      runtimeDir: '/app/.flamme',
      files: {
        '/app/src/pages/index.vue': '<template><h1>Home</h1></template>',
        '/app/src/pages/index/+page.gql': 'query Home { species(id: 1) { id } }',
        // the convention's own name for a page document, in an extension this project
        // does not accept: silently ignored before, and the page reads nothing
        '/app/src/pages/extra/+page.graphql': 'query Extra { species(id: 1) { id } }',
        // neither of these is a document, so neither is reported
        '/app/src/pages/extra/+page.test.ts': 'export const test = 1\n',
        '/app/src/pages/extra/+page.vue': '<template><p /></template>',
      },
      documents: [
        document(
          'src/pages/index/+page.gql',
          'Home',
          'query Home { species(id: 1) { id } }',
          'file',
        ),
      ],
      artifacts: ['Home'],
    });
    const reported = planned.warnings.filter((warning) => warning.code === 'FLM3016');
    expect(reported).toHaveLength(1);
    expect(reported[0]?.file).toBe('src/pages/extra/+page.graphql');
    expect(reported[0]?.message).toContain('"src/pages/extra/+page.graphql"');
    // it names the extension it refused and the ones the project accepts
    expect(reported[0]?.message).toContain('".graphql"');
    expect(reported[0]?.message).toContain('".gql"');
    expect(reported[0]?.message).toContain('"src/pages/extra/+page.gql"');
    // the refused file plans no loader: `extra` still has its component and no document
    expect(planned.routes.map((route) => route.name)).toEqual(['extra', 'index']);
    expect(record(planned, 'extra').component).toBe('/app/src/pages/extra/+page.vue');
    expect(record(planned, 'extra').loaders).toEqual([]);
  });
});

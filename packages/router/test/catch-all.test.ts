// @vitest-environment jsdom
/**
 * The catch-all file (`404.vue` / `[...notFound].vue`) is a **child** of the record of the
 * directory it sits in.
 *
 * A catch-all is the 404 of its subtree, not of the app: `admin/404.vue` matches `/admin/**` that
 * no other child matches and renders inside `admin/+layout.vue`, while the root `404.vue` stays the
 * app-wide catch-all. Every assertion below goes through vue-router's own matcher (`createRouter` +
 * `router.push`), never through a string comparison against the plan: the claim this suite defends
 * is "vue-router matches a nested `:pathMatch(.*)*` child", which only the matcher can answer.
 *
 * The fixture mirrors the generated module field for field (`path` is the absolute URL, `segment`
 * the child spelling `defineFlammeRoutes` nests by), so a change to what the emitter writes that
 * this suite does not model fails here rather than in an app.
 */
import { resolveConfig, type DocumentSurface, type RawDocument } from '@flamme-graphql/core';
import { parse } from 'graphql';
import { createApp, defineComponent, h, nextTick } from 'vue';
import { RouterView, createMemoryHistory, createRouter, type Router } from 'vue-router';
import { describe, expect, it } from 'vitest';

import { NOT_FOUND_FILES } from '../src/conventions.js';
import { defineFlammeRoutes, type FlammeRoute } from '../src/define.js';
import { planRoutes, type PlannedRoute, type RoutePlan } from '../src/routes-plan.js';

const SCHEMA = 'type Query { species(id: Int): Species } type Species { id: ID }';

/** Builds one `RawDocument` the way `extractProject` would. */
function doc(relativePath: string, name: string, raw: string): RawDocument {
  const surface: DocumentSurface = relativePath.endsWith('.gql') ? 'file' : 'script';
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

/** Plans a pages tree: one absolute path -> source, plus the documents it declares. */
function planOf(
  files: Readonly<Record<string, string>>,
  documents: readonly RawDocument[] = [],
): RoutePlan {
  return planRoutes({
    config: resolveConfig({ schema: SCHEMA, include: ['src/**/*'] }, '/app'),
    projectDir: '/app',
    runtimeDir: '/app/.flamme',
    files,
    documents,
    artifacts: documents.map((entry) => entry.name),
  });
}

/**
 * The flat generated table the module emitter writes for a plan, as runtime records.
 *
 * `componentOf` defaults to the inert stand-in the matching tests need; the render tests pass a
 * named marker per record.
 */
function flatOf(
  planned: RoutePlan,
  componentOf: (route: PlannedRoute) => FlammeRoute['component'] = () => ({ render: () => null }),
): FlammeRoute[] {
  return planned.routes.map((route) => ({
    name: route.name,
    path: route.path,
    ...(route.parent === undefined ? {} : { parent: route.parent, segment: route.segment }),
    component: componentOf(route),
    meta: { flamme: route.kind },
    params: route.params.map((param) => param.name),
    ...(route.indexRedirect === undefined ? {} : { redirect: route.indexRedirect }),
    loaders: [],
  }));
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

/** A router over one plan, with no loader and no client: this suite is about matching. */
function routerOf(planned: RoutePlan): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: defineFlammeRoutes(flatOf(planned)),
  });
}

/** The records one URL matches, in order, and the params the route resolved. */
async function matched(
  planned: RoutePlan,
  url: string,
): Promise<{
  readonly names: readonly string[];
  readonly params: Readonly<Record<string, unknown>>;
}> {
  const router = routerOf(planned);
  await router.push(url).catch(() => undefined);
  await router.isReady();
  return {
    names: router.currentRoute.value.matched.map((entry) => String(entry.name)),
    params: {
      ...router.currentRoute.value.params,
      ...(Array.isArray(router.currentRoute.value.params['pathMatch'])
        ? {
            pathMatch: (router.currentRoute.value.params['pathMatch'] as readonly string[]).join(
              '/',
            ),
          }
        : {}),
    },
  };
}

/** `true` when the URL matches a record at all. */
async function matches(planned: RoutePlan, url: string): Promise<boolean> {
  const router = routerOf(planned);
  await router.push(url).catch(() => undefined);
  await router.isReady();
  return router.currentRoute.value.matched.length > 0;
}

/**
 * One marker component per name, so the rendered tree names what rendered where.
 *
 * Every record renders a real `<RouterView>` for the record below it, which is what a layout
 * component does. Forwarding the slot vue-router passes instead (`slots.default()`) loses the
 * view-depth injection the nested `<RouterView>` needs, so the child would not render at all.
 */
function marker(name: string): NonNullable<FlammeRoute['component']> {
  return defineComponent({
    name,
    setup() {
      return () =>
        h('div', { 'data-page': name }, [h('span', { 'data-here': name }), h(RouterView)]);
    },
  });
}

/** The rendered markup for one URL of one plan, with every record rendering a named marker. */
async function rendered(planned: RoutePlan, url: string): Promise<string> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: defineFlammeRoutes(flatOf(planned, (route) => marker(route.name))),
  });
  await router.push(url).catch(() => undefined);
  await router.isReady();
  const app = createApp({ render: () => h(RouterView) });
  app.use(router);
  const container = window.document.createElement('div');
  app.mount(container);
  await nextTick();
  await nextTick();
  const html = container.innerHTML;
  app.unmount();
  return html;
}

const SETTINGS = doc(
  'src/pages/admin/settings.vue',
  'Settings',
  'query Settings { species(id: 1) { id } }',
);

/** The tree the task names: a root layout, a root catch-all, and an `admin` section. */
const ADMIN_TREE: Readonly<Record<string, string>> = {
  '/app/src/pages/+layout.vue': '<template><RouterView /></template>',
  '/app/src/pages/index.vue': '<template><p /></template>',
  '/app/src/pages/404.vue': '<template><p>app not found</p></template>',
  '/app/src/pages/admin/+layout.vue': '<template><RouterView /></template>',
  '/app/src/pages/admin/index.vue': '<template><p /></template>',
  '/app/src/pages/admin/settings.vue': '<template><p /></template>',
  '/app/src/pages/admin/404.vue': '<template><p>admin not found</p></template>',
};

describe('a catch-all under a layout', () => {
  it('resolves /admin/nope to the admin catch-all, with pathMatch "nope"', async () => {
    const planned = planOf(ADMIN_TREE, [SETTINGS]);
    const found = await matched(planned, '/admin/nope');

    expect(record(planned, 'admin.not-found').parent).toBe('admin.+layout');
    expect(found.names).toEqual(['+layout', 'admin.+layout', 'admin.not-found']);
    expect(found.params).toMatchObject({ pathMatch: 'nope' });
  });

  it('resolves /admin/settings to the settings page, not to the catch-all next to it', async () => {
    const planned = planOf(ADMIN_TREE, [SETTINGS]);
    const found = await matched(planned, '/admin/settings');

    expect(found.names).toEqual(['+layout', 'admin.+layout', 'admin.settings']);
    expect(found.params['pathMatch']).toBeUndefined();
  });

  it('resolves /admin to the admin index page, not to the catch-all', async () => {
    const planned = planOf(ADMIN_TREE, [SETTINGS]);
    const found = await matched(planned, '/admin');

    expect(found.names).toEqual(['+layout', 'admin']);
    expect(found.params['pathMatch']).toBeUndefined();
  });

  it('resolves /nope to the root catch-all', async () => {
    const planned = planOf(ADMIN_TREE, [SETTINGS]);
    const found = await matched(planned, '/nope');

    expect(found.names).toEqual(['+layout', 'not-found']);
    expect(found.params).toMatchObject({ pathMatch: 'nope' });
  });

  it('renders the admin catch-all inside the admin layout, and the root one inside the root layout', async () => {
    const planned = planOf(
      Object.fromEntries(
        Object.entries(ADMIN_TREE).filter(([path]) => path !== '/app/src/pages/admin/index.vue'),
      ),
      [SETTINGS],
    );

    const admin = await rendered(planned, '/admin/nope');
    const rootLayout = admin.indexOf('data-here="+layout"');
    const adminLayout = admin.indexOf('data-here="admin.+layout"');
    const catchAll = admin.indexOf('data-here="admin.not-found"');
    expect(rootLayout).toBeGreaterThan(-1);
    expect(adminLayout).toBeGreaterThan(rootLayout);
    expect(catchAll).toBeGreaterThan(adminLayout);
    expect(admin).not.toContain('data-here="not-found"');

    const root = await rendered(planned, '/nope');
    expect(root).toContain('data-here="not-found"');
    expect(root).not.toContain('data-here="admin.not-found"');
  });

  it('keeps the catch-all’s own kind, URL and param in the generated plan', () => {
    const planned = planOf(ADMIN_TREE, [SETTINGS]);
    const nested = record(planned, 'admin.not-found');

    expect(nested.kind).toBe('page');
    expect(nested.path).toBe('/admin');
    expect(nested.segment).toBe(':pathMatch(.*)*');
    expect(nested.params).toEqual([{ name: 'pathMatch', optional: false, catchAll: true }]);
    expect(record(planned, 'admin.+layout').children).toEqual([
      'admin',
      'admin.not-found',
      'admin.settings',
    ]);
  });
});

describe('a catch-all in a directory with no layout', () => {
  /** Only the pages root has a layout, so `admin` has no record of its own. */
  const FLAT_TREE: Readonly<Record<string, string>> = {
    '/app/src/pages/+layout.vue': '<template><RouterView /></template>',
    '/app/src/pages/index.vue': '<template><p /></template>',
    '/app/src/pages/admin/index.vue': '<template><p /></template>',
    '/app/src/pages/admin/settings.vue': '<template><p /></template>',
    '/app/src/pages/admin/404.vue': '<template><p /></template>',
  };

  it('nests it under the directory index record, which renders /admin', async () => {
    const planned = planOf(FLAT_TREE, [SETTINGS]);
    const nested = record(planned, 'admin.not-found');

    expect(nested.parent).toBe('admin');
    expect(nested.segment).toBe(':pathMatch(.*)*');
    expect(nested.path).toBe('/admin');

    const found = await matched(planned, '/admin/nope');
    expect(found.names).toEqual(['+layout', 'admin', 'admin.not-found']);
    expect(found.params).toMatchObject({ pathMatch: 'nope' });
    expect((await matched(planned, '/admin/settings')).names).toEqual([
      '+layout',
      'admin.settings',
    ]);
  });

  it('renders it inside the record that hosts the directory', async () => {
    const planned = planOf(FLAT_TREE, [SETTINGS]);
    const html = await rendered(planned, '/admin/nope');

    expect(html.indexOf('data-here="+layout"')).toBeLessThan(
      html.indexOf('data-here="admin.not-found"'),
    );
  });
});

describe('a catch-all two directories deep', () => {
  const TREE: Readonly<Record<string, string>> = {
    '/app/src/pages/+layout.vue': '<template><RouterView /></template>',
    '/app/src/pages/index.vue': '<template><p /></template>',
    '/app/src/pages/404.vue': '<template><p /></template>',
    '/app/src/pages/admin/index.vue': '<template><p /></template>',
    '/app/src/pages/admin/nested/index.vue': '<template><p /></template>',
    '/app/src/pages/admin/nested/404.vue': '<template><p /></template>',
  };

  it('matches the whole subtree under the directory, not the app', async () => {
    const planned = planOf(TREE);
    const nested = record(planned, 'admin.nested.not-found');

    expect(nested.parent).toBe('admin');
    expect(nested.segment).toBe('nested/:pathMatch(.*)*');

    const found = await matched(planned, '/admin/nested/deep/thing');
    expect(found.names).toEqual(['+layout', 'admin', 'admin.nested.not-found']);

    expect(found.params).toMatchObject({ pathMatch: 'deep/thing' });

    expect((await matched(planned, '/elsewhere')).names).toEqual(['+layout', 'not-found']);
    expect((await matched(planned, '/admin/other')).names).toEqual(['+layout', 'not-found']);
  });

  it('nests it under an intermediate layout when one exists', async () => {
    const planned = planOf({
      ...TREE,
      '/app/src/pages/admin/+layout.vue': '<template><RouterView /></template>',
    });
    const nested = record(planned, 'admin.nested.not-found');

    expect(nested.parent).toBe('admin.+layout');
    expect(nested.segment).toBe('nested/:pathMatch(.*)*');

    const found = await matched(planned, '/admin/nested/deep');
    expect(found.names).toEqual(['+layout', 'admin.+layout', 'admin.nested.not-found']);
    expect(found.params).toMatchObject({ pathMatch: 'deep' });
  });
});

describe('a catch-all in a dynamic directory', () => {
  const TREE: Readonly<Record<string, string>> = {
    '/app/src/pages/+layout.vue': '<template><RouterView /></template>',
    '/app/src/pages/index.vue': '<template><p /></template>',
    '/app/src/pages/[id].vue': '<template><p /></template>',
    '/app/src/pages/[id]/404.vue': '<template><p /></template>',
  };

  it('reads the directory param and the catch-all param from one URL', async () => {
    const planned = planOf(TREE);
    const nested = record(planned, '[id].not-found');

    expect(nested.parent).toBe('[id]');
    expect(nested.path).toBe('/:id');
    expect(nested.segment).toBe(':pathMatch(.*)*');
    expect(nested.params.map((param) => param.name)).toEqual(['id', 'pathMatch']);

    const found = await matched(planned, '/5/nope');
    expect(found.names).toEqual(['+layout', '[id]', '[id].not-found']);
    expect(found.params).toMatchObject({ id: '5', pathMatch: 'nope' });
  });

  it('nests under the directory’s own layout instead when there is one', async () => {
    const planned = planOf({
      ...TREE,
      '/app/src/pages/[id]/+layout.vue': '<template><RouterView /></template>',
    });
    const nested = record(planned, '[id].not-found');

    expect(nested.parent).toBe('[id].+layout');
    expect(nested.segment).toBe(':pathMatch(.*)*');

    const found = await matched(planned, '/5/nope');
    expect(found.names).toEqual(['+layout', '[id].+layout', '[id].not-found']);
    expect(found.params).toMatchObject({ id: '5', pathMatch: 'nope' });
  });
});

describe('a directory whose only file is the catch-all', () => {
  /** Nothing declares `/admin`: no layout, no index page, no page that owns the directory. */
  const TREE: Readonly<Record<string, string>> = {
    '/app/src/pages/index.vue': '<template><p /></template>',
    '/app/src/pages/404.vue': '<template><p /></template>',
    '/app/src/pages/admin/404.vue': '<template><p /></template>',
  };

  it('is reported rather than flattened into a second app-wide catch-all', async () => {
    const planned = planOf(TREE);

    expect(planned.routes.map((route) => route.name)).toEqual(['index', 'not-found']);
    const warning = planned.warnings.find((entry) => entry.code === 'FLM3010');
    expect(warning?.file).toBe('src/pages/admin/404.vue');
    expect(warning?.message).toContain('plans no record');

    expect((await matched(planned, '/admin/nope')).names).toEqual(['index', 'not-found']);
    expect(await matches(planned, '/')).toBe(true);
  });

  it('names the index page and the layout that would give it a record', () => {
    const planned = planOf(TREE);
    const message = planned.warnings.find((entry) => entry.code === 'FLM3010')?.message ?? '';

    expect(message).toContain('src/pages/admin/index.vue');
    expect(message).toContain('src/pages/admin/+layout.vue');
  });

  it('does not let one catch-all host another', async () => {
    const planned = planOf({
      ...TREE,
      '/app/src/pages/shop/404.vue': '<template><p /></template>',
      '/app/src/pages/shop/admin/404.vue': '<template><p /></template>',
    });

    expect(
      planned.warnings
        .filter((entry) => entry.code === 'FLM3010')
        .map((entry) => entry.file)
        .toSorted(),
    ).toEqual([
      'src/pages/admin/404.vue',
      'src/pages/shop/404.vue',
      'src/pages/shop/admin/404.vue',
    ]);
    expect(planned.routes.map((route) => route.name)).toEqual(['index', 'not-found']);
  });

  it('stops reporting once the directory declares a layout', () => {
    const planned = planOf({
      ...TREE,
      '/app/src/pages/admin/+layout.vue': '<template><RouterView /></template>',
    });

    expect(planned.warnings.filter((entry) => entry.code === 'FLM3010')).toEqual([]);
    expect(record(planned, 'admin.not-found').parent).toBe('admin.+layout');
  });
});

describe('404.vue and [...notFound].vue in one directory', () => {
  it('keeps 404.vue, the first name in NOT_FOUND_FILES', async () => {
    expect(NOT_FOUND_FILES).toEqual(['404.vue', '[...notFound].vue']);

    const planned = planOf({
      '/app/src/pages/+layout.vue': '<template><RouterView /></template>',
      '/app/src/pages/index.vue': '<template><p /></template>',
      '/app/src/pages/admin/index.vue': '<template><p /></template>',
      '/app/src/pages/admin/404.vue': '<template><p>from 404.vue</p></template>',
      '/app/src/pages/admin/[...notFound].vue':
        '<template><p>from the bracketed file</p></template>',
    });

    expect(record(planned, 'admin.not-found').component).toBe('/app/src/pages/admin/404.vue');
    const warning = planned.warnings.find((entry) => entry.code === 'FLM3001');
    expect(warning?.file).toBe('src/pages/admin/[...notFound].vue');
    expect(warning?.message).toContain('"src/pages/admin/404.vue" wins');

    expect((await matched(planned, '/admin/nope')).names).toEqual([
      '+layout',
      'admin',
      'admin.not-found',
    ]);
  });

  it('keeps the absolute path when a caller promotes a nested record to a root', async () => {
    const planned = planOf({
      '/app/src/pages/+layout.vue': '<template><RouterView /></template>',
      '/app/src/pages/index.vue': '<template><p /></template>',
      '/app/src/pages/admin/settings.vue': '<template><p /></template>',
      '/app/src/pages/admin/settings/+page.gql':
        'query Settings { species(id: 1) { id name } }',
    });

    const generated = flatOf(planned);
    expect(record(planned, 'admin.settings').segment).toBe('admin/settings');
    const kept = generated.filter((route) => route.name !== '+layout');
    const names = new Set(kept.map((route) => route.name));
    const withoutLayout = kept.map((route) =>
      route.parent !== undefined && !names.has(route.parent)
        ? Object.assign({}, route, { parent: undefined })
        : route,
    );
    const routes = defineFlammeRoutes(withoutLayout);
    expect(routes.map((route) => route.path)).toContain('/admin/settings');

    const router = createRouter({ history: createMemoryHistory(), routes });
    await router.push('/admin/settings');
    expect(router.currentRoute.value.name).toBe('admin.settings');
  });

});

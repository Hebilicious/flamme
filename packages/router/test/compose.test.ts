// @vitest-environment jsdom
/**
 * Hand-written records beside the generated table.
 *
 * A project that wants one route the file tree cannot express passes it to `createFlammeRouter` as a
 * hand-written `FlammeRoute`, and the router composes the two tables before `defineFlammeRoutes`
 * nests them. `composeFlammeRoutes` is the rule set, and every rule below has a test that fails when
 * the rule is dropped:
 *
 *   - a hand-written `name` that matches a generated record **replaces** it (that is how a project
 *     takes over a filesystem route), in the generated record's own slot, and the replacement is
 *     used **verbatim**: no `params`, `loaders`, `meta` or `layout` is inherited;
 *   - a hand-written `parent` must name a record the composed table declares (`FLM4016`);
 *   - a hand-written `path` another record already owns is a diagnostic (`FLM4017`), not a silently
 *     unreachable route, and a path a replacement **moved away from** is free;
 *   - a replacement that moves the `path` or the `parent` of a generated record the composed table
 *     still nests records under is `FLM4020`: those children's URLs were planned against the
 *     generated record's path and its place in the tree;
 *   - `path: ''` marks a pathless child, the shape a route group emits, and collides with nothing;
 *   - a record with neither a `component` nor a `redirect` is a grouping record: it has no view of
 *     its own and its children render through the nearest `<RouterView>`;
 *   - hand-written siblings come after the generated ones, in the order they were given.
 *
 * The table shapes are the generator's (`research/routing-report.md`): a root layout at `/`, the
 * page at `/:id?` nested under it, and the `(types)` group as a pathless child of the page.
 */
import type { Client } from '@flamme/runtime';
import { createApp, defineComponent, h, nextTick } from 'vue';
import { RouterView, createMemoryHistory, createRouter } from 'vue-router';
import { describe, expect, it } from 'vitest';

import { composeFlammeRoutes, createFlammeRouter } from '../src/auto.js';
import { createPageLoader, defineFlammeRoutes, type FlammeRoute } from '../src/define.js';
import { FakeClient } from './fake-client.js';
import { speciesInfoArtifact } from './fixture.js';

const SPECIES = speciesInfoArtifact();

/** A page loader, built the way a hand-written record builds one. */
const speciesLoader = {
  load: (client: Client) => createPageLoader(client, SPECIES, [], undefined),
};

/** A component stand-in; the composition rules never render one. */
const component: NonNullable<FlammeRoute['component']> = { render: () => null };

/** Another stand-in, so a replacement is observable by identity. */
const replacement: NonNullable<FlammeRoute['component']> = { render: () => null };

/** The generated table of a project with `+layout.vue`, `[[id]].vue` and `[[id]]/(types)/+page.vue`. */
function generated(): readonly FlammeRoute[] {
  return [
    {
      name: '+layout',
      path: '/',
      component,
      meta: { flamme: 'layout' },
      params: [],
      redirect: '/1',
      loaders: [],
    },
    {
      name: '[[id]]',
      path: '/:id?',
      parent: '+layout',
      component,
      meta: { flamme: 'page' },
      params: ['id'],
      loaders: [speciesLoader],
    },
    {
      name: '[[id]]/(types)',
      path: '',
      parent: '[[id]]',
      component,
      meta: { flamme: 'page' },
      params: ['id'],
      loaders: [speciesLoader],
    },
  ];
}

/** A hand-written record, with the fields a test does not name filled in. */
function handwritten(
  route: Partial<FlammeRoute> & Pick<FlammeRoute, 'name' | 'path'>,
): FlammeRoute {
  return {
    component,
    meta: { flamme: 'page' },
    ...route,
  };
}

/** The nested vue-router table the composed records produce. */
function nested(routes: readonly FlammeRoute[], client?: Client) {
  return defineFlammeRoutes(routes, client);
}

describe('composeFlammeRoutes', () => {
  it('returns the generated table untouched when nothing is hand-written', () => {
    const table = generated();
    expect(composeFlammeRoutes(table, [])).toBe(table);
  });

  it('replaces a generated record whose name a hand-written record claims, in place', () => {
    const table = generated();
    const composed = composeFlammeRoutes(table, [
      handwritten({ name: '[[id]]', path: '/:id?', parent: '+layout', component: replacement }),
    ]);

    // the generated slot is kept, so the table's order is unchanged, and the record is used as
    // written: a replacement declares its own fields, its own `parent` included
    expect(composed.map((route) => route.name)).toEqual(['+layout', '[[id]]', '[[id]]/(types)']);
    expect(composed[1]?.component).toBe(replacement);
    expect(composed[1]?.parent).toBe('+layout');
    // the generated record's own child still nests under the replacement, which is what makes a
    // takeover of a page keep the route groups beneath it
    const [root] = nested(composed);
    expect(root?.children?.[0]?.name).toBe('[[id]]');
    expect(root?.children?.[0]?.children?.[0]?.name).toBe('[[id]]/(types)');
  });

  it('refuses a replacement that drops the parent of a generated record its child nests under (FLM4020)', () => {
    const compose = () =>
      composeFlammeRoutes(generated(), [
        handwritten({ name: '[[id]]', path: '/:id?', component: replacement }),
      ]);

    // nothing is inherited from the generated record, so dropping `parent` makes the replacement top
    // level: the generated `(types)` group still nests under it by name and its URL moves from
    // `/:id?/(types)` to a root-level group, which is the silent move the path rule already refuses
    expect(compose).toThrowError(/FLM4020/u);
    expect(compose).toThrowError(/declares no parent instead of the parent "\+layout"/u);
    expect(compose).toThrowError(/"\[\[id\]\]\/\(types\)"/u);
  });

  it('refuses a replacement that moves a generated parent link onto another record (FLM4020)', () => {
    const table: readonly FlammeRoute[] = [
      { name: 'A', path: '/a', component, meta: { flamme: 'layout' } },
      { name: 'B', path: '/b', component, meta: { flamme: 'layout' } },
      { name: 'P', path: 'p', parent: 'A', component, meta: { flamme: 'page' } },
      { name: 'C', path: '', parent: 'P', component, meta: { flamme: 'page' } },
    ];
    const compose = () =>
      composeFlammeRoutes(table, [
        handwritten({ name: 'P', path: 'p', parent: 'B', component: replacement }),
      ]);

    // the path is unchanged, so only the parent link says the pathless child's URL moved (`/a/p` to
    // `/b/p`), and the diagnostic names the old and the new parent
    expect(compose).toThrowError(/FLM4020/u);
    expect(compose).toThrowError(/declares the parent "B" instead of the parent "A"/u);
    expect(compose).toThrowError(/"C"/u);
  });

  it('names the path and the parent in one diagnostic when a replacement moves both', () => {
    const table: readonly FlammeRoute[] = [
      { name: 'A', path: '/a', component, meta: { flamme: 'layout' } },
      { name: 'P', path: 'p', parent: 'A', component, meta: { flamme: 'page' } },
      { name: 'C', path: '', parent: 'P', component, meta: { flamme: 'page' } },
    ];
    const compose = () =>
      composeFlammeRoutes(table, [
        handwritten({ name: 'P', path: 'moved', component: replacement }),
      ]);

    expect(compose).toThrowError(
      /declares the path "moved" instead of "p" and declares no parent instead of the parent "A"/u,
    );
  });

  it('accepts a replacement that drops a generated parent link when its children are replaced too', () => {
    const composed = composeFlammeRoutes(generated(), [
      handwritten({ name: '[[id]]', path: '/:id?', component: replacement }),
      handwritten({ name: '[[id]]/(types)', path: '', parent: '[[id]]', component: replacement }),
    ]);

    // every record that nested under `[[id]]` is a hand-written record of its own, so where it sits
    // is the author's declaration and not a generated URL that moved underneath it
    const roots = nested(composed);
    expect(roots.map((record) => record.name)).toEqual(['+layout', '[[id]]']);
    expect(roots[1]?.children?.[0]?.name).toBe('[[id]]/(types)');
  });

  it('accepts a replacement that drops a generated parent link when only hand-written records nest under it', () => {
    const table: readonly FlammeRoute[] = [
      { name: 'A', path: '/a', component, meta: { flamme: 'layout' } },
      { name: 'P', path: 'p', parent: 'A', component, meta: { flamme: 'page' } },
    ];
    const composed = composeFlammeRoutes(table, [
      handwritten({ name: 'P', path: 'p', component: replacement }),
      handwritten({ name: 'X', path: '', parent: 'P' }),
    ]);

    // `X` declares its own parent, so the composition has no generator-planned URL to protect
    expect(composed.map((route) => route.name)).toEqual(['A', 'P', 'X']);
  });

  it('appends a hand-written sibling after the generated records, in the order given', () => {
    const composed = composeFlammeRoutes(generated(), [
      handwritten({ name: 'legacy', path: '/legacy' }),
      handwritten({ name: 'about', path: '/about' }),
    ]);

    expect(composed.map((route) => route.name)).toEqual([
      '+layout',
      '[[id]]',
      '[[id]]/(types)',
      'legacy',
      'about',
    ]);
  });

  it('nests a hand-written record under a generated record by parent', () => {
    const composed = composeFlammeRoutes(generated(), [
      handwritten({ name: 'legacy', path: '/legacy', parent: '+layout' }),
    ]);

    const [root] = nested(composed);
    expect(root?.children?.map((child) => child.name)).toEqual(['[[id]]', 'legacy']);
  });

  it('accepts a pathless hand-written child, the shape a route group emits', () => {
    const composed = composeFlammeRoutes(generated(), [
      handwritten({ name: '(stats)', path: '', parent: '[[id]]' }),
    ]);

    const [root] = nested(composed);
    const page = root?.children?.[0];
    expect(page?.children?.map((child) => child.name)).toEqual(['[[id]]/(types)', '(stats)']);
    expect(page?.children?.[1]?.path).toBe('');
  });

  it('lets two pathless children share the empty path', () => {
    const composed = composeFlammeRoutes(generated(), [
      handwritten({ name: '(stats)', path: '', parent: '[[id]]' }),
      handwritten({ name: '(moves)', path: '', parent: '[[id]]' }),
    ]);

    expect(composed.filter((route) => route.path === '')).toHaveLength(3);
  });

  it('refuses a parent no record in the composed table declares (FLM4016)', () => {
    expect(() =>
      composeFlammeRoutes(generated(), [
        handwritten({ name: 'legacy', path: '/legacy', parent: 'missing' }),
      ]),
    ).toThrowError(/FLM4016/u);
    expect(() =>
      composeFlammeRoutes(generated(), [
        handwritten({ name: 'legacy', path: '/legacy', parent: 'missing' }),
      ]),
    ).toThrowError(/"legacy" nests under "missing"/u);
  });

  it('accepts a hand-written parent declared by the hand-written table itself', () => {
    const composed = composeFlammeRoutes(generated(), [
      handwritten({ name: 'legacy', path: '/legacy' }),
      handwritten({ name: 'legacy/(detail)', path: '', parent: 'legacy' }),
    ]);

    expect(composed.at(-1)?.parent).toBe('legacy');
  });

  it('refuses a hand-written path a generated record already owns (FLM4017)', () => {
    const compose = () =>
      composeFlammeRoutes(generated(), [handwritten({ name: 'legacy', path: '/:id?' })]);

    expect(compose).toThrowError(/FLM4017/u);
    expect(compose).toThrowError(/"legacy" declares the path "\/:id\?"/u);
    expect(compose).toThrowError(/the generated route "\[\[id\]\]" already owns/u);
  });

  it('allows the record that replaces a generated record to keep its path', () => {
    // a takeover that keeps the generated path *and* the generated parent link moves nothing, which
    // is what lets the generated children stay where the generator put them
    const composed = composeFlammeRoutes(generated(), [
      handwritten({ name: '[[id]]', path: '/:id?', parent: '+layout', component: replacement }),
    ]);

    expect(composed).toHaveLength(3);
  });

  it('uses the replacement verbatim: nothing is inherited from the generated record', () => {
    const ownMeta = { flamme: 'layout' } as const;
    const composed = composeFlammeRoutes(generated(), [
      handwritten({
        name: '[[id]]',
        path: '/:id?',
        parent: '+layout',
        component: replacement,
        meta: ownMeta,
      }),
    ]);

    const record = composed[1];
    // the generated record carried `params: ['id']`, `loaders: [speciesLoader]` and its own `meta`;
    // the replacement declares none of them, so none of them survive
    expect(record?.component).toBe(replacement);
    expect(record?.meta).toBe(ownMeta);
    expect(record?.params).toBeUndefined();
    expect(record?.loaders).toBeUndefined();
    expect(record?.layout).toBeUndefined();
    expect(record?.redirect).toBeUndefined();

    // and nothing reaches the nested vue-router record either: no loader ran for a page that
    // declared none
    const client = new FakeClient();
    const [root] = nested(composed, client);
    expect(root?.children?.[0]?.meta?.['flamme']).toBe('layout');
    expect(root?.children?.[0]?.meta?.['loaders']).toEqual([]);
    client.dispose();
  });

  it('frees the path of a generated record a replacement moves away (no FLM4017)', () => {
    const table: readonly FlammeRoute[] = [
      { name: 'A', path: '/a', component, meta: { flamme: 'page' } },
      { name: 'B', path: '/b', component, meta: { flamme: 'page' } },
    ];
    const composed = composeFlammeRoutes(table, [
      handwritten({ name: 'A', path: '/c', component: replacement }),
      handwritten({ name: 'X', path: '/a' }),
    ]);

    // `/a` is free in the composed table: A moved to `/c`, so the path the *generated* table had
    // for A is owned by nobody once the replacement applies
    expect(composed.map((route) => route.name)).toEqual(['A', 'B', 'X']);
    expect(composed.map((route) => route.path)).toEqual(['/c', '/b', '/a']);
  });

  it('frees the path of a generated record a replacement moves onto another record path', () => {
    const table: readonly FlammeRoute[] = [
      { name: 'A', path: '/a', component, meta: { flamme: 'page' } },
      { name: 'B', path: '/b', component, meta: { flamme: 'page' } },
    ];
    // A moves to B's path and B moves to A's: both paths stay owned exactly once
    const composed = composeFlammeRoutes(table, [
      handwritten({ name: 'A', path: '/b', component: replacement }),
      handwritten({ name: 'B', path: '/a', component: replacement }),
    ]);

    expect(composed.map((route) => route.name)).toEqual(['A', 'B']);
    expect(composed.map((route) => route.path)).toEqual(['/b', '/a']);
  });

  it('still refuses a path a record that keeps its own path owns (FLM4017)', () => {
    const table: readonly FlammeRoute[] = [
      { name: 'A', path: '/a', component, meta: { flamme: 'page' } },
      { name: 'B', path: '/b', component, meta: { flamme: 'page' } },
    ];
    const compose = () =>
      composeFlammeRoutes(table, [
        handwritten({ name: 'A', path: '/c', component: replacement }),
        handwritten({ name: 'X', path: '/b' }),
      ]);

    expect(compose).toThrowError(/FLM4017/u);
    expect(compose).toThrowError(/the generated route "B" already owns/u);
  });

  it('refuses a replacement that moves onto a surviving generated record path (FLM4017)', () => {
    const table: readonly FlammeRoute[] = [
      { name: 'A', path: '/a', component, meta: { flamme: 'page' } },
      { name: 'B', path: '/b', component, meta: { flamme: 'page' } },
    ];
    const compose = () =>
      composeFlammeRoutes(table, [handwritten({ name: 'A', path: '/b', component: replacement })]);

    // here the offender is the generated record that kept its path and the owner is the
    // replacement: whichever side of the table each record came from, two records on one path make
    // one of them unreachable
    expect(compose).toThrowError(/FLM4017/u);
    expect(compose).toThrowError(
      /The generated route "B" declares the path "\/b", which the hand-written route "A" already owns/u,
    );
  });

  it('refuses a replacement that changes the path of a generated record its children nest under (FLM4020)', () => {
    const compose = () =>
      composeFlammeRoutes(generated(), [
        handwritten({
          name: '[[id]]',
          path: '/species/:id?',
          parent: '+layout',
          component: replacement,
        }),
      ]);

    expect(compose).toThrowError(/FLM4020/u);
    // the message names the record, the path it declares and the generated children it still parents
    expect(compose).toThrowError(/"\[\[id\]\]" replaces the generated record/u);
    expect(compose).toThrowError(/"\/species\/:id\?" instead of "\/:id\?"/u);
    expect(compose).toThrowError(/"\[\[id\]\]\/\(types\)"/u);
  });

  it('accepts a replacement that moves a generated path when its children are replaced too', () => {
    const composed = composeFlammeRoutes(generated(), [
      handwritten({
        name: '[[id]]',
        path: '/species/:id?',
        parent: '+layout',
        component: replacement,
      }),
      handwritten({
        name: '[[id]]/(types)',
        path: '',
        parent: '[[id]]',
        component: replacement,
      }),
    ]);

    // every record that nested under `[[id]]` is a hand-written record of its own, so the group's
    // URL is the author's decision and not a generator path that moved underneath it
    expect(composed.map((route) => route.path)).toEqual(['/', '/species/:id?', '']);
  });

  it('refuses a hand-written path an earlier hand-written record owns (FLM4017)', () => {
    const compose = () =>
      composeFlammeRoutes(generated(), [
        handwritten({ name: 'legacy', path: '/legacy' }),
        handwritten({ name: 'older', path: '/legacy' }),
      ]);

    expect(compose).toThrowError(/FLM4017/u);
    expect(compose).toThrowError(/the hand-written route "legacy" already owns/u);
  });

  it('refuses two hand-written records with one name (FLM4018)', () => {
    expect(() =>
      composeFlammeRoutes(generated(), [
        handwritten({ name: 'legacy', path: '/legacy' }),
        handwritten({ name: 'legacy', path: '/older' }),
      ]),
    ).toThrowError(/FLM4018/u);
  });

  it('builds the same table the composition replaces, with the loaders bound to the client', () => {
    const client = new FakeClient();
    const composed = composeFlammeRoutes(generated(), [
      handwritten({ name: 'legacy', path: '/legacy', parent: '+layout', loaders: [speciesLoader] }),
    ]);
    const [root] = nested(composed, client);
    const legacy = root?.children?.find((child) => child.name === 'legacy');

    expect(legacy?.meta?.loaders).toHaveLength(1);
    expect(typeof legacy?.meta?.loaders?.[0]).toBe('function');
    client.dispose();
  });
});

describe('defineFlammeRoutes parent cycles', () => {
  /** One record, with the fields a cycle test does not name filled in. */
  function record(name: string, parent: string): FlammeRoute {
    return { name, path: `/${name}`, parent, component, meta: { flamme: 'page' } };
  }

  it('reports a record that names itself as its parent instead of installing nothing (FLM4019)', () => {
    const table = [record('A', 'A')];
    const nest = () => nested(table);

    expect(nest).toThrowError(/FLM4019/u);
    // the cycle, so the message names both ends and the reader sees the shape
    expect(nest).toThrowError(/"A" -> "A"/u);
  });

  it('reports a two-record parent cycle instead of installing nothing (FLM4019)', () => {
    const table = [record('A', 'B'), record('B', 'A')];

    expect(() => nested(table)).toThrowError(/FLM4019/u);
    // before the fix the table nested to `[]`: neither record is a root, so both were dropped
    expect(() => nested(table)).toThrowError(/"A" -> "B" -> "A"/u);
  });

  it('reports a three-record parent cycle (FLM4019)', () => {
    const table = [record('A', 'B'), record('B', 'C'), record('C', 'A')];

    expect(() => nested(table)).toThrowError(/FLM4019/u);
    expect(() => nested(table)).toThrowError(/"A" -> "B" -> "C" -> "A"/u);
  });

  it('reports a cycle a healthy record leads into (FLM4019)', () => {
    const table = [record('root', 'B'), record('A', 'B'), record('B', 'A')];

    expect(() => nested(table)).toThrowError(/FLM4019/u);
    expect(() => nested(table)).toThrowError(/"B" -> "A" -> "B"/u);
  });

  it('rejects a hand-written parent cycle at router creation (FLM4019)', async () => {
    const client = new FakeClient();

    await expect(
      createFlammeRouter({
        client,
        history: createMemoryHistory(),
        routes: [],
        handwritten: [
          handwritten({ name: 'A', path: '/a', parent: 'B' }),
          handwritten({ name: 'B', path: '/b', parent: 'A' }),
        ],
      }),
    ).rejects.toThrow(/FLM4019/u);
    client.dispose();
  });
});

describe('createFlammeRouter with hand-written routes', () => {
  it('composes them with the table it was given', async () => {
    const client = new FakeClient();
    const created = await createFlammeRouter({
      client,
      history: createMemoryHistory(),
      routes: generated(),
      handwritten: [handwritten({ name: 'legacy', path: '/legacy', parent: '+layout' })],
    });

    expect(
      created.router
        .getRoutes()
        .map((record) => String(record.name))
        .toSorted(),
    ).toEqual(['+layout', '[[id]]', '[[id]]/(types)', 'legacy']);
    // the composed flat table is what the router was built from
    expect(created.routes.map((route) => route.name)).toEqual([
      '+layout',
      '[[id]]',
      '[[id]]/(types)',
      'legacy',
    ]);
    client.dispose();
  });

  it('builds a router from hand-written records alone when there is no generated table', async () => {
    const client = new FakeClient();
    // no `routes` and no `$flamme/auto-routes` shim in this test process: the hand-written record is
    // the whole table, and the missing generated tree is not an error
    const created = await createFlammeRouter({
      client,
      history: createMemoryHistory(),
      handwritten: [handwritten({ name: 'legacy', path: '/legacy' })],
    });

    await created.router.push('/legacy');
    await created.router.isReady();
    expect(created.router.currentRoute.value.name).toBe('legacy');
    client.dispose();
  });

  it('still reports the missing generated tree when there is nothing to install (FLM4011)', async () => {
    const client = new FakeClient();

    await expect(createFlammeRouter({ client })).rejects.toThrow(/FLM4011/u);
    client.dispose();
  });

  it('redirects a hand-written path onto a generated record', async () => {
    const client = new FakeClient();
    const created = await createFlammeRouter({
      client,
      history: createMemoryHistory(),
      routes: generated(),
      handwritten: [
        handwritten({
          name: 'legacy',
          path: '/legacy/:id',
          parent: '+layout',
          // no component: the record resolves before anything renders
          component: undefined,
          redirect: (to) => ({ name: '[[id]]', params: { id: to.params['id'] } }),
        }),
      ],
    });

    await created.router.push('/legacy/2');
    await created.router.isReady();

    expect(created.router.currentRoute.value.path).toBe('/2');
    expect(created.router.currentRoute.value.name).toBe('[[id]]');
    client.dispose();
  });

  it('nests the children of a hand-written grouping record, which renders none of its own', async () => {
    const client = new FakeClient();
    const composed = composeFlammeRoutes(
      [],
      [
        handwritten({ name: 'group', path: '/group', component: undefined }),
        handwritten({ name: 'group/(detail)', path: '', parent: 'group' }),
      ],
    );
    const roots = nested(composed, client);

    // a record with neither a component nor a redirect is a grouping record: vue-router renders its
    // children through the nearest `<router-view>`
    expect(roots.map((record) => record.name)).toEqual(['group']);
    expect(roots[0]?.children?.map((child) => child.name)).toEqual(['group/(detail)']);
    // the grouping arm installs neither a view nor a redirect of its own: a component here would
    // render where the children are supposed to render
    expect('component' in (roots[0] ?? {})).toBe(false);
    expect('redirect' in (roots[0] ?? {})).toBe(false);
    client.dispose();
  });

  it('renders a grouping record through the nearest <RouterView>, with no view of its own', async () => {
    const composed = composeFlammeRoutes(
      [],
      [
        handwritten({ name: 'group', path: '/group', component: undefined }),
        handwritten({
          name: 'group/(detail)',
          path: '',
          parent: 'group',
          component: defineComponent({
            name: 'TheDetail',
            setup: () => () => h('p', { class: 'detail' }, 'the detail'),
          }),
        }),
      ],
    );
    const router = createRouter({
      history: createMemoryHistory(),
      routes: nested(composed),
    });
    router.onError(() => {});
    // the pathless child renders at the group's URL, in the app's own `<RouterView>`: the group
    // contributes no view for the child to render inside
    await router.push('/group');
    await router.isReady();
    const app = createApp({ render: () => h(RouterView) });
    app.use(router);
    const container = document.createElement('div');
    app.mount(container);
    await nextTick();

    expect(container.querySelector('p.detail')?.textContent).toBe('the detail');
    app.unmount();
  });
});

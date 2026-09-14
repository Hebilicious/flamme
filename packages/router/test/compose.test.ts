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
 *     takes over a filesystem route), in the generated record's own slot;
 *   - a hand-written `parent` must name a record the composed table declares (`FLM4016`);
 *   - a hand-written `path` another record already owns is a diagnostic (`FLM4017`), not a silently
 *     unreachable route;
 *   - `path: ''` marks a pathless child, the shape a route group emits, and collides with nothing;
 *   - hand-written siblings come after the generated ones, in the order they were given.
 *
 * The table shapes are the generator's (`research/routing-report.md`): a root layout at `/`, the
 * page at `/:id?` nested under it, and the `(types)` group as a pathless child of the page.
 */
import type { Client } from '@flamme/runtime';
import { createMemoryHistory } from 'vue-router';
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

  it('replaces a generated record even when the hand-written record drops its parent', () => {
    const composed = composeFlammeRoutes(generated(), [
      handwritten({ name: '[[id]]', path: '/:id?', component: replacement }),
    ]);

    // nothing is inherited from the generated record: with no `parent` the replacement is top level,
    // and the generated child still nests under it by name
    const roots = nested(composed);
    expect(roots.map((record) => record.name)).toEqual(['+layout', '[[id]]']);
    expect(roots[1]?.children?.[0]?.name).toBe('[[id]]/(types)');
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
    const composed = composeFlammeRoutes(generated(), [
      handwritten({ name: '[[id]]', path: '/:id?', component: replacement }),
    ]);

    expect(composed).toHaveLength(3);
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
    client.dispose();
  });
});

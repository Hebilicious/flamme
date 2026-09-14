// @vitest-environment jsdom
/**
 * Lazy route components: the generated table hands every record `() => import(...)`, so the page's
 * code is a chunk of its own while the loader factories stay eager and `meta.loaders` is complete
 * before the first navigation.
 *
 * A real router mounts a real app here, with the component loaders modelled as the ones Vite emits
 * (`() => Promise.resolve({ default: Component })`), and the route's loader counts wire requests.
 * The composed-layout case (`meta.layout`) is included because that is the one place
 * `defineFlammeRoutes` has to resolve a lazy component itself.
 */
import { createClient } from '@flamme/runtime';
import { DataLoaderPlugin } from '@flamme/router';
import { createApp, defineComponent, h, type App } from 'vue';
import { RouterView, createMemoryHistory, createRouter, type Router } from 'vue-router';
import { describe, expect, it } from 'vitest';

import { defineFlammeRoutes, createPageLoader, type FlammeRoute } from '../src/define.js';
import { helloArtifact, helloPayload } from './fixture.js';

/** A route component, as the generated table hands it to `defineFlammeRoutes`. */
type RouteComponent = NonNullable<FlammeRoute['component']>;

/** The page component, resolved by the lazy loader as a module namespace object. */
const Page = defineComponent({
  name: 'LazyPage',
  render: () => h('p', { 'data-testid': 'page' }, 'the page'),
});

/** The layout component, which renders the page through its default slot. */
const Layout = defineComponent({
  name: 'LazyLayout',
  setup(_props, { slots }) {
    return () => h('div', { 'data-testid': 'layout' }, slots['default']?.());
  },
});

/**
 * The `() => import('...')` shape Vite emits, without a module graph: a module namespace whose
 * `default` is the component. `__esModule` is what Vue's own module detection reads (`isESModule`),
 * exactly as it does for a real dynamic import.
 */
function lazy(component: unknown): RouteComponent {
  return (() => Promise.resolve({ __esModule: true, default: component })) as RouteComponent;
}

/**
 * The fixtures pass a marker the assertions read back, not a real SFC, so the value is narrowed once
 * here instead of at every call site.
 */
function routeComponent(value: unknown): FlammeRoute['component'] {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a fixture marker stands in for the component
  return value as FlammeRoute['component'];
}

/** A record with one loader and a lazily imported component. */
function route(component: unknown, layout?: unknown): FlammeRoute {
  return {
    name: 'hello',
    path: '/hello/:id',
    component: routeComponent(component),
    ...(layout === undefined ? {} : { layout: routeComponent(layout) }),
    params: ['id'],
    meta: { flamme: 'page' },
    loaders: [
      {
        load: (client) => createPageLoader(client, helloArtifact(), [
          { variable: 'id', param: 'id', coercion: 'int', required: true },
        ]),
      },
    ],
  };
}

/** Runs the microtask queue until every nested async component has resolved and rendered. */
/** Await one macrotask so nested async components resolve. */
const nextMacrotask = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** Mounts the route table with one counting client and navigates to it. */
async function mount(routes: readonly FlammeRoute[]): Promise<{
  readonly app: App;
  readonly router: Router;
  readonly requests: () => number;
  readonly text: (selector: string) => string | null;
}> {
  let requests = 0;
  const client = createClient({
    fetch: async () => {
      requests += 1;
      return { data: helloPayload('lazy') };
    },
  });
  const router = createRouter({
    history: createMemoryHistory(),
    routes: defineFlammeRoutes(routes, client),
  });
  router.onError(() => {});
  const app = createApp({ render: () => h(RouterView) });
  app.use(DataLoaderPlugin, { router });
  app.use(router);
  const container = document.createElement('div');
  app.mount(container);
  await router.push('/hello/1');
  await router.isReady();
  await nextMacrotask();
  return {
    app,
    router,
    requests: () => requests,
    text: (selector) => container.querySelector(selector)?.textContent ?? null,
  };
}

describe('lazy route components', () => {
  it('renders the lazily imported page and runs its loader exactly once', async () => {
    const app = await mount([route(lazy(Page))]);

    expect(app.text('[data-testid="page"]')).toBe('the page');
    // the loader is eager data: it ran during navigation, before the component chunk arrived
    expect(app.requests()).toBe(1);
  });

  it('resolves a lazy layout around a lazy page and still requests once', async () => {
    const app = await mount([route(lazy(Page), lazy(Layout))]);

    expect(app.text('[data-testid="layout"]')).toBe('the page');
    expect(app.text('[data-testid="page"]')).toBe('the page');
    expect(app.requests()).toBe(1);
  });

  it('keeps the loader factory eager while the component stays a raw lazy import', async () => {
    let loaderCalls = 0;
    const definition = route(lazy(Page));
    const table = defineFlammeRoutes(
      [
        {
          ...definition,
          loaders: [
            {
              load: (client) => {
                loaderCalls += 1;
                return createPageLoader(client, helloArtifact(), [
          { variable: 'id', param: 'id', coercion: 'int', required: true },
        ]);
              },
            },
          ],
        },
      ],
      createClient({ fetch: async () => ({ data: helloPayload('eager') }) }),
    );

    expect(loaderCalls).toBe(1);
    // the record's component is still the loader function, which is what makes the import dynamic
    expect(typeof table[0]?.component).toBe('function');
  });

  it('materialises one loader instance per definition on the record that declares it', async () => {
    const client = createClient({ fetch: async () => ({ data: helloPayload('shared') }) });
    let calls = 0;
    const table = defineFlammeRoutes(
      [
        {
          name: 'species',
          path: '/:id',
          component: { render: () => null },
          params: ['id'],
          meta: { flamme: 'page' },
          loaders: [
            {
              load: (c) => {
                calls += 1;
                return createPageLoader(c, helloArtifact(), [
                  { variable: 'id', param: 'id', coercion: 'int', required: true },
                ]);
              },
            },
          ],
        },
        {
          // a route group: a second record with a loader of its own, never a second document on the
          // page's record (the retired `handle` spelling is gone)
          name: 'species/(types)',
          path: '',
          parent: 'species',
          component: { render: () => null },
          params: ['id'],
          meta: { flamme: 'page' },
          loaders: [
            {
              load: (c) => {
                calls += 1;
                return createPageLoader(c, helloArtifact('Other', 'other-hash'), []);
              },
            },
          ],
        },
      ],
      client,
    );
    // `meta` is `RouteMeta | undefined` on a `RouteRecordRaw`; the assertion narrows the field this
    // test reads, which the router's own type cannot know.
    const meta = table[0]?.meta;
    const loaders: unknown = meta?.loaders;

    expect(loaders).toHaveLength(1);
    // one materialisation per definition, on the record that declares it: no `documents` map exists
    // any more, and the group's loader is the group record's own
    expect(calls).toBe(2);
    expect(Reflect.get(Object(meta), 'documents')).toBeUndefined();
    expect(table[0]?.children?.[0]?.name).toBe('species/(types)');
  });
});

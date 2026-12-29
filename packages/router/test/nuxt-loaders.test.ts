// @vitest-environment jsdom
/**
 * Page loaders exported from the page component, run by the app's own `DataLoaderPlugin` the way a
 * Nuxt app installs it (`apps/docs/content/nuxt.md`).
 *
 * The app here is set up as Nuxt sets one up: the router is installed first, its first guard makes
 * the navigation's `meta` reactive (Nuxt's router plugin does `to.meta = reactive(to.meta)`), and
 * `DataLoaderPlugin` is installed after it by the app. The route records carry no Flamme meta but the
 * page key; every page component is a lazy module that exports `defineFlammePage`'s loaders, which is
 * where the plugin collects them. The documents are compiled by the real compiler from a Nuxt pages
 * tree planned with `routing.convention: 'nuxt'`, and the counting transport counts wire requests.
 *
 * The claims:
 *
 * 1. a page's exported loader runs in the navigation, and the page's `usePageQuery()` reads it with
 *    no request of its own;
 * 2. a parent page and its child compose into one request;
 * 3. the navigation warm starts the request before the page chunk has loaded, and a superseded
 *    navigation aborts it;
 * 4. a Flamme loader and a `defineBasicLoader` loader run on one navigation of one page;
 * 5. two apps rendering at once with one page module keep their own data (the per-request client);
 * 6. a page nobody has visited is warmed through its registered key (`prefetchRoute`);
 * 7. a loader that runs outside any injection context fails with `FLM4021`.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  compileDocuments,
  formatDiagnostics,
  hasErrors,
  resolveConfig,
  toPosix,
  type IrDocument,
  type RawDocument,
} from '@flamme-graphql/core';
import type { Artifact, Client, TransportFn } from '@flamme-graphql/runtime';
import { createFlamme, type FlammeApp } from '@flamme-graphql/vue';
import { parse } from 'graphql';
import {
  createApp,
  createSSRApp,
  defineComponent,
  h,
  nextTick,
  reactive,
  type App,
  type Component,
} from 'vue';
import { renderToString } from 'vue/server-renderer';
import {
  RouterView,
  createMemoryHistory,
  createRouter,
  type RouteRecordRaw,
  type Router,
} from 'vue-router';
import { defineBasicLoader } from 'vue-router/experimental';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  PAGE_META_KEY,
  createComposedPageLoader,
  createPageLoader,
  defineFlammePage,
  pageOfRecord,
  registerFlammePages,
  usePageQuery,
  type FlammePage,
} from '../src/auto.js';
import { composedRecordsOf, planComposition } from '../src/compose-documents.js';
import {
  DataLoaderPlugin,
  QueryLoaderError,
  prefetchOnNavigate,
  prefetchRoute,
} from '../src/index.js';
import type { RouteQueryHandle } from '../src/query.js';
import { planRoutes } from '../src/routes-plan.js';
import { waitFor } from './harness.js';

const SCHEMA = [
  'type Query { site: Site species(id: Int!): Species list(gen: Int!): [Species!]! }',
  'type Site { name: String }',
  'type Species { id: ID name: String }',
].join(' ');

/** The Nuxt pages tree: a parent page and its child, two param pages, and a page with no query. */
const PAGE_FILES: Readonly<Record<string, string>> = {
  'app/pages/generation.vue': '<template><NuxtPage /></template>\n',
  'app/pages/generation.page.gql': 'query Chrome { site { name } }',
  'app/pages/generation/[gen].vue': '<template><p /></template>\n',
  'app/pages/generation/[gen].page.gql':
    'query Generation($gen: Int!) { list(gen: $gen) { id name } }',
  'app/pages/generation/index.vue': '<template><p /></template>\n',
  'app/pages/species/[id].vue': '<template><p /></template>\n',
  'app/pages/species/[id].page.gql': 'query Species($id: Int!) { species(id: $id) { id name } }',
  'app/pages/mixed/[id].vue': '<template><p /></template>\n',
  'app/pages/mixed/[id].page.gql': 'query Mixed($id: Int!) { species(id: $id) { id name } }',
};

const PROJECT_DIR = mkdtempSync(join(tmpdir(), 'flamme-nuxt-loaders-'));
for (const [path, content] of Object.entries(PAGE_FILES)) {
  const target = join(PROJECT_DIR, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content, 'utf8');
}

/** The built binding, through the loader's documented seam (jsdom's `URL` cannot find it). */
const NATIVE_MODULE = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../core/native/flamme.node',
);

beforeAll(() => {
  process.env['FLAMME_NATIVE_PATH'] = NATIVE_MODULE;
});

afterAll(() => {
  delete process.env['FLAMME_NATIVE_PATH'];
  rmSync(PROJECT_DIR, { recursive: true, force: true });
});

const CONFIG = resolveConfig(
  {
    schema: SCHEMA,
    include: ['app/**/*.gql'],
    routing: { pagesDir: 'app/pages', convention: 'nuxt' },
  },
  PROJECT_DIR,
);

/** One participant document, as the compiler extracts it. */
function rawDocument(relativePath: string): RawDocument {
  const raw = PAGE_FILES[relativePath] ?? '';
  const ast = parse(raw);
  const definition = ast.definitions[0];
  const name =
    definition !== undefined && 'name' in definition ? (definition.name?.value ?? '') : '';
  return {
    name,
    kind: 'query',
    raw,
    file: toPosix(join(PROJECT_DIR, relativePath)),
    relativePath,
    surface: 'file',
    offset: 0,
    start: 0,
    end: raw.length,
    sourceOffsets: Array.from({ length: raw.length + 1 }, (_, index) => index),
    ast,
    source: raw,
  };
}

const DOCUMENTS = Object.keys(PAGE_FILES)
  .filter((path) => path.endsWith('.gql'))
  .map((path) => rawDocument(path));

const PLAN = planRoutes({
  config: CONFIG,
  projectDir: toPosix(PROJECT_DIR),
  runtimeDir: toPosix(CONFIG.runtimeDir),
  files: Object.fromEntries(
    Object.entries(PAGE_FILES).map(([path, content]) => [
      toPosix(join(PROJECT_DIR, path)),
      content,
    ]),
  ),
  documents: DOCUMENTS,
});

const COMPOSITION = planComposition({ plan: PLAN, documents: DOCUMENTS, config: CONFIG });

/** The emitted artifact module of one compiled document. */
function artifactOf(document: IrDocument): Artifact<'query'> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the artifact module is the IR document plus the emitter's literals
  return { ...document, stripVariables: [] } as unknown as Artifact<'query'>;
}

/** The fixture's pages, built once: the same calls the generated page modules make. */
interface Pages {
  readonly generation: FlammePage;
  readonly generationChild: FlammePage;
  readonly generationIndex: FlammePage;
  readonly species: FlammePage;
  readonly mixed: FlammePage;
  /** The species page with `routing.loaders: 'background'`: every loader lazy. */
  readonly speciesBackground: FlammePage;
}

let pages: Promise<Pages> | undefined;

function compiledPages(): Promise<Pages> {
  pages ??= (async () => {
    const result = await compileDocuments(CONFIG, { routeDocuments: COMPOSITION.documents });
    if (hasErrors(result.diagnostics)) {
      throw new Error(`the fixture did not compile:\n${formatDiagnostics(result.diagnostics)}`);
    }
    const artifacts = new Map(
      result.documents.map((document) => [document.name, artifactOf(document)]),
    );
    const artifact = (name: string): Artifact<'query'> => {
      const found = artifacts.get(name);
      if (found === undefined) {
        throw new Error(`no artifact "${name}"`);
      }
      return found;
    };
    const page = (key: string, own: string | undefined, background = false): FlammePage => {
      const record = PLAN.routes.find((route) => route.name === key);
      const composed = composedRecordsOf(COMPOSITION, key)[0];
      if (record === undefined || composed === undefined) {
        throw new Error(`the plan lost the page "${key}"`);
      }
      const loader = record.loaders[0];
      return defineFlammePage({
        key,
        loaders: [
          {
            load: (client) =>
              createComposedPageLoader(
                client,
                artifact(composed.name),
                composed.params,
                composed.chain,
                background,
              ),
          },
        ],
        unattachedLoaders:
          own === undefined || loader === undefined
            ? undefined
            : [
                {
                  load: (client) =>
                    createPageLoader(client, artifact(own), loader.params, undefined, background),
                },
              ],
        composedChain: composed.chain,
      });
    };
    return {
      generation: page('generation.vue', 'Chrome'),
      generationChild: page('generation/[gen].vue', 'Generation'),
      generationIndex: page('generation/index.vue', undefined),
      species: page('species/[id].vue', 'Species'),
      mixed: page('mixed/[id].vue', 'Mixed'),
      speciesBackground: page('species/[id].vue', 'Species', true),
    };
  })();
  return pages;
}

/** One recorded wire request, with the signal it was sent with. */
interface WireCall {
  readonly name: string;
  readonly variables: Readonly<Record<string, unknown>>;
  readonly signal: AbortSignal;
}

/** A transport that records every request and holds each one until the test releases it. */
interface Counting {
  readonly fetch: TransportFn;
  readonly calls: WireCall[];
  release(): Promise<void>;
}

/** Answers every request with the fields every fixture document selects, for the request's own id. */
function countingTransport(label = 'S'): Counting {
  const calls: WireCall[] = [];
  let pending: (() => void)[] = [];
  const fetch: TransportFn = (request, signal) => {
    calls.push({ name: request.operationName, variables: request.variables, signal });
    const id = Number(request.variables['id'] ?? request.variables['gen'] ?? 0);
    return new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      pending.push(() =>
        resolve({
          data: {
            site: { name: 'Flamme' },
            species: { id, name: `${label}${String(id)}` },
            list: [{ id: 100 + id, name: `G${String(id)}` }],
          },
        }),
      );
    });
  };
  return {
    fetch,
    calls,
    async release() {
      const current = pending;
      pending = [];
      for (const answer of current) {
        answer();
      }
      await nextTick();
    },
  };
}

/** A lazy page module, resolved now or when the test says so. */
interface LazyPage {
  readonly component: () => Promise<Record<string, unknown>>;
  /** `true` once vue-router has the module. */
  readonly loaded: () => boolean;
  /** Lets a held module resolve. */
  readonly resolve: () => void;
}

function lazyPage(exports: Record<string, unknown>, held = false): LazyPage {
  let loaded = false;
  const opener: { open: () => void } = { open: () => undefined };
  const gate = held
    ? new Promise<void>((resolve) => {
        opener.open = resolve;
      })
    : Promise.resolve();
  return {
    component: async () => {
      await gate;
      loaded = true;
      return exports;
    },
    loaded: () => loaded,
    resolve: () => {
      opener.open();
    },
  };
}

/** The handles the mounted pages received, by page. */
type Reads = Map<string, RouteQueryHandle<unknown>>;

/** A page component that reads its own query the way a Nuxt page does. */
function pageComponent(name: string, page: FlammePage, reads: Reads, errors: unknown[]): Component {
  return defineComponent({
    name,
    setup() {
      try {
        const artifact = page.read?.artifact ?? {
          name: 'Carrier',
          kind: 'query' as const,
          hash: 'carrier',
          raw: 'query Carrier { __typename }',
          rootType: 'Query',
          selection: {},
          stripVariables: [],
          pluginData: {},
        };
        reads.set(name, usePageQuery(artifact));
      } catch (error) {
        errors.push(error);
      }
      return () => h(RouterView);
    },
  });
}

/** What one mounted app exposes. */
interface Mounted {
  readonly router: Router;
  readonly flamme: FlammeApp;
  readonly app: App;
  readonly reads: Reads;
  readonly errors: unknown[];
  readonly basicCalls: number[];
  dispose(): void;
}

/** The mixed page's second loader: vue-router's own basic loader, counting its calls. */
function noteLoader(calls: number[]): ReturnType<typeof defineBasicLoader> {
  return defineBasicLoader(
    (to) => {
      const id = Number(to.params['id']);
      calls.push(id);
      return Promise.resolve({ note: `note ${String(id)}` });
    },
    { key: 'note' },
  );
}

/** Mounts a Nuxt-shaped app over the fixture pages; `held` keeps the species chunk unresolved. */
async function mount(
  transport: Counting,
  options: { readonly species?: LazyPage; readonly dataLoaders?: boolean } = {},
): Promise<Mounted> {
  const fixture = await compiledPages();
  const reads: Reads = new Map();
  const errors: unknown[] = [];
  const basicCalls: number[] = [];
  const exported = (page: FlammePage, name: string, extra: Record<string, unknown> = {}) =>
    lazyPage({
      default: pageComponent(name, page, reads, errors),
      useFlammePage: page.guards[0],
      ...extra,
    });
  const routes: RouteRecordRaw[] = [
    {
      path: '/generation',
      meta: { [PAGE_META_KEY]: 'generation.vue' },
      component: exported(fixture.generation, 'generation').component,
      children: [
        {
          path: '',
          meta: { [PAGE_META_KEY]: 'generation/index.vue' },
          component: exported(fixture.generationIndex, 'generation-index').component,
        },
        {
          path: ':gen',
          meta: { [PAGE_META_KEY]: 'generation/[gen].vue' },
          component: exported(fixture.generationChild, 'generation-gen').component,
        },
      ],
    },
    {
      path: '/species/:id',
      meta: { [PAGE_META_KEY]: 'species/[id].vue' },
      component: (options.species ?? exported(fixture.species, 'species')).component,
    },
    {
      path: '/mixed/:id',
      meta: { [PAGE_META_KEY]: 'mixed/[id].vue' },
      component: exported(fixture.mixed, 'mixed', { useNote: noteLoader(basicCalls) }).component,
    },
    { path: '/', component: { render: () => null } },
  ];
  const flamme = createFlamme({ fetch: transport.fetch });
  const router = createRouter({ history: createMemoryHistory(), routes });
  router.onError(() => {});
  router.beforeEach((to) => {
    to.meta = reactive(to.meta);
  });
  const app = createApp({ render: () => h(RouterView) });
  app.use(flamme.plugin);
  app.use(router);
  if (options.dataLoaders !== false) {
    app.use(DataLoaderPlugin, { router, errors: [QueryLoaderError] });
  }
  const stop = prefetchOnNavigate(router, flamme.resolver);
  app.mount(document.createElement('div'));
  await router.isReady();
  return {
    router,
    flamme,
    app,
    reads,
    errors,
    basicCalls,
    dispose: () => {
      stop();
      app.unmount();
      flamme.dispose();
    },
  };
}

/** The `species.name` a handle's data carries. */
function speciesName(handle: RouteQueryHandle<unknown> | undefined): unknown {
  const data: unknown = handle?.data.value;
  const species: unknown =
    typeof data === 'object' && data !== null ? Reflect.get(data, 'species') : undefined;
  return typeof species === 'object' && species !== null ? Reflect.get(species, 'name') : undefined;
}

/** Lets every loader the guard starts reach the transport. */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 20));
}

describe('page loaders exported from the page component', () => {
  it('runs the page loader in the navigation, and the page reads it with no request of its own', async () => {
    const transport = countingTransport();
    const mounted = await mount(transport);
    const navigation = mounted.router.push('/species/7');
    await waitFor(() => transport.calls.length >= 1);
    await settle();
    expect(transport.calls.map((call) => [call.name, call.variables])).toEqual([
      [composedRecordsOf(COMPOSITION, 'species/[id].vue')[0]?.name, { id: 7 }],
    ]);
    await transport.release();
    await navigation;
    await waitFor(() => mounted.reads.has('species'));
    await settle();
    expect(mounted.errors).toEqual([]);
    expect(speciesName(mounted.reads.get('species'))).toBe('S7');
    expect(transport.calls).toHaveLength(1);
    const record = mounted.router.currentRoute.value.matched[0];
    expect(record === undefined ? undefined : pageOfRecord(record)?.key).toBe('species/[id].vue');
    mounted.dispose();
  });

  it('composes a parent page and its child into one request, and both read from it', async () => {
    const transport = countingTransport();
    const mounted = await mount(transport);
    const navigation = mounted.router.push('/generation/2');
    await waitFor(() => transport.calls.length >= 1);
    await settle();
    expect(transport.calls.map((call) => call.name)).toEqual([
      composedRecordsOf(COMPOSITION, 'generation/[gen].vue')[0]?.name,
    ]);
    await transport.release();
    await navigation;
    await waitFor(() => mounted.reads.has('generation-gen'));
    await settle();
    expect(mounted.errors).toEqual([]);
    expect(mounted.reads.get('generation')?.data.value).toEqual({ site: { name: 'Flamme' } });
    expect(mounted.reads.get('generation-gen')?.data.value).toEqual({
      list: [{ id: 102, name: 'G2' }],
    });
    expect(transport.calls).toHaveLength(1);
    mounted.dispose();
  });

  it('reports the page with no document of its own instead of reading its parent’s', async () => {
    const transport = countingTransport();
    const mounted = await mount(transport);
    const navigation = mounted.router.push('/generation');
    await waitFor(() => transport.calls.length >= 1);
    await transport.release();
    await navigation;
    await waitFor(() => mounted.errors.length > 0);
    expect(String(mounted.errors[0])).toContain('FLM4010');
    expect(mounted.reads.get('generation')?.data.value).toEqual({ site: { name: 'Flamme' } });
    mounted.dispose();
  });

  it('starts the request before the page chunk loads, and aborts it when a navigation supersedes it', async () => {
    const fixture = await compiledPages();
    const transport = countingTransport();
    const reads: Reads = new Map();
    const held = lazyPage(
      {
        default: pageComponent('species', fixture.species, reads, []),
        useFlammePage: fixture.species.guards[0],
      },
      true,
    );
    registerFlammePages([fixture.species]);
    const mounted = await mount(transport, { species: held });

    const first = mounted.router.push('/species/3');
    await waitFor(() => transport.calls.length >= 1);
    expect(held.loaded()).toBe(false);
    expect(transport.calls[0]?.variables).toEqual({ id: 3 });

    const second = mounted.router.push('/species/4');
    await waitFor(() => transport.calls.length >= 2);
    expect(transport.calls[0]?.signal.aborted).toBe(true);
    expect(transport.calls[1]?.variables).toEqual({ id: 4 });
    expect(transport.calls[1]?.signal.aborted).toBe(false);

    held.resolve();
    await settle();
    await transport.release();
    await Promise.allSettled([first, second]);
    await waitFor(() => reads.has('species'));
    await settle();
    expect(speciesName(reads.get('species'))).toBe('S4');
    expect(transport.calls.filter((call) => !call.signal.aborted)).toHaveLength(1);
    mounted.dispose();
  });

  it('runs a Flamme loader and a defineBasicLoader loader on one navigation', async () => {
    const transport = countingTransport();
    const mounted = await mount(transport);
    const navigation = mounted.router.push('/mixed/5');
    await waitFor(() => transport.calls.length >= 1 && mounted.basicCalls.length >= 1);
    await transport.release();
    await navigation;
    await waitFor(() => mounted.reads.has('mixed'));
    await settle();
    expect(mounted.basicCalls).toEqual([5]);
    expect(speciesName(mounted.reads.get('mixed'))).toBe('S5');
    expect(transport.calls.map((call) => call.name)).toEqual([
      composedRecordsOf(COMPOSITION, 'mixed/[id].vue')[0]?.name,
    ]);
    mounted.dispose();
  });

  it('keeps two apps that share one page module apart: each reads its own client', async () => {
    const first = countingTransport('A');
    const second = countingTransport('B');
    const one = await mount(first);
    const two = await mount(second);
    const navigations = [one.router.push('/species/1'), two.router.push('/species/2')];
    await waitFor(() => first.calls.length >= 1 && second.calls.length >= 1);
    await second.release();
    await first.release();
    await Promise.all(navigations);
    await waitFor(() => one.reads.has('species') && two.reads.has('species'));
    await settle();
    expect(speciesName(one.reads.get('species'))).toBe('A1');
    expect(speciesName(two.reads.get('species'))).toBe('B2');
    expect(first.calls).toHaveLength(1);
    expect(second.calls).toHaveLength(1);
    one.dispose();
    two.dispose();
  });

  it('warms a page nobody has visited through the key its record names', async () => {
    const fixture = await compiledPages();
    registerFlammePages([fixture.species]);
    const transport = countingTransport();
    const mounted = await mount(transport);
    const warm = prefetchRoute(mounted.flamme.client, mounted.router, '/species/9');
    await waitFor(() => transport.calls.length >= 1);
    expect(transport.calls[0]?.variables).toEqual({ id: 9 });
    await transport.release();
    await expect(warm).resolves.toHaveLength(1);
    mounted.dispose();
  });

  it('says to install DataLoaderPlugin when the app never did', async () => {
    const transport = countingTransport();
    const mounted = await mount(transport, { dataLoaders: false });
    await mounted.router.push('/species/7').catch(() => undefined);
    await waitFor(() => mounted.errors.length > 0);
    expect(String(mounted.errors[0])).toContain('DataLoaderPlugin is not installed');
    expect(String(mounted.errors[0])).toContain('app/plugins/data-loaders.ts');
    mounted.dispose();
  });

  it('fails with FLM4021 when a loader runs outside any injection context', async () => {
    const fixture = await compiledPages();
    const transport = countingTransport();
    const mounted = await mount(transport);
    const guard = fixture.species.guards[0];
    const failure = guard?._.load(mounted.router.currentRoute.value, mounted.router);
    await expect(failure).rejects.toThrow(/FLM4021/u);
    mounted.dispose();
  });
});

describe('the client a page loader reads', () => {
  it('is the injected one, resolved per call', async () => {
    const fixture = await compiledPages();
    const transport = countingTransport();
    const mounted = await mount(transport);
    const client: Client = mounted.flamme.client;
    const read = fixture.species.read;
    expect(read).toBeDefined();
    const navigation = mounted.router.push('/species/11');
    await waitFor(() => transport.calls.length >= 1);
    await transport.release();
    await navigation;
    expect(client.readQuery(read!.artifact, { id: 11 }).data).toEqual({
      species: { id: 11, name: 'S11' },
    });
    mounted.dispose();
  });
});

describe('a page rendered on the server', () => {
  it.each(['awaited', 'background'] as const)(
    'renders its settled read when its loader is %s, not a pending state hydration takes away',
    async (mode) => {
      const fixture = await compiledPages();
      const page = mode === 'awaited' ? fixture.species : fixture.speciesBackground;
      const transport = countingTransport();
      const flamme = createFlamme({ fetch: transport.fetch });
      const reads: Reads = new Map();
      const router = createRouter({
        history: createMemoryHistory(),
        routes: [
          { path: '/', component: { render: () => null } },
          {
            path: '/species/:id',
            component: lazyPage({
              default: defineComponent({
                setup() {
                  const handle = usePageQuery(page.read!.artifact);
                  reads.set('species', handle);
                  return () =>
                    h(
                      'p',
                      `fetching=${String(handle.fetching.value)} ${String(speciesName(handle))}`,
                    );
                },
              }),
              useFlammePage: page.guards[0],
            }).component,
          },
        ],
      });
      const app = createSSRApp({ render: () => h(RouterView) });
      app.use(flamme.plugin);
      app.use(router);
      app.use(DataLoaderPlugin, { router, isSSR: true, errors: [QueryLoaderError] });
      const navigation = router.push('/species/6');
      await waitFor(() => transport.calls.length >= 1);
      await transport.release();
      await navigation;
      await router.isReady();
      const html = await renderToString(app);
      expect(html).toContain('fetching=false S6');
      flamme.dispose();
    },
  );
});

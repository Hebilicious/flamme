/**
 * The demonstration app: the real client, the real routing convention, the real composables and a
 * memory adapter, assembled the way `apps/pokedex` assembles them.
 *
 * Nothing here is a stub of the framework: `createClient` is the runtime's client, the route table is
 * a generated-shaped `FlammeRoute[]` installed through `setGeneratedRoutes` (the same call the
 * `$flamme/auto-routes` shim makes), `createFlammeRouter` binds the loaders, `usePageQuery()` reads
 * the page's query with no argument, and the local-first layer is the package under test.
 */
import { createClient } from '@flamme/runtime';
import type { Client } from '@flamme/runtime';
import {
  createFlammeRouter,
  createPageLoader,
  setGeneratedRoutes,
  usePageQuery,
} from '@flamme/router/auto';
import type { FlammeRoute } from '@flamme/router/auto';
import { DataLoaderPlugin } from '@flamme/router';
import { createFlamme, useQuery } from '@flamme/vue';
import type { QueryHandle } from '@flamme/vue';
import { createLocalFirst, memoryAdapter } from '@flamme/local';
import type { LocalAdapter, LocalError, LocalFirst, LocalMutationOutcome } from '@flamme/local';
import { localFirstPlugin, useLocalFirst } from '@flamme/local/vue';
import {
  createApp,
  defineComponent,
  h,
  type App as VueApp,
} from 'vue';
import { createMemoryHistory, RouterView, type Router } from 'vue-router';

import {
  favoritesArtifact,
  infoArtifact,
  toggleFavoriteArtifact,
  type FavoritesData,
  type SpeciesData,
} from './documents.js';
import { createDemoTransport, type DemoTransport } from './transport.js';

/** The loader data the fixture's page declares, registered for `usePageQuery()`'s typing. */
declare module '@flamme/router/auto' {
  interface FlammeGeneratedRoutes {
    readonly species: SpeciesData;
  }
}

/** What the mounted page most recently rendered, plus the action the test drives. */
export interface DemoProbe {
  /** The page query's data. */
  species: SpeciesData | null;
  /** The favourites bar's data. */
  favorites: FavoritesData | null;
  /** The optimistic values the page read out of the cache. */
  favorite: boolean | null;
  /** `useLocalFirst()`'s reactive fields, as the page saw them. */
  pending: number;
  online: boolean;
  lastSyncedAt: number | null;
  error: LocalError | null;
  /** How many times the page function rendered. */
  renders: number;
  /** The action the page's star button calls; set once the page mounts. */
  toggle: (() => Promise<LocalMutationOutcome>) | null;
}

/** The assembled demo app. */
export interface DemoApp {
  readonly client: Client;
  readonly local: LocalFirst;
  readonly adapter: LocalAdapter;
  readonly transport: DemoTransport;
  readonly router: Router;
  readonly app: VueApp;
  readonly probe: DemoProbe;
  /** Navigates and waits for the route to settle. */
  goto(path: string): Promise<void>;
  /** Tears the app down. */
  unmount(): void;
}

/** Options of {@link createDemoApp}; every seam a test needs is injectable. */
export interface DemoAppOptions {
  /** The adapter to persist through. Default a fresh `memoryAdapter()`. */
  readonly adapter?: LocalAdapter;
  /** The transport. Default a fresh {@link createDemoTransport}. */
  readonly transport?: DemoTransport;
  /** The connectivity source. Default the transport's own `online` switch. */
  readonly online?: () => boolean;
  /** The adapter key. */
  readonly key?: string;
  /** Attach the local store through the client plugin list instead of `{ client }`. */
  readonly viaPlugin?: boolean;
  /** Mount the app. Default `true`; a reload test builds the app without mounting it. */
  readonly mount?: boolean;
  /** Restore the snapshot before the app mounts, which is the wiring `main.ts` documents. */
  readonly restoreFirst?: boolean;
}

/** Builds the demo app; `await app.local.restore()` is the caller's step, as in a real `main.ts`. */
export async function createDemoApp(options: DemoAppOptions = {}): Promise<DemoApp> {
  const transport = options.transport ?? createDemoTransport();
  const adapter = options.adapter ?? memoryAdapter();
  const online = options.online ?? ((): boolean => transport.online);
  // the two-step wiring: the store exists first, so its pipeline plugin can go into the client's
  // plugin list, and `connect()` binds it to the client that list built
  const local = createLocalFirst({
    adapter,
    online,
    ...(options.key === undefined ? {} : { key: options.key }),
    events: null,
  });
  const client = createClient({
    fetch: transport.fetch,
    keys: { Species: ['id'] },
    defaultKeys: ['id'],
    ...(options.viaPlugin === true ? { plugins: [local.plugin] } : {}),
  });
  local.connect(client);

  const probe: DemoProbe = {
    species: null,
    favorites: null,
    favorite: null,
    pending: 0,
    online: true,
    lastSyncedAt: null,
    error: null,
    renders: 0,
    toggle: null,
  };

  const records: readonly FlammeRoute[] = [
    {
      // the generator's own shape: a layout at `/` that redirects to its index page, and the page
      // record nested under it with an absolute path and its params
      name: '+layout',
      path: '/',
      redirect: '/1',
      component: defineComponent({
        name: 'DemoLayout',
        setup() {
          return () => h('section', { class: 'page' }, [h(RouterView)]);
        },
      }),
      params: [],
      meta: { flamme: 'layout' },
    },
    {
      name: '[[id]]',
      path: '/:id',
      parent: '+layout',
      component: createSpeciesPage(probe),
      params: ['id'],
      meta: { flamme: 'page' },
      loaders: [
        {
          load: (bound: Client) =>
            createPageLoader(bound, infoArtifact(), [
              { variable: 'id', param: 'id', coercion: 'int' },
            ]),
        },
      ],
    },
  ];

  // the generated shim's own call: the router then reads the table through its documented path
  setGeneratedRoutes(records);
  const { router, dataLoader } = await createFlammeRouter({
    client,
    history: createMemoryHistory(),
  });

  if (options.restoreFirst === true) {
    // the documented order: the cache and the queue exist before the first component renders
    await local.restore();
  }

  const flamme = createFlamme({ client });
  const FavoritesBar = createFavoritesBar(probe);
  const Shell = defineComponent({
    name: 'DemoShell',
    setup() {
      return () => h('main', [h('h1', 'Pokédex'), h(FavoritesBar), h(RouterView)]);
    },
  });
  const app = createApp(Shell);
  app.use(flamme.plugin);
  app.use(localFirstPlugin(local));
  app.use(DataLoaderPlugin, dataLoader());
  app.use(router);
  const mounted = options.mount !== false;
  if (mounted) {
    const host = globalThis.document.createElement('div');
    globalThis.document.body.append(host);
    app.mount(host);
  }

  return {
    client,
    local,
    adapter,
    transport,
    router,
    app,
    probe,
    async goto(path: string): Promise<void> {
      await router.push(path);
      await router.isReady();
    },
    unmount(): void {
      if (mounted) {
        app.unmount();
      }
      local.dispose();
      flamme.dispose();
    },
  };
}

/**
 * The favourites bar: a component-level read in the app shell, which is where the Pokédex keeps it
 * (the bar outlives navigation). It mounts before the first navigation resolves, so its cold read
 * reaches an empty `_ROOT_` and misses; after a reload the same read is a hit.
 */
function createFavoritesBar(probe: DemoProbe): ReturnType<typeof defineComponent> {
  const favorites = favoritesArtifact();
  return defineComponent({
    name: 'DemoFavoritesBar',
    setup() {
      const bar: QueryHandle<FavoritesData> = useQuery(favorites);
      return () => {
        probe.favorites = bar.data.value;
        return h('div', { class: 'bar' }, [
          h('span', { class: 'favorites' }, String(bar.data.value?.favorites.length ?? 0)),
        ]);
      };
    },
  });
}

/** The page: `usePageQuery()` with no argument, and `useLocalFirst()` for the star. */
function createSpeciesPage(probe: DemoProbe): ReturnType<typeof defineComponent> {
  const toggle = toggleFavoriteArtifact();
  return defineComponent({
    name: 'DemoSpeciesPage',
    setup() {
      const query = usePageQuery();
      const local = useLocalFirst();
      probe.toggle = async (): Promise<LocalMutationOutcome> => {
        const current = probe.favorite ?? false;
        return local.mutate(toggle, {
          variables: { id: 1 },
          optimistic: { toggleFavorite: { species: { id: 1, favorite: !current } } },
        });
      };
      return () => {
        probe.renders += 1;
        probe.species = query.data.value;
        probe.favorite = query.data.value?.species?.favorite ?? null;
        probe.pending = local.pending.value;
        probe.online = local.online.value;
        probe.lastSyncedAt = local.lastSyncedAt.value;
        probe.error = local.error.value;
        return h('section', [
          h('button', { class: 'star', onClick: () => void probe.toggle?.() }, String(probe.favorite)),
          h('span', { class: 'pending' }, String(local.pending.value)),
          h('span', { class: 'online' }, String(local.online.value)),
        ]);
      };
    },
  });
}

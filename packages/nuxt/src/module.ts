/**
 * `@flamme-graphql/nuxt`: the Nuxt module (`apps/docs/content/nuxt.md`).
 *
 * A Nuxt app lists the module and writes no Flamme wiring of its own:
 *
 * ```ts
 * // nuxt.config.ts
 * export default defineNuxtConfig({
 *   modules: ['@flamme-graphql/nuxt'],
 *   flamme: { endpoint: '/graphql' },
 *   experimental: { typedPages: true },
 * })
 * ```
 *
 * The module does five jobs:
 *
 * 1. **Build.** It registers `flamme()` with Nuxt's Vite (before the Vue compiler), points Flamme's
 *    routing at Nuxt's pages directory with Nuxt's file conventions (`routing.convention: 'nuxt'`),
 *    aliases `$flamme` to the generated directory, adds the generated tree to Nuxt's tsconfig, and
 *    runs codegen on `nuxi prepare` so `nuxi typecheck` sees the artifacts.
 * 2. **One client per request.** Its runtime plugin creates a client per server request, keeps it
 *    readable across sibling `app:rendered` hooks, and disposes it when the request ends, and
 *    creates one client in the browser (`./runtime/plugin.ts`).
 * 3. **The payload.** The plugin writes the cache into `nuxtApp.payload` when the render ends, and the
 *    browser's client hydrates it before the first navigation reads.
 * 4. **Auto-imports.** `useQuery`, `useFragment`, `useFragments`, `useMutation`, `useSubscription`,
 *    `useAwaitedQuery`, `usePageQuery` and `useRouteQuery`, and every document of the generated
 *    barrel (`./imports.ts`).
 * 5. **Config.** `flamme.config.ts` stays the one source of truth; the module only adds the endpoint
 *    (from `runtimeConfig`) and the request headers a server request forwards.
 *
 * The routing is vue-router's data loaders as Nuxt sets them up: the **app** installs
 * `DataLoaderPlugin` in its own plugin, and this module never does. Each page with a query gets a
 * generated loader that its component exports, which is where the app's `DataLoaderPlugin` finds it.
 */

import { relative, resolve } from 'node:path';

import {
  addImports,
  addPlugin,
  addServerHandler,
  addTemplate,
  addVitePlugin,
  createResolver,
  defineNuxtModule,
  useLogger,
} from '@nuxt/kit';
import type { NuxtModule } from '@nuxt/schema';

import { clientsOf, loadConfig, toPosix, type ResolvedConfig } from '@flamme-graphql/core';
import { flamme, generateProject, type FlammePluginOptions } from '@flamme-graphql/vite';

import { barrelImports } from './imports.js';
import { nuxtRoutingPlugin, stampPages } from './pages.js';
import { clientTemplate, PAYLOAD_KEY } from './template.js';

export { nuxtRoutingPlugin, stampPages } from './pages.js';
export type { FlammeClientConfigContext } from './runtime/setup.js';

/** Serializable retry backoff options accepted in `nuxt.config.ts` (`flamme.local.retry`). */
export interface NuxtLocalRetryOptions {
  /** The first retry's delay in milliseconds. Default `1000`. */
  readonly initialDelayMs?: number;
  /** The delay's ceiling in milliseconds. Default `30000`. */
  readonly maxDelayMs?: number;
  /** The multiplier between attempts. Default `2`. */
  readonly factor?: number;
}

/**
 * Serializable local-first persistence options accepted in `nuxt.config.ts` (`flamme.local`).
 * Forwarded to `createFlamme({ local })` only in browser runtime; SSR requests stay request-scoped
 * and never attach a local-first store.
 */
export interface NuxtLocalOptions {
  /** The storage key of the persisted snapshot. Default `'flamme.local.v1'`. */
  readonly key?: string;
  /** The backoff of a retryable transport failure. */
  readonly retry?: NuxtLocalRetryOptions;
  /** Attempts before a retryable failure parks the entry. Default `Infinity`. */
  readonly maxAttempts?: number;
  /** Signed-in user id, `null` when signed out. */
  readonly user?: string | null;
  /** Default time-to-live for persisted query data in milliseconds, measured from the fetch. */
  readonly maxAge?: number;
  /** Per-query `maxAge` overrides (milliseconds) by operation name. */
  readonly queryMaxAge?: Readonly<Record<string, number>>;
  /** Maximum persisted snapshot size in UTF-8 bytes; drops expired then LRU, never pending mutations. */
  readonly maxBytes?: number;
}

/** The `flamme` key of `nuxt.config.ts`. */
export interface ModuleOptions {
  /**
   * The GraphQL endpoint the client posts to. Default `/graphql`. A relative endpoint is served by
   * the app's own server (a Nitro route): on the server, Nuxt's `$fetch` calls it in process.
   *
   * `runtimeConfig.public.flamme.endpoint` (`NUXT_PUBLIC_FLAMME_ENDPOINT`) overrides it at runtime.
   */
  readonly endpoint?: string;
  /**
   * The endpoint of each client of a multi-client project (`clients` in `flamme.config.ts`), by
   * client name. A client with no entry posts to {@link endpoint}.
   */
  readonly endpoints?: Readonly<Record<string, string>>;
  /**
   * Optional server-only GraphQL endpoint used during SSR (for example, an internal cluster URL
   * while browsers use {@link endpoint}). Stored in server-private `runtimeConfig.flamme.ssrEndpoint`
   * (`NUXT_FLAMME_SSR_ENDPOINT`) and never exposed to the browser bundle. Add its origin to
   * {@link forwardHeadersTo} if SSR requests should forward cookies/authorization headers to it.
   */
  readonly ssrEndpoint?: string;
  /**
   * Optional per-client server-only endpoints for multi-client projects, stored in server-private
   * `runtimeConfig.flamme.ssrEndpoints`. Falls back to {@link ssrEndpoint}, then {@link endpoints}.
   */
  readonly ssrEndpoints?: Readonly<Record<string, string>>;
  /**
   * The headers of the incoming request a server request forwards to the endpoint. Default
   * `['cookie', 'authorization']`. They go only to an endpoint on the app's own origin (a relative
   * endpoint, or an absolute one on the incoming request's origin) and to the origins in
   * {@link forwardHeadersTo}; an endpoint anywhere else receives none of them.
   */
  readonly forwardHeaders?: readonly string[];
  /**
   * Origins besides the app's own that also receive the forwarded headers
   * (`['https://api.example.com']`). Empty by default: an app opts in per origin to sending its
   * users' credentials to another service.
   */
  readonly forwardHeadersTo?: readonly string[];
  /** The Flamme config file, relative to the Nuxt root. Default `flamme.config.ts`. */
  readonly configFile?: string;
  /**
   * Whether `NuxtLink`'s prefetch also warms the target page's reads (`prefetchRoute`), so a click
   * on a link that was prefetched is a cache read. Default `true`; `NuxtLink`'s own `prefetchOn`
   * decides when a link prefetches (on visibility by default, on interaction when configured).
   */
  readonly prefetchLinks?: boolean;
  /**
   * Registers the Flamme GraphQL inspector inside Vue DevTools and Nuxt DevTools in development
   * builds. Default `true`; always tree-shaken (0 bytes) in production builds.
   */
  readonly devtools?: boolean;
  /**
   * Opt-in local-first persistence (`@flamme-graphql/local`) in the browser. `true` enables
   * browser defaults (`browserAdapter()`, key `'flamme.local.v1'`); an object configures storage
   * key, TTL (`maxAge`/`queryMaxAge`), size budget (`maxBytes`), retry backoff, and user scope.
   * Never enabled on SSR requests. Default `false`.
   */
  readonly local?: boolean | NuxtLocalOptions;
}

/** The composables the module auto-imports, and the package each comes from. */
const IMPORTS: readonly { readonly name: string; readonly from: string }[] = [
  { name: 'fragmentProp', from: '@flamme-graphql/vue' },
  { name: 'useQuery', from: '@flamme-graphql/vue' },
  { name: 'useFragment', from: '@flamme-graphql/vue' },
  { name: 'useFragments', from: '@flamme-graphql/vue' },
  { name: 'usePaginatedFragment', from: '@flamme-graphql/vue' },
  { name: 'useMutation', from: '@flamme-graphql/vue' },
  { name: 'useSubscription', from: '@flamme-graphql/vue' },
  { name: 'useSyncStatus', from: '@flamme-graphql/vue' },
  { name: 'useAwaitedQuery', from: '@flamme-graphql/vue' },
  { name: 'useFlamme', from: '@flamme-graphql/vue' },
  { name: 'usePageQuery', from: '@flamme-graphql/router/auto' },
  { name: 'useRouteQuery', from: '@flamme-graphql/router' },
];

const module: NuxtModule<ModuleOptions> = defineNuxtModule<ModuleOptions>({
  meta: {
    name: '@flamme-graphql/nuxt',
    configKey: 'flamme',
    compatibility: { nuxt: '>=5.0.0-alpha.0' },
  },
  defaults: {
    endpoint: '/graphql',
    forwardHeaders: ['cookie', 'authorization'],
    prefetchLinks: true,
    devtools: true,
    local: false,
  },
  async setup(options, nuxt) {
    const logger = useLogger('flamme');
    const resolver = createResolver(import.meta.url);
    const root = nuxt.options.rootDir;
    const pagesDirectory = resolve(nuxt.options.srcDir, nuxt.options.dir.pages);
    const pagesDir = toPosix(relative(root, pagesDirectory));
    const layoutsDirectory = resolve(nuxt.options.srcDir, nuxt.options.dir.layouts);
    const layoutsDir = toPosix(relative(root, layoutsDirectory));
    const ignore = nuxt.options.ignore;
    for (const pattern of [`${pagesDir}/**/*.page.ts`, `${layoutsDir}/**/*.layout.ts`]) {
      if (!ignore.includes(pattern)) {
        ignore.push(pattern);
      }
    }
    const pluginOptions: FlammePluginOptions = {
      config: { projectDir: root },
      ...(options.configFile === undefined ? {} : { configFile: options.configFile }),
      plugins: [{ name: 'flamme:nuxt', compiler: nuxtRoutingPlugin(pagesDir, layoutsDir) }],
    };
    const config: ResolvedConfig = await loadConfig(root, {
      ...(options.configFile === undefined ? {} : { configFile: options.configFile }),
      extraPlugins: [nuxtRoutingPlugin(pagesDir, layoutsDir)],
    });
    const runtimeDir = config.runtimeDir;

    nuxt.options.alias['$flamme'] = runtimeDir;
    nuxt.options.build.transpile.push(resolver.resolve('./runtime'));

    const publicConfig: Record<string, unknown> = { ...nuxt.options.runtimeConfig.public };
    const configured: unknown = publicConfig['flamme'];
    nuxt.options.runtimeConfig.public['flamme'] = {
      endpoint: options.endpoint ?? '/graphql',
      endpoints: { ...options.endpoints },
      ...(typeof configured === 'object' && configured !== null ? configured : {}),
    };
    const configuredServer: unknown = nuxt.options.runtimeConfig['flamme'];
    nuxt.options.runtimeConfig['flamme'] = {
      ssrEndpoint: options.ssrEndpoint ?? '',
      ssrEndpoints: { ...options.ssrEndpoints },
      ...(typeof configuredServer === 'object' && configuredServer !== null
        ? configuredServer
        : {}),
    };

    addVitePlugin(() => flamme(pluginOptions), { prepend: true });

    const clients =
      config.clients === undefined ? undefined : clientsOf(config).map((client) => client.name);
    const nuxtDevtools = nuxt.options.devtools;
    const devtoolsEnabled =
      options.devtools !== false &&
      (typeof nuxtDevtools === 'boolean' ? nuxtDevtools : nuxtDevtools.enabled);
    addTemplate({
      filename: 'flamme.mjs',
      getContents: () =>
        clientTemplate({
          clients,
          forwardHeaders: options.forwardHeaders ?? ['cookie', 'authorization'],
          forwardHeadersTo: options.forwardHeadersTo ?? [],
          prefetchLinks: options.prefetchLinks ?? true,
          devtools: devtoolsEnabled,
          ...(options.local === undefined ? {} : { local: options.local }),
        }),
    });
    addPlugin({ src: resolver.resolve('./runtime/plugin'), mode: 'all' });
    addServerHandler({
      middleware: true,
      handler: resolver.resolve('./runtime/nitro-middleware'),
    });
    addImports(IMPORTS.map((entry) => ({ name: entry.name, from: entry.from })));

    nuxt.hook('imports:extend', async (imports) => {
      const barrel =
        (await barrelImports(runtimeDir, clients)) ??
        (await generateProject(root, pluginOptions).then(() => barrelImports(runtimeDir, clients)));
      imports.push(...(barrel ?? []));
    });

    nuxt.hook('pages:resolved', (pages) => {
      stampPages(pages, pagesDirectory);
    });

    nuxt.hook('prepare:types', ({ tsConfig }) => {
      const generated = toPosix(relative(nuxt.options.buildDir, runtimeDir));
      tsConfig.include ??= [];
      tsConfig.include.push(`${generated}/**/*.ts`);
      const mappers = Reflect.get(tsConfig, 'contentMappers');
      const existing: unknown[] = Array.isArray(mappers) ? mappers : [];
      const hasFlamme = existing.some(
        (entry) =>
          entry === '@flamme-graphql/content-mapper' ||
          (typeof entry === 'object' &&
            entry !== null &&
            Reflect.get(entry, 'package') === '@flamme-graphql/content-mapper'),
      );
      if (!hasFlamme) {
        Reflect.set(tsConfig, 'contentMappers', [
          ...existing,
          { package: '@flamme-graphql/content-mapper', extensions: ['.gql', '.graphql'] },
        ]);
      }
    });

    const preparing: unknown = Reflect.get(nuxt.options, '_prepare');
    if (preparing === true) {
      nuxt.hook('modules:done', async () => {
        await generateProject(root, pluginOptions);
        logger.success(`Flamme artifacts generated in ${toPosix(relative(root, runtimeDir))}.`);
      });
    }

    logger.debug(`Flamme pages: ${pagesDir} (payload key "${PAYLOAD_KEY}").`);
  },
});

export default module;

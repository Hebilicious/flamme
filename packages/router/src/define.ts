/**
 * The runtime half of filesystem routing (REQ-1, REQ-3): what the generated `$flamme/routes` module
 * and `@flamme/router/auto` call.
 *
 * The generated module is a **flat** list of {@link FlammeRoute} records with a `parent` name, so it
 * stays a pure data table. `defineFlammeRoutes` nests that list for vue-router and materialises each
 * record's loaders against the app's client, which is the step that fills `meta.loaders` and turns
 * the generator's `{ artifact, params }` plan into a real {@link RouteQueryLoader}.
 */

import { defineAsyncComponent, defineComponent, h } from 'vue';

import { stableStringify } from '@flamme/runtime';
import type {
  Artifact,
  ArtifactData,
  ArtifactInput,
  Client,
  QueryOptions,
  QueryResult,
} from '@flamme/runtime';
import type { RouteLocationNormalizedLoaded, RouteRecordRaw } from 'vue-router';

import { queryLoader, type RouteQueryLoader } from './loader.js';
import { resolveRouteVariables, type RouteParamSource } from './variables.js';

/** The `meta.loaders` payload a generated route carries: one factory per document. */
export interface FlammeLoaderDefinition {
  /** Builds the loader for one client. Called once per route, at router-creation time. */
  readonly load: (client: Client) => RouteQueryLoader<unknown>;
  /**
   * The handle of a named document (`+page.<handle>.gql`), or `undefined` for the page's primary
   * document. {@link defineFlammeRoutes} collects the handled loaders into `meta.documents`, which is
   * what `usePageQuery({ document })` reads.
   */
  readonly handle?: string | undefined;
}

/** The `meta` a generated record carries: its kind and its materialised loaders. */
export interface FlammeRouteMeta {
  /** `'page'` or `'layout'`; `usePageQuery` only ever returns a page's loader. */
  readonly flamme: 'page' | 'layout';
  /** The loaders the navigation guard runs, filled in by {@link defineFlammeRoutes}. */
  readonly loaders: readonly RouteQueryLoader<unknown>[];
  /** The handled loaders, keyed by handle; a route with one document carries none. */
  readonly documents?: Readonly<Record<string, RouteQueryLoader<unknown>>>;
  /** The handled loaders a test kept out of the guard's list (`meta.pageLoaders`'s counterpart). */
  readonly pageDocuments?: Readonly<Record<string, RouteQueryLoader<unknown>>>;
}

/**
 * One generated route record: a vue-router `RouteRecordRaw` plus the two generator conventions,
 * `parent` and `loaders`. Both are consumed by {@link defineFlammeRoutes} and neither reaches
 * vue-router.
 */
export interface FlammeRoute {
  /** Unique name; also the key of the generated `pages` map. */
  readonly name: string;
  /** Absolute path (`/:id`, `/teams/:teamId`). */
  readonly path: string;
  /** The component to render. */
  readonly component: NonNullable<RouteRecordRaw['component']>;
  /** The name of the record this one nests under; `undefined` at the top level. */
  readonly parent?: string | undefined;
  /** The route's param names, for the generated `pages` map and for tests. */
  readonly params?: readonly string[] | undefined;
  /** The record's kind and its loader factories. */
  readonly meta: {
    /** `'page'` or `'layout'`. */
    readonly flamme: 'page' | 'layout';
  };
  /** A pathless layout's redirect to its own index page. */
  readonly redirect?: string | undefined;
  /**
   * The layout the record renders itself, for a page whose nearest ancestor layout has no record of
   * its own (a pathless `+layout.vue` with no page it owns). `defineFlammeRoutes` composes it around
   * the component with `h(layout, null, { default: () => h(component) })`.
   */
  readonly layout?: NonNullable<RouteRecordRaw['component']> | undefined;
  /** The loader factories, in declaration order. */
  readonly loaders?: readonly FlammeLoaderDefinition[] | undefined;
  /**
   * The loader factories the record keeps but the navigation guard must not run. The generator never
   * emits this; a test uses it to mount a page on a cold cache and watch the page's own read fill in
   * (`research/routing-report.md`, behaviour 6). `defineFlammeRoutes` materialises it into
   * `meta.pageLoaders`, which `usePageQuery()` reads before `meta.loaders`.
   */
  readonly unattachedLoaders?: readonly FlammeLoaderDefinition[] | undefined;
}

/** A page's query as a route loader: the loader itself, bound to one client. */
export type PageLoader = RouteQueryLoader<unknown>;

/**
 * Materialises one generated loader definition: a `queryLoader` whose variables come from the
 * route's params, coerced by the document's own variable types.
 *
 * ```ts
 * // what the generated module writes, once per document a page declares
 * createPageLoader(client, Info, [{ variable: 'id', param: 'id', coercion: 'int' }])
 * ```
 *
 * The loader carries {@link RouteQueryDefinition}, so a page renders exactly the same read through
 * `usePageQuery()` without naming the document (REQ-1).
 */
export function createPageLoader<A extends Artifact<'query'>>(
  client: Client,
  artifact: A,
  params: readonly RouteParamSource[],
  policy?: Parameters<typeof queryLoader<A>>[0]['policy'],
): RouteQueryLoader<ArtifactData<A>> {
  return queryLoader<A>({
    client: deduped(client),
    artifact,
    variables: (route: RouteLocationNormalizedLoaded) => routeVariables<A>(params, route),
    ...(policy === undefined ? {} : { policy }),
  });
}

/**
 * The variables of one navigation, re-typed as the artifact's own input.
 *
 * The resolver works in `Variables` (the runtime's `Readonly<Record<string, unknown>>`) because the
 * param names and the document's variables are only known at generation time; the phantom
 * `ArtifactInput<A>` is what `queryLoader` wants back, and the generator guarantees the keys are the
 * document's own.
 */
function routeVariables<A extends Artifact<'query'>>(
  params: readonly RouteParamSource[],
  route: RouteLocationNormalizedLoaded,
): ArtifactInput<A> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a generated param list names the document's own variables, which the phantom type carries
  return resolveRouteVariables(params, route.params) as ArtifactInput<A>;
}

/** One deduped view per real client, shared by every loader generated for that client. */
const dedupedClients = new WeakMap<Client, Client>();

/**
 * A client whose `query` shares an in-flight call with an identical one.
 *
 * `Client.query` is a one-shot: it opens a lifecycle, waits for the result and disposes it, so two
 * overlapping calls for the same `(document, variables)` are two wire requests. vue-router's
 * navigation guard can ask the same loader twice for one navigation (`setupLoaderGuard` unions each
 * matched record's loader set into the target's set, and `record.meta[LOADER_SET_KEY]` keeps what a
 * previous navigation put there, `dist/navigation-guard-*.js`), so the second call would be a second
 * request for data the first is already fetching. This wrapper keys by the artifact hash and the
 * resolved variables, so the duplicate joins the first call.
 *
 * The table is per client and an entry is dropped as soon as its call settles: a later navigation
 * with the same variables is the cache's decision, which is what keeps back and forward free while
 * `CacheAndNetwork` can still refetch.
 */
function deduped(client: Client): Client {
  const existing = dedupedClients.get(client);
  if (existing !== undefined) {
    return existing;
  }
  const pending = new Map<string, Promise<QueryResult>>();
  const view = new Proxy(client, {
    get(target, property, receiver): unknown {
      if (property !== 'query') {
        return Reflect.get(target, property, receiver);
      }
      return (artifact: Artifact<'query'>, options: QueryOptions = {}): Promise<QueryResult> => {
        const key = `${artifact.hash}::${stableStringify(options.variables ?? {})}`;
        const shared = pending.get(key);
        if (shared !== undefined) {
          return shared;
        }
        const call = target
          .query(artifact, options)
          .finally(() => {
            pending.delete(key);
          });
        pending.set(key, call);
        return call;
      };
    },
  });
  dedupedClients.set(client, view);
  return view;
}

/** One route record and the records nested under it, as {@link defineFlammeRoutes} builds them. */
interface Nested {
  readonly record: RouteRecordRaw;
  readonly children: Nested[];
}

/**
 * Nests a flat generated route table for vue-router and binds every loader to `client`.
 *
 * A `parent` that names no record is a generator bug, not a user error, so it throws: silently
 * dropping the record would ship a route the app cannot reach.
 *
 * ```ts
 * const routes = defineFlammeRoutes(generated, client) // -> RouteRecordRaw[]
 * ```
 */
export function defineFlammeRoutes(
  routes: readonly FlammeRoute[],
  client?: Client,
): RouteRecordRaw[] {
  const byName = new Map<string, FlammeRoute>();
  for (const route of routes) {
    byName.set(route.name, route);
  }
  for (const route of routes) {
    if (route.parent !== undefined && !byName.has(route.parent)) {
      throw new Error(
        `The generated route "${route.name}" nests under "${route.parent}", which does not exist ` +
          '(FLM4012). Re-run `flamme generate`; the generated tree is stale or hand-edited.',
      );
    }
  }

  const childrenOf = new Map<string | undefined, FlammeRoute[]>();
  for (const route of routes) {
    const list = childrenOf.get(route.parent) ?? [];
    list.push(route);
    childrenOf.set(route.parent, list);
  }

  const build = (route: FlammeRoute): Nested => {
    const nested = (childrenOf.get(route.name) ?? []).map(build);
    // Each definition is materialised exactly once: the guard's list and the handle map share the
    // loader instance, which is what keeps one request per document.
    const materialise = (
      definitions: readonly FlammeLoaderDefinition[] | undefined,
    ): RouteQueryLoader<unknown>[] =>
      client === undefined ? [] : (definitions ?? []).map((definition) => definition.load(client));
    const loaders = materialise(route.loaders);
    const documents = documentsOf(route.loaders, loaders);
    // A page may carry its own layout (a pathless `+layout.vue` that owns no page): the layout is
    // composed around the page here, so the record keeps one component and the layout still wraps
    // the page's `<router-view>` position.
    //
    // The composition is a real component object, not a bare arrow function: vue-router treats any
    // function without `displayName`/`props` as a **lazy** component and calls it for a promise, so
    // a functional wrapper would be mistaken for one more dynamic import. Each side is resolved to
    // a component once, here, so a re-render does not create a new async component (which would
    // remount the subtree).
    const component =
      route.layout === undefined ? route.component : composeLayout(route.component, route.layout);
    const unattached = materialise(route.unattachedLoaders);
    const unattachedDocuments = documentsOf(
      route.unattachedLoaders,
      unattached,
    );
    const record: RouteRecordRaw = {
      name: route.name,
      path: route.path,
      component,
      meta: {
        flamme: route.meta.flamme,
        loaders,
        ...(documents === undefined ? {} : { documents }),
        ...(client === undefined || route.unattachedLoaders === undefined
          ? {}
          : { pageLoaders: unattached }),
        ...(unattachedDocuments === undefined ? {} : { pageDocuments: unattachedDocuments }),
      },
      ...(route.redirect === undefined ? {} : { redirect: route.redirect }),
      ...(nested.length === 0 ? {} : { children: nested.map((child) => child.record) }),
    };
    return { record, children: nested };
  };

  return (childrenOf.get(undefined) ?? []).map((route) => build(route).record);
}

/**
 * The handled loaders of one record, keyed by handle, or `undefined` when none carries one.
 *
 * The generated table only emits `handle` for a named document (`+page.<handle>.gql`), so a route
 * with one document produces no map and its record stays exactly the shape it always had. The
 * loaders are the already-materialised ones, in `definitions` order, so a handled document is never
 * built twice.
 */
function documentsOf(
  definitions: readonly FlammeLoaderDefinition[] | undefined,
  loaders: readonly RouteQueryLoader<unknown>[],
): Readonly<Record<string, RouteQueryLoader<unknown>>> | undefined {
  const documents: Record<string, RouteQueryLoader<unknown>> = {};
  let any = false;
  (definitions ?? []).forEach((definition, index) => {
    const loader = loaders[index];
    if (definition.handle === undefined || loader === undefined) {
      return;
    }
    any = true;
    documents[definition.handle] = loader;
  });
  return any ? documents : undefined;
}

/**
 * A route component as something `h()` can render.
 *
 * The generated table hands every record a **lazy** component (`() => import('...')`), which
 * vue-router resolves itself but `h()` does not: it would call the loader as a functional component
 * and render the promise. `defineAsyncComponent` is what turns the loader back into a component, and
 * it is applied only to a raw loader — a function of no arguments that is not already an async
 * component (`__asyncLoader`). An eagerly imported SFC is an object and passes through untouched.
 */
function renderable(
  component: NonNullable<RouteRecordRaw['component']>,
): NonNullable<RouteRecordRaw['component']> {
  if (typeof component !== 'function' || '__asyncLoader' in component || component.length > 0) {
    return component;
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a zero-argument function that is not an async component is the generated `() => import(...)` loader
  const loader = component as unknown as () => Promise<{
    readonly default: NonNullable<RouteRecordRaw['component']>;
  }>;
  // `defineAsyncComponent` unwraps the module the loader resolves, which is the component the
  // record declared, so its return already satisfies the record's field type.
  return defineAsyncComponent(loader);
}

/**
 * The one component a page renders when it carries its own layout: the layout with the page in its
 * default slot, both resolved from whatever the generated table imported.
 */
function composeLayout(
  page: NonNullable<RouteRecordRaw['component']>,
  layout: NonNullable<RouteRecordRaw['component']>,
): NonNullable<RouteRecordRaw['component']> {
  const resolvedLayout = renderable(layout);
  const resolvedPage = renderable(page);
  return defineComponent({
    name: 'FlammeComposedLayout',
    setup() {
      return () => h(resolvedLayout, null, { default: () => h(resolvedPage) });
    },
  });
}

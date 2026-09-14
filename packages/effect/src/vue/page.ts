/**
 * Page queries: from a generated `+page.gql` loader to an atom.
 *
 * A page declares `query Info` in `+page.gql`; the compiler generates the artifact and the route's
 * loader, and `defineFlammeRoutes` materialises that loader into the record's `meta.loaders` (or
 * `meta.pageLoaders`). The loader runs during navigation and writes the cache. The atom layer needs
 * nothing else: {@link pageSourceOf} finds the loader the route record carries, and the query atom
 * for its artifact and its variables reads the entry the loader wrote.
 *
 * {@link PageQuerySource} is the shape of that loader, declared structurally so this package needs no
 * dependency on `@flamme/router`. A generated `RouteQueryLoader` satisfies it as written.
 */
import { inject } from 'vue';
import { matchedRouteKey, useRoute } from 'vue-router';
import type { RouteLocationNormalizedLoaded, RouteRecordNormalized } from 'vue-router';

import type { Artifact, CachePolicy, Variables } from '@flamme/runtime';

import { useFlammeAtoms } from './app.js';
import { isRecord } from './keys.js';
import type { QueryAtom } from './query.js';

/**
 * The pages an app declares, as a type registry.
 *
 * `usePageAtom()` finds its loader at runtime through the route record, so the only way to type its
 * data is a declaration the app owns:
 *
 * ```ts
 * declare module '@flamme/effect/vue' {
 *   interface FlammePageRegistry {
 *     readonly '[[id]]': SpeciesData
 *   }
 * }
 * ```
 *
 * An app that never declares it has no page query to type (`never`), and `usePageAtom()` still
 * works: it reports the missing loader at runtime. A page that prefers exact types without the
 * declaration passes its own loader to `usePageAtom(loaders.info)`, which infers them.
 */
export interface FlammePageRegistry {}

/**
 * What a page-query atom needs from a route loader: the artifact, how a route maps to its variables,
 * and the two options that decide whether and how the request runs.
 *
 * `RouteQueryLoader` from `@flamme/router` satisfies this as written, which is what keeps the two
 * packages independent: the loader stays the router's, the atom stays this package's, and they agree
 * on the cache key because both go through the same client.
 */
export interface PageQuerySource<TData> {
  /** The generated query artifact this loader runs. */
  readonly artifact: Artifact<'query', TData>;
  /** The variables for a resolved route, exactly as the loader resolves them. */
  readonly variables: (route: RouteLocationNormalizedLoaded) => Variables;
  /** The policy this loader's request uses, or `undefined` for the artifact's own. */
  readonly policy: CachePolicy | undefined;
  /** The predicate that skips the request, or `undefined` when the loader always runs. */
  readonly enabled: ((route: RouteLocationNormalizedLoaded) => boolean) | undefined;
}

/**
 * `true` for a value shaped like a route query loader. A loader is a **function** carrying its
 * read's definition (`RouteQueryLoader` is `QueryLoader & RouteQueryDefinition`), so a callable with
 * an `artifact` and a `variables` function is one. The route's `meta` is untyped, so this is the one
 * runtime check the page path performs; the caller's `TData` is what the generated page registry (or
 * the loader the app passed) declares for this route, which is the same assertion
 * `@flamme/router/auto` makes when it reads the loader out of `meta`.
 */
export function isPageQuerySource<TData>(value: unknown): value is PageQuerySource<TData> {
  if (value === null || (typeof value !== 'object' && typeof value !== 'function')) {
    return false;
  }
  const artifact: unknown = Reflect.get(value, 'artifact');
  const variables: unknown = Reflect.get(value, 'variables');
  return typeof artifact === 'object' && artifact !== null && typeof variables === 'function';
}

/**
 * The page loader of the route currently rendering: the loader of the record that renders the
 * calling component, or, for a component outside a `<RouterView>`, the deepest matched record whose
 * `meta.flamme` is `'page'`.
 *
 * The first half is what keeps a page and a **route group** independent: a group
 * (`(types)/+page.vue`) is a nested record at the parent's URL, and both components call
 * `usePageAtom()` with no loader. The record that renders each of them is the one whose document
 * that atom reads, so the parent cannot resolve the group's loader even though the group's record is
 * the deeper one. `own` is that record, read by {@link usePageAtom} in the component's `setup` with
 * {@link ownRecord}; a caller with only a route (a test, a tool) omits it and gets the fallback.
 *
 * `meta.pageLoaders` is read before `meta.loaders` for the same reason `usePageQuery` reads it
 * first: it holds a page's own loader when the navigation guard must not run it (a cold-cache
 * mount), and the page still renders through it. Layout records are skipped, so a page and its
 * layout may each declare a query.
 */
export function pageSourceOf<TData>(
  route: RouteLocationNormalizedLoaded,
  own?: RouteRecordNormalized,
): PageQuerySource<TData> {
  if (own !== undefined) {
    const source = sourceInRecord<TData>(own.meta);
    if (source !== undefined) {
      return source;
    }
  }
  for (const record of [...route.matched].toReversed()) {
    const source = sourceInRecord<TData>(record.meta);
    if (source !== undefined) {
      return source;
    }
    if (isRecord(record.meta) && record.meta['flamme'] === 'page') {
      throw new Error(
        `The route "${record.path}" is a page but carries no loader (FLM4014). A page declares its ` +
          'query with a colocated `+page.gql` (or a `+page.ts` "Page" export); a page with no query ' +
          'reads no atom.',
      );
    }
  }
  throw new Error(
    `No page record was found for "${route.path}" (FLM4014). Call usePageAtom() from a component ` +
      'rendered by a generated route, and install the router with `createFlammeRouter()`.',
  );
}

/**
 * The loader one record's own `meta` carries, or `undefined` when the record is not a page or
 * carries none.
 */
function sourceInRecord<TData>(meta: unknown): PageQuerySource<TData> | undefined {
  if (!isRecord(meta) || meta['flamme'] !== 'page') {
    return undefined;
  }
  for (const member of ['pageLoaders', 'loaders'] as const) {
    const list: unknown = meta[member];
    const first: unknown = Array.isArray(list) ? list[0] : undefined;
    if (isPageQuerySource<TData>(first)) {
      return first;
    }
  }
  return undefined;
}

/**
 * The route record that renders the calling component, or `undefined` outside a `<RouterView>`.
 *
 * vue-router's `<RouterView>` provides {@link matchedRouteKey} once per nesting level, and a page
 * with a route group has one at each level: the page record renders the page component and the
 * group record renders the group's. Reading it is what makes the two independent; the deepest-record
 * scan alone would hand the parent the group's document.
 *
 * `@flamme/router/auto` resolves the same key for `usePageQuery()`. The four lines are repeated
 * rather than imported because this package declares the loader contract structurally
 * ({@link PageQuerySource}) and deliberately takes no runtime dependency on `@flamme/router`.
 */
function ownRecord(): RouteRecordNormalized | undefined {
  const record = inject(matchedRouteKey, null);
  return record?.value;
}

/**
 * The current page's query atom, as a getter `useAtom`/`useAtomValue` can take:
 *
 * ```vue
 * <script setup lang="ts">
 * import { useAtomValue } from '@effect/atom-vue'
 * import { usePageAtom, queryData } from '@flamme/effect/vue'
 *
 * const page = usePageAtom()
 * const data = useAtomValue(() => queryData(page()))
 * </script>
 * ```
 *
 * The getter form matters: it re-reads the route's params on every access, so a param change selects
 * the atom for the new variables (a cache read, not a second request for data the loader already
 * fetched). Pass a loader to type the result exactly; without one the app's
 * {@link FlammePageRegistry} declaration is the type.
 */
export function usePageAtom<TData = FlammePageRegistry[keyof FlammePageRegistry]>(
  source?: PageQuerySource<TData>,
): () => QueryAtom<TData> {
  const atoms = useFlammeAtoms();
  const route = useRoute();
  // the record that renders this component, read once: `inject` only works during `setup`, and the
  // getter this returns runs later
  const own = ownRecord();
  return () => atoms.page(source ?? pageSourceOf<TData>(route, own), route);
}

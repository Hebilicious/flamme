# Filesystem routing and automatic loaders

Slice: `slice/contracts`. Scope: `packages/router`, `packages/vite`, `apps/pokedex`, one optional
member in `packages/core/src/config.ts`. Nothing under `docs/**`, `packages/runtime` or
`packages/vue` was edited.

The complaint this answers, verbatim: *"data loader and routing is still not properly integrated. We
want to have filesystem routing, and have dataloader work invisibly based on convention/configuration
instead of manual wrangling."*

Before this slice the Pokedex app hand-wrote its route table, built loaders with
`createRouteLoaders(client)`, attached them to `meta.loaders`, passed the loader into
`useRouteQuery(loader)` and mapped `route.params.id` to `variables.id` by hand. All four of those
wiring steps are now the compiler's, and the call site is
`const { data, fetching, errors, loadNextPage, pageInfo } = usePageQuery()`.

---

## 1. The conventions as implemented

### 1.1 File patterns → routes

`src/pages/**` (configurable through `routing.pagesDir`) is the route table.

| File (under the pages root)      | Route path          | Route name         | Params                |
| -------------------------------- | ------------------- | ------------------ | --------------------- |
| `index.vue`                      | `/`                 | `index`            | –                     |
| `about.vue`                      | `/about`            | `about`            | –                     |
| `about/index.vue`                | `/about`            | `about`            | –                     |
| `[id].vue` or `:id.vue`          | `/:id`              | `[id]`             | `id` (required)       |
| `[[id]].vue` or `:id?.vue`       | `/:id?`             | `[[id]]`           | `id` (optional)       |
| `[...rest].vue` or `:rest(.*).vue` | `/:rest(.*)*`     | `[...rest]`        | `rest` (catch-all)    |
| `teams/index.vue`                | `/teams`            | `teams`            | –                     |
| `teams/[teamId].vue`             | `/teams/:teamId`    | `teams.[teamId]`   | `teamId`              |
| `[region]/[id].vue`              | `/:region/:id`      | `[region].[id]`    | `region`, `id`        |
| `404.vue` or `[...notFound].vue` | `/:pathMatch(.*)*`  | `not-found`        | `pathMatch`           |
| `shop/404.vue`                   | `/shop/:pathMatch(.*)*` | `shop.not-found` | `pathMatch`          |
| `+layout.vue`                    | wraps its directory’s pages (see 1.4) | `+layout`, `teams.+layout` | –    |
| `+page.gql`                      | the colocated query document of the page in its directory | – | – |
| `+layout.gql`                    | the colocated query document of `+layout.vue` in its directory | – | – |

`[param]` is the **canonical** spelling and `:param` is an accepted alias (`packages/router/src/conventions.ts`
documents both; the planner canonicalises to the bracketed form for route names). A directory whose
name is dynamic nests like any other (`[region]/[id].vue` → `/:region/:id`).

The catch-all is always a **top-level** record with the route’s own absolute path: vue-router only
matches a `*` parameter at the end of a path, so a catch-all nested under a layout would never match.
A `404.vue` beside `index.vue` is the record for `/` and the root layout’s children include it.

### 1.2 How a page’s document is discovered

A page’s query may live in any of the three surfaces the compiler already supports:

| Surface          | Where                                                    |
| ---------------- | -------------------------------------------------------- |
| `gql-block`      | a `<gql>…</gql>` block in the `.vue` file                |
| `tag`            | a `graphql()` tagged template in the `.vue` file         |
| `script`         | a `graphql()` tag in a `<script>`/`<script setup>` block |
| `file`           | the colocated document (`+page.gql`, `+layout.gql`)       |

The generator does **not** rescan sources: it receives the compiler’s own extraction
(`extractProject` in the Vite plugin; the IR documents’ `document` member in the CLI plugin, so the
CLI path does not even re-extract). A page’s own query is the **first `query` operation** of a
document that belongs to the page; **fragments and mutations are never loaders** (the Pokedex page
declares a `ToggleFavorite` mutation in the same file, and it produces no loader).

Colocated documents attach as follows: `+page.gql` in directory `d` belongs to the page of `d`
(`d/index.vue`, or `d/<name>.vue` for the `d/<name>/+page.gql` spelling); `+layout.gql` in `d`
belongs to `d/+layout.vue`. `src/pages/+layout.gql` is therefore the layout’s query, not the index
page’s.

**A conventional project never lists those documents in `include`.** The convention owns them, so
`resolveConfig` adds one recursive glob per colocated document name under `routing.pagesDir` (by
default `src/pages/**/+page.gql` and `src/pages/**/+layout.gql`) to the resolved `include`, on top of
whatever the project wrote. A project that narrows `include` to `.vue` files therefore still
compiles the document its page’s loader comes from, and the Pokedex’s `flamme.config.ts` does not
mention `+page.gql` at all. Two consequences worth stating:

- Only the **convention’s** names are added. A hand-written `import Docs from './docs.gql'` is the
  project’s own input and still needs its own glob; the existing `FLM1017` diagnostic names the file
  and says to add it to `flamme.config.ts`, which is the right answer there.
- A `pagesDir` that escapes the project (`../pages`) or a document name that is a path rather than a
  file name adds nothing: the convention only claims what it can name (see
  `withRoutingDocuments` in `packages/core/src/config.ts`).

When a file declares **more than one** query document, `routing.document` decides which one is
expected — `'colocated' | 'tag' | 'gql-block' | 'auto'` (default `auto`, which prefers the `<gql>`
block) — and a warning (`FLM3004`) names both documents either way, so the choice is never silent.

### 1.3 Params → variables, and the coercion rule

Variables come from the route’s params **by name**, coerced from the variable’s GraphQL type as the
compiler knows it (`document.raw` is parsed with `graphql.parse`, so the type is the document’s own):

| GraphQL variable type | JS value of the param |
| --------------------- | --------------------- |
| `Int` | `Number(value)`, kept only when it is an integer (`"1.5"` is refused, `2` passes through) |
| `Float` | `Number(value)`, kept only when it is finite |
| `Boolean` | `true` for `"true"`/`"1"`, `false` for `"false"`/`"0"` |
| `String`, `ID` | the value as it arrived (`"7"` → `"7"`) |
| a custom scalar with `scalars: { X: { type: 'number' \| 'boolean' \| 'string' } }` | that type’s column |
| a list type `[T!]!`, or an unknown scalar | passed through unchanged (the runtime’s marshaling decides) |

Two rules make the common cases invisible:

- A param that **cannot** be coerced is **dropped**, so the document’s own default applies
  (`/bulbasaur` for `$id: Int! = 1` loads Pokémon 1, and `NaN` never reaches the wire).
- An **absent** optional param is dropped the same way, so a non-null variable with a default is
  never sent `null` (`/` for `[[id]].vue` with `$id: Int! = 1`).

Requiredness drives a **generation-time diagnostic**, not a runtime surprise: a non-null variable
with no matching param and no default is `FLM3003`, naming the file, the variable and the route.

**The escape hatch for a mismatched name** is `routing.params`, keyed by the route’s **path pattern**
(the string the generated record carries, not the file name):

```ts
// flamme.config.ts
export default defineConfig({
  routing: {
    params: {
      '/pokemon/:pokemonId': { pokemonId: 'id' }, // read params.pokemonId into $id
    },
  },
})
```

### 1.4 How layouts nest

`+layout.vue` wraps the pages of its own directory and nests the next layout below it, so a page is
wrapped by every layout between the pages root and its own directory. The generator emits a **flat**
table with a `parent` name per record; `defineFlammeRoutes` does the nesting at runtime
(`children: [...]`), which keeps the generated module a data table.

Three cases are worth stating because vue-router is picky about them:

1. **A pathless layout that owns an `index.vue`** is the record for `/`; its index child takes the
   empty segment, which vue-router matches together with the parent (measured: parent `/` + child
   `''` renders the child inside the layout’s `<router-view>`).
2. **A pathless layout with no index page** is still the record for `/`, and `/` **redirects** to the
   root page that owns a static spelling: a static sibling (`/about`), a sibling layout
   (`/teams`), or a dynamic page at its **variable default** (`[[id]].vue` with `$id: Int! = 1` is
   `/1`). A root page whose only spelling is dynamic and has no default leaves the layout with no
   record at all: the page becomes a top-level record and renders the layout itself through
   `meta.layout` (composed with `h(layout, null, { default: () => h(page) })`), and the generator
   warns `FLM3001`.
3. **A page beside a layout of the same directory** (`teams/index.vue` beside `teams/+layout.vue`)
   is that layout’s child, not its sibling: the layout’s directory is searched from the page’s own
   directory, and the page sharing it belongs to it.

---

## 2. The generated module shapes

`flamme()` writes two modules into `<runtimeDir>` (the CLI’s `flamme generate` writes the same two
through `flammeRoutesPlugin()`), and both are only rewritten when their content changes.

### 2.1 `$flamme/routes` — the generated route table (real excerpt, `apps/pokedex/.flamme/routes.ts`)

```ts
// GENERATED by @flamme/vite — do not edit.
//
// The filesystem route table: one record per page (and per layout), with the loader each of
// their documents needs. Edit the pages under 'src/pages' instead.

import {
  createPageLoader,
  defineFlammeRoutes,
  type FlammeRoute,
  type PageData,
} from '@flamme/router/auto'
import Page1 from '../src/pages/+layout.vue'
import Page2 from '../src/pages/[[id]].vue'
import DocInfo from '$flamme/artifacts/Info'

/**
 * The route records, flat: `defineFlammeRoutes` nests them from each record’s parent. …
 */
export const records: readonly FlammeRoute[] = [
  {
    name: '+layout',
    path: '/',
    meta: { flamme: 'layout' },
    component: Page1,
    params: [],
    redirect: '/1',
    loaders: [],
  },
  {
    name: '[[id]]',
    path: '/:id?',
    parent: '+layout',
    meta: { flamme: 'page' },
    component: Page2,
    params: ['id'],
    loaders: [
      {
        load: (client) => createPageLoader(client, DocInfo, [{ variable: 'id', param: 'id', coercion: 'int' }]),
      },
    ],
  },
]

/**
 * What the generator knew about each page: its file, its path, its params and the documents
 * its loader runs. Exported for typed links and for tests, never read by the router.
 */
export const pages = {
  '+layout': { file: 'src/pages/+layout.vue', path: '/', params: [], documents: [] },
  '[[id]]': { file: 'src/pages/[[id]].vue', path: '/:id?', params: ['id'], documents: ['Info'] },
} as const

/**
 * Every page’s own query handle, keyed by route name. …
 */
export const pageQueries = {
  '[[id]]': null as unknown as PageData<typeof DocInfo>,
} as const

declare module '@flamme/router/auto' {
  /**
   * The pages this app declares, as a type registry (REQ-1). `usePageQuery()` is typed against
   * `FlammeGeneratedRoutes[keyof FlammeGeneratedRoutes]`, so a page gets its own query’s data,
   * errors and pagination surface with no type argument at either end.
   */
  interface FlammeGeneratedRoutes {
    readonly '[[id]]': PageData<typeof DocInfo>
  }
}

/**
 * The generated route table, nested by `defineFlammeRoutes` and typed as vue-router records.
 * `createFlammeRouter()` installs this; a caller that needs the flat generated form (a test
 * swapping one page component in) uses `records` above and nests it itself.
 */
export const routes = defineFlammeRoutes(records)

export default routes
```

What each part is for:

| Export | Read by | Why |
| ------ | ------- | --- |
| `records` | tests, tools | the flat table (one record per page/layout) with its loader factories; `defineFlammeRoutes` nests it |
| `routes` (default) | `createFlammeRouter()` | the nested vue-router table, loaders materialised against the app’s client |
| `pages` | app code (typed links), tests | file, path, params and document names per route |
| `pageQueries` | types only | the type carrier for the registry (its values are `null` at runtime) |
| the `declare module` block | TypeScript | fills `FlammeGeneratedRoutes`, which is what makes `usePageQuery()` exact |

Three details worth keeping when the emitter changes:

- The registry is filled with a **module augmentation**, not a global one. `FlammeGeneratedRoutes` is
  declared (and documented) by `@flamme/router/auto`; the generated module is what fills it for one
  app. An earlier revision used `declare global`, which silently left the handle typed `unknown`.
- A loader line stays on one line up to 140 characters and is wrapped beyond that, so a generated
  file is readable without depending on a formatter. The golden test covers both shapes.
- `createPageLoader(client, Doc, [{ variable, param, coercion }])` is the whole runtime contract of a
  generated loader: the document’s artifact, the params to read, the coercions to apply. `required`
  is generation-time metadata only and is not emitted.

### 2.2 `$flamme/auto-routes` — the shim

```ts
// GENERATED by @flamme/vite — do not edit.
//
// Installs the generated route table into @flamme/router/auto. `createFlammeRouter()` imports
// this module dynamically; a build without a generated tree never loads it.

import { setGeneratedRoutes } from '@flamme/router/auto'
import routes from '$flamme/routes'

setGeneratedRoutes(routes)
```

`@flamme/router` cannot statically import a module that does not exist when the package is compiled,
so `createFlammeRouter()` imports this shim dynamically. The Vite plugin answers the specifier from a
virtual module (`$flamme/auto-routes` → `\0flamme:auto-routes`) whose content is read from the
generated file on disk, so the bundler sees a real module and an inspector sees the same bytes.

### 2.3 The two package entries (runtime vs. build tooling)

| Entry | Contains | Consumer |
| ----- | -------- | -------- |
| `@flamme/router/auto` | `createFlammeRouter`, `usePageQuery`, `defineFlammeRoutes`, `createPageLoader`, `setGeneratedRoutes`, the runtime types | the app (browser bundle) and the generated module |
| `@flamme/router/codegen` | `planRoutes`, `emitRoutesModule`, `emitRoutesShim`, the conventions, the variable/coercion helpers | `@flamme/vite` and `flamme.config.ts` (Node) |

The split is load-bearing, not cosmetic: when the generator was exported from `./auto`, the Pokedex
browser bundle pulled `@flamme/core` in and the Vize build failed resolving
`@oxc-parser/binding-wasm32-wasi`. After the split the Vize bundle dropped from **754 kB to 208 kB**
and builds clean.

---

## 3. The auto entry point and the composable

```ts
// packages/router/src/auto.ts — exact signatures
export async function createFlammeRouter(options: FlammeRouterOptions): Promise<FlammeRouter>

export interface FlammeRouterOptions {
  readonly client: Client
  readonly history?: RouterHistory            // defaults to createWebHistory()
  readonly routes?: readonly FlammeRoute[]     // defaults to the generated `$flamme/routes`
}

export interface FlammeRouter {
  readonly router: Router
  readonly dataLoader: () => {
    readonly router: Router
    readonly errors: (typeof QueryLoaderError)[]
  }
}

export function usePageQuery(options?: UsePageQueryOptions): RouteQueryHandle<GeneratedData>

export type UsePageQueryOptions = {           // the same two switches `useRouteQuery` takes
  readonly fetchOnMount?: boolean
  readonly keepPreviousData?: boolean
}

export function defineFlammeRoutes(
  routes: readonly FlammeRoute[],
  client?: Client,
): RouteRecordRaw[]

export function createPageLoader<A extends Artifact<'query'>>(
  client: Client,
  artifact: A,
  params: readonly RouteParamSource[],
  policy?: CachePolicy,
): RouteQueryLoader<ArtifactData<A>>

export function setGeneratedRoutes(routes: readonly FlammeRoute[]): void

export interface FlammeGeneratedRoutes {}      // filled by the generated module
```

- **`createFlammeRouter` is async**, because reading the generated table is a module import. It
  checks the installed table first and only imports the shim when nothing has been installed, so a
  bundle where the shim already ran pays nothing.
- **`usePageQuery()` takes no loader.** It reads the current route’s records (`useRoute().matched`,
  reversed) and returns the deepest record whose `meta.flamme === 'page'` and that carries a loader,
  so a page and its layout may each declare a query and neither call site says which it means. A
  record that keeps a loader out of the guard’s list (`meta.pageLoaders`, used by the Pokedex
  helper’s pending-paint mode) is read too. There is no page loader: it throws `FLM4010` naming the
  route; there is no page record at all: `FLM4010` naming the fix.
- **The handle is `useQuery`’s**, so `data`, `errors`, `fetching`, `partial`, `stale`, `source`,
  `variables`, `connection`, `pageInfo`, `hasNextPage`, `hasPreviousPage`, `loadingNextPage`,
  `loadingPreviousPage`, `loadNextPage`, `loadPreviousPage`, `refetch` and `loaderError` all work as
  they did through `useRouteQuery`.
- **The explicit API is unchanged and stays the escape hatch**: `createRouteLoaders`, `queryLoader`,
  `useRouteQuery`, `prefetch`, `prefetchFragment`, `routeLoadersKey`, `useRouteLoaders`. The Pokedex
  still uses two of them, on purpose: `prefetchFragment` on hover (`src/prefetch.ts`) and
  `useRouteQuery` in the test harness that asserts the loader’s own error surface. The router
  package’s `exports.test.ts` pins that surface.

### 3.1 Target usage (this is what a docs page can print verbatim)

```ts
// src/main.ts — the client is named once
import { DataLoaderPlugin } from '@flamme/router'
import { createFlammeRouter } from '@flamme/router/auto'
import { createApp } from 'vue'
import { createWebHistory } from 'vue-router'
import App from './pages/+layout.vue'
import { createAppClient } from './client.js'

async function start(): Promise<void> {
  const flamme = createAppClient()
  const { router, dataLoader } = await createFlammeRouter({
    client: flamme.client,
    history: createWebHistory(),
  })
  const app = createApp(App)

  app.use(flamme.plugin)
  app.use(DataLoaderPlugin, dataLoader()) // before the router
  app.use(router)
  app.mount('#app')
}

void start()
```

```vue
<!-- src/pages/[[id]].vue — no loader import, no client, no variables getter -->
<script setup lang="ts">
import { usePageQuery } from '@flamme/router/auto'

const { data, fetching, errors, loadNextPage, pageInfo } = usePageQuery()
</script>
```

```ts
// flamme.config.ts — the only configuration the convention needs
import { defineConfig } from '@flamme/core'
import { flammeRoutesPlugin } from '@flamme/vite'

export default defineConfig({
  schemaPath: './server/schema.graphql',
  // Only needed when the CLI (`flamme generate`, `moon run <app>:codegen`) is the codegen driver:
  // it makes the CLI write the same route table the Vite plugin writes.
  plugins: [flammeRoutesPlugin()],
  routing: {
    pagesDir: 'src/pages', // default
    documentFile: '+page.gql', // default
    layoutDocumentFile: '+layout.gql', // default
    document: 'auto', // default: prefer a <gql> block when a page declares two queries
    params: {
      // only when a param name and a variable name disagree
      '/pokemon/:pokemonId': { pokemonId: 'id' },
    },
  },
})
```

---

## 4. The request-count proof

Two suites measure it, both against a **real** `Client` (real cache, real in-flight table, real
subscription), a counting transport and generated-shaped artifacts.

`packages/router/test/auto-requests.test.ts` (fixture documents `Hello` and `SpeciesInfo`, a layout
with a query and a page with a query, plus a fragment child):

| Scenario | Documents needed | Requests measured | Test |
| -------- | ---------------- | ----------------- | ---- |
| Navigate to `/:id` | `Hello` (layout) + `SpeciesInfo` (page) | 2, one per document, both issued during navigation; the page component issues none | `issues the layout and the page request during navigation, and no more` |
| Param arrived as a string, document wants `Int!` | same two | every request carries the **number** (`ids('SpeciesInfo') === [2]`) | `coerces the route param to the document’s variable type` |
| The page’s own handle | – | resolves the **page’s** loader, not the layout’s (`data.species.name === 'Bulbasaur'`, layout `Hello 1`) | `gives the page the page’s loader, not the layout’s` |
| Colocated fragment child | `SpeciesInfo` only | **0 extra** requests: the child reads `NameOnly` through the reference the page’s one request wrote | `renders from the cache the page’s request filled, with zero extra requests` |
| Back, then forward to an already-visited route | `Hello` once, `SpeciesInfo` once per distinct id | **0** on back and **0** on forward | `costs zero requests on back and forward` |
| Change only the param (`/1` → `/2`) | `SpeciesInfo` refetches | exactly **1** new request (`ids === [1, 2]`), layout does not refetch, the page component’s `setup()` ran **once** | `refetches once and updates in place, without remounting the page` |
| A failed page read | – | the navigation resolves, the page’s loader carries the error | `reaches the page’s errors instead of cancelling the navigation` |

`apps/pokedex/test/` measures the same with **real `.vue` pages, real generated artifacts and the
emitted `$flamme/routes`**, through the app’s own `createAppRouter`:

| Pokedex behaviour | Assertion | Test file |
| ----------------- | --------- | --------- |
| the route’s `Info` loader is the generated one and ran during navigation | `router.getRoutes().find(name === '[[id]]').meta.loaders` has length 1; one `Info` request for `/1`, one more for `/2`, none from the component | `test/router-loader.test.ts` |
| the page’s own read is the trigger when the loaders are not attached (`loaders: false`) | one `Info` request, page renders | `test/router-loader.test.ts` |
| a superseded navigation cancels its request | aborted signal, 2 answered of 3 attempted, nothing left loading | `test/router-loader.test.ts` |
| one source of truth per route | `['Info']` for one navigation, still `['Info']` after a flush and a paging click, refetch through the same document | `test/route-query.test.ts` |
| layout fragment + page fragment | `['Favorites', 'Info']` exactly | `test/route-query.test.ts` |
| hover prefetch warms a species, the click costs nothing | 2 requests after the hover, still 2 after the click | `test/route-query.test.ts` |
| route params → variables | `/` → id 1, `/2` → id 2, `/bulbasaur` → id 1, one request each | `test/route-query.test.ts` |
| back navigation | `mock.calls.length` unchanged | `test/route-query.test.ts` |
| the seven acceptance behaviours over real HTTP | counts asserted per behaviour | `test/integration.test.ts` |

Two implementation notes that the counts depend on, both in `packages/router/src/define.ts`:

- **`createPageLoader` dedupes overlapping one-shot queries per client.** `Client.query` is a
  one-shot (it opens a lifecycle, awaits, disposes), so two overlapping calls for the same
  `(document, variables)` are two wire requests. vue-router’s guard can ask the same loader twice for
  one navigation and can carry a previous navigation’s loader set forward, which produced a duplicate
  request per document. The generated loaders therefore query through a per-client `Proxy` whose
  `query` shares an in-flight call by `(artifact.hash, stableStringify(variables))`; the entry is
  dropped the moment it settles, so a later navigation is still the cache’s decision.
- **A failed page read does not cancel the navigation.** `createFlammeRouter().dataLoader()` lists
  `QueryLoaderError` as an expected error, which is what keeps the out-of-range id on the error view.

---

## 5. The Pokedex migration

Deleted:

| File | Was |
| ---- | --- |
| `apps/pokedex/src/router.ts` | the hand-written route table: `path: '/:id?'`, `meta: { loaders: [loaders.info] }`, `props: (route) => ({ id: speciesIdOf(route.params['id']) })`, `dataLoaderOptions()` |
| `apps/pokedex/src/loaders.ts` | `createRouteLoaders(client)`, the `info` loader, `LOADERS_KEY`/`useAppLoaders()`, `useSpeciesPrefetch` |

Moved:

| From | To |
| ---- | -- |
| `src/App.vue` | `src/pages/+layout.vue` (imports `../components/FavoritesContainer.vue`) |
| `src/pages/SpeciesPage.vue` | `src/pages/[[id]].vue` |

Added:

| File | What |
| ---- | ---- |
| `src/routes.ts` | `createAppRouter({ client, history, loaders? })`: re-exports the generated-router factory over `$flamme/routes`’ `records`, and `stripLoaders()` for the pending-paint test mode |
| `src/prefetch.ts` | `useSpeciesPrefetch()`: the imperative hover prefetch (`prefetchFragment`), kept because a hover is not a navigation |
| `src/species-path.ts` | `speciesPath(id)` → `/<id>`, the one place the app spells the page’s URL |

Rewritten:

| File | Now |
| ---- | --- |
| `src/main.ts` | `await createAppRouter({ client, history: createWebHistory() })`, then `app.use(DataLoaderPlugin, dataLoader())` and `app.use(router)`; no route table, no `provide`, no loader import |
| `src/pages/[[id]].vue` | `usePageQuery()` with no argument; the id it passes to `MoveBrowser` comes from `useRoute()` through `speciesIdOf` (the loader’s numbers come from the same param through the generator’s coercion) |
| `src/species-id.ts` | `speciesIdOf` now also accepts a number (the link helpers pass ids, not params); documented as the page-side reader, no longer the loader’s variables getter |
| `components/{SpeciesPreview,FavoritePreview,MoveBrowser}.vue` | `speciesPath(id)` instead of `{ name: 'species', params: { id } }` (the generated route name is `'[[id]]'`) |
| `components/FavoritesContainer.vue` | unchanged query, but documented as the app’s **one** component-level read: the bar is rendered by the layout and has no route of its own to hang a loader on |
| `flamme.config.ts` | `plugins: [flammeRoutesPlugin()]` so the CLI codegen writes the same route table |
| `moon.yml` | `codegen` gains `deps: ['^:build']` (the config imports the built `@flamme/vite`) |
| `vitest.config.ts`, `tsconfig.json` | `@flamme/router/auto` alias/path; the subpath entry precedes the bare one |
| `test/helpers/app.ts` | mounts the generated `+layout.vue` with `createAppRouter`; `loaders: false` is the pending-paint mode |
| `test/helpers/harnesses.ts` | `RouteQueryHarness` renders `usePageQuery({ fetchOnMount })` |
| `test/route-query.test.ts` | builds its routes from `$flamme/routes`’ flat `records` with `defineFlammeRoutes(…, client)` (swap the page component, keep the generated loaders) |
| `test/router-loader.test.ts` | asserts the **generated** page record’s `meta.loaders`; keeps the page-trigger test through `loaders: false` |
| `test/client.test.ts` | `/` now redirects to the default id’s own path (`/1`) |
| `test/components-query.test.ts` | hrefs are `/1`, `/2`, `/3`; the favourites assertion is scoped to this mount (test-utils leaves earlier DOM attached) |

Test count: **122 before, 122 after.** `test/router-loader.test.ts` lost the “route does not list the
loader” variant (with auto-wiring every page with a query has a loader) and gained the same assertion
through the pending-paint mode, and `test/route-query.test.ts` gained the layout-loader and
generated-record assertions.

---

## 6. Fixture coverage (the generator’s own tests)

`packages/vite/test/routes.test.ts` drives a real temp project through `flamme generate`’s own
extraction and the plugin’s `generateRoutes`. Tree: `index.vue`; `+layout.vue` with its own
`+layout.gql`; `[id].vue` (`graphql()` tag, `$id: Int! = 1`); `[[optional]].vue` (`<gql>` block,
`$optional: Int`); `about.vue`-style static pages; a nested `teams/` with its own `+layout.vue`,
`teams/index.vue`, `teams/[teamId].vue` and `teams/members/[memberId].vue` (`ID!`); `search/[term]/+page.gql`
with `search/[term].vue` (the colocated surface on a dynamic page); `plain.vue` with **no query**;
and a `src/components/Card.vue` outside the pages tree that must produce no route. Asserted: the
route table (names, paths, params, parent nesting), surface selection per page, the colocated
document belonging to the layout rather than the index page, no loader for a query-less page,
mutations and fragments never becoming loaders, the coercion per variable type, one import per file,
the typed registry, the two-surface warning, the missing-artifact warning, `routing.pagesDir` +
`routing.params`, a project with no pages directory, the shim’s content, the CLI driver
(`generate()` → `flammeRoutesPlugin()`, asserting the routes module and the artifact for a
`+layout.gql`), and the **narrow-`include`** case: a project whose `include` is `['src/**/*.vue']`
still resolves `src/pages/**/+page.gql` / `+layout.gql` into `include`, compiles the layout document
and emits its artifact.

`packages/router/test/` covers the conventions file by file (`conventions.test.ts`), the planner
including the layout-nesting cases and warnings (`routes-plan.test.ts`), the emitter golden
(`routes-module.test.ts`), the coercion table and the param mapping (`variables.test.ts`), the runtime
`defineFlammeRoutes`/`createFlammeRouter`/`usePageQuery` (`auto-requests.test.ts`), and the package
surface (`exports.test.ts`).

---

## 7. RED → GREEN evidence

Conventions, failing first (`[id]` in a directory kept its brackets instead of becoming `:id`):

```
❯ |router| packages/router/test/conventions.test.ts (8 tests | 1 failed) 14ms
     × nests directories into nested paths, dynamic directories included 7ms
AssertionError: expected '/pokemon/[id]/moves' to be '/pokemon/:id/moves'
 ❯ packages/router/test/conventions.test.ts:62:49
 Test Files  1 failed (1)
      Tests  1 failed | 7 passed (8)
[after the fix]
 ✓ |router| packages/router/test/conventions.test.ts (8 tests) 9ms
```

Planner, failing first (module absent):

```
 FAIL  |router| packages/router/test/routes-plan.test.ts [ packages/router/test/routes-plan.test.ts ]
Error: Cannot find module '../src/routes-plan.js' imported from packages/router/test/routes-plan.test.ts
[after the implementation]
 ✓ |router| packages/router/test/routes-plan.test.ts (21 tests) 23ms
```

Variables, failing first (`graphql` is not a dependency of the router package yet):

```
 ❯ packages/router/test/variables.test.ts:12:1
 ×  [FAIL] Cannot find module 'graphql'
[after adding the dependency and the value parser]
 ✓ |router| packages/router/test/variables.test.ts (11 tests) 10ms
```

The emitter golden, the request-count proof and the auto composable were written as failing suites
against the not-yet-existing modules, then implemented; the failing states are the
`Cannot find module '../src/routes-module.js'` / `'../src/auto.js'` / `'../src/define.js'` runs. Two
defects the tests caught during this slice, both fixed in code rather than in the assertions:

1. **The fragment child rendered `cold`.** A refactor had passed the ` $fragments` marker object to
   the child instead of the parent record, so `useFragment` could not resolve the spread. The child
   is handed the record, exactly as `apps/pokedex` hands `<SpeciesPreview :species>`.
2. **The generated registry typed `usePageQuery()` as `unknown`.** `declare global` does not merge
   into a module export; the emitter now emits a **module augmentation**
   (`declare module '@flamme/router/auto'`).
3. **A narrow `include` silently dropped a layout’s query.** The CLI-path fixture test (which runs the
   compiler’s full validation, unlike the extraction-only tests) failed with
   `FLM1017: src/pages/+layout.gql is imported by … but is not matched by include`. That is a real
   convention gap, not a fixture bug: a project following the convention had to hand-list its own
   colocated documents. Fixed in `resolveConfig` (the routing member’s own resolution), with a test
   that a project whose `include` is `['src/**/*.vue']` still gets its `+layout.gql` compiled and its
   artifact emitted.

---

## 8. Gate results

| Gate | Result |
| ---- | ------ |
| `moon run vite:lint vite:typecheck vite:test vite:build router:lint router:typecheck router:test router:build pokedex:lint pokedex:typecheck pokedex:test pokedex:build pokedex:build-vize --concurrency 2 --force` | exit 0, 19 tasks completed, lint 0 warnings/0 errors in all three projects (22 tasks with `core:lint core:typecheck core:test` added) |
| `router:test` | 141 tests, 14 files; coverage lines 95.82, branches 86.55, functions 95.78, statements 95.36 |
| `vite:test` | 167 tests, 14 files; coverage lines 95.36, branches 86.04, functions 94.5, statements 94.93 |
| `pokedex:test` | 122 tests, 11 files (the pre-migration count); coverage lines 98.23, branches 89.78, functions 98.46, statements 98.29 |
| `core:lint core:typecheck core:test` | green (276 tests). The `routing` member’s include widening updated two assertions in `packages/core/test/config.test.ts`, which are the only core test edits in this slice. |
| `grep -c 'graphql(`' apps/pokedex/dist-vize/assets/*.js` | 0 (the one `graphql(` substring in the bundle is the runtime helper’s error text, `graphql() must be compiled away`, not a tag) |
| `moon run :lint :typecheck :test :build --concurrency 2 --force` | every task green. Two flakes were ruled out on the way, both environmental: `cli:test`’s `--force` inode assertion (`expected 4711754 not to be 4711754`) and a `vue:test` coverage-directory collision (`coverage/vue is already in use by another Vitest process`) caused by a second Vitest run in this workspace at the same time. Each was confirmed green in a lone re-run (`moon run vue:test --force`: 95 tests, 17 files), and neither touches routing. |

Playwright smoke against a **production preview** (`vite preview --port 4173`, the fixture API mounted
by `pokedexApi()`’s `configurePreviewServer`), reported by `playwright-cli`:

- `http://127.0.0.1:4173/` → the URL became **`/1`** (the generated layout record redirects `/` to the
  default id’s own path) and the page rendered `Pokédex`, the favourites bar (`No Favorites
  Selected`), the Bulbasaur sprite, `Bulbasaur`, dex `1`, the flavour text, three evolution links
  (`/1`, `/2`, `/3`) with sprites, and the move panel (`Toxin Drip`, previous disabled).
- Clicking the `/2` evolution link → URL `/2`, `Ivysaur`, dex `2`, its own flavour text: the param
  change refetched once through the generated loader.
- Clicking the favourite star → the favourites bar gained exactly one entry, a link to `/2` with the
  Ivysaur sprite, with no page reload (the optimistic write).
- Console: **1 error**, the browser’s own `404` for `/favicon.ico`. No application errors.

---

## 9. What the docs must say (for the docs owner — do not edit `docs/**` myself)

### 9.1 Pages that must change

| Page | Change |
| ---- | ------ |
| **`docs/router.md`** | Retitle around "filesystem routing"; lead with the convention and `createFlammeRouter`; keep the explicit API in a clearly-marked "escape hatch" section. State that the colocated `+page.gql`/`+layout.gql` documents do **not** need to be listed in `include` (the routing convention adds them). Add rows for `createFlammeRouter`, `usePageQuery`, `defineFlammeRoutes`, `createPageLoader`, `setGeneratedRoutes`, `FlammPageData`/`FlammeGeneratedRoutes`. Replace the current `src/loaders.ts` + `src/router.ts` + `useRouteQuery(useRouteLoaders(KEY).info)` example with §3.1 below. The existing table row *"Live updates — the page's `useRouteQuery` subscribes to the cache…"* keeps its meaning with `usePageQuery()`. |
| **`docs/route-loading-and-fragments.md`** | The document’s core claim ("a navigation costs one request per document, and every fragment is warm") is unchanged and now the *default*. Replace the section **"The model: the loader owns the read, the page renders it"** and the API block that follows with the convention, the conventions table (§9.2) and §3.1. State plainly that `createRouteLoaders` / `queryLoader` / `useRouteQuery` / `prefetchFragment` are **still supported and are the escape hatch** for routes that do not follow the convention (custom guards, `prefetchFragment` on hover, an app with its own route table). Add the request-count table from §4. |
| **`docs/getting-started.md`** | It currently says nothing about routers (verified: no `router`, `createRouter` or `loaders` mention). Add a short "Routing and data loading" step after the client setup: create `src/pages/index.vue` (or `[[id]].vue`), call `await createFlammeRouter({ client })` in `main.ts`, install `DataLoaderPlugin` **before** the router, and read the page’s query with `usePageQuery()`. Point at `docs/router.md` for the conventions. |
| **`docs/api-reference.md`** | Regenerate. It is generated by `node docs/site/api-rows.mjs --write`, so the export counts change: `@flamme/router` gains `createFlammeRouter`, `usePageQuery`, `setGeneratedRoutes`, `defineFlammeRoutes`, `createPageLoader`, `PageData`, `GeneratedData` (private), `FlammeRoute`, `FlammeLoaderDefinition`, `FlammeRouter*`, `RoutePlan`/`PlannedRoute`/`RouteWarning` (codegen entry), and the `./codegen` subpath needs its own section (or a note that it is Node-only). |
| **`docs/tutorial-pokedex.md`** | If it shows `src/router.ts` / `src/loaders.ts`, replace with `src/pages/+layout.vue` + `src/pages/[[id]].vue` + `src/routes.ts` (`createAppRouter`) and note the two files were deleted. |
| **`docs/limitations.md`** | Add: one query per page (a page with several queries needs `routing.document` or the explicit API); no lazy route components yet (generated records import page components eagerly, which is what lets `meta.loaders` work without `definePage`); catch-alls are top-level; a root layout with no index page redirects `/` to a static root page. |
| **`docs/plan.md`** / `docs/README.md` | Only if they list `@flamme/router` exports or the Pokedex file tree. |

### 9.2 Conventions table (hand over verbatim)

| File under `src/pages/` | Route | Loader |
| --- | --- | --- |
| `index.vue` | `/` | from its own query document |
| `[[id]].vue` | `/:id?` | `$id` from `params.id`, coerced by the variable’s type |
| `[id].vue` | `/:id` | `$id` from `params.id` |
| `[...rest].vue` | `/:rest(.*)*` (top level) | `$rest` from `params.rest` |
| `about.vue` | `/about` | – |
| `teams/index.vue` | `/teams` | – |
| `teams/[teamId].vue` | `/teams/:teamId` | `$teamId` from `params.teamId` |
| `+layout.vue` | wraps its directory’s pages through a nested `<router-view>` | from its `+layout.gql` |
| `+page.gql` | the colocated query of the page in that directory | – |
| `404.vue` | `/:pathMatch(.*)*` (top level) | – |

### 9.3 Copy-pasteable usage section

Print §3.1 as-is (main.ts, the page, `flamme.config.ts`). Then add:

> **What the compiler knows, so you do not write it.** `src/pages/**` is the route table; a page’s
> query is its colocated `+page.gql`, its `graphql()` tag or its `<gql>` block; the loader’s variables
> are the route’s params **by name**, coerced from the document’s own variable types (`$id: Int!`
> turns the URL’s `"152"` into `152`); the generated records carry those loaders in `meta.loaders`, so
> the navigation runs them before the page mounts; and `usePageQuery()` reads the page’s own loader
> from the route, with no argument.
>
> **What you write by hand.** Only the exceptions: `routing.params` when a param and a variable are
> named differently, `routing.pagesDir` / `routing.documentFile` / `routing.document` when the
> conventions do not fit, and the explicit API (`createRouteLoaders`, `queryLoader`,
> `useRouteQuery`, `prefetchFragment`) for routes that do not follow the convention at all — a
> component-level `prefetchFragment` on hover is still the way to warm a second document.
>
> Your `include` globs do not need to mention the colocated documents: the routing convention adds
> `src/pages/**/+page.gql` and `src/pages/**/+layout.gql` (or the names you configure) to the
> compiler's discovery, so a project whose `include` names only `.vue` files still compiles the
> document its page's loader comes from. A `.gql` file you import yourself is still your own
> `include` entry, and `FLM1017` names it if you forget.

---

## 10. What I could not do, and the risks I am leaving visible

- **`cli:test` flaked during development and is green in the final run.** It once failed on
  `expect((await stat(artifact)).ino).not.toBe(before.ino)` (`packages/cli/test/cli.test.ts` >
  `generate` > `--force rewrites every file`), and it reproduced with this slice’s `packages/core`
  change stashed, so it was never this slice’s; the final repo-wide run is green. It looks
  filesystem-sensitive (a freed inode reused by the next temp file), so treat a reappearance as an
  environment signal, not a routing regression.
- **`packages/core`’s emitter is not mine.** `flammeRoutesPlugin()` reads the IR documents the pass
  emitted (`IrDocument.document`), which is a documented member today; if the emitter changes that
  shape the plugin skips writing rather than failing a build.
- **`apps/pokedex/src/routes.ts` re-nests the generated flat table** rather than importing the
  generated harness directly: tests need to swap one page component while keeping the generated
  loaders, and `$flamme/routes`’ default export is already nested. A generated
  `createFlammeRoutes({ client, swap })` helper would remove that test-only re-nesting.
- **No lazy page components.** Records import page components eagerly (the Pokedex is one route, so
  it costs nothing). Lazy routes need `definePage()` from `vue-router/experimental` in each page, or a
  build-time injection; the `meta.loaders` half already works either way.
- **`FlammeGeneratedRoutes` is filled by exactly one module.** Two generated trees in one program
  (two apps sharing a tsconfig) would merge into one registry; each app has its own `.flamme`, so this
  is only a hazard for an unusual monorepo layout.
- **The dev-server HMR path tests the generator through `regenerate()`**, not through the route
  files: a page added while the dev server runs writes `routes.ts`, but no test asserts the module
  graph is invalidated for it (the artifact invalidation is covered).

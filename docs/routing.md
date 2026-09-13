---
title: "Routing and route loaders"
---

# Routing and route loaders

`src/pages/**` is the route table, and every page's query loads itself. You do not write a route
record, a loader, a variables getter or a `meta.loaders` entry: put a page in `src/pages/`, put its
query in `+page.gql` or `+page.ts` in the same directory, and the compiler wires the navigation
guard to it. The page reads its own data with `usePageQuery()`, which takes no argument.

This is the default path. The explicit API (`createRouteLoaders`, `queryLoader`, `useRouteQuery`,
`prefetchFragment`) still exists for routes that do not follow the convention, and it is documented
as the escape hatch on [router.md](/router).

## The problem: a page that fetches after it is shown

The naive wiring puts the query in the page component:

```vue
<script setup lang="ts">
const { data, fetching } = useQuery(Info, () => ({ id: props.id }));
</script>
```

The document is not wrong; where it is declared is. A page query belongs in the page's directory,
where the router can find it and run it before the page mounts.

Three things are wrong with it, and they get worse as the page grows.

**The request starts after navigation is committed.** The URL changes, the component mounts, and
only then does `setup()` run and the request go out. The user sees the new route with a spinner.

**Every component starts its own.** A page with a header query, a body query and a sidebar query
issues them in sequence, because each component mounts and fetches on its own.

**Fragment children cannot contribute.** A child that declares its own fragment has no request of
its own to make; it depends on a parent's selection reaching its record. If nothing issued that
request before the child mounted, the child renders empty.

The manual fix is a route loader: build it, attach it to the route, and hand it to the page. That
works, and this library shipped it first. The problem with the manual fix is that it is four wiring
steps per page, all of them naming things the compiler already knows.

## The convention: the file tree is the route table

| File under `src/pages/` | Route | Loader |
| --- | --- | --- |
| `index.vue` | `/` | from its own query document |
| `[[id]].vue` | `/:id?` | `$id` from `params.id`, coerced by the variable's type |
| `[id].vue` | `/:id` | `$id` from `params.id` |
| `[...rest].vue` | `/:rest(.*)*` (top level) | `$rest` from `params.rest` |
| `about.vue` | `/about` | – |
| `teams/index.vue` | `/teams` | – |
| `teams/[teamId].vue` | `/teams/:teamId` | `$teamId` from `params.teamId` |
| `+layout.vue` | wraps its directory's pages through a nested `<router-view>` | from its `+layout.gql` |
| `+page.gql` | the page query the page's directory declares | – |
| `+page.<handle>.gql` | a named second query of the same page, e.g. `+page.types.gql` | its own loader, after the primary one |
| `+page.ts` | the same query, as a module exporting `Page` | – |
| `+layout.gql` | the layout query the layout's directory declares | – |
| `+layout.<handle>.gql` | a named second query of a layout | its own loader |
| `404.vue` | `/:pathMatch(.*)*` (top level) | – |

`[param]` is the canonical spelling and `:param` is an accepted alias. A directory whose name is
dynamic nests like any other, so `[region]/[id].vue` is `/:region/:id`. The catch-all is always a
top-level record, because vue-router only matches a `*` parameter at the end of a path.

**What the compiler knows, so you do not write it.** `src/pages/**` is the route table; a page's
query is the `+page.gql` or `+page.ts` its directory declares; a second query can sit beside it as
`+page.<handle>.gql` and gets its own loader; the loader's variables are the
route's params **by name**, coerced from the document's own variable types (`$id: Int!` turns the
URL's `"152"` into `152`); the generated records carry those loaders in `meta.loaders`, so the
navigation runs them before the page mounts; and `usePageQuery()` reads the page's own loader from
the route, with no argument.

**What you write by hand.** Only the exceptions: `routing.params` when a param and a variable are
named differently, `routing.pagesDir` / `routing.documentFile` / `routing.document` when the
conventions do not fit, and the explicit API (`createRouteLoaders`, `queryLoader`, `useRouteQuery`,
`prefetchFragment`) for routes that do not follow the convention at all. A component-level
`prefetchFragment` on hover is still the way to warm a second document.

Your `include` globs do not need to mention the page documents: the routing convention adds
`src/pages/**/+page.gql` and `src/pages/**/+layout.gql` (or the names you configure) to the
compiler's discovery, so a project whose `include` names only `.vue` files still compiles the
document its page's loader comes from. A `.gql` file you import yourself is still your own `include`
entry, and `FLM1017` names it if you forget.

## The whole setup

Three files. Nothing in them names a document, a loader or a variables getter.

```ts:src/main.ts — the client is named once
import { DataLoaderPlugin } from '@flamme/router';
import { createFlammeRouter } from '@flamme/router/auto';
import { createApp } from 'vue';
import { createWebHistory } from 'vue-router';
import App from './pages/+layout.vue';
import { createAppClient } from './client.js';

async function start(): Promise<void> {
  const flamme = createAppClient();
  const { router, dataLoader } = await createFlammeRouter({
    client: flamme.client,
    history: createWebHistory(),
  });
  const app = createApp(App);

  app.use(flamme.plugin);
  app.use(DataLoaderPlugin, dataLoader()); // before the router
  app.use(router);
  app.mount('#app');
}

void start();
```

### The page's document, two ways

`src/pages/[[id]].vue` reads its own query with `usePageQuery()`, which takes no argument: the
compiler generated the loader from the document the page's directory declares. That document is
`+page.gql`, the declarative spelling, or `+page.ts` exporting `Page`, the programmatic one. Both
live in the page's own directory, so `src/pages/[[id]].vue` reads `src/pages/[[id]]/+page.gql` (or
`src/pages/[[id]]/+page.ts`, or the `+page.gql` of the directory the page sits in).

The page component changes only in where the document comes from, and it changes in one line. A
`graphql()` tag inside the page's `<script setup>` is not a spelling of this: a page query is a
route contract, and the router has to be able to find it without reading the component.

```graphql:src/pages/[[id]]/+page.gql {style=gql}
query Info($id: Int! = 1) @loading {
  species(id: $id) {
    id
    pokedexNumber
    name
    favorite
    ...SpriteInfo
  }
}
```

```ts:src/pages/[[id]]/+page.ts {style=ts}
import { graphql } from '$flamme';

export const Page = graphql(`
  query Info($id: Int! = 1) @loading {
    species(id: $id) {
      id
      pokedexNumber
      name
      favorite
      ...SpriteInfo
    }
  }
`);
```

```vue:src/pages/[[id]].vue
<script setup lang="ts">
import { usePageQuery } from '@flamme/router/auto';

// No document import: the directory's +page.gql (or +page.ts) is the page's
// document, and the generator found it there. This is the same component in
// both spellings above.
const { data, fetching, errors, loadNextPage, pageInfo } = usePageQuery();
</script>
```

```ts:flamme.config.ts — the only configuration the convention needs
import { defineConfig } from '@flamme/core';
import { flammeRoutesPlugin } from '@flamme/vite';

export default defineConfig({
  schemaPath: './server/schema.graphql',
  // Only needed when the CLI (`flamme generate`) is the codegen driver: it makes the CLI write
  // the same route table the Vite plugin writes.
  plugins: [flammeRoutesPlugin()],
  routing: {
    pagesDir: 'src/pages', // default
    documentFile: '+page.gql', // default
    layoutDocumentFile: '+layout.gql', // default
    document: 'auto', // 'auto' | 'colocated' | 'page-module': which surface wins
    params: {
      // only when a param name and a variable name disagree
      '/pokemon/:pokemonId': { pokemonId: 'id' },
    },
  },
});
```

`createFlammeRouter` is async because reading the generated table is a module import. It checks the
installed table first and only imports the shim (`$flamme/auto-routes`) when nothing has installed
it, so a bundle that already ran the shim pays nothing.

### A second document beside the page's own

A surface declares one **primary** query, the one `usePageQuery()` returns. Any number of **named**
documents may sit beside it, spelled `+page.<handle>.gql` (and `+layout.<handle>.gql` for a layout),
where the handle matches `[A-Za-z0-9_]+`:

```graphql:src/pages/[[id]]/+page.types.gql
query SpeciesTypes($id: Int! = 1) {
  species(id: $id) {
    types
  }
}
```

Each named document becomes its own loader, ordered after the primary one and sorted by handle, and
each is read with the same composable:

```vue
<script setup lang="ts">
import { usePageQuery } from '@flamme/router/auto';

const info = usePageQuery(); // the primary document
const types = usePageQuery({ document: 'types' }); // +page.types.gql
</script>
```

`usePageQuery({ document: 0 })` is the indexed spelling, and `0` is the primary document. Both are
typed from the generated registries (`FlammeGeneratedPageDocuments` for a handle,
`FlammeGeneratedRouteDocuments` for an index), so a named read carries its own query's data with no
type argument. Two **primary** documents on one surface are still `FLM3004`: the named spelling is
what a second document uses.

### Components are loaded lazily

A generated record imports its page and layout components with a dynamic `import()`, and
`defineFlammeRoutes` wraps that in `defineAsyncComponent`, so each route is its own chunk. The loader
factories stay eager, which is what keeps `meta.loaders` complete before the first navigation: the
data request starts during the guard even though the component's chunk may still be arriving.

### `@defer` behind a loader

A loader resolves at the **first payload of its own response**, not at the last. The navigation
commits with the initial fields, the request keeps streaming in the background, and every patch
re-notifies the same stable read, so the page repaints as the deferred fields land. It is not the
first payload of some other document the read can see: the loader passes the client's own transport a
per-request wrapper that notes when *this* response reports `hasNext: true`, which matters because two
documents on one route write the same `id` and `__typename` fields.

One precision worth knowing: a store created **after** the first payload reads a missing
`@loading(count:)` field as a delivered key, so `<Deferred>` sees the label as ready and renders its
default slot. The pending state is therefore visible as the `@loading` placeholders rather than as the
boundary's `#fallback` slot. `research/parity-router-report.md` names the runtime change that closes
that gap; [limitations.md](/limitations) records it. Server-rendered HTML does not stream patches.

::: diagram The route-loading sequence
route-loading
:::

## Params become variables, and the coercion rule

Variables come from the route's params **by name**, coerced from the variable's GraphQL type as the
compiler knows it (the printed document is parsed, so the type is the document's own):

| GraphQL variable type | JS value of the param |
| --- | --- |
| `Int` | `Number(value)`, kept only when it is an integer (`"1.5"` is refused, `2` passes through) |
| `Float` | `Number(value)`, kept only when it is finite |
| `Boolean` | `true` for `"true"`/`"1"`, `false` for `"false"`/`"0"` |
| `String`, `ID` | the value as it arrived (`"7"` → `"7"`) |
| a custom scalar with `scalars: { X: { type: 'number' \| 'boolean' \| 'string' } }` | that type's column |
| a list type `[T!]!`, or an unknown scalar | passed through unchanged (the runtime's marshaling decides) |

Two rules make the common cases invisible:

- A param that **cannot** be coerced is **dropped**, so the document's own default applies
  (`/bulbasaur` for `$id: Int! = 1` loads Pokémon 1, and `NaN` never reaches the wire).
- An **absent** optional param is dropped the same way, so a non-null variable with a default is
  never sent `null` (`/` for `[[id]].vue` with `$id: Int! = 1`).

Requiredness drives a **generation-time diagnostic**, not a runtime surprise: a non-null variable
with no matching param and no default is `FLM3003`, naming the file, the variable and the route.

The escape hatch for a mismatched name is `routing.params`, keyed by the route's **path pattern**
(the string the generated record carries, not the file name):

```ts:flamme.config.ts
export default defineConfig({
  routing: {
    params: {
      '/pokemon/:pokemonId': { pokemonId: 'id' }, // read params.pokemonId into $id
    },
  },
});
```

## What the generator writes

Two modules in the runtime directory. Both are data; nothing in them is meant to be edited.

```ts:.flamme/routes.ts (excerpt, the Pokedex)
/** This file is automatically generated by Flamme. Do not edit. */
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
        load: (client) =>
          createPageLoader(client, DocInfo, [{ variable: 'id', param: 'id', coercion: 'int' }]),
      },
    ],
  },
];
```

| Export | Read by | Why |
| --- | --- | --- |
| `records` | tests, tools | the flat table (one record per page and layout) with its loader factories; `defineFlammeRoutes` nests it. A named document's loader carries its `handle` |
| `routes` (default) | `createFlammeRouter()` | the nested vue-router table, loaders materialised against the app's client |
| `pages` | app code (typed links), tests | file, path, params and document names per route |
| `pageQueries` | types only | the type carrier for the registry (its values are `null` at runtime) |
| the `declare module` block | TypeScript | fills `FlammeGeneratedRoutes` and, for a page with named documents, `FlammeGeneratedPageDocuments` and `FlammeGeneratedRouteDocuments` |

`.flamme/auto-routes.ts` is the shim `createFlammeRouter` imports when nothing has installed the
table yet. It is three lines: import `setGeneratedRoutes`, import the table, install it.

The registry is what makes the call site typed with nothing at either end. The generated module
augments `FlammeGeneratedRoutes`, so `usePageQuery()` returns **that page's** query handle:
`data`, `errors`, `fetching`, `partial`, `stale`, `source`, `variables`, `pageInfo`, `hasNextPage`,
`hasPreviousPage`, `loadingNextPage`, `loadingPreviousPage`, `loadNextPage`, `loadPreviousPage`,
`refetch` and `loaderError`. A page with no query has no entry, and `usePageQuery()` there throws
`FLM4010` naming the route.

## What it costs: the request counts

Two suites measure this against a **real** `Client` (real cache, real in-flight table, real
subscription), a counting transport and generated-shaped artifacts.

| Scenario | Documents needed | Requests measured |
| --- | --- | --- |
| Navigate to `/:id` | `Hello` (layout) + `SpeciesInfo` (page) | 2, one per document, both issued during navigation; the page component issues none |
| Param arrived as a string, document wants `Int!` | same two | every request carries the **number** |
| The page's own handle | – | resolves the **page's** loader, not the layout's |
| A page with a named document | the primary + `+page.<handle>.gql` | **1 per document**, both issued during navigation; the component issues none |
| Colocated fragment child | `SpeciesInfo` only | **0 extra**: the child reads through the reference the page's one request wrote |
| Back, then forward to an already-visited route | `Hello` once, `SpeciesInfo` once per distinct id | **0** on back and **0** on forward |
| Change only the param (`/1` → `/2`) | `SpeciesInfo` refetches | exactly **1** new request; the layout does not refetch and the page's `setup()` ran **once** (no remount) |
| A failed page read | – | the navigation resolves and the page's loader carries the error |

The shape behind those numbers: one navigation issues the requests of the **documents it renders**,
and nothing else. Fragments never add a request, because a fragment has no request of its own; it
reaches the cache through the document that spreads it. A page with five fragment children is still
one request.

Two implementation notes the counts depend on: a page loader dedupes an overlapping one-shot query
per client (vue-router's guard can ask the same loader twice for one navigation), and
`createFlammeRouter().dataLoader()` lists `QueryLoaderError` as an expected error, which is what
keeps a failed read on the page's error view instead of cancelling the navigation.

## The escape hatch

Everything above is a convention, so every part of it is replaceable. Reach for the explicit API
when a route does not follow the convention at all, and read
[router.md](/router) for the full reference:

- **A route outside the pages tree.** `createRouteLoaders(client)` plus `queryLoader`, attached to a
  hand-written `meta.loaders`.
- **A component that needs a second document.** `prefetchFragment(fragment, reference, { parent, variables })`
  on hover or on mount. The Pokedex keeps this: a hover is not a navigation, so no route can own it.
- **A page that must not prefetch.** `usePageQuery({ fetchOnMount: false })`, which leaves the
  request to `refetch()` — the loading-state path.
- **A page with more than one document.** A named document (`+page.<handle>.gql`) gets its own
  loader and is read with `usePageQuery({ document: '<handle>' })`; the explicit API
  (`createRouteLoaders` plus `queryLoader`) is for a document the convention does not cover at all.

```ts:src/prefetch.ts — a hover prefetch, still worth writing by hand
import { prefetchFragment } from '@flamme/router';
import { useFlamme } from '@flamme/vue';
import { Info, SpeciesPreview } from '$flamme';

/** The client comes from the app, so no call site passes one and no module-scope client exists. */
export function useSpeciesPrefetch(): (id: number) => void {
  const client = useFlamme();
  return (id: number): void => {
    void prefetchFragment(
      client,
      SpeciesPreview,
      { parent: `${SpeciesPreview.rootType}:${String(id)}`, variables: {} },
      { parent: Info, variables: { id } },
    )
      // a hover that fails is not an error the page renders: the navigation will fetch it itself
      .catch(() => undefined);
  };
}
```

## Edge cases

| Situation | Behaviour |
| --- | --- |
| The route param changes without leaving the route (`/1` → `/2`) | The loader re-resolves its variables and refetches: one request per id, and the page keeps the **same component instance** (no remount). |
| A second navigation supersedes an in-flight one | The superseded request's `context.signal` is aborted, it never reaches the network, and the loader settles with no error and no loading state. |
| Back and forward | Zero requests for a route already visited: the cache answers. |
| A page's query fails (an out-of-range id) | With `errors: [QueryLoaderError]` from `dataLoader()`, the navigation completes and the failure lives on the handle: `loaderError` is the `QueryLoaderError`, and `errors` is the read's errors plus the loader's, deduplicated. |
| A redirect from a loader | Throw `reroute({ path })`, for example from `enabled`. The navigation lands on the target and no request is issued for the original route. |
| A page with no query | No loader is generated, and `usePageQuery()` throws `FLM4010` naming the route. Use `useQuery` for a component-level read. |
| A layout with no index page | `/` redirects to the root page that owns a static spelling, a sibling layout, or a dynamic page at its variable default (`[[id]].vue` with `$id: Int! = 1` is `/1`). A root page whose only spelling is dynamic and has no default leaves the layout with no record: the page becomes top-level and renders the layout through `meta.layout`, and the generator warns `FLM3001`. |
| Two **primary** query documents in one page directory | `routing.document` decides (`auto` prefers the document file) and `FLM3004` names both documents either way. A directory that declares both `+page.gql` and `+page.ts` is `FLM1030`, and the document file is the loader. A second query is declared as `+page.<handle>.gql` instead, which is not a conflict. |
| A mutation in the same file as the page query | Never a loader. Only the first `query` operation of a document that belongs to the page becomes one. |
| A component outside `src/pages/` | Produces no route, whatever its name. |

## Verified in a browser

The evidence below comes from this repository's example app, so the commands carry a workspace
filter. In an app of your own the same two steps are `vite build` and `vite preview`:

```bash
pnpm --filter ./apps/pokedex exec vite build
pnpm --filter ./apps/pokedex preview
```

The production bundle was driven with a browser:

| Action | Result |
| --- | --- |
| Open `/` | Redirects to `/1`: dex 1, flavour text, sprite, chain `/1 /2 /3`, no favourites. |
| Navigate to `/2` | Dex 2, chain names, one move. Three POSTs, one per document the route renders: `Favorites` (the layout), `Info` and `SpeciesTypes` (the page's primary and named documents). |
| Hover `/3` | No new request: species 3 is already in the loaded chain, so its fragment is warm. |
| Click `next` | Dex 5, one new POST per page document (`Info` and `SpeciesTypes`). |
| Go back | Dex 4 with zero new requests. |

The count is per document, not per component: the page component issues none of them, and the named
document is a second document of the same route rather than a second read of the first. The route
navigation, the redirect, the warm hover and the zero-request back navigation were observed in the
browser; the POST counts follow the generated loader list, which is what the counts table above
asserts against a real client.

The cold-fragment hover (a hover that has to issue a request) is not reachable in the browser with
this dataset, because every species' evolution chain contains its neighbours and the hovered record
is therefore always warm. The test suite covers that path with a fixture whose chain excludes the
next species.

## Related pages

- [router.md](/router) for the explicit API, the semantics table and when to use it.
- [fragments.md](/fragments) for masking, `$key`, the ` $fragments` marker and `$flamme/props`.
- [cache.md](/cache) for record ids, subscription granularity and the in-flight table.
- [tutorial-pokedex.md](/tutorial-pokedex) for the app these numbers come from.

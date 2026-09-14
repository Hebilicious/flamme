---
title: "Routing and route loaders"
---

# Routing and route loaders

`src/pages/**` is the route table, and every page's query loads itself. You do not write a route
record, a loader, a variables getter or a `meta.loaders` entry: put a page in `src/pages/`, put its
query in `+page.gql` or `+page.ts` in the same directory, and the compiler wires the navigation
guard to it. The page reads its own data with `usePageQuery()`, which takes no argument.

A route that needs a **second** document nests a **route group**: a directory named `(something)`
with a document of its own and a component of its own, which the parent renders where the section
goes. The group is a nested route record, not a second document on the page's record, so the two
reads stay independent. [A second document: a route group](#a-second-document-a-route-group).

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
| `[...rest].vue` | `/:rest(.*)*`, a child of the record that owns its directory | `$rest` from `params.rest` |
| `about.vue` | `/about` | – |
| `teams/index.vue` | `/teams` | – |
| `teams/[teamId].vue` | `/teams/:teamId` | `$teamId` from `params.teamId` |
| `+layout.vue` | wraps its directory's pages through a nested `<router-view>` | from its `+layout.gql` |
| `+page.gql` | the page query the page's directory declares | – |
| `+page.ts` | the same query, as a module exporting `Page` | – |
| `+layout.gql` | the layout query the layout's directory declares | – |
| `(name)/+page.vue` | a **route group**: no URL segment of its own, a nested record rendered where the parent puts `<RouterView />` | from its own `(name)/+page.gql` |
| `(name)/+page.gql` / `(name)/+page.ts` | the group's own document, compiled like any page document | it is the group's loader |
| `(name)/+layout.vue` | composed around the group's page component | – |
| `404.vue` | `/:pathMatch(.*)*`, a child of the record that owns its directory | – |

`[param]` is the canonical spelling and `:param` is an accepted alias. A directory whose name is
dynamic nests like any other, so `[region]/[id].vue` is `/:region/:id`. The catch-all is a child of
the record that owns its directory, never a top-level record:
[the catch-all section](#_404-vue-and-notfound-vue) has the placement rules.

**What the compiler knows, so you do not write it.** `src/pages/**` is the route table; a page's
query is the `+page.gql` or `+page.ts` its directory declares; a second query is a `(name)`
directory whose `+page.gql`/`+page.ts` becomes its own record's loader; the loader's variables are
the route's params **by name**, coerced from the document's own variable types (`$id: Int!` turns
the URL's `"152"` into `152`); the generated records carry those loaders in `meta.loaders`, so the
navigation runs all of them before the page mounts; and `usePageQuery()` reads the loader of the
record that renders the component it is called from, with no argument.

**What you write by hand.** Only the exceptions: `routing.params` when a param and a variable are
named differently, `routing.pagesDir` / `routing.documentFile` / `routing.document` when the
conventions do not fit, and the explicit API (`createRouteLoaders`, `queryLoader`, `useRouteQuery`,
`prefetchFragment`) for routes that do not follow the convention at all. A component-level
`prefetchFragment` on hover is still the way to warm a second document.

Your `include` globs do not need to mention the page documents: the routing convention adds
`src/pages/**/+page.gql` and `src/pages/**/+layout.gql` (or the names you configure) to the
compiler's discovery, so a project whose `include` names only `.vue` files still compiles the
document its page's loader comes from. A route group's `(name)/+page.gql` is the same convention in
a nested directory, so it is discovered the same way. A `.gql` file you import yourself is still your own `include`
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

### A second document: a route group

A directory whose name is wrapped in parentheses is a **route group**. It contributes no URL
segment, and it declares a nested route record for the URL of the route it sits in. The record has
its own document, its own component and its own loader, so the two documents are independent at
every level: two records, two requests, two `usePageQuery()` calls, and neither component can read
the other's document.

Three files, and the parent gains one line:

```graphql:src/pages/[[id]]/(types)/+page.gql
query SpeciesTypes($id: Int! = 1) {
  species(id: $id) {
    types
  }
}
```

```vue:src/pages/[[id]]/(types)/+page.vue
<script setup lang="ts">
import { usePageQuery } from '@flamme/router/auto';

// No argument: this component reads the loader of the record that renders it, which is `(types)`.
const { data } = usePageQuery();
</script>

<template>
  <ul>
    <li v-for="type in data?.species?.types ?? []" :key="type">{{ type }}</li>
  </ul>
</template>
```

```vue:src/pages/[[id]].vue
<template>
  <SpeciesPanel :species="species">
    <!-- The group's section: `(types)/+page.vue` renders here. -->
    <template #types><RouterView /></template>
  </SpeciesPanel>
</template>
```

What the convention decides, so you do not:

| The group's | Value |
| --- | --- |
| route name | `<enclosing record name>/(name)`, e.g. `[[id]]/(types)` |
| path | `''`: the group renders at the URL of the record it nests under |
| parent | the enclosing route's record, tried in this order: the group that encloses it (a nested group), the page whose directory holds the group (`[[id]]`), the directory's `index` page, or the directory's `+layout.vue`. A top-level group nests under the root `index.vue` |
| loader | its own document, compiled exactly like a page document: same variables, same route-param coercion **by name** |
| component | `(name)/+page.vue`, with `(name)/+layout.vue` composed around it if you add one |
| request | issued in the same navigation as the parent's, in the same round trip |

Groups nest: `(a)/(b)/+page.vue` nests under the `(a)` record. A group at the top level of
`src/pages/` nests under the root `index.vue`, the record that renders `/` and hosts the group's
`<RouterView />`; the root `+layout.vue` is deliberately not a candidate, because a pathless group
child is the last record vue-router matches for `/`, so the group would take `/` and leave the
layout's redirect (and the layout's own index page, if it has one) dead. A group whose enclosing
directory has no record at all is `FLM3009`, not a root record: without an enclosing record the group
has no URL, and re-parenting it to the URL root would silently drop its path (`foo/(x)` would render
at `/`).

**Data flows downward only.** The parent renders `<RouterView />` where the section goes and calls
`usePageQuery()` for its own document; the group's component calls `usePageQuery()` for the group's
document. The compiler plans the two on different records, so `usePageQuery()` in the parent cannot
return the group's loader and there is no way to name the group's document from the parent.

A group is a diagnostic, not a silent partial route, when a file is missing:

| Situation | Behaviour |
| --- | --- |
| `(name)/` has no `+page.vue` | `FLM3005`, naming the file to add; the group plans no record |
| `(name)/` has no `+page.gql` (and no `+page.ts` exporting `Page`) | `FLM3006`, naming the file to add; the group plans no record |
| `(name)/+page.gql` is not a query (a mutation, an empty module) | `FLM3006` naming the file; a group with no query has nothing to load, so it plans no record either |
| a file in `(name)/` that the convention does not use (`helper.vue`, a second document, a layout document) | `FLM3008`, naming the file: a group declares only `+page.vue`, its document and an optional `+layout.vue` |
| `+page.<handle>.gql` / `+layout.<handle>.gql` | `FLM3007`, naming the group the document belongs in; it never becomes a loader. A retired **layout** document gets its own message: a layout declares one document, and a group declares a page document, not a second layout one |
| a group whose enclosing directory has no record (a top-level group with no root `index.vue`, or a group in a directory no page, index page or layout declares) | `FLM3009`, naming the directory and the file to add; the group plans no record, so it is never re-parented to the URL root |
| a catch-all in a directory no record covers (`vault/key/404.vue` with no page, index page or layout for `vault/key`) | `FLM3010`, naming the `index.vue` or `+layout.vue` to add; the catch-all plans no record, so no flat record matches the whole app |
| the group's document uses a variable no enclosing route param provides | `FLM3003`, against the enclosing route's path |

The type argument on a group's read is optional and only there to name the data when the app has
more than one record: `usePageQuery<SpeciesTypes$result>()`. It is constrained to the generated
registry's union, so it names one of the app's own records and an invented type is a compile error.
The generated registry (`FlammeGeneratedRoutes`) holds every record's data, so its default is the
union of all of them; the runtime always picks the caller's own loader.

### `404.vue` and `[...notFound].vue`

A catch-all file is the not-found page of its **directory**, and it plans a child record of the record
that already renders that directory's URL. `src/pages/admin/404.vue` matches `/admin/**` and renders
inside `admin/+layout.vue`; the root `src/pages/404.vue` stays the app-wide catch-all.

| File under `src/pages/` | Record | Catches |
| --- | --- | --- |
| `404.vue` | `not-found`, a child of the root record | every path no other record matches |
| `admin/404.vue` beside `admin/+layout.vue` | `admin.not-found`, a child of `admin.+layout` | `/admin/**` |
| `admin/404.vue` beside `admin/index.vue` (no layout) | `admin.not-found`, a child of the index page | `/admin/**` |
| `admin/nested/404.vue` with no record for `admin/nested` | `admin.nested.not-found`, a child of the record above with the directory spelled out | `/admin/nested/**` |
| `[id]/404.vue` beside `[id].vue` | `[id].not-found`, a child of `[id]` | `/:id/**` |
| `vault/key/404.vue` with no page, index page or layout for `vault/key` | none | `FLM3010` |

Three rules decide where it goes:

- **The host is the deepest record whose URL is a prefix of the directory's.** `admin/+layout.vue`
  (at `/admin`), or the `index.vue` the layout above it renders, or the page that owns the directory
  (`[id].vue` is `/:id`). The catch-all hangs off that record, so the layout chain renders it.
- **The child path is what the host does not cover.** A host that renders the directory's own URL gets
  the plain `:pathMatch(.*)*`; a host one or more directories above gets the directories in between in
  front of it (`nested/:pathMatch(.*)*`). A pathless catch-all (`path: ''`) matches only its parent's
  own URL, which is the one URL a not-found page must not answer, so no catch-all is ever pathless.
- **The parameters survive.** The record keeps its `kind: 'page'` and its `pathMatch` param, and a
  directory param rides along: `[id]/404.vue` is a record with `params: ['id', 'pathMatch']`, so
  `$id` in its document is the id the URL was on.

**Precedence.** A directory that declares both names uses `404.vue`: `NOT_FOUND_FILES` is
`['404.vue', '[...notFound].vue']` and the first file wins, with `FLM3001` naming the second one. The
losing file plans no record, so nothing is silently shadowed.

**A directory no record covers** is `FLM3010`: the catch-all plans **no** record rather than a
top-level one at the directory's absolute path, because a flat record matches every path in the app
(that is the bug this convention exists to prevent). Add the directory's `index.vue` or `+layout.vue`
to give the catch-all a record to nest under.

::: warning A design decision, not a vue-router limitation
vue-router matches a nested `:pathMatch(.*)*` child fine, in any position, and its ranker keeps a more
specific sibling (`admin/settings`) ahead of it. The record is a child because that is where its
subtree is, and nothing about the matcher forces a flat table.
:::

### Components are loaded lazily

A generated record imports its page, layout and route-group components with a dynamic `import()`,
and `defineFlammeRoutes` wraps that in `defineAsyncComponent`, so each route is its own chunk. The loader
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
boundary's `#fallback` slot; [limitations.md](/limitations) records that gap. Server-rendered HTML
does not stream patches.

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
    component: () => import('../src/pages/+layout.vue'),
    params: [],
    redirect: '/1',
    loaders: [],
  },
  {
    name: '[[id]]',
    path: '/:id?',
    parent: '+layout',
    // the path relative to the parent, which is the field `defineFlammeRoutes` nests by:
    // vue-router reads a child's path against its parent's, so `path` stays the absolute URL
    segment: ':id?',
    meta: { flamme: 'page' },
    component: () => import('../src/pages/[[id]].vue'),
    params: ['id'],
    loaders: [
      {
        load: (client) =>
          createPageLoader(client, DocInfo, [{ variable: 'id', param: 'id', coercion: 'int' }]),
      },
    ],
  },
  {
    name: '[[id]]/(types)',
    path: '',
    parent: '[[id]]',
    segment: '',
    meta: { flamme: 'page' },
    component: () => import('../src/pages/[[id]]/(types)/+page.vue'),
    params: ['id'],
    loaders: [
      {
        load: (client) =>
          createPageLoader(client, DocSpeciesTypes, [
            { variable: 'id', param: 'id', coercion: 'int' },
          ]),
      },
    ],
  },
];
```

| Export | Read by | Why |
| --- | --- | --- |
| `records` | tests, tools | the flat table (one record per page, layout, route group and catch-all) with its loader factories; each nested record carries the `segment` it is nested by, and `defineFlammeRoutes` puts the tree together |
| `routes` (default) | `createFlammeRouter()` | the nested vue-router table, loaders materialised against the app's client |
| `pages` | app code (typed links), tests | file, path, params and document names per record |
| `pageQueries` | types only | the type carrier for the registry (its values are `null` at runtime) |
| the `declare module` block | TypeScript | fills `FlammeGeneratedRoutes`, one entry per record with a query (a group's record included) |

`.flamme/auto-routes.ts` is the shim `createFlammeRouter` imports when nothing has installed the
table yet. It is three lines: import `setGeneratedRoutes`, import the table, install it.

The registry is what types the call site. The generated module augments `FlammeGeneratedRoutes`,
one entry per record that declares a query, so `usePageQuery()` returns that registry's query handle:
`data`, `errors`, `fetching`, `partial`, `stale`, `source`, `variables`, `pageInfo`, `hasNextPage`,
`hasPreviousPage`, `loadingNextPage`, `loadingPreviousPage`, `loadNextPage`, `loadPreviousPage`,
`refetch` and `loaderError`. Which record renders a component is a runtime fact (the `<RouterView>`
nesting), so the default is the **union** of the registry's entries; an app with one record gets its
exact data, and a component with siblings (a second page, a route group) names its own with a type
argument: `usePageQuery<SpeciesTypes$result>()`. A page with no query has no entry, and
`usePageQuery()` there throws `FLM4010` naming the route.

## What it costs: the request counts

Two suites measure this against a **real** `Client` (real cache, real in-flight table, real
subscription), a counting transport and generated-shaped artifacts.

| Scenario | Documents needed | Requests measured |
| --- | --- | --- |
| Navigate to `/:id` | `Hello` (layout) + `SpeciesInfo` (page) | 2, one per document, both issued during navigation; the page component issues none |
| Param arrived as a string, document wants `Int!` | same two | every request carries the **number** |
| The page's own handle | – | resolves the **page's** loader, not the layout's; a group's component resolves the group's |
| A page with a route group | the page's + `(name)/+page.gql` | **1 per record**, all issued during navigation in one round trip; neither component issues one |
| Colocated fragment child | `SpeciesInfo` only | **0 extra**: the child reads through the reference the page's one request wrote |
| Back, then forward to an already-visited route | `Hello` once, `SpeciesInfo` once per distinct id | **0** on back and **0** on forward |
| Change only the param (`/1` → `/2`) | `SpeciesInfo` refetches | exactly **1** new request; the layout does not refetch and the page's `setup()` ran **once** (no remount) |
| A failed page read | – | the navigation resolves and the page's loader carries the error |

The shape behind those numbers: one navigation issues the requests of the **records it matches**
(a layout, a page, its route groups), and nothing else. Fragments never add a request, because a fragment has no request of its own; it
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
- **A page with more than one document.** Nest a route group: `(name)/+page.gql` and
  `(name)/+page.vue`, with `<RouterView />` where the section goes. The explicit API
  (`createRouteLoaders` plus `queryLoader`) is for a document the convention does not cover at all,
  for example a route table built outside `src/pages/`.
- **One route beside the file tree.** A legacy URL or a redirect is a hand-written `FlammeRoute`
  record passed to `createFlammeRouter` in the `handwritten` option, where it composes with the
  generated table (a matching `name` replaces a record, a `parent` nests under one, `path: ''` is a
  pathless child, and a path collision is `FLM4017`). The rules table and the Pokedex's own record
  are on [router.md](/router#hand-written-routes-beside-the-generated-table).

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
| Two **primary** query documents in one page directory | `routing.document` decides (`auto` prefers the document file) and `FLM3004` names both documents either way. A directory that declares both `+page.gql` and `+page.ts` is `FLM1030`, and the document file is the loader. A second query is a route group instead, which is not a conflict. |
| A route group with a missing file | `FLM3005` for a missing `(name)/+page.vue`, `FLM3006` for a missing `(name)/+page.gql` (or `+page.ts`); either way the group plans no record, so the route it belonged to stays exactly as it was. |
| A top-level route group with no root `index.vue` | `FLM3009` naming `src/pages/index.vue`: the root `+layout.vue` cannot host the group, because the pathless record would take `/` and drop the layout's redirect. Nothing is re-parented. |
| A route group in a directory no page, index page or layout declares | `FLM3009` naming the directory and the `index.vue` or `+layout.vue` to add; the group's path is not silently dropped to the URL root. |
| A catch-all in a directory no page, index page or layout declares | `FLM3010` naming the directory and the `index.vue` or `+layout.vue` to add; the catch-all plans no record rather than a top-level one that would match the whole app. |
| `404.vue` and `[...notFound].vue` in one directory | `404.vue` wins (`NOT_FOUND_FILES` order) and `FLM3001` names the file that lost. |
| A dynamic directory's catch-all (`[id]/404.vue`) | The child of `[id]`: `/:id/:pathMatch(.*)*`, with `id` and `pathMatch` both on the record, so `$id` resolves for the catch-all's own document. |
| A file in a group's directory that the convention does not use | `FLM3008`, naming the file. A group declares `+page.vue`, its own document and an optional `+layout.vue`; nested directories inside a group are not routes. |
| The retired `+page.<handle>.gql` / `+layout.<handle>.gql` spelling | `FLM3007`, naming the `(handle)` group the document belongs in. It produces no loader, and `usePageQuery({ document })` throws `FLM4015` rather than reading nothing. |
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
| Navigate to `/2` | Dex 2, chain names, one move. Three POSTs, one per record the route matches: `Favorites` (the layout), `Info` (the page) and `SpeciesTypes` (the `(types)` route group). |
| Hover `/3` | No new request: species 3 is already in the loaded chain, so its fragment is warm. |
| Click `next` | Dex 5, one new POST per record of the page (`Info` and the `(types)` group's `SpeciesTypes`). |
| Go back | Dex 4 with zero new requests. |

The count is per record, not per component: the page and the group components issue none of them,
and the group's document is a record of its own rather than a second read of the page's. The route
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

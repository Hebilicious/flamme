---
title: "Core concepts"
---

# Core concepts

This page defines the vocabulary: what a document is, what a fragment is, how a page query differs
from a route query, what the cache and a store do, what a loader does during navigation, and what a
layout is. Every term is defined against the code that implements it.

If you want the map first, read [Architecture](/architecture). If you want the files of a minimal
app, read [Getting started](/getting-started).

## Document

A document is one GraphQL definition: a query, a mutation, a subscription or a fragment. It is the
unit the compiler extracts and the unit an artifact is generated from.

A document may contain exactly one operation or one fragment. Two definitions in one file are
`FLM1011` (`a document must contain exactly one operation or fragment, found 2`). Fragments that the
operation spreads are separate documents, and the compiler follows the spread graph to merge them
into the operation's printed document.

A document carries **variables** if it is an operation, and it has a **name**: the operation name,
or the fragment name. The name is the artifact's file name, the name in the `$flamme` barrel and the
name `flamme explain` takes.

Two diagnostics are worth knowing before you write documents:

- **Reachability.** A fragment that no operation can reach, directly or through other fragments, is
  `FLM1002`: `Fragment "FavoritePreview" (...) is never spread by an operation; add it to a query or
  delete it.` It is an error, not a warning, because colocation makes dead fragments common. When the
  project has no operations at all, the hint points at your `include` globs, since every fragment is
  then unreachable.
- **Unused variables.** A variable the operation declares and never uses is a `graphql.validate`
  failure, reported as `FLM1007`. The exception is a variable consumed only by a conditional
  directive such as `@when`, which the compiler knows about and does not report.

### The three surfaces

The compiler accepts the same document written three ways. They differ in where the source lives and
what the component imports, not in what the compiler produces: all three become the same artifact
with the same hash. The three blocks below are the same query in each form; use the control to see
one at a time.

```graphql:src/pages/species/+page.gql {style=gql}
query Species($id: Int!) {
  species(id: $id) {
    id
    name
    ...SpriteInfo
  }
}
```

```ts:src/documents/species.ts {style=ts}
import { graphql } from '$flamme';

export const Species = graphql(`
  query Species($id: Int!) {
    species(id: $id) {
      id
      name
      ...SpriteInfo
    }
  }
`);
```

```vue:src/pages/species/[id].vue {style=inline}
<script setup lang="ts">
import { graphql } from '$flamme';
import { usePageQuery } from '@flamme/router/auto';

// The tag is compiled away: this const is the generated artifact module.
const Species = graphql(`
  query Species($id: Int!) {
    species(id: $id) {
      id
      name
      ...SpriteInfo
    }
  }
`);

const { data } = usePageQuery();
</script>
```

| | Document file | TypeScript module | Inline |
| --- | --- | --- | --- |
| **Looks like** | `+page.gql`, or any `.gql` file | `graphql()` in a `.ts` module, re-exported | `graphql()` or a `<gql>` block in the `.vue` |
| **The compiler** | Reads the file, and declares the module in `ambient.d.ts` | Replaces the tag with the artifact import | The same, in the script block; a `<gql>` block gets an appended import |
| **The import** | default from the `.gql`, or named from the `$flamme` barrel | named, from your own module | none, or named from `$flamme` for a `<gql>` block |
| **Choose it when** | the query is the page's contract | you compose or reuse the document | it is local to one component |
| **Trade-off** | a second file; only `.gql` is declared | compile-time only; no interpolation | nothing else can import it |

Three facts hold for every surface:

- The `graphql` tag is only recognised when it resolves to an import from `$flamme`. A tag bound to
  anything else is ignored with a warning (`FLM1011`), and the call throws at runtime because
  nothing compiled it away.
- The document text must be a static string. A template with `${...}` is `FLM1011`.
- `GraphQL<...>` with type arguments is not a surface (`FLM1022`). Use one of the three above.

#### The `<gql>` block

A `<gql>` block is a top-level SFC custom block named `gql`. It is the surface the routing
convention prefers for a page, because the query sits in the page file without being buried in a
script tag.

```vue:src/pages/species/[id].vue
<gql>
	query Species($id: Int!) {
		species(id: $id) {
			id
			name
		}
	}
</gql>

<script setup lang="ts">
import { usePageQuery } from '@flamme/router/auto';

// The generated loader fetched this page's document during navigation.
const { data, errors, fetching } = usePageQuery();
</script>
```

The rules:

- **Exactly one operation or fragment.** Zero definitions, or several, is `FLM1011`. The block's
  `name` attribute wins as the document name; otherwise the single definition's own name is used.
- **`<gql src="./Species.gql">` reads its content from another file**, and the block body must then
  be empty. This is the one form of the surface that has an external file behind it.
- **The block compiles and runs like any other document.** The Vite plugin rewrites the SFC and
  appends the artifact import to the script block, so the route generator and the compiler both see
  a normal document.
- **Typed access needs an explicit import.** A `<gql>` block declares no TypeScript binding, so a
  component that wants to name the document itself writes
  `import { Species } from '$flamme'`. When no file in the project imports that name, the compiler
  emits `FLM1018` (a warning, not an error): *the block compiles, but the component has no typed
  handle for it*. The reason is a tool limitation: `vue-tsc` and Canon generate virtual documents
  for a file's template, script and style blocks only, and a file-scoped ambient declaration cannot
  be faked. The block still becomes an artifact and still reaches the cache; only the name is
  missing.

**Evidence that the surface works, from this repository.** The Pokedex page
`apps/pokedex/src/pages/[[id]].vue` declares `query Info` in a `<gql>` block and reads it with
`usePageQuery()`, naming neither the document nor the client:

- the generated `apps/pokedex/.flamme/routes.ts` attaches the `Info` loader to the `[[id]]` record,
  with `meta: { flamme: 'page' }` and `[{ variable: 'id', param: 'id', coercion: 'int' }]`, which
  only exists because the block was extracted as a document;
- the built bundle `apps/pokedex/dist/assets/index-CrZibhPB.js` contains the compiled document once,
  in the compiler's printed form (`query Info($id: Int! = 1, $first: Int = 1, ...)`, with the
  pagination cursors the compiler injects, not the text in the block), and the source form
  `query Info($id: Int! = 1) @loading` appears nowhere;
- no `</gql>` occurs anywhere in the bundle, and the only occurrence of the string `<gql>` is inside
  the runtime's `FLM4010` error message. The SFC syntax does not survive compilation; the document
  does;
- `flamme check` in `apps/pokedex` reports no `FLM1018`, because `src/prefetch.ts` and
  `test/client.test.ts` import `Info` from `$flamme`. Remove those imports and the warning appears.

## Fragment

A fragment is a named selection on one type, colocated with the component that reads it. It is a
**data dependency**, not a query: nothing fetches it, and it is never a request of its own.

```vue:src/components/Sprite.vue
<script setup lang="ts">
import { computed } from 'vue';
import { useFragment } from '@flamme/vue';
import { graphql } from '$flamme';
import type { SpriteInfo$key } from '$flamme';

const SpriteInfo = graphql(`
  fragment SpriteInfo on Species {
    name
    sprites {
      front
    }
  }
`);

// `SpriteInfo$key` is the masked reference type: the generated type of this prop.
const props = defineProps<{ species: SpriteInfo$key }>();
const { data, pending } = useFragment(() => props.species, SpriteInfo);

const front = computed(() => data.value?.sprites.front ?? null);
</script>

<template>
  <img v-if="front" :src="front" :alt="data?.name" />
</template>
```

- **Masking.** A parent that spreads `SpriteInfo` does not gain access to `name` or `sprites.front`.
  Its read projects its own fields plus a reference, so `data.species.name` is `undefined` at runtime
  and a type error at compile time. The record in the cache still holds those fields, because the
  parent's request selected them; the mask is a read-time projection.
- **`$key`.** The generated reference type for a fragment is `<Name>$key`. It is what a child prop
  should be typed as, and it is the only thing `useFragment` accepts. `<Name>$data` is the fragment's
  own result type, which the child gets back from `useFragment`.
- **The reference.** The parent's read writes the reference under ` $fragments` on the record:
  `{ SpriteInfo: { parent: 'Species:1', variables: {} } }`. That is a record id plus the parent
  document's variables, which is how the child's read finds the same record in the cache.
- **No variables of its own.** A fragment has no variable definitions and cannot be given arguments
  (a spread with arguments is not standard GraphQL, and `@arguments`/`@with` are reserved). It is read
  through a parent's reference, so the variables it resolves with are the parent document's. This is
  the sharpest difference from a query: a query owns variables, a request and a cache policy; a
  fragment owns a selection and a read.

A fragment reachable from no operation is `FLM1002`, and a fragment spread with no definition is
`FLM1001`. A fragment on a type with no key field is not addressable: its fields are inlined into the
parent's read and no reference is generated, with `FLM1023` naming the type. Masking, prop
declarations and nested handoffs are covered in full on [Fragments](/fragments).

## Page query

A page query is the query a page owns. Under the routing convention you do not declare that
ownership anywhere: a page's document **is** its page query.

```graphql:src/pages/species/+page.gql
query Species($id: Int!) {
  species(id: $id) {
    id
    name
  }
}
```

```vue:src/pages/species/[id].vue
<script setup lang="ts">
import { usePageQuery } from '@flamme/router/auto';

// No argument. The route already knows which loader this page's document became.
const { data, errors, fetching, refetch } = usePageQuery();
</script>
```

What happens between those two files:

1. The generator finds the page's document: the `+page.gql` beside the page, a `graphql()` tag, or a
   `<gql>` block. `routing.document` (`'auto'`, `'colocated'`, `'tag'`, `'gql-block'`) picks which
   surface wins when a page has more than one.
2. It plans a loader for it and writes the record into `.flamme/routes.ts`, with the loader factory
   in the record's `loaders` and `meta: { flamme: 'page' }`.
3. `createFlammeRouter()` materialises that factory against the app's client and fills
   `meta.loaders`, which is the list the navigation guard runs.
4. The loader resolves the route's params into the document's variables by name, coerced by the
   variable types (`$id: Int!` turns the URL's `"152"` into `152`), and fetches before the page
   mounts.
5. `usePageQuery()` walks `route.matched` from the deepest record outwards, takes the first record
   whose `meta.flamme` is `'page'`, and renders that loader's read.

`usePageQuery()` takes **no arguments** because there is nothing left to say: the route carries the
loader, the loader carries the artifact and the variables getter, and the client was bound at router
creation. The composable skips layout records deliberately, so a page and its layout may each declare
a query and neither call site has to say which one it means. A page record with no loader is an
error, not an empty handle: `usePageQuery()` throws `FLM4010`, naming the route and saying that a page
declares a query with a colocated document, a `graphql()` tag or a `<gql>` block.

One query per page is the convention's limit: the generator makes the page's **first** `query`
operation its loader, and `FLM3004` names both documents when a page has several. A second, separate
query on the same route is the explicit API below.

## Route query

A route query is a query attached to a route by hand, through the explicit API. Nothing generates it
and nothing connects the route to the component, so both ends say what they mean: the route lists the
loader in `meta.loaders`, and the component renders it by passing the loader to `useRouteQuery`.

```ts:src/loaders.ts
import { createRouteLoaders } from '@flamme/router';
import { Species, Sidebar } from '$flamme';

// The client is bound once, here, because a loader runs outside any component.
export const loaders = createRouteLoaders(client);

export const species = loaders.query({
  artifact: Species,
  variables: (route) => ({ id: route.params['id'] }),
});

export const sidebar = loaders.query({ artifact: Sidebar });
```

```ts:src/routes.ts
import { species, sidebar } from './loaders.js';

export const routes = [
  {
    path: '/species/:id',
    component: SpeciesPage,
    meta: { loaders: [species, sidebar] },
  },
];
```

```vue:src/pages/SpeciesPage.vue
<script setup lang="ts">
import { useRouteQuery } from '@flamme/router';
import { SpeciesPageQuery } from '$flamme';
import { loaders } from '../loaders.js';

// The page's own read: the loader value is the argument.
const page = useRouteQuery(loaders.species);
const sidebar = useRouteQuery(loaders.sidebar);
</script>
```

`useRouteQuery(loader)` returns everything `useQuery` returns (`data`, `errors`, `fetching`,
`partial`, `stale`, `source`, `variables`, `refetch`, and the pagination surface) plus
`loaderError`, the loader's own failure. `errors` is the read's errors merged with the loader's,
deduplicated by message, so a failed page read renders the page's error state rather than cancelling
the navigation. `DataLoaderPlugin` must be installed on the app before the router; without it the
composable reports that in one line instead of failing inside vue-router.

A route that does not list the loader in `meta.loaders` still works: the composable's own read
triggers the request, so the first paint is the loading state and the request is still the loader's
one.

### When to use which

The convention covers one case well: a page that maps one-to-one to a route, whose query is its own.
Reach for the explicit API when the query is **not a page's own**:

- a sidebar, a favourites bar, a modal or a wizard step whose data a second route-level document
  should fetch before the route renders;
- a page that owns two independent queries, since the convention generates one loader per page;
- a route table you generate or write yourself, where there is no `src/pages/` tree to read;
- tests, where passing the route table explicitly (`createFlammeRouter({ routes })`) and the loaders
  by value is what makes the wiring assertable.

| | Page query | Route query | Component read |
| --- | --- | --- | --- |
| **Composable** | `usePageQuery()` | `useRouteQuery(loader)` | `useQuery(artifact, vars)` |
| **Question** | What is this page's query? | What does this loader own? | What does this document say now? |
| **Needs** | nothing | the loader value | the document and the variables |
| **Request starts** | in the navigation guard, before the page mounts | in the guard; a route that omits the loader falls back to the composable's read | on mount, from the component's store |
| **On navigation** | the guard re-runs the page's loader | the guard re-runs each listed loader | nothing automatic |
| **Reach for it** | a page with one query of its own | a query that is not a page's own; a hand-written table; a test | a bar, a dialog, a search box, a hover prefetch |
| **Give up** | one query per page; one `+page.gql` per directory | you maintain the route table and the loader list | no fetch before render |

Three details the table compresses. A param change re-runs the page's loader, and a variable that did
not change issues nothing, so `/species/1` to `/species/2` is exactly one request while the layout's
own query is untouched. A `useRouteQuery` read follows the route through the loader's variables
function, so a variable that comes from a param stays correct across navigations with no code in the
component. `useQuery` is the only one of the three that is not tied to a route: it re-points when its
variables getter changes, and whether a request follows is the client's cache check, not a
navigation.

A fragment is none of the three: it is never read this way. It is handed to `useFragment`, and a
fragment whose parent is not part of the current route's documents is warmed with
`prefetchFragment(client, fragment, reference, { parent, variables })`, which runs the parent
document for that reference's record.

## Cache and store

The cache is **normalized**: a response is not stored as a result tree but written into records keyed
by `Type:key` (`Species:1`, `_ROOT_` for the query root), and every read is answered by walking the
artifact's selection over those records. What that buys:

- one copy of a record, so a mutation that writes `Species:1` is visible to every reader of it,
  whether the reader fetched it, read it through a fragment or is a second component with the same
  document;
- a read is a **subscription**: the cache notifies the readers whose selected fields were written,
  coalesced per microtask, so there is no invalidation step and no refetch to remember;
- a masked fragment read is the same machinery with a smaller selection, which is why a child that
  declares a fragment issues no request and still updates.

A **store** is the runtime object behind one read: a refcounted wrapper over the lifecycle of one
`(artifact, variables)` pair. `useQuery`, `useFragment`, `usePageQuery` and `useRouteQuery` each
acquire a store, subscribe to it and release it when the component unmounts. Two components that read
the same document with the same variables share one store, and the client's in-flight table is keyed
by `hash::variables`, so:

- the same query in two components is one request;
- a prefetch that races a component's read is joined, not duplicated;
- a route loader and a component that read the same document during the same navigation produce one
  request;
- a second navigation to a route the cache can answer produces none.

Record keys come from the compiler's configuration: `keys` per type in `flamme.config.ts`, compiled
into `.flamme/runtime/index.ts` as `cacheKeys` and `defaultKeys`. Pass them to `createFlamme`; without
them the runtime falls back to `['id']` and two records can collide or miss. See [Cache](/cache) for
keys, layers and the four result flags.

## Loader

A loader is what turns a route into a request. It is a vue-router basic data loader that the runtime
owns through `queryLoader` (the explicit API) or `createPageLoader` (the generated route table).

During a navigation it does four things:

1. **Resolves variables from the route.** A generated loader coerces params by the document's
   variable types; an explicit loader calls the `variables` function you gave it.
2. **Subscribes to the document's cache read** and exposes the result as a stable reactive object, so
   the page renders from the cache and keeps updating after the navigation commits.
3. **Fetches before render.** It calls `client.query({ variables, policy, signal })`, which is the
   client's own pipeline: a cache read first, and a request only on a miss. The guard awaits it, so
   the page mounts with data rather than with a loading state. A failed read becomes a
   `QueryLoaderError`; `createFlammeRouter` lists that error as expected, so the navigation commits
   and the page renders its own error state.
4. **Cancels on abort.** The navigation's `context.signal` is passed to the request. A second
   navigation that supersedes the first aborts it, and the rejection is rethrown as the signal's own
   reason so the loader machinery swallows it rather than failing the app.

The relationship with the cache is one of ownership. **The cache is the source of truth; the loader
is a prefetch.** The loader writes nothing directly: it runs a query, the response is written into
the cache, and the loader's `data` is a cache read kept in sync by a subscription. That is why the
page's own read costs nothing after navigation, why back and forward cost zero requests, and why a
component that reads the same document is not a second source of truth. [Routing](/routing) has the
measured request counts; the explicit API is on [Router integration](/router).

## Layout

A layout is the `+layout.vue` of a directory. It wraps the pages of that directory through a nested
`<router-view>`, so it is not unmounted when the path changes inside it: state it holds, and
subscriptions it started, survive a navigation between its pages.

```vue:src/pages/+layout.vue
<script setup lang="ts">
import { RouterView } from 'vue-router';

import FavoritesBar from '../components/FavoritesBar.vue';
</script>

<template>
  <main class="app">
    <h1>Pokédex</h1>
    <FavoritesBar />
    <RouterView />
  </main>
</template>
```

Nesting follows the directories: a layout wraps its own directory's pages, an inner layout nests
inside an outer one, and the page is at the bottom. A page whose nearest layout has no record of its
own still renders it through the generated `meta.layout`.

**A layout can own its own query**: `+layout.gql` beside it. It then gets its own loader on the
layout record, which the same navigation runs, so the layout's data is in the cache before either
the layout or its page renders. The layout reads it as a cache read, because the loader already
fetched it; a component the layout renders can do that read instead, which is what the Pokedex does:
its bar is a component-level read in `FavoritesContainer.vue`, and the layout file records that
`+layout.gql` is the convention for a layout that needs its own loader.

`usePageQuery()` deliberately skips layout records, so a page's `usePageQuery()` returns the page's
query and never the layout's. A query that belongs to a bar every route renders, and not to any one
route, is a component-level read: see the third column of the table above.

## Related pages

- [Architecture](/architecture) for why these pieces exist and how they fit.
- [Fragments](/fragments) for masking, `$key`, prop descriptors and nested handoffs.
- [Routing and route loaders](/routing) for the conventions, the generated route table and the
  request counts.
- [Router integration](/router) for the explicit API in full.
- [Cache](/cache) for record keys, layers, policies and the result flags.
- [Getting started](/getting-started) for the five files of a minimal app.

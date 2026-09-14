---
title: "Core concepts"
---

# Core concepts

This page defines the vocabulary: what a document is, what a fragment is, how a page query differs
from a route query, what the cache and a store do, what local-first means, what a loader does during
navigation, and what a layout is. Every term is defined against the code that implements it.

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

### Where a document is declared

A document is declared in one of two places, and each place has an owner.

- **A page query is a route contract.** It lives in a file the router can find: `+page.gql` in the
  page's directory, or `+page.ts` in the same directory exporting `Page`. `+layout.gql` and
  `+layout.ts` are the same pair for a layout.
- **A fragment belongs to a component.** It is declared inline, with a `graphql()` tag in the
  component's `<script setup>`, and that is the only form a fragment takes.

A document that belongs to neither is still a `.gql` file or a `graphql()` tag in a `.ts` module,
imported by whichever component needs it: a modal, a search box, a bar that is not a route. What
does not exist is a **query** written inline in a `.vue`: an inline query is `FLM1027`, because a
query is a route contract and the router has to be able to find it. A mutation or a subscription may
be declared inline, because no route owns it.

The same page query, written both ways. The caption on each block names the file it is, and the
control in the nav bar switches every example on the site between the two.

```graphql:src/pages/species/[id]/+page.gql {style=gql}
query Species($id: Int!) {
  species(id: $id) {
    id
    name
    ...SpriteInfo
  }
}
```

```ts:src/pages/species/[id]/+page.ts {style=ts}
import { graphql } from '$flamme';

export const Page = graphql(`
  query Species($id: Int!) {
    species(id: $id) {
      id
      name
      ...SpriteInfo
    }
  }
`);
```

The module may also re-export a document that already exists, which is how several pages share one
document:

```ts:src/pages/species/[id]/+page.ts
export { Species as Page } from '../../documents/species.js';
```

#### A fragment, inline in its component

```vue:src/components/Sprite.vue
<script setup lang="ts">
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

const props = defineProps<{ readonly species: SpriteInfo$key }>();
const { data } = useFragment(() => props.species, SpriteInfo);
</script>
```

A fragment is never written in a `.gql` file and never shared between components. Components are
the unit of reuse: a second component that needs the same fields declares its own fragment with its
own name, and the compiler merges the two selections into one read. Colocation is the mechanism the
whole library is built around; [Fragments](/fragments) states the thesis and the mechanics.

#### Choosing a surface

| Surface | Looks like | Choose it when | The cost |
| --- | --- | --- | --- |
| Document file (declarative) | `+page.gql` | the query is the page's contract, and a reviewer should read it as a document | a second file per page |
| TypeScript module (programmatic) | `+page.ts` exporting `Page` | several pages share one document, or the document is easier to build in TypeScript | the query sits one import away from the page |
| Inline fragment | `graphql()` in `<script setup>` | every component that reads fragment fields | none: this is the only form a fragment takes |

Three facts hold for every surface:

- The `graphql` tag is only recognised when it resolves to an import from `$flamme`. A tag bound to
  anything else is ignored with a warning (`FLM1011`), and the call throws at runtime because
  nothing compiled it away.
- The document text must be a static string. A template with `${...}` is `FLM1011`.
- `GraphQL<...>` with type arguments is not a surface (`FLM1022`). Use one of the two above.

**Under the hood there is still a document and an artifact.** The compiler extracts the source,
validates it against the schema, prints the merged document and emits one artifact module per
document into `.flamme/artifacts/`. A `.gql` file and a `graphql()` tag differ only in where the
text came from: both become the same artifact with the same hash. Writing an artifact by hand is
possible and is advanced usage. The generated module is the contract the runtime reads, so a
hand-written one has to match it exactly, and nothing here needs you to.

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

A page query is the query a page owns. Under the routing convention nothing declares that
ownership: the document the page's directory holds **is** the page query, and the loader generated
from it is what runs during navigation.

::: diagram The route-loading sequence
route-loading
:::

One navigation, start to finish. The file names are real and so are the generated ones.

**1. On disk there are two files.** The page and the document its directory declares:

```graphql:src/pages/species/[id]/+page.gql
query Species($id: Int!) {
  species(id: $id) {
    id
    name
    ...SpriteInfo
  }
}
```

```vue:src/pages/species/[id]/[id].vue
<script setup lang="ts">
import { usePageQuery } from '@flamme/router/auto';

// No argument. The route already knows which loader this page's document became.
const { data, errors, fetching, refetch } = usePageQuery();
</script>
```

The page component is not where the query lives, and it names neither the document nor the client.
A `+page.ts` in the same directory, exporting `Page`, is the same thing written in TypeScript. A
directory that declares both is `FLM1030`: the document file is the loader.

The document above spreads `...SpriteInfo`, and that spread is not a second query: the compiler
inlines the fragment's fields into this operation and appends the fragment's definition to the
printed document, so the page query and every fragment it spreads leave as **one document in one
request**. [Fragments](/fragments#composition-one-operation-one-request) works through the emitted
artifact, the cache write and the per-component reads.

**2. The compiler writes the loader and the registry.** `.flamme/routes.ts` gets one record per page
and layout, and the page's record carries the loader factory its document produced:

```ts:.flamme/routes.ts (excerpt, the Pokedex)
/** This file is automatically generated by Flamme. Do not edit. */
export const records: readonly FlammeRoute[] = [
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

`.flamme/artifacts/Species.ts` is the compiled document, and `.flamme/index.ts` exports it under the
document's name so a component can import it from `$flamme`. The same module carries `pages` (file,
path, params and document names, for typed links and tests) and `pageQueries`, the type-only
registry. It also augments `FlammeGeneratedRoutes`, which is what makes the call site typed with
nothing at either end.

**3. During navigation the generated loader runs.** `createFlammeRouter()` materialises each factory
against the app's client and fills `meta.loaders`, which is the list the navigation guard runs. The
loader resolves the route's params into the document's variables by name, coerced by the variable
types (`$id: Int!` turns the URL's `"152"` into `152`), and calls
`client.query({ variables, policy, signal })`. The guard awaits it, so the response is written into
the normalized cache before the page renders. A second navigation that supersedes the first aborts
it through `context.signal`.

**4. The page calls `usePageQuery()`.** It walks `route.matched` from the deepest record outwards,
takes the first record whose `meta.flamme` is `'page'`, and returns that loader's read: `data`,
`errors`, `fetching`, `partial`, `stale`, `source`, `variables`, `pageInfo`, `hasNextPage`,
`hasPreviousPage`, `loadingNextPage`, `loadingPreviousPage`, `loadNextPage`, `loadPreviousPage`,
`refetch` and `loaderError`. The composable takes no arguments because there is nothing left to
say: the route carries the loader, the loader carries the artifact and the variables getter, and
the client was bound at router creation. Layout records are skipped deliberately, so a page and its
layout may each declare a query and neither call site has to say which one it means.

**5. The component's own reads cost nothing.** The page's one request spread the fragments its
children declared, so the response already wrote every field their `useFragment` calls read. A
component's `useQuery` for the same `(artifact, variables)` joins the loader's cache entry rather
than issuing a second request. Either way the composable subscribes to records it did not fetch, so
a later mutation updates it with no refetch.

### Generated, written, called

| Piece | Where it comes from | Who names it |
| --- | --- | --- |
| `+page.gql` / `+page.ts` | written | nothing: the page directory is the convention |
| `.flamme/artifacts/Species.ts` | generated | the compiler |
| `.flamme/routes.ts`: `records`, `loaders`, `meta`, `pages`, `pageQueries` | generated | the compiler |
| the `FlammeGeneratedRoutes` augmentation | generated | the compiler |
| `createFlammeRouter()` | written, once in `main.ts` | `main.ts` |
| `meta.loaders` | generated, then filled with the app's client at router creation | the compiler |
| `usePageQuery()` | called in the page | nothing: it takes no argument |

A page record with no loader is an error, not an empty handle: `usePageQuery()` throws `FLM4010`,
naming the route and saying that a page declares a query with a colocated document (`+page.gql`) or
a page module (`+page.ts`). A page with no query renders without calling the composable.

Every generated row is a real file on disk, and every generated file that can carry a comment opens
with `/** This file is automatically generated by Flamme. Do not edit. */`. A file with that first
line is derived output: read it, and never edit it. [Getting started](/getting-started#the-banner-on-every-generated-file)
has the full inventory of generated files, the JSON and SDL files that carry no banner, and the list
of files that are yours.

One query per surface is the convention's limit: the generator makes the page's **first** `query`
operation its loader, and `FLM3004` names both documents when one surface yields several. A second
document on the same URL is a **route group**: a `(name)` directory with its own `+page.gql` and
`+page.vue`, which gets a record of its own and loads in the same navigation. A query that is not a
page's own is the explicit API below.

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
- a page that owns two queries whose data one component needs together, since a route group gives
  each document a component of its own and the parent cannot read the group's document;
- a route table you generate or write yourself, where there is no `src/pages/` tree to read;
- tests, where passing the route table explicitly (`createFlammeRouter({ routes })`) and the loaders
  by value is what makes the wiring assertable.

The four pieces of that API, and when each one is right:

| Piece | What it is | Reach for it when |
| --- | --- | --- |
| `createRouteLoaders(client)` | builds loader factories bound to one client | a route's query is not a page's own, and the client should be named once |
| `loaders.query({ artifact, variables })` | one loader: an artifact, a variables function, a cache policy | a route-level document should load before the route renders |
| `queryLoader({ client, artifact, variables })` | the same loader built directly | you have a client in hand and one loader to build |
| `meta.loaders` | the route record's list, which the navigation guard runs | any hand-written route table |
| `useRouteQuery(loader)` | the read, with the loader value as the argument | the component that renders that loader |

| | Page query | Route query | Component read |
| --- | --- | --- | --- |
| **Composable** | `usePageQuery()` | `useRouteQuery(loader)` | `useQuery(artifact, vars)` |
| **Question** | What is this page's query? | What does this loader own? | What does this document say now? |
| **Needs** | nothing | the loader value | the document and the variables |
| **Request starts** | in the navigation guard, before the page mounts | in the guard; a route that omits the loader falls back to the composable's read | on mount, from the component's store |
| **On navigation** | the guard re-runs the page's loader | the guard re-runs each listed loader | nothing automatic |
| **Reach for it** | a page with one query of its own | a query that is not a page's own; a hand-written table; a test | a bar, a dialog, a search box, a hover prefetch |
| **Give up** | one **primary** query per page surface; a second document on the same URL is a route group, a `(name)` directory with its own `+page.gql` and `+page.vue` | you maintain the route table and the loader list | no fetch before render |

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

## Local-first

Local-first is the mode in which **the cache is the state the app reads, and the app keeps working
when the network does not**. It is one option on the app container, `createFlamme({ local })`, and
it is off until you set it: `createFlamme` builds a store only when `local` is `true` or an options
object, and `flamme.local` is `null` otherwise. Nothing about documents, fragments, the routing
convention or the composables changes when it is on.

The mode rests on one invariant: **the serialized cache is the confirmed state; the queue is the
local intent.** Every other term follows from it.

- **Confirmed state.** The records the server has answered for, and the only thing a snapshot
  carries: `local.persist()` writes `client.serialize()`, which is the base layer by itself, plus
  the queue. A local write is never in the cache half of a snapshot. The type is
  `LocalSnapshot` in `packages/local/src/types.ts`.
- **Local intent.** One call's worth of not-yet-confirmed change: the `optimistic` payload the
  caller supplied, written into an optimistic cache layer (`CacheLayer`, the same machinery a plain
  optimistic mutation uses) and held as one entry in the queue. A reader sees it immediately, with
  no request and no refetch, because reads walk the layer stack top-down.
- **The queue.** The ordered, durable list of local intents the server has not confirmed:
  `StoredMutation` in `packages/local/src/types.ts`, holding the artifact, the variables, the
  optimistic payload, the enqueue time and the attempt count. `LocalFirst.queue` is the list,
  oldest first. The queue is per browser profile, and it replays strictly in order, one entry at a
  time: nothing behind a parked entry is sent.
- **Replay.** The delivery pass that sends the queue's head, confirms it, and moves to the next
  entry. `restore()` is the other half: it loads the snapshot, rebuilds the base cache and
  re-derives each queued entry's optimistic layer from the queue. Deriving the layers rather than
  storing them is what stops a reload from losing a queued write or applying one twice.
- **The verdict on a call.** What `mutate()` did with one call, as `MutationOutcome`:
  `'confirmed'` (the server answered during the call and its payload is in the base cache),
  `'queued'` (visible locally, waiting for a delivery pass), or `'parked'` (the server rejected it;
  it stays queued until `retry()` or `discard(id)`). `useMutation`'s `outcome` ref carries it.

The status a UI renders is `LocalStatus`: `online`, `pending` (the queue's count), `syncing` (a
delivery pass is running), `lastSyncedAt` and `error` (the failure that stopped the queue).
`useSyncStatus()` from `@flamme/vue` is that object as refs, plus the queue's `flush()`, `retry()`
and `discard(id)` controls. Two counts are easy to confuse: the queue's `pending` is not one call's
lifetime. A control that disables itself while its own write is on the wire takes `pending` from
`useMutation`'s handle instead.

Conflicts have one policy: last write wins per field. The local layer sits above the base while an
entry is pending, the response's payload is written into the base layer when it arrives, and a field
the response does not mention reverts to what the base holds. Two queued writes to one field replay
in order, so the later response wins. [Local-first](/local-first) is the full statement, including
the conflict table and the adapter rules.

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
- [Local-first](/local-first) for the durable store, the queue's rules and the conflict table.
- [Getting started](/getting-started) for the five files of a minimal app.

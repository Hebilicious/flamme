---
title: "Routing and route loaders"
group: "Guides"
order: 2
slug: "routing"
---

# Routing and route loaders

`src/pages/**` is the route table, and every page's query loads itself. The convention needs a page in
`src/pages/` and the query it reads in `+page.gql` in the same directory; the compiler writes the route
record, the loader, the variables getter and the `meta.loaders` entry, and wires the navigation guard to
them. The page reads its own data with `usePageQuery()`, which takes no argument.

A navigation issues **one composed GraphQL request**. The compiler merges the document of the record
the router matched with every ancestor record's document into a single operation, so a layout, a page
and a route group cost one round trip rather than one per document. A route that needs a **second**
document nests a **route group**: a `(name)` directory with a document and a component of its own,
which the parent renders where the section goes.

This is the default path. [router.md](/router) documents the explicit API for a route that does not
follow the convention.

## The file tree is the route table

| File under `src/pages/` | Route | Document |
| --- | --- | --- |
| `index.vue` | `/` | the `+page.gql` of its directory |
| `[id].vue` | `/:id` | `$id` from `params.id`, coerced by the variable's type |
| `[[id]].vue` | `/:id?` | `$id`, optional |
| `pokemon/[id].vue` | `/pokemon/:id` | a dynamic directory nests like any other |
| `about.vue` | `/about` | none |
| `+layout.vue` | wraps its directory's pages through a nested `<RouterView />` | its `+layout.gql` |
| `+page.gql` | the query of the page beside it | it is that page's document |
| `+page.ts` exporting `Page` | the same query, programmatic | it is that page's document |
| `(name)/+page.vue` | a **route group**: no URL segment, a nested record rendered at its parent's URL | its `(name)/+page.gql` |
| `(name)/+layout.vue` | composed around the group's component | its `(name)/+layout.gql` |
| `404.vue` | `/:pathMatch(.*)*`, nested under the record that owns its directory | its `+page.gql` |

`[param]` is the canonical spelling and `:param` is an accepted alias. `routing.params` renames a
param whose name differs from the variable it feeds:

```ts:flamme.config.ts
import { defineConfig } from '@flamme/core';
import { flammeRoutesPlugin } from '@flamme/vite';

export default defineConfig({
  schemaPath: './server/schema.graphql',
  // Only when `flamme generate` is the driver: it makes the CLI write the route table the Vite
  // plugin writes in dev and in build.
  plugins: [flammeRoutesPlugin()],
  routing: {
    // '/pokemon/:pokemonId' reads `params.pokemonId` into `$id`.
    params: { '/pokemon/:pokemonId': { pokemonId: 'id' } },
  },
});
```

Your `include` globs do not have to mention the convention's documents: the compiler adds the
configured page and layout document names under `routing.pagesDir` to discovery, so a project whose
`include` names only `.vue` files still compiles the document its loader comes from. A `.gql` file you
import yourself needs its own `include` entry, and `FLM1017` names it if you forget.

### A `.graphql` document is the same document

`routing.documentExtensions` lists every extension the compiler treats as a GraphQL document, `.gql`
and `.graphql` by default. One list drives discovery, extraction, the document file names a route
accepts, the ambient declarations and the import rewrite, so the two extensions cannot drift apart.
`+page.graphql` beside `src/pages/index.vue` is the page's document exactly as `+page.gql` is.

```proof
id: graphql-document-is-a-page-document
claim: A `.graphql` document is compiled like a `.gql` one.
check: graphql-document-is-typed
expected: The compiler emits the same modules for both, and the only differing line is the `// source:` comment that names the file.
```

## What a navigation issues

The compiler composes one operation per route record. The record's composed document merges its own
primary query document with every ancestor record's, in chain order, and is emitted as an ordinary
artifact named `Route<record>_<hash>`. The deepest matched record's composition is a superset of every
other matched record's, so the generated `createComposedPageLoader` lets the longest chain win and the
navigation issues exactly one request.

```text:why one request per record, not one per navigation
/layout        Chrome            Route_layout_oy84b0        <- the layout's own record
/[slug]        Chrome + DocPage  Route_slug__zcbseo         <- the page's record
/[slug]/(body) Chrome + DocPage + DocBody
                                 Route_slug___body__e7y1f8   <- the group's record, and the winner
```

A record whose participants cannot be merged falls back to one loader per document, with a warning
that names both files and both declarations. The cases: a response key that resolves to a different
field or different arguments (`FLM3013`), one variable with two printed types (`FLM3011`), two
explicit `@defer` labels with one name (`FLM3012`), and two `@paginate` fields in one composition
(`FLM3015`). Two participants that disagree about `@dedupe` keep their one request (`FLM3014`): the
composed operation carries no `@dedupe` and the runtime default applies. Two occurrences of one
response key with different `@include`/`@skip` conditions compose as well, because both occurrences
print and the server applies each one's own condition. A composed name that collides with a document
is `FLM1032` and fails the build.

```proof
id: one-composed-request-per-navigation
claim: A navigation that matches a layout, a page and nested route groups issues one request, named after the composed artifact of the deepest record.
check: composition-one-request
expected: The navigation answers one request, named `Route<record>_<hash>`, no participant document is requested, and the record's own document loader is still on `meta.pageLoaders`.
```

A project with a frozen server-side operation allowlist sets `routing.compose: 'document'` and keeps
one loader per document byte for byte; [what composition costs](#what-composition-costs) has the
measurements and the trade-off.

The composed artifact is a build artifact, not part of the API surface: it is in
`.flamme/manifest.json` and at `.flamme/artifacts/Route*.ts`, and it is excluded from the `$flamme`
barrel and from `ambient.d.ts`, so nothing imports it by hand.

### What composition costs

Measured on a 402-record project with the Rust compiler, one document per record:

| | `routing.compose: 'document'` | `routing.compose: 'route'` (the default) |
| --- | --- | --- |
| compile time | 288 ms | 660 ms |
| artifact modules | 1.0 MB | 2.6 MB |

Composition adds **one artifact module per record**, the merged operation
`Route<record>_<hash>`, and every one of them goes through the ordinary compile pipeline, so compile
time and the generated tree roughly double. The participant artifacts stay: the composed module is
what the navigation requests, and the participant ones are what components read.

`routing.compose: 'document'` buys back the pre-composition shape exactly: one loader per document,
no `Route*.ts` artifact, no composition diagnostics, and an emitted tree that is byte for byte what it
was before composition existed. Set it when the extra operations cannot ship (a frozen server-side
operation allowlist, a persisted-query manifest that has to stay unchanged) or when the size of the
generated tree matters more than the request count.

## Render first, read behind

A navigation guard that awaits every loader holds the old screen for the whole request. Set

```ts:flamme.config.ts
export default defineConfig({
  routing: { loaders: 'background' },
});
```

and a navigation commits as soon as the request has been **started**: the page mounts, renders its own
pending state, and updates in place when the payload lands. The handle is the same `usePageQuery()`
and it stays honest: `fetching` is true from the first paint until the payload arrives, `data` is
`null` until then, and a failure arrives on `errors`, because a background read cannot cancel a
navigation it has already committed.

```vue:src/pages/[slug].vue
<script setup lang="ts">
import { usePageQuery } from '@flamme/router/auto';

const { data, errors, fetching } = usePageQuery();
</script>

<template>
  <Skeleton v-if="fetching && !data" />
  <ErrorPanel v-else-if="errors" :errors="errors" />
  <Species v-else :species="data.species" />
</template>
```

The request count does not change: the navigation issues the one composed request it always did, the
page's own read joins it, and `prefetchRoute` on a hovered link turns the move into a cache read or a
join. A server render cannot paint a pending state, so the option is ignored there: the guard awaits
the same request and renders the data.

Keep the default, `routing.loaders: 'await'`, when the response decides **where the user goes**, such
as an authorization check or a redirect for a missing record, because the navigation has already
committed by the time a background response arrives.

## `usePageQuery()` reads the record that renders the component

```vue:src/pages/[slug].vue
<script setup lang="ts">
import { usePageQuery } from '@flamme/router/auto';

const { data, errors, fetching, hasNextPage, loadNextPage } = usePageQuery();
</script>
```

The loader comes from the **record that renders the calling component**. vue-router provides that
record to every component its `<RouterView />` renders, so a page and a route group nested inside it
each read their own document. A component outside a `<RouterView />` falls back to the deepest matched
record whose `meta.flamme` is `'page'`.

`meta.loaders` holds the composed loader the guard runs. `meta.pageLoaders` holds the record's own
document loader, and that is what `usePageQuery()` reads: the record's own selection is what the
fragment masking rules are written against, so a page keeps seeing exactly the fields its own document
selects, whatever the composition added. A read of the record's document while its composed request is
still streaming is paused rather than issued, because the composed write already carries those fields.

The type argument is the union of the app's generated records. A component that wants its own
record's data names it, and an invented type is a compile error:

```ts
import { type PageData } from '@flamme/router/auto';
import { DocBody } from '$flamme';

const { data } = usePageQuery<PageData<typeof DocBody>>();
```

One record makes the union exact. An app with several pages often leaves the argument out and reads
the fields the documents share, or narrows with a type guard.

## A second document: a route group

A directory whose name is wrapped in parentheses is a route group. It contributes no URL segment and
declares a nested record at the URL of the route it sits in, with its own document, its own component
and its own loader. Three files, and the parent gains one line.

```gql:src/pages/[slug]/(body)/+page.gql
query DocBody($slug: String!) {
  page(slug: $slug) {
    html
  }
}
```

```vue:src/pages/[slug]/(body)/+page.vue
<script setup lang="ts">
import { usePageQuery } from '@flamme/router/auto';

const { data } = usePageQuery();
</script>

<template>
  <article v-html="data.page?.html" />
</template>
```

```vue:src/pages/[slug].vue
<template>
  <h1>{{ data.page?.title }}</h1>
  <RouterView />
</template>
```

Neither component can read the other's document. A group nests inside a group, and the group's own
record composes everything above it. Four diagnostics guard the shape: a group with no component is
`FLM3005`, a group with no document is `FLM3006`, a file in a group's directory the convention does
not use is `FLM3008`, and a group whose enclosing directory has no record to nest under is `FLM3009`.

## Route-level documents for the chrome

A route-level document declares the query in the record instead of in a component, so every record of
the chain fetches in the same request as the page. Three places hold one.

- A layout's `+layout.gql` is the layout's record document, and the layout component reads it. This is
  how the chrome (a header, a navigation, a footer) is available before the page paints rather than a
  paint behind it. A layout record is not a page record, so a layout reads its document with
  `useQuery(Chrome)`.

  ```vue:src/pages/+layout.vue
  <script setup lang="ts">
  import { useQuery } from '@flamme/vue';
  import { Chrome } from '$flamme';

  const { data } = useQuery(Chrome);
  </script>
  ```

- A **route group's** `(name)/+page.gql` is the group's record document, read by the group's component
  with `usePageQuery()`. A section that needs a selection of its own is a group, and the navigation
  still issues one request.
- A **nested route's** `+page.gql` is that record's document, composed with every ancestor's. Any
  route below the page composes on top of the page's own document, and the page's read is unchanged.

A route's components then render fragments of what the chain fetched:

```vue:src/components/SiteBrand.vue
<script setup lang="ts">
import { useFragment } from '@flamme/vue';

const props = defineProps<{ site: SiteChrome }>();

const { data } = useFragment(() => props.site, siteBrand);
</script>
```

`prefetch` on hover or on mount warms a document the current route does not carry. It is still the
explicit API:

```ts
import { prefetchFragment } from '@flamme/router';

// Warm one fragment's data for a reference the current page already read.
await prefetchFragment(client, SpeciesCard, { parent: species, variables: {} });
```

`useRouteQuery(loader)` is the one escape hatch that reads a loader directly, for a route that builds
its own table. The next page documents it.

## The whole setup

Three files, and nothing in them names a document, a loader or a variables getter.

```ts:src/main.ts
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

```vue:src/pages/[id].vue
<script setup lang="ts">
import { usePageQuery } from '@flamme/router/auto';

const { data, fetching, errors } = usePageQuery();
</script>

<template>
  <p v-if="fetching">Loading</p>
  <p v-else-if="errors">{{ errors[0]?.message }}</p>
  <h1 v-else>{{ data.species?.name }}</h1>
</template>
```

```gql:src/pages/[id]/+page.gql
query Info($id: Int!) {
  species(id: $id) {
    id
    name
  }
}
```

`createFlammeRouter` is asynchronous because reading the generated route table is a module import. It
installs the table the `$flamme/auto-routes` shim provided, and imports that shim only when nothing has
provided one.

## The catch-all nests

`404.vue` and `[...notFound].vue` are catch-alls. A catch-all is a child of the record that owns its
directory rather than a top-level record:

| File | Path | Matches |
| --- | --- | --- |
| `src/pages/404.vue` | `/:pathMatch(.*)*` | everything the root's own routes do not |
| `src/pages/docs/404.vue` | `/docs/:pathMatch(.*)*` | everything under `/docs` |
| `src/pages/docs/[...notFound].vue` | `/docs/:notFound(.*)*` | the same, with the tail in `params.notFound` |

The nesting keeps a scoped 404 scoped: a top-level record would match the whole app, not the subtree.
A catch-all whose directory has no record to nest under is `FLM3010`, naming the `index.vue` or
`+layout.vue` to add, and it plans no record at all.

## Related pages

- [router.md](/router) for the explicit API and the hand-written route table.
- [concepts.md](/concepts) for the vocabulary: loader, page query, route query.
- [ssr.md](/ssr) for rendering a route on the server and hydrating it.
- [errors.md](/errors) for the `FLM3xxx` and `FLM4xxx` codes named here.

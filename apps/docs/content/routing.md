---
title: "Routing and route loaders"
group: "Guides"
order: 2
slug: "routing"
---

# Routing and route loaders

`src/pages/**` is the route table, and every route's query loads itself. The convention needs a page
file and the query it reads as `+page.gql` in the directory the route names; the compiler writes the
route record, the loader, the variables getter and the `meta.loaders` entry, and wires the navigation
guard to them. The page reads its own data with `usePageQuery()`, which takes no argument.

A route has two levels of data, and the difference is what decides where a piece of it lives:

- The route's **document** (`+page.gql`) is the record's query. Its component is the `+page.vue`
  beside it (or the flat spelling, `[slug].vue` for `/[slug]`), the navigation runs it in the guard,
  and everything it selects arrives in the first payload.
- A **fragment** is component data that rides that payload. A component declares the fields it
  renders, the route's document spreads the fragment, and the component reads its own fields with
  `useFragment`. One payload, one graph of components.
- A **component-owned query** (`useQuery`) is for a region that genuinely needs its own request: its
  own variables, its own loading state, data no loader in the chain selected. It is the escape hatch,
  and [it is documented where it belongs](#a-query-a-component-owns).

A parenthesised directory, `(name)`, adds no URL segment and exists to share a layout between the
routes declared inside it. It declares no page of its own.

A navigation issues **one composed GraphQL request**. The compiler merges the document of the record
the router matched with every ancestor record's document into a single operation, so a layout and a
page cost one round trip rather than one per document.

This is the default path. [router.md](/router) documents the explicit API for a route that does not
follow the convention. A Nuxt app keeps Nuxt's own `app/pages/` and route table instead, and each page
exports its generated loader: see [Nuxt](/nuxt) (`routing.convention: 'nuxt'`).

## The file tree is the route table

| File under `src/pages/`     | Route                                                                                          | Document                                               |
| --------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `+page.vue`                 | its directory's route, colocated with its `+page.gql`                                          | the `+page.gql` beside it                              |
| `index.vue`                 | `/`                                                                                            | the `+page.gql` of its directory                       |
| `[id].vue`                  | `/:id`                                                                                         | `$id` from `params.id`, coerced by the variable's type |
| `[[id]].vue`                | `/:id?`                                                                                        | `$id`, optional                                        |
| `pokemon/[id].vue`          | `/pokemon/:id`                                                                                 | a dynamic directory nests like any other               |
| `about.vue`                 | `/about`                                                                                       | none                                                   |
| `+layout.vue`               | wraps its directory's pages through a nested `<RouterView />`                                  | its `+layout.gql`                                      |
| `+page.gql`                 | the query of the route beside it                                                               | it is that route's document                            |
| `+page.ts` exporting `Page` | the same query, programmatic                                                                   | it is that route's document                            |
| `(name)/+layout.vue`        | a **layout directory**: no URL segment, a record composed around the routes declared inside it | its `(name)/+layout.gql`                               |
| `404.vue`                   | `/:pathMatch(.*)*`, nested under the record that owns its directory                            | its `+page.gql`                                        |

A directory's record has one component: `+page.vue`, which is the preferred spelling, then `index.vue`,
then the flat `<directory>.vue` beside it. A directory that declares two of them is reported (`FLM3001`)
and the earlier one wins.

Style and template edits to a page under `vite dev` preserve its loaders and the loaders for other
pages. With `flammeRoutesPlugin()` configured, a clean `flamme generate` produces the same
`.flamme/routes.ts` and record modules.

`[param]` is the canonical spelling and `:param` is an accepted alias. `routing.params` renames a
param whose name differs from the variable it feeds:

```ts:flamme.config.ts
import { defineConfig } from '@flamme-graphql/core';
import { flammeRoutesPlugin } from '@flamme-graphql/vite';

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
`+page.graphql` in a record's directory is the page's document exactly as `+page.gql` is.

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
/settings        Chrome                 Route_layout_oy84b0          <- the layout's record
/settings/[id]   Chrome + SettingsPage  Route_settings___id__ab12cd  <- the page's record, and the winner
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
claim: A navigation that matches a layout and a page issues one request, named after the composed artifact of the deepest record.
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

|                  | `routing.compose: 'document'` | `routing.compose: 'route'` (the default) |
| ---------------- | ----------------------------- | ---------------------------------------- |
| compile time     | 288 ms                        | 660 ms                                   |
| artifact modules | 1.0 MB                        | 2.6 MB                                   |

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

```vue:src/pages/[slug]/+page.vue
<script setup lang="ts">
import { usePageQuery } from '@flamme-graphql/router/auto';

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

```vue:src/pages/[slug]/+page.vue
<script setup lang="ts">
import { usePageQuery } from '@flamme-graphql/router/auto';

const { data, errors, fetching, hasNextPage, loadNextPage } = usePageQuery();
</script>
```

The loader comes from the **record that renders the calling component**. vue-router provides that
record to every component its `<RouterView />` renders, so a page and a nested route each read their
own document. A component outside a `<RouterView />` falls back to the deepest matched record whose
`meta.flamme` is `'page'`.

`meta.loaders` holds the composed loader the guard runs. `meta.pageLoaders` holds the record's own
document loader, and that is what `usePageQuery()` reads: the record's own selection is what the
fragment masking rules are written against, so a page keeps seeing exactly the fields its own document
selects, whatever the composition added. A read of the record's document while its composed request is
still streaming is paused rather than issued, because the composed write already carries those fields.

The type argument is the union of the app's generated records. A component that wants its own
record's data names it, and an invented type is a compile error:

```ts
import { type PageData } from "@flamme-graphql/router/auto";
import { DocPage } from "$flamme";

const { data } = usePageQuery<PageData<typeof DocPage>>();
```

One record makes the union exact. An app with several pages often leaves the argument out and reads
the fields the documents share, or narrows with a type guard.

## A fragment is the component's data

A component declares the fields it renders, next to itself, and the route's document spreads the
fragment. The route's component then hands the masked object down, and each component reads its own
fragment:

```ts:src/components/PageArticle.vue (excerpt)
import { useFragment } from '@flamme-graphql/vue';
import { graphql } from '$flamme';
import type { ArticleBody$key } from '$flamme';

const props = defineProps<{ readonly page: ArticleBody$key }>();

const articleBody = graphql(`
	fragment ArticleBody on DocPage {
		slug
		title
		html
		headings {
			id
			text
			depth
		}
	}
`);

const { data } = useFragment(() => props.page, articleBody);
```

```gql:src/pages/[slug]/+page.gql
query DocPage($slug: String!) {
  page(slug: $slug) {
    slug
    title
    group
    prev {
      title
      slug
      path
    }
    next {
      title
      slug
      path
    }
    ...ArticleBody
    proofs {
      ...ProofCard
    }
  }
}
```

Three properties follow from the shape, and each one is the reason to prefer it over a section that
queries for itself:

- **One payload.** The prose, the outline and the proofs are fields of one request the navigation
  already ran. A page with five fragment children is still one request, and nothing on the page has a
  loading state of its own.
- **The fragment is the contract.** `ArticleBody$key` is what `PageArticle` accepts, so the component
  cannot read a field its own fragment did not name, and the document that spread it decides the
  fields the reader pays for. Moving the markdown renderer, the outline or the proof list does not
  move a query.
- **The data is still one record.** Two fragments that name the same field read the same cached value;
  a fragment read never issues a request of its own, it reads what the payload wrote.

A fragment belongs to the component that renders it, so the field has one home: the component that
paints `types` is the fragment that names `types`, and nothing else selects the field a second time
for the same screen.

## A query a component owns

A region that needs data no loader in its chain selected, with variables the route does not have,
owns a query. The document is a file next to the component, and `useQuery(Artifact, variables)` is
the read:

```gql:src/components/LinkedFrom.gql
query LinkedFrom($slug: String!) {
  backlinks(slug: $slug) {
    title
    slug
    path
  }
}
```

```vue:src/components/LinkedFrom.vue (excerpt)
<script setup lang="ts">
import { useQuery } from '@flamme-graphql/vue';
import { computed, onMounted, ref } from 'vue';

import LinkedFrom from './LinkedFrom.gql';

const props = defineProps<{ readonly slug: string }>();

const mounted = ref(false);
const { data, errors } = useQuery(LinkedFrom, () => ({ slug: props.slug }), {
  enabled: () => mounted.value,
});

const links = computed(() => data.value?.backlinks ?? []);

onMounted(() => {
  mounted.value = true;
});
</script>
```

This site's "Linked from" section under the pager is exactly that component. The pages that link to a
page are a property of the whole corpus, not of the page record, so no route's document selects them:
the region asks its own question, renders its own loading line while the request is open, and shows
its own error if it fails. The request is the region's to time: enabled on mount, it starts when the
region is in the document rather than during the navigation, and the default cache-first policy makes
a second visit to a page a cache read with no request. A search box that fetches on the first
keystroke is the same shape with another trigger, and a panel whose variables change with a filter is
a third, because the variables getter is reactive and the handle switches with it.

Reach for it when the region is genuinely a separate read: its own variables, its own failure, its own
timing. Do not reach for it to split a route's data into sections: data a component renders and the
route already pays for is a fragment, and a second request for a field the page's document could have
selected is a round trip the reader notices.

```proof
id: component-query-owns-its-request
claim: A region whose data no loader selected issues its own request, with its own loading state.
check: component-query-owns-its-request
expected: The route's document selects no `backlinks` field; mounting the region sends one `LinkedFrom` request with the page's slug, renders its loading line while that request is open, and renders the pages that link there when it answers.
```

## A parenthesised directory shares a layout

A directory whose name is wrapped in parentheses, `(name)`, contributes no URL segment. It exists for
one job: to give the routes declared inside it a `+layout.vue` (and its optional `+layout.gql`)
without adding a segment to their URLs.

```text
src/pages/
  docs/
    +layout.vue             <- the shell every route under /docs renders
    +layout.gql
    +page.vue               <- /docs, its +page.gql beside it
    [id]/
      +page.vue             <- /docs/:id
    (wide)/
      +layout.vue           <- adds no URL segment, and declares no page of its own
      +layout.gql
      tables/
        +page.vue           <- /docs/tables, and it renders both layouts
      matrix/
        +page.vue           <- /docs/matrix, the same way
```

The layout in a layout directory is an ordinary layout: the navigation composes its document with
every matched record's, its component is not unmounted when the path changes inside it, and a route
below it reads its own document with `usePageQuery()` as always.

A parenthesised directory declares **no page**: `+page.gql`, `+page.ts` or `+page.vue` directly inside
one is `FLM1050`, a compile error, because a pathless second record on the same URL is a fake child
record, and a section that needs data of its own is a fragment or a component-owned query, not a
record. The routes inside the directory are ordinary routes of it: `(wide)/tables/+page.vue` is
`/docs/tables`, planned under the group's layout.

## Route-level documents for the chrome

A route-level document declares the query in the record instead of in a component, so every record of
the chain fetches in the same request as the page. Two places hold one.

- A layout's `+layout.gql` is the layout's record document, and the layout component reads it. This is
  how the chrome (a header, a navigation, a footer) is available before the page paints rather than a
  paint behind it. A layout record is not a page record, so a layout reads its document with
  `useQuery(Chrome)`.

  ```vue:src/pages/+layout.vue
  <script setup lang="ts">
  import { useQuery } from '@flamme-graphql/vue';
  import { Chrome } from '$flamme';

  const { data } = useQuery(Chrome);
  </script>
  ```

- A **nested route's** `+page.gql` is that record's document, composed with every ancestor's. Any
  route below the page composes on top of the page's own document, and the page's read is unchanged.

A route's components then render fragments of what the chain fetched:

```vue:src/components/SiteBrand.vue
<script setup lang="ts">
import { useFragment } from '@flamme-graphql/vue';

const props = defineProps<{ site: SiteChrome }>();

const { data } = useFragment(() => props.site, siteBrand);
</script>
```

`prefetch` on hover or on mount warms a document the current route does not carry. It is still the
explicit API:

```ts
import { prefetchFragment } from "@flamme-graphql/router";

// Warm one fragment's data for a reference the current page already read.
await prefetchFragment(client, SpeciesCard, { parent: species, variables: {} });
```

`useRouteQuery(loader)` is the one escape hatch that reads a loader directly, for a route that builds
its own table. The next page documents it.

## The whole setup

Three files, and nothing in them names a document, a loader or a variables getter.

```ts:src/main.ts
import { DataLoaderPlugin } from '@flamme-graphql/router';
import { createFlammeRouter } from '@flamme-graphql/router/auto';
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

```vue:src/pages/[id]/+page.vue
<script setup lang="ts">
import { usePageQuery } from '@flamme-graphql/router/auto';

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

| File                               | Path                    | Matches                                      |
| ---------------------------------- | ----------------------- | -------------------------------------------- |
| `src/pages/404.vue`                | `/:pathMatch(.*)*`      | everything the root's own routes do not      |
| `src/pages/docs/404.vue`           | `/docs/:pathMatch(.*)*` | everything under `/docs`                     |
| `src/pages/docs/[...notFound].vue` | `/docs/:notFound(.*)*`  | the same, with the tail in `params.notFound` |

The nesting keeps a scoped 404 scoped: a top-level record would match the whole app, not the subtree.
A catch-all whose directory has no record to nest under is `FLM3010`, naming the `index.vue` or
`+layout.vue` to add, and it plans no record at all.

## Related pages

- [router.md](/router) for the explicit API and the hand-written route table.
- [concepts.md](/concepts) for the vocabulary: loader, page query, route query.
- [ssr.md](/ssr) for rendering a route on the server and hydrating it.
- [errors.md](/errors) for the `FLM3xxx` and `FLM4xxx` codes named here.

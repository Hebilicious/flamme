---
title: "Routing and route loaders"
group: "Guides"
order: 2
slug: "routing"
---

# Routing and route loaders

With Flamme's file-based routing, `src/pages/**` defines your route table and every route loads its own GraphQL query before the page renders. Place a `+page.gql` next to a `+page.vue`, import it directly via TypeScript 7.1 content mappers, and pass it to `usePageQuery(PageDoc)`.

Every piece of data in a route fits into one of three tiers:

1. **Route document (`+page.gql` or `+layout.gql`):** Loaded during navigation. All matched layout and page documents compose into **one GraphQL request**, so data arrives together before render.
2. **Colocated fragment (`useFragment`):** Component-specific fields spread into the route's document. Components get strict data masking with zero extra network requests.
3. **Component-owned query (`useQuery`):** An independent request for widgets with their own variables, timing, or error boundary (such as a live search box or on-mount backlinks).

This page covers the default file-based convention. If you maintain a manual Vue Router table, see [Router integration (explicit API)](/router). For Nuxt apps (`routing.convention: 'nuxt'`), see [Nuxt](/nuxt).

## File-based route conventions

| File under `src/pages/`     | Generated route                                         | Colocated document                                |
| --------------------------- | ------------------------------------------------------- | ------------------------------------------------- |
| `+page.vue`                 | Route for its directory                                 | `+page.gql` (or `+page.ts`) in the same directory |
| `index.vue`                 | `/`                                                     | `+page.gql` in the same directory                 |
| `[id].vue`                  | `/:id`                                                  | Coerces `params.id` to match `$id`'s GraphQL type |
| `[[id]].vue`                | `/:id?`                                                 | Optional `$id` variable                           |
| `pokemon/[id].vue`          | `/pokemon/:id`                                          | Dynamic directory segments nest normally          |
| `about.vue`                 | `/about`                                                | None                                              |
| `+layout.vue`               | Wraps child routes via `<RouterView />`                 | `+layout.gql` in the same directory               |
| `+page.ts` exporting `Page` | Programmatic page query                                 | Same role as `+page.gql`                          |
| `(name)/+layout.vue`        | Route group: shared layout with no URL segment          | `(name)/+layout.gql`                              |
| `404.vue`                   | `/:pathMatch(.*)*`, nested under its directory's record | Optional `+page.gql`                              |

Each directory accepts one page component (`+page.vue` preferred, then `index.vue`, then flat `<name>.vue`). Declaring two in the same directory emits `FLM3020` and uses the higher-precedence file.

Dynamic segments use `[param]` (`:param` is also accepted). If a route parameter has a different name from the GraphQL variable it feeds, remap it in `flamme.config.ts` with `routing.params`:

```ts:flamme.config.ts
import { defineConfig } from '@flamme-graphql/core';
import { flammeRoutesPlugin } from '@flamme-graphql/vite';

export default defineConfig({
  schemaPath: './server/schema.graphql',
  // Enables CLI `flamme generate` to emit the same `.flamme/routes.ts` as Vite dev/build.
  plugins: [flammeRoutesPlugin()],
  routing: {
    params: {
      '/pokemon/:pokemonId': { pokemonId: 'id' },
    },
  },
});
```

You do not need to list `+page.gql` or `+layout.gql` in `include`: Flamme automatically discovers route documents under `routing.pagesDir`. Standalone `.gql` files imported manually do need an `include` glob (`FLM1017` warns if one is missing). During `vite dev`, editing a page's template or styles preserves all generated route loaders.

### `.gql` and `.graphql` are interchangeable

`routing.documentExtensions` defaults to `['.gql', '.graphql']` across discovery, extraction, route matching, ambient types, and import rewrites. `+page.graphql` compiles identically to `+page.gql`.

```proof
id: graphql-document-is-a-page-document
claim: `.graphql` page documents compile identically to `.gql` documents.
check: graphql-document-is-typed
expected: Both extensions emit identical artifact modules, differing only in the `// source:` path comment.
```

## What a navigation issues

For each route record, Flamme merges its primary query with every ancestor layout or parent route's query into a single composed artifact named `Route<record>_<hash>`. During navigation, the deepest matched record's composed loader (`createComposedPageLoader`) wins, so navigating to a nested route sends **one** GraphQL request instead of one per layout and page.

```text:one composed request per navigation
/settings        Chrome                 -> Route_layout_oy84b0          (layout record)
/settings/[id]   Chrome + SettingsPage  -> Route_settings___id__ab12cd  (deepest record wins)
```

If two documents in a route chain cannot be safely merged, Flamme falls back to running separate loaders for that record and emits a warning naming both files:

- `FLM3011`: same variable name declared with different GraphQL types.
- `FLM3012`: colliding explicit `@defer` labels.
- `FLM3013`: same response key pointing to different fields or arguments.
- `FLM3015`: more than one `@paginate` field in the composed chain.

Conflicting `@dedupe` directives still compose into one request (`FLM3025`), dropping `@dedupe` so the runtime default applies. Overlapping response keys with different `@include`/`@skip` directives also compose cleanly because both selections print with their conditions intact. If a generated `Route*` name collides with an existing user document name, the build fails with `FLM3018`.

```proof
id: one-composed-request-per-navigation
claim: Navigating to a layout and nested page sends a single composed request for the deepest matched record.
check: composition-one-request
expected: Navigation issues one `Route<record>_<hash>` request without requesting individual participant documents, while keeping the page's own loader on `meta.pageLoaders`.
```

Composed artifacts are build-internal (`.flamme/artifacts/Route*.ts` and `.flamme/manifest.json`) and are intentionally omitted from the `$flamme` barrel so you never import them directly.

### What composition costs

Measured across a 402-route project (one query document per record) using the Rust compiler:

| Metric                  | `routing.compose: 'document'` | `routing.compose: 'route'` (default) |
| ----------------------- | ----------------------------- | ------------------------------------ |
| Compile time            | 288 ms                        | 660 ms                               |
| Generated artifact size | 1.0 MB                        | 2.6 MB                               |

Because each record keeps its original participant artifact (for masked component reads) plus a composed `Route*.ts` artifact (for navigation requests), compile time and generated output roughly double.

Set `routing.compose: 'document'` in `flamme.config.ts` if you have a frozen server-side persisted-query allowlist or prefer smaller generated output over fewer network requests. That disables `Route*.ts` emission completely and runs one loader per document.

## Background loading (`routing.loaders`)

By default (`routing.loaders: 'await'`), navigation waits for route loaders to settle before swapping views.

### Query-only `router.replace` and `usePendingNavigation()`

When URL query parameters drive local UI state (such as search boxes or filter chips on `/dex?q=pika`), calling `router.replace({ query })` on the exact same matched route record with unchanged `params` skips re-running loaders whose variables did not change, while still letting navigation guards observe the navigation once. Loaders whose variables read `route.query` still re-run whenever their resolved variables change.

To read the in-flight navigation target synchronously (before Vue Router commits `route.query` or `route.path`), call `usePendingNavigation()` (or read `flammeRouter.pendingNavigation`):

```ts
import { computed } from "vue";
import { usePendingNavigation } from "@flamme-graphql/router";
import { useRoute } from "vue-router";

const route = useRoute();
const pending = usePendingNavigation();
const activeQuery = computed(() =>
  pending.value !== null && pending.value.path === route.path ? pending.value.query : route.query,
);
```

To transition immediately and render skeletons on the destination page instead, switch to background mode:

```ts:flamme.config.ts
import { defineConfig } from '@flamme-graphql/core';

export default defineConfig({
  routing: {
    loaders: 'background',
  },
});
```

With `'background'`, navigation commits as soon as the request starts:

- `usePageQuery(Doc)` immediately reports `fetching: true` and `data: null`, then updates in place when the response lands.
- Errors surface through `errors` (since navigation has already committed).
- Request count stays identical, and `prefetchRoute` on link hover still warms or joins the same in-flight request.
- During SSR, `'background'` is ignored automatically so the server waits for data before rendering HTML.

```vue:src/pages/[slug]/+page.vue
<script setup vapor lang="ts">
import { usePageQuery } from '@flamme-graphql/router/auto';
import DocPage from './+page.gql';

const { data, errors, fetching } = usePageQuery(DocPage);
</script>

<template>
  <Skeleton v-if="fetching && !data" />
  <ErrorPanel v-else-if="errors" :errors="errors" />
  <Species v-else :species="data.species" />
</template>
```

Keep the default `'await'` mode when loader responses control navigation outcomes (such as redirecting on missing records or auth checks).

## Reading route data with `usePageQuery(Doc)`

Import the colocated `+page.gql` directly and pass it to `usePageQuery(Doc)`:

```vue:src/pages/[slug]/+page.vue
<script setup vapor lang="ts">
import { usePageQuery } from '@flamme-graphql/router/auto';
import DocPage from './+page.gql';

const { data, errors, fetching, hasNextPage, loadNextPage } = usePageQuery(DocPage);
</script>
```

Flamme resolves the loader from the Vue Router record that rendered the calling `<RouterView />` component, verifies at runtime that the active loader matches `DocPage` (`FLM4010`), and infers the exact masked result type directly from `DocPage` via `@flamme-graphql/content-mapper`, with zero type arguments or `$flamme` imports. While `meta.loaders` runs the composed request in the navigation guard, `usePageQuery(DocPage)` reads `meta.pageLoaders` (the page's own document), guaranteeing strict masking so a page never sees fields leaked in from a parent layout.

## Sharing route data with fragments

Instead of splitting a page into multiple queries, place each child component and its `.gql` fragment in a component subfolder and spread the fragment inside `+page.gql`:

```graphql:src/components/PageArticle/ArticleBody.gql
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
```

```vue:src/components/PageArticle/PageArticle.vue
<script setup vapor lang="ts">
import { fragmentProp, useFragment } from '@flamme-graphql/vue';
import ArticleBody from './ArticleBody.gql';

const props = defineProps({
  page: fragmentProp(ArticleBody),
});

const { data } = useFragment(() => props.page, ArticleBody);
</script>
```

```graphql:src/pages/[slug]/+page.gql
query DocPage($slug: String!) {
  page(slug: $slug) {
    slug
    title
    group
    prev { title slug path }
    next { title slug path }
    ...ArticleBody
    proofs {
      ...ProofCard
    }
  }
}
```

Everything loads in one request with no nested waterfalls, `fragmentProp(ArticleBody)` enforces the data boundary at compile time and runtime, and `FLM1075`/`FLM1076` ensure only `PageArticle.vue` imports `ArticleBody.gql`.

## Component-owned queries (`useQuery`)

When a widget genuinely needs its own request lifecycle, independent variables, or deferred timing (such as search-as-you-type, filter panels, or on-mount backlinks), place a `.gql` file in the component's folder and call `useQuery()`:

```graphql:src/components/LinkedFrom/LinkedFrom.gql
query LinkedFrom($slug: String!) {
  backlinks(slug: $slug) {
    title
    slug
    path
  }
}
```

```vue:src/components/LinkedFrom/LinkedFrom.vue (excerpt)
<script setup vapor lang="ts">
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

Because `enabled` flips on mount, the query does not block navigation, shows its own loading and error states, and caches results for repeat visits under the default `CacheOrNetwork` policy.

```proof
id: component-query-owns-its-request
claim: A component whose data is not selected by a route loader issues and tracks its own independent request.
check: component-query-owns-its-request
expected: Mounting the component sends one `LinkedFrom` query for the current slug, displays its own loading state while pending, and renders the returned links on completion.
```

## Route groups for shared layouts

Wrap a directory name in parentheses, such as `(wide)`, to share a `+layout.vue` and `+layout.gql` among nested routes without adding a URL segment:

```text
src/pages/
  docs/
    +layout.vue          -> wraps everything under /docs
    +layout.gql
    +page.vue            -> /docs
    [id]/
      +page.vue          -> /docs/:id
    (wide)/
      +layout.vue        -> shared wide layout, adds no URL segment
      +layout.gql
      tables/
        +page.vue        -> /docs/tables (renders both layouts)
      matrix/
        +page.vue        -> /docs/matrix (renders both layouts)
```

Group layouts participate in request composition like any other layout and stay mounted when navigating between sibling routes inside the group.

A parenthesized directory cannot hold a page directly (`+page.vue`, `+page.gql`, or `+page.ts` directly inside `(name)/` fails with `FLM1050`). Place child routes in subdirectories inside the group instead.

## Layout documents and prefetching

To fetch persistent chrome (header, sidebar, navigation) in the same request as the page, add a `+layout.gql` beside `+layout.vue` and read it with `useQuery(Chrome)` (layout records are not page records, so `usePageQuery(Doc)` is reserved for pages):

```vue:src/pages/+layout.vue
<script setup vapor lang="ts">
import { useQuery } from '@flamme-graphql/vue';
import Chrome from './+layout.gql';

const { data } = useQuery(Chrome);
</script>
```

Pass fragments from `data` to layout child components just like in a page:

```vue:src/components/SiteBrand/SiteBrand.vue
<script setup vapor lang="ts">
import { fragmentProp, useFragment } from '@flamme-graphql/vue';
import SiteBrand from './SiteBrand.gql';

const props = defineProps({ site: fragmentProp(SiteBrand) });
const { data } = useFragment(() => props.site, SiteBrand);
</script>
```

To warm data before navigation or interaction, use `prefetchRoute`, `prefetch`, or `prefetchFragment` from `@flamme-graphql/router`:

```ts
import { prefetchFragment } from "@flamme-graphql/router";

await prefetchFragment(client, SpeciesCard, { parent: species, variables: {} });
```

If you build your own route loaders manually instead of using file-based routes, read them with `useRouteQuery(loader)` (see [Router integration](/router)).

## Complete minimal setup

Three files wire up an entire file-based Flamme app:

```ts:src/main.ts
import { DataLoaderPlugin } from '@flamme-graphql/router';
import { createFlammeRouter } from '@flamme-graphql/router/auto';
import { createVaporApp } from 'vue';
import { createWebHistory } from 'vue-router';

import App from './pages/+layout.vue';
import { createAppClient } from './client.js';

async function start(): Promise<void> {
  const flamme = createAppClient();
  const { router, dataLoader } = await createFlammeRouter({
    client: flamme.client,
    history: createWebHistory(),
  });

  const app = createVaporApp(App);
  app.use(flamme.plugin);
  app.use(DataLoaderPlugin, dataLoader()); // register before router
  app.use(router);
  app.mount('#app');
}

void start();
```

```graphql:src/pages/[id]/+page.gql
query Info($id: Int!) {
  species(id: $id) {
    id
    name
  }
}
```

```vue:src/pages/[id]/+page.vue
<script setup vapor lang="ts">
import { usePageQuery } from '@flamme-graphql/router/auto';
import Info from './+page.gql';

const { data, fetching, errors } = usePageQuery(Info);
</script>

<template>
  <p v-if="fetching">Loading...</p>
  <p v-else-if="errors">{{ errors[0]?.message }}</p>
  <h1 v-else>{{ data?.species?.name }}</h1>
</template>
```

`createFlammeRouter` is async because it imports the virtual `virtual:flamme/auto-routes` module (served in memory by `@flamme-graphql/vite`) on demand when no explicit `routes` array is passed.

## Scoped catch-all (404) routes

`404.vue` and `[...notFound].vue` nest as children of their directory's route record rather than becoming global top-level routes:

| File                               | Path                    | Matches                                       |
| ---------------------------------- | ----------------------- | --------------------------------------------- |
| `src/pages/404.vue`                | `/:pathMatch(.*)*`      | Unmatched root URLs                           |
| `src/pages/docs/404.vue`           | `/docs/:pathMatch(.*)*` | Unmatched URLs under `/docs`                  |
| `src/pages/docs/[...notFound].vue` | `/docs/:notFound(.*)*`  | Same, capturing segments in `params.notFound` |

This keeps section-specific 404 pages scoped to their subtree. Placing a catch-all in a directory with no parent `+layout.vue` or `index.vue` fails with `FLM3010`.

## Next steps

- [Router integration (explicit API)](/router): manual route loaders, hand-written route overrides, and prefetching.
- [Server rendering](/ssr): running route loaders on the server and hydrating the cache.
- [Errors](/errors): `FLM3xxx` and `FLM4xxx` routing diagnostics.

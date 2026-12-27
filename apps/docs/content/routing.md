---
title: "Routing and route loaders"
group: "Guides"
order: 2
slug: "routing"
---

# Routing and route loaders

With Flamme's file-based routing, `src/pages/**` defines your route table and every route loads its GraphQL query before the page renders. Place `+page.gql` next to `+page.vue`, import it directly, and pass it to `usePageQuery(PageDoc)`.

Every piece of data in a route fits one of three tiers:

| Tier               | Surface                                       | Network behavior                                           |
| ------------------ | --------------------------------------------- | ---------------------------------------------------------- |
| Route document     | `+page.gql`, `+layout.gql`                    | Composes layout + page into one request before mount       |
| Component fragment | `<fragment lang="graphql">` or sibling `.gql` | Masked read from cache with zero extra requests            |
| Independent query  | Standalone `.gql` + `useQuery`                | Own variables, timing, and error boundary (search, modals) |

For manual Vue Router tables, see [Router integration (explicit API)](/router). For Nuxt (`routing.convention: 'nuxt'`), see [Nuxt](/nuxt).

## File-based route conventions

| File under `src/pages/`     | Route path            | Notes                                            |
| --------------------------- | --------------------- | ------------------------------------------------ |
| `+page.vue`                 | Directory path        | Pairs with `+page.gql` (or `+page.ts`)           |
| `index.vue`                 | `/`                   | Pairs with `+page.gql`                           |
| `[id].vue`                  | `/:id`                | Coerces `params.id` to `$id`'s GraphQL type      |
| `[[id]].vue`                | `/:id?`               | Optional `$id` variable                          |
| `pokemon/[id].vue`          | `/pokemon/:id`        | Nested dynamic segments                          |
| `about.vue`                 | `/about`              | Static page without a document                   |
| `+layout.vue`               | Persistent wrapper    | Pairs with `+layout.gql` around `<RouterView />` |
| `+page.ts` exporting `Page` | Programmatic query    | Alternative to `+page.gql`                       |
| `(name)/+layout.vue`        | Pathless layout group | Shared layout with no URL segment                |
| `404.vue`                   | `/:pathMatch(.*)*`    | Scoped catch-all under its directory record      |

Each directory allows one page component (`+page.vue`, then `index.vue`, then `<name>.vue`; duplicates warn with `FLM3020`). Dynamic segments use `[param]` (`:param` also works). Remap mismatched param names via `routing.params`:

```ts:flamme.config.ts
import { defineConfig } from '@flamme-graphql/core';
import { flammeRoutesPlugin } from '@flamme-graphql/vite';

export default defineConfig({
  schemaPath: './server/schema.graphql',
  plugins: [flammeRoutesPlugin()],
  routing: {
    params: {
      '/pokemon/:pokemonId': { pokemonId: 'id' },
    },
  },
});
```

Route documents under `routing.pagesDir` are discovered automatically; standalone `.gql` files need an `include` glob (`FLM1017` warns if missing). Both `.gql` and `.graphql` compile identically (`routing.documentExtensions`).

::: note Using Nuxt?
With `@flamme-graphql/nuxt` (`routing.convention: 'nuxt'`), Nuxt keeps ownership of `app/pages/` and `app/layouts/`. Page loaders use `<name>.page.{gql,graphql,ts}` beside `<name>.vue` (or `.ts`/`.tsx`/`.js`/`.jsx`/`.mts`/`.mjs` script pages), static layout loaders use `app/layouts/<name>.layout.{gql,graphql,ts}` (composing into 1 request for `default` and static `definePageMeta({ layout: '<name>' })`), and plain `.gql` files stay standalone queries or fragments. See [Nuxt](/nuxt#pages-and-colocated-queries).
:::

```proof
id: graphql-document-is-typed
claim: `.graphql` page documents compile identically to `.gql` documents.
check: graphql-document-is-typed
expected: Both extensions emit identical artifact modules, differing only in the `// source:` path comment.
```

## What a navigation issues

For each route record, Flamme merges its query with every ancestor layout query into a single composed artifact (`Route<record>_<hash>`). During navigation, the deepest matched record's composed loader (`createComposedPageLoader`) runs, sending **one** GraphQL request for the whole route tree:

```text:one composed request per navigation
/settings        Chrome                 -> Route_layout_oy84b0          (layout record)
/settings/[id]   Chrome + SettingsPage  -> Route_settings___id__ab12cd  (deepest record wins)
```

When two documents cannot safely merge, Flamme falls back to separate loaders and warns with `FLM3011` (conflicting variable types), `FLM3012` (colliding explicit `@defer` labels), `FLM3013` (conflicting field arguments on the same response key), or `FLM3015` (multiple `@paginate` fields). Conflicting `@dedupe` directives still compose (`FLM3025`) using the runtime default, and colliding user document names fail with `FLM3018`.

```proof
id: composition-one-request
claim: Navigating to a layout and nested page sends a single composed request for the deepest matched record.
check: composition-one-request
expected: Navigation issues one `Route<record>_<hash>` request without requesting individual participant documents, while keeping the page's own loader on `meta.pageLoaders`.
```

```proof
id: one-request-per-navigation
claim: Navigating to a page issues one request for its route document, and returning to an already-loaded page issues zero.
check: one-request-per-navigation
expected: A cold navigation to `/routing` sends one `DocPage` request; when `/routing` is already cached or revisited, it reads completely from cache with zero requests.
```

### What composition costs

Measured across a 402-route project (one query document per record) with the Rust compiler:

| Metric                  | `routing.compose: 'document'` | `routing.compose: 'route'` (default) |
| ----------------------- | ----------------------------- | ------------------------------------ |
| Compile time            | 288 ms                        | 660 ms                               |
| Generated artifact size | 1.0 MB                        | 2.6 MB                               |

Set `routing.compose: 'document'` in `flamme.config.ts` if you need smaller generated output or a strict per-document server allowlist.

## Background loading (`routing.loaders`)

By default (`routing.loaders: 'await'`), navigation waits for route loaders before swapping views. Query-only `router.replace({ query })` calls on the same matched record skip loaders whose variables did not change; read the in-flight target synchronously with `usePendingNavigation()`:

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

To commit navigations immediately and render skeletons on the destination page, switch to background loaders:

```ts:flamme.config.ts
import { defineConfig } from '@flamme-graphql/core';

export default defineConfig({
  routing: {
    loaders: 'background',
  },
});
```

In `'background'` mode, `usePageQuery(Doc)` starts with `fetching: true` and `data: null`, updates in place when the response arrives, and exposes failures on `errors`. Link hover `prefetchRoute` still joins the same in-flight request, and SSR ignores `'background'` automatically so server HTML waits for data.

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

## Reading route data with `usePageQuery(Doc)`

Import `+page.gql` directly and pass it to `usePageQuery(Doc)`:

```vue:src/pages/[slug]/+page.vue
<script setup vapor lang="ts">
import { usePageQuery } from '@flamme-graphql/router/auto';
import DocPage from './+page.gql';

const { data, errors, fetching, hasNextPage, loadNextPage } = usePageQuery(DocPage);
</script>
```

Flamme resolves the loader from the active route record, checks that it matches `DocPage` (`FLM4010`), and infers the masked result type straight from `DocPage`. Because `usePageQuery` reads `meta.pageLoaders` (not the composed layout+page loader), parent layout fields never leak into the page's read.

## Sharing route data with fragments

Declare each child component's fields in `<fragment lang="graphql">` or a colocated `.gql` file and spread it inside `+page.gql`:

```vue:src/components/PageArticle.vue
<fragment lang="graphql">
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
</fragment>

<script setup vapor lang="ts">
import { fragmentProp, useFragment } from '@flamme-graphql/vue';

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

Everything fetches in one request, `fragmentProp(ArticleBody)` enforces masking at compile time and runtime, and `FLM1075`/`FLM1076` enforce 1:1 component ownership.

## Component-owned queries (`useQuery`)

For widgets with their own lifecycle or variables (such as live search or on-mount backlinks), colocate a `.gql` query and call `useQuery()`:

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

```proof
id: component-query-owns-its-request
claim: A component whose data is not selected by a route loader issues and tracks its own independent request.
check: component-query-owns-its-request
expected: Mounting the component sends one `LinkedFrom` query for the current slug, displays its own loading state while pending, and renders the returned links on completion.
```

## Route groups for shared layouts

Wrap a directory name in parentheses such as `(wide)` to share `+layout.vue` and `+layout.gql` without adding a URL segment:

```text
src/pages/
  docs/
    +layout.vue          -> wraps everything under /docs
    +layout.gql
    +page.vue            -> /docs
    (wide)/
      +layout.vue        -> shared wide layout, no URL segment
      +layout.gql
      tables/+page.vue   -> /docs/tables
      matrix/+page.vue   -> /docs/matrix
```

Group layouts compose with child pages like any other layout. Placing a page directly inside `(name)/` fails with `FLM1050`; put pages in subdirectories inside the group.

## Layout documents and prefetching

Give persistent chrome a `+layout.gql` beside `+layout.vue` and read it with `useQuery(Chrome)` (`usePageQuery` is reserved for page records):

```vue:src/pages/+layout.vue
<script setup vapor lang="ts">
import { useQuery } from '@flamme-graphql/vue';
import Chrome from './+layout.gql';

const { data } = useQuery(Chrome);
</script>
```

Warm upcoming routes or fragments with `prefetchRoute`, `prefetch`, or `prefetchFragment` from `@flamme-graphql/router`:

```ts
import { prefetchFragment } from "@flamme-graphql/router";
import Info from "./pages/[id]/+page.gql";
import SpeciesCard from "./components/SpeciesCard.gql";

await prefetchFragment(client, SpeciesCard, species[" $fragments"].SpeciesCard, {
  parent: Info,
  variables: { id },
});
```

## Complete minimal setup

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
  app.use(DataLoaderPlugin, dataLoader());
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

`createFlammeRouter` is async because it loads `virtual:flamme/auto-routes` on demand when no explicit `routes` array is passed.

## Scoped catch-all (404) routes

`404.vue` and `[...notFound].vue` nest under their directory's route record (`FLM3010` if no parent `+layout.vue` or `index.vue` exists):

| File                               | Path                    | Matches                                       |
| ---------------------------------- | ----------------------- | --------------------------------------------- |
| `src/pages/404.vue`                | `/:pathMatch(.*)*`      | Unmatched root URLs                           |
| `src/pages/docs/404.vue`           | `/docs/:pathMatch(.*)*` | Unmatched URLs under `/docs`                  |
| `src/pages/docs/[...notFound].vue` | `/docs/:notFound(.*)*`  | Same, capturing segments in `params.notFound` |

## Next steps

- [Router integration (explicit API)](/router) for manual loaders, hand-written overrides, and prefetching.
- [Server rendering](/ssr) for server loaders and cache hydration.
- [Errors](/errors) for `FLM3xxx` and `FLM4xxx` routing diagnostics.

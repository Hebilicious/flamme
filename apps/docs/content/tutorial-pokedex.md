---
title: "Pokedex tutorial"
group: "Guides"
order: 1
slug: "tutorial-pokedex"
---

# Pokedex tutorial

This tutorial walks through a complete Vue Pokedex app powered by Flamme: file-based routing, colocated fragments, cursor pagination, optimistic list mutations, deferred streaming, error handling, and offline-capable local-first sync.

If you have not set up a starter project yet, read [Getting started](/getting-started) first for the minimal `package.json`, `vite.config.ts`, and `flamme.config.ts` scaffold.

## 1. The GraphQL schema

The app queries a schema (`schema.graphql`) with a species lookup, a favorites list, cursor-paginated moves, and a `toggleFavorite` mutation:

```graphql:schema.graphql (excerpt)
type Query {
  species(id: Int!, delay: Int): Species
  favorites: [Species!]!
}

type Species {
  id: Int!
  pokedexNumber: Int!
  name: String!
  flavor_text: String!
  favorite: Boolean!
  evolution_chain: [Species!]!
  moves(first: Int, after: String, last: Int, before: String): SpeciesMoveConnection!
  types: [Type!]!
  sprites: SpeciesSprites!
}

type Move {
  name: String!
  power: Int
  accuracy: Int
  pp: Int!
  type: Type
}

type Mutation {
  toggleFavorite(id: Int!): ToggleFavoriteOutput
}
```

`Move.power`, `Move.accuracy`, and `Move.type` are nullable so the UI renders a dash when a move omits them. The optional `delay` argument on `species` lets the server simulate slow responses and test loading skeletons and `@defer` patches.

## 2. Compiler configuration

Create `flamme.config.ts` at your project root and register `flammeRoutesPlugin()` so both Vite and `flamme generate` emit the typed route table:

```ts:flamme.config.ts
import { defineConfig } from '@flamme-graphql/core';
import { flammeRoutesPlugin } from '@flamme-graphql/vite';

export default defineConfig({
  schemaPath: './schema.graphql',
  include: ['src/**/*.{gql,graphql}'],
  plugins: [flammeRoutesPlugin()],
});
```

`include` covers standalone `.gql`/`.graphql` documents colocated with routes and components. With `@flamme-graphql/content-mapper` and `@vue/content-mapper` configured in `tsconfig.json`, `tsc --runExternalCode` type-checks `.vue` and `.gql` files directly in memory while `@flamme-graphql/vite` serves compiled runtime modules (`virtual:flamme/runtime`, `virtual:flamme/routes`, and every `.gql` import) with zero generated files on disk.

## 3. Creating the client

Wrap `createFlamme()` in a factory function inside `src/client.ts` instead of creating a module-level singleton. That keeps every test and SSR request isolated with its own cache.

```ts:src/client.ts (excerpt)
import { browserAdapter, type LocalAdapter, type LocalFirst } from '@flamme-graphql/local';
import { createFlamme } from '@flamme-graphql/vue';
import { cacheKeys, defaultKeys } from 'virtual:flamme/runtime';

export function createAppClient(options: AppClientOptions = {}): AppClient {
  const flamme = createFlamme({
    fetch: options.fetch ?? transport,
    keys: cacheKeys,
    defaultKeys,
    local: {
      adapter: options.adapter ?? browserAdapter(),
      key: options.key ?? LOCAL_SNAPSHOT_KEY,
      ...(options.online === undefined ? {} : { online: options.online }),
    },
    ...(options.hydrate === undefined ? {} : { hydrate: options.hydrate }),
  });

  if (flamme.local === null) {
    throw new Error('Expected createFlamme() to initialize the local-first store');
  }
  return { ...flamme, local: flamme.local };
}
```

Passing `keys: cacheKeys` and `defaultKeys` from `virtual:flamme/runtime` ensures the normalized cache computes record IDs using your schema's configured keys. Setting `local` enables durable persistence and an offline mutation queue on the same client, using `browserAdapter()` (IndexedDB with automatic fallbacks).

The `transport` function POSTs `{ query, variables, operationName }` to `/graphql`, adds `Accept: multipart/mixed; deferSpec=20220824, application/json` (`INCREMENTAL_ACCEPT`) only for documents that use `@defer` or `@stream`, and streams multipart patches when the server responds with them.

## 4. Wiring the app entry

In `src/main.ts`, await `flamme.ready` before creating the router so restored local-first data is already in the cache when the first route loader runs, then mount the app with `createVaporApp`:

```ts:src/main.ts (excerpt)
import { DataLoaderPlugin } from '@flamme-graphql/router';
import { createVaporApp } from 'vue';
import { createWebHistory } from 'vue-router';

import App from './App.vue';
import { createAppClient } from './client.js';
import { createAppRouter } from './routes.js';

async function start(): Promise<void> {
  const flamme = createAppClient();
  await flamme.ready;

  const { router, dataLoader } = await createAppRouter({
    client: flamme.client,
    history: createWebHistory(),
  });

  const app = createVaporApp(App);
  app.use(flamme.plugin);
  app.use(DataLoaderPlugin, dataLoader()); // must be registered before router
  app.use(router);
  app.mount('#app');
}

void start();
```

On a warm reload, the species, flavor text, and favorite star paint immediately from on-device storage with zero network requests. On a cold load, the shell mounts while the initial query loads.

## 5. Routes and redirects

`src/routes.ts` wraps `createFlammeRouter` and adds one hand-written redirect for a legacy URL (`/pokemon/:id`) alongside the generated file-based routes:

```ts:src/routes.ts (excerpt)
import { createFlammeRouter, type FlammeRoute } from '@flamme-graphql/router/auto';
import { records } from 'virtual:flamme/routes';

export const handwrittenRoutes: readonly FlammeRoute[] = [
  {
    name: 'legacy-species',
    path: '/pokemon/:id',
    parent: '+layout',
    meta: { flamme: 'page' },
    redirect: (to) => ({ name: '[[id]]', params: { id: String(to.params['id']) } }),
  },
];

export async function createAppRouter(options: AppRouterOptions): Promise<FlammeRouter> {
  const routes = options.loaders === false ? stripLoaders(records) : records;
  return createFlammeRouter({
    client: options.client,
    routes,
    handwritten: handwrittenRoutes,
  });
}
```

The generated record for `src/pages/[[id]]/+page.vue` wires `createPageLoader(client, DocInfo, [{ variable: 'id', param: 'id', coercion: 'int' }])` automatically, coercing the string URL param into `$id: Int!`.

```proof
id: one-request-per-navigation
claim: Navigating to a page issues one request for its route document, and returning to an already-loaded page issues zero.
check: one-request-per-navigation
expected: The first navigation to a species page sends one request; navigating back to a previously visited species sends zero.
```

You can also warm links on hover with `prefetchFragment` or `prefetchRoute` so a hover followed by a click still costs only one request in total.

## 6. Layout and favorites bar

`src/pages/+layout.vue` renders the persistent header, favorites bar, and `<RouterView />`:

```vue:src/pages/+layout.vue (excerpt)
<template>
  <main class="app">
    <h1 class="app-title">Pokédex</h1>
    <FavoritesContainer />
    <RouterView />
  </main>
</template>
```

The favorites bar declares its query in `src/documents/Favorites.gql` and registers the list with `@list(name: "FavoriteSpecies")`:

```graphql:src/documents/Favorites.gql
query Favorites @loading {
  favorites @list(name: "FavoriteSpecies") {
    id
    ...FavoritePreview
  }
}
```

`FavoritesContainer` reads this document with `useQuery()`. Because the layout stays mounted across species navigations, the favorites bar fetches once and updates automatically whenever a mutation spreads `...FavoriteSpecies_toggle`.

::: tip Route chrome alternatives
For layout chrome that must be ready before the first paint (such as navigation menus or user banners), place the query in `+layout.gql` and pass fragments down to child components. Use `useQuery()` for independent widgets, or `useRouteQuery()` if you build custom loaders manually.
:::

## 7. The page query and view states

Place the page query beside the route component in `src/pages/[[id]]/+page.gql`:

```graphql:src/pages/[[id]]/+page.gql
query Info($id: Int! = 1) @loading {
  species(id: $id, delay: 500) {
    id
    pokedexNumber
    name
    flavor_text
    favorite
    ...SpriteInfo
    ...SpeciesTypes
    ... @defer(label: "evolutionChain") {
      evolution_chain @loading(count: 3) {
        id
        ...SpeciesPreview
      }
    }
    moves(first: 1) @paginate(mode: SinglePage) {
      edges @loading(count: 1) {
        node {
          learned_at
          method
          move {
            name
            accuracy
            power
            pp
            type
          }
          ...MoveDisplay
        }
      }
      pageInfo {
        hasNextPage
        hasPreviousPage
      }
    }
  }
}
```

Here is what each directive does:

- `$id: Int! = 1` defaults `/` to species 1.
- `@loading` generates placeholder frames for skeletons while data is in flight.
- `... @defer(label: "evolutionChain")` lets the main species panel paint immediately while the evolution chain streams in a follow-up patch.
- `@paginate(mode: SinglePage)` adds cursor paging helpers to the handle and caches each move page independently.
- `...SpriteInfo` and `...SpeciesTypes` pull child component requirements into the single route request.

Read the route's data in `src/pages/[[id]]/+page.vue` by importing `./+page.gql` and passing it to `usePageQuery(Info)`:

```vue:src/pages/[[id]]/+page.vue (excerpt)
<script setup vapor lang="ts">
import { usePageQuery } from '@flamme-graphql/router/auto';
import { isLoaded } from '@flamme-graphql/vue';
import { computed } from 'vue';
import Info from './+page.gql';

const query = usePageQuery(Info);
const { data, errors, fetching, refetch, hasNextPage, loadNextPage } = query;

const species = computed(() => {
  const value = data.value?.species ?? null;
  return value !== null && isLoaded(value) ? value : null;
});

const failed = computed(
  () => species.value === null && !fetching.value && (errors.value?.length ?? 0) > 0,
);

const loading = computed(() => species.value === null && !failed.value);
</script>
```

Because `dataLoader()` registers `QueryLoaderError` as an expected error, navigating to an invalid ID like `/152` still renders the page so you can show the GraphQL error message (`No Pokémon found with id 152`) with a **Retry** button wired to `refetch()`.

## 8. Colocating fragments with components

Each UI section lives in its own component subfolder alongside its `.gql` fragment, and the page query spreads them all in one request. Flamme enforces that each fragment belongs to exactly one component (`FLM1075`/`FLM1076`).

| Fragment                 | Type          | Owned by                                                  | Spread by                   |
| ------------------------ | ------------- | --------------------------------------------------------- | --------------------------- |
| `SpriteInfo`             | `Species`     | `components/Sprite/Sprite.vue` + `SpriteInfo.gql`         | `Info`, `SpeciesPreview`    |
| `SpeciesTypes`           | `Species`     | `components/SpeciesTypes/SpeciesTypes.vue` + `.gql`       | `Info`                      |
| `SpeciesPreview`         | `Species`     | `components/SpeciesPreview/SpeciesPreview.vue` + `.gql`   | `Info` (`evolution_chain`)  |
| `MoveDisplay`            | `SpeciesMove` | `components/MoveDisplay/MoveDisplay.vue` + `.gql`         | `Info` (`moves.edges.node`) |
| `FavoritePreview`        | `Species`     | `components/FavoritePreview/FavoritePreview.vue` + `.gql` | `Favorites`                 |
| `FavoriteSpecies_toggle` | `Species`     | Generated by `@list`                                      | `ToggleFavorite`            |

For example, `SpeciesTypes` puts its fragment in `SpeciesTypes.gql` and reads it via `fragmentProp()` and `useFragment()`:

```graphql:src/components/SpeciesTypes/SpeciesTypes.gql
fragment SpeciesTypes on Species @loading {
  id
  types
}
```

```vue:src/components/SpeciesTypes/SpeciesTypes.vue (excerpt)
<script setup vapor lang="ts">
import { fragmentProp, useFragment } from '@flamme-graphql/vue';
import SpeciesTypes from './SpeciesTypes.gql';

const props = defineProps({ species: fragmentProp(SpeciesTypes) });

const { data, pending } = useFragment(() => props.species, SpeciesTypes);
</script>
```

The page passes the masked species object straight into the slot:

```vue:src/pages/[[id]]/+page.vue (excerpt)
<SpeciesPanel :species="species" :loading="loading">
  <template #types>
    <SpeciesTypes :species="species" />
  </template>
</SpeciesPanel>
```

When a fragment uses `@loading`, its leaf fields can be `LoadingType | T`. Narrow them with `isPending()` inside a `computed`, as in `Sprite.vue`:

```graphql:src/components/Sprite/SpriteInfo.gql
fragment SpriteInfo on Species @loading {
  name
  sprites {
    front
  }
}
```

```vue:src/components/Sprite/Sprite.vue (excerpt)
<script setup vapor lang="ts">
import { fragmentProp, isPending, useFragment } from '@flamme-graphql/vue';
import { computed } from 'vue';
import SpriteInfo from './SpriteInfo.gql';

const props = defineProps({
  species: fragmentProp(SpriteInfo, { nullable: true }),
});
const { data, pending } = useFragment(() => props.species, SpriteInfo);

const info = computed(() => {
  const value = data.value;
  if (value === null || pending.value) return null;
  return isPending(value.name) || isPending(value.sprites.front)
    ? null
    : { name: value.name, front: value.sprites.front };
});
</script>
```

Masking guarantees `SpeciesPanel` cannot accidentally read `props.species.sprites.front`: only `Sprite.vue` unmasks those fields.

::: warning Embedded types without key fields
`SpeciesMove` has no `id` or `@key` field, so it is stored inline as an embedded object rather than a normalized record. Because embedded objects cannot carry `$fragments` references, the compiler emits `FLM1023` and inlines `...MoveDisplay` onto the parent read. `MoveBrowser` reads those fields directly from `Info` instead of calling `useFragment()`.
:::

## 9. Paginating moves

`moves(first: 1) @paginate(mode: SinglePage)` replaces the visible page on each step and caches previously viewed cursors:

```vue:src/components/MoveBrowser.vue (excerpt)
<script setup lang="ts">
const firstMove = computed(() => props.species?.moves.edges[0]?.node ?? null);
</script>

<template>
  <button
    type="button"
    :disabled="loading || loadingPreviousPage || !hasPreviousPage"
    @click="emit('previous')"
  >
    Previous
  </button>
  <button
    type="button"
    :disabled="loading || loadingNextPage || !hasNextPage"
    @click="emit('next')"
  >
    Next
  </button>
</template>
```

Wire `@next="loadNextPage()"` and `@previous="loadPreviousPage()"` to your `usePageQuery(Info)` handle:

- Page fetches run on a dedicated store, so paging updates `loadingNextPage` / `loadingPreviousPage` without toggling the main query's `fetching` flag.
- Stepping backward to a cached page resolves immediately with zero network requests.
- `@loading(count: 1)` keeps a single placeholder card in place while the next move loads, avoiding layout shifts.

## 10. Optimistic favorite toggles

The star button updates both the current species' `favorite` boolean and the layout's `FavoriteSpecies` list in one mutation, with zero manual cache code:

```graphql:src/documents/ToggleFavorite.gql
mutation ToggleFavorite($id: Int!) {
  toggleFavorite(id: $id) {
    species {
      id
      favorite
      ...FavoriteSpecies_toggle
    }
  }
}
```

```ts:src/pages/[[id]]/+page.vue (excerpt)
import { useMutation, useSyncStatus } from '@flamme-graphql/vue';
import ToggleFavorite from '../../documents/ToggleFavorite.gql';

const { online, pending: queuedChanges } = useSyncStatus();
const { mutate, pending: favoritePending, errors: mutationErrors } = useMutation(toggleFavoriteDocument);

async function toggleFavorite(): Promise<void> {
  const current = species.value;
  if (current === null) return;

  await mutate({
    variables: { id: current.id },
    optimistic: {
      toggleFavorite: {
        species: { id: current.id, favorite: !current.favorite },
      },
    },
  });

  mutationError.value = mutationErrors.value?.[0]?.message ?? null;
}
```

Clicking the star fills the icon and updates the favorites bar on the same frame. If the browser is offline, the mutation queues durably, survives page reloads, shows `queuedChanges` via `useSyncStatus()`, and replays once when connectivity returns. Disable the button with `favoritePending` so it tracks only this button's own call.

## 11. Streaming the evolution chain with `@defer`

Wrap the evolution slots in `<Deferred>` and pass the page's query handle plus the matching `label`:

```vue:src/components/SpeciesPanel.vue (excerpt)
<Deferred :result="props.result" label="evolutionChain">
  <template #default>
    <template v-for="(form, index) in forms" :key="index">
      <SpeciesPreview v-if="form" :species="form" :number="index + 1" />
      <SpeciesPreviewPlaceholder v-else :number="index + 1" />
    </template>
  </template>
  <template #fallback="{ failed }">
    <span v-if="failed" class="warning">Could not load evolution chain</span>
    <SpeciesPreviewPlaceholder
      v-else
      v-for="index in EVOLUTION_SLOTS"
      :key="index"
      :number="index"
    />
  </template>
</Deferred>
```

The species name, sprite, flavor text, and first move render on the initial payload while the evolution row shows three placeholders. When the server streams the deferred patch on the same HTTP response, `<Deferred>` swaps to `#default` with zero additional requests. If the patch fails, the `#fallback` slot receives `{ failed: true }`.

## 12. Run and verify

With your Vite app configured and pointed at your GraphQL endpoint, run:

```bash
flamme generate  # compile documents and route loaders into .flamme/
vite             # start the dev server
flamme check     # verify all documents and types in CI without writing
```

Open `/` to browse species, toggle favorites online and offline, page through moves, and visit `/152` to see the error panel and retry flow.

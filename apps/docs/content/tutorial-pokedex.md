---
title: "Pokedex tutorial"
group: "Guides"
order: 1
slug: "tutorial-pokedex"
---

# Pokedex tutorial

This tutorial walks through a complete Vue Pokedex app powered by Flamme: file-based routing, colocated fragments, cursor pagination, optimistic list mutations, deferred streaming, error handling, and offline-capable local-first sync.

Start with [Getting started](/getting-started) first if you need the minimal `package.json`, `tsconfig.json`, and `vite.config.ts` scaffold.

## 1. The GraphQL schema

The app queries `schema.graphql` with a species lookup, favorites list, cursor-paginated moves, and a `toggleFavorite` mutation:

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

`Move.power`, `Move.accuracy`, and `Move.type` are nullable so the UI renders a dash when absent. The optional `delay` argument simulates slow responses to exercise loading skeletons and `@defer` patches.

## 2. Compiler configuration

Create `flamme.config.ts` at the project root:

```ts:flamme.config.ts
import { defineConfig } from '@flamme-graphql/core';
import { flammeRoutesPlugin } from '@flamme-graphql/vite';

export default defineConfig({
  schemaPath: './schema.graphql',
  include: ['src/**/*.{gql,graphql,vue}'],
  plugins: [flammeRoutesPlugin()],
});
```

With `@flamme-graphql/content-mapper` and `@vue/content-mapper` registered in `tsconfig.json`, `tsc --runExternalCode` checks `.vue` and `.gql` files directly in memory while `@flamme-graphql/vite` serves `virtual:flamme/runtime`, `virtual:flamme/routes`, and every `.gql` import with zero generated files on disk.

## 3. Creating the client

Wrap `createFlamme()` in a factory inside `src/client.ts` rather than a module singleton so every test and SSR request gets an isolated cache:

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

Passing `cacheKeys` and `defaultKeys` from `virtual:flamme/runtime` aligns record IDs with your schema keys, and `local` enables durable IndexedDB persistence plus an offline mutation queue. The transport adds `Accept: multipart/mixed; deferSpec=20220824, application/json` (`INCREMENTAL_ACCEPT`) only for operations using `@defer` or `@stream`.

## 4. Wiring the app entry

In `src/main.ts`, await `flamme.ready` before creating the router so restored local-first data is already warm when the first loader runs, then mount with `createVaporApp`:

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
  app.use(DataLoaderPlugin, dataLoader());
  app.use(router);
  app.mount('#app');
}

void start();
```

## 5. Routes and redirects

`src/routes.ts` wraps `createFlammeRouter` and adds a legacy `/pokemon/:id` redirect alongside generated file-based routes:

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

The generated record for `src/pages/[[id]]/+page.vue` coerces `params.id` into `$id: Int!` automatically.

```proof
id: one-request-per-navigation
claim: Navigating to a page issues one request for its route document, and returning to an already-loaded page issues zero.
check: one-request-per-navigation
expected: The first navigation to a species page sends one request; navigating back to a previously visited species sends zero.
```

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

`FavoritesContainer` reads `src/documents/Favorites.gql` with `useQuery(Favorites)` and registers the list via `@list(name: "FavoriteSpecies")`:

```graphql:src/documents/Favorites.gql
query Favorites @loading {
  favorites @list(name: "FavoriteSpecies") {
    id
    ...FavoritePreview
  }
}
```

Because the layout stays mounted across species routes, `Favorites` fetches once and updates automatically whenever a mutation spreads `...FavoriteSpecies_toggle`.

## 7. The page query and view states

Place the route query in `src/pages/[[id]]/+page.gql`:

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

`$id: Int! = 1` defaults `/` to species 1, `@loading` synthesizes skeleton frames, `@defer` streams the evolution chain after initial paint, `@paginate(mode: SinglePage)` powers move stepping, and fragment spreads pull child requirements into the single request.

Read the route query in `src/pages/[[id]]/+page.vue`:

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

Because `dataLoader()` registers `QueryLoaderError` as expected, visiting `/152` still mounts the page so you can display the GraphQL error alongside a **Retry** button calling `refetch()`.

## 8. Colocating fragments with components

Each UI section owns its fragment (either inline in `<fragment lang="graphql">` or as a sibling `.gql` file in its folder; enforced by `FLM1075`/`FLM1076`):

| Fragment                 | Type          | Owner                 | Spread by                   |
| ------------------------ | ------------- | --------------------- | --------------------------- |
| `SpriteInfo`             | `Species`     | `Sprite/Sprite.vue`   | `Info`, `SpeciesPreview`    |
| `SpeciesTypes`           | `Species`     | `SpeciesTypes.vue`    | `Info`                      |
| `SpeciesPreview`         | `Species`     | `SpeciesPreview.vue`  | `Info` (`evolution_chain`)  |
| `MoveDisplay`            | `SpeciesMove` | `MoveDisplay.vue`     | `Info` (`moves.edges.node`) |
| `FavoritePreview`        | `Species`     | `FavoritePreview.vue` | `Favorites`                 |
| `FavoriteSpecies_toggle` | `Species`     | Generated by `@list`  | `ToggleFavorite`            |

For `@loading` fragments, leaf fields are typed `LoadingType | T`; narrow them with `isPending()` inside a `computed`:

```vue:src/components/Sprite.vue (excerpt)
<fragment lang="graphql">
fragment SpriteInfo on Species @loading {
  name
  sprites {
    front
  }
}
</fragment>

<script setup vapor lang="ts">
import { fragmentProp, isPending, useFragment } from '@flamme-graphql/vue';
import { computed } from 'vue';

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

Masking guarantees `SpeciesPanel` cannot read `props.species.sprites.front`: only `Sprite.vue` unmasks it.

::: warning Embedded types without key fields
`SpeciesMove` has no `id` or `@key` field, so it is stored inline as an embedded object (`FLM1023`). `MoveBrowser` reads `MoveDisplay`'s fields directly from `Info` instead of calling `useFragment()`.
:::

## 9. Paginating moves

`moves(first: 1) @paginate(mode: SinglePage)` replaces the visible page on each step and caches previously viewed cursors:

```vue:src/components/MoveBrowser.vue (excerpt)
<script setup vapor lang="ts">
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

Paging runs on a dedicated store so `loadingNextPage` / `loadingPreviousPage` update without flipping the main query's `fetching` ref, stepping backward hits cache with zero requests, and `@loading(count: 1)` prevents layout shift.

## 10. Optimistic favorite toggles

The star button updates both `species.favorite` and the layout's `FavoriteSpecies` list in one mutation:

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
const { mutate, pending: favoritePending, errors: mutationErrors } = useMutation(ToggleFavorite);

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

Clicking the star updates the icon and favorites bar on the same frame. Offline toggles queue durably, survive reloads, surface via `queuedChanges`, and replay once reconnected.

## 11. Streaming the evolution chain with `@defer`

Wrap the evolution row in `<Deferred>` matching the query's `label`:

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

The species card paints on the first payload while three placeholders hold space; when the deferred patch arrives on the same HTTP stream, `<Deferred>` swaps to `#default`.

## 12. Run and verify

Start Vite directly (no pre-codegen step needed) and verify types and GraphQL documents in CI:

```bash
pnpm exec vite
pnpm exec tsc --runExternalCode --noEmit
pnpm exec flamme check
```

Open `/` to browse species, toggle favorites online and offline, page through moves, and visit `/152` to verify error rendering and retry.

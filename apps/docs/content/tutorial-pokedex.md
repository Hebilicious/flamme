---
title: "Pokedex tutorial"
group: "Guides"
order: 1
slug: "tutorial-pokedex"
---

# Pokedex tutorial

The worked example is `apps/pokedex`, a Vue port of Houdini's Pokedex: one route, four documents, a
fragment per component, a paginated move browser, a favourite toggle, an error view and a local-first
store. The files under `apps/pokedex/src` are the source of truth, and every snippet below matches the
code that runs. Each step says what appears in the browser.

## The schema and the fixture server

`apps/pokedex/server/` is a GraphQL API bundled with the app, so nothing external has to run:
`schema.graphql` is the SDL the compiler validates against; `resolvers.ts` and `context.ts` hold the
resolvers and the per-request state (`favorites` starts empty); `dataset.ts` and `data/dataset.json` are
the fixture data (151 species, 38 moves); `connections.ts` builds the two connections from cursors; and
`incremental.ts`, `handler.ts` and `test/**` handle requests, including the `multipart/mixed` `@defer` path.

```graphql:server/schema.graphql (excerpt)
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

type Move { name: String! power: Int accuracy: Int pp: Int! type: Type }

type Mutation {
  toggleFavorite(id: Int!): ToggleFavoriteOutput
}
```

`Move.power`, `Move.accuracy` and `Move.type` are nullable on purpose: the page renders a dash for each when
the fixture has no value. Two arguments exist for the browser: `species(id:, delay:)` sleeps for the given
number of milliseconds, and the handler writes `@defer` patches 600 ms after the initial payload.
`vite.fixture-api.ts` mounts the handler at `/graphql` for both `vite dev` and `vite preview`.

## The compiler config

```ts:flamme.config.ts
import { defineConfig } from '@flamme/core';
import { flammeRoutesPlugin } from '@flamme/vite';

export default defineConfig({
  schemaPath: './server/schema.graphql',
  include: ['src/**/*.{vue,ts,gql}'],
  runtimeDir: '.flamme',
  types: { SpeciesMove: { keys: ['name'] } },
  plugins: [flammeRoutesPlugin()],
});
```

`include` covers every surface the app uses: `.vue` components and `.ts` modules with `graphql()` tags,
and `.gql` files. `types.SpeciesMove.keys` is copied from the React example and is a verified no-op:
`SpeciesMove` has no `name` field. `flammeRoutesPlugin()` makes `flamme generate` write the route table
in the CLI, so the tree is complete before `vue-tsc` runs.

## The client

`src/client.ts` owns the app's only network code: a POST of `{ query, variables, operationName }` to
`/graphql`. It asks for incremental delivery (`INCREMENTAL_ACCEPT`) only for a document that declares
`@defer` or `@stream`, and reads a multipart body when the answer is one. Everything else goes through
one container:

```ts:src/client.ts (excerpt)
export function createAppClient(options: AppClientOptions = {}): AppClient {
  const flamme = createFlamme({
    fetch: options.fetch ?? transport,   // the POST above
    keys: cacheKeys,                      // the compiler's per-type record key map
    defaultKeys,
    local: {
      adapter: options.adapter ?? browserAdapter(),
      key: options.key ?? LOCAL_SNAPSHOT_KEY,
      ...(options.online === undefined ? {} : { online: options.online }),
    },
    ...(options.hydrate === undefined ? {} : { hydrate: options.hydrate }),
  });
  const local = flamme.local;
  if (local === null) throw new Error('createFlamme() built no local store although the app asked for one');
  return { ...flamme, local };
}
```

The client is built inside a function, not at module scope, so tests and server renders each get their own
cache. `keys: cacheKeys` is the compiler's per-type key map; without it the cache computes ids with the
default `id` key and keys records differently. `local` is a mode of the same call, not a second client: the
factory installs the store with the client, so `flamme.plugin` carries both (`LOCAL_SNAPSHOT_KEY`,
`pokedex.local.v1`).

## Wiring the app

```ts:src/main.ts (excerpt)
async function start(): Promise<void> {
  const flamme = createAppClient();
  // Before the router: the loaders read the restored cache, and a queued write is re-derived.
  await flamme.ready;
  const { router, dataLoader } = await createAppRouter({
    client: flamme.client,
    history: createWebHistory(),
  });
  // A bare `RouterView` root: the generated table already nests every page under the layout record.
  const app = createApp({ render: () => h(RouterView) });

  app.use(flamme.plugin); // the client and, with `local`, the durable store
  app.use(DataLoaderPlugin, dataLoader()); // before the router
  app.use(router);
  app.mount('#app');
}

void start();
```

A warm load paints from the device before the first render settles: the species, its flavour text and the
filled star arrive with zero requests. On a cold load the shell appears immediately and the page fills in
when its request answers.

## The routes

`src/routes.ts` wraps the generated factory so `src/main.ts` and the test helpers mount the same wiring.
It adds the one route the file tree cannot express: `/pokemon/:id`, the URL the app had before the pages
tree existed, which redirects onto the generated page.

```ts:src/routes.ts (excerpt)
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
  return createFlammeRouter({ client: options.client, routes, handwritten: handwrittenRoutes });
}
```

```proof
id: one-request-per-navigation
claim: A navigation to a page issues one request for the route's document, and a return navigation issues none.
check: one-request-per-navigation
expected: The first navigation to a page issues one request for the route's document; navigating back to an already-loaded page issues zero.
```

The redirect renders nothing and declares no document, so `/pokemon/1` lands on `/1` and the generated
record loads the species. Everything else is the file tree, with no `meta.loaders`, loader factory or
variables getter. The generated record for the page carries
`createPageLoader(client, DocInfo, [{ variable: 'id', param: 'id', coercion: 'int' }])`, which is how
`/:id?` becomes `$id: Int!`. The page resolves the id it hands to its children itself, because a
component needs a number and a route param is a string: `speciesIdOf(route.params['id'])` parses it,
falling back to `DEFAULT_SPECIES_ID` (1).

The counts behind that: a cold load of `/<id>` sends one composed request carrying the page's `Info`,
the `SpeciesTypes` fragment the chips row declares and the layout's own `Favorites` read, and a return
to a species already loaded sends nothing. Hovering a species link warms the destination through
`prefetchFragment`, so a hover followed by a click is one request in total.

## The layout and the favourites bar

`src/pages/+layout.vue` is the shell: the title, the bar and the `<RouterView />` the pages render into.

```vue:src/pages/+layout.vue (excerpt)
<template>
  <main class="app">
    <h1 class="app-title">Pokédex</h1>
    <FavoritesContainer />
    <RouterView />
  </main>
</template>
```

The bar's document lives in `src/documents/Favorites.gql` and registers the ordered list the star later
updates:

```graphql:src/documents/Favorites.gql
query Favorites @loading {
  favorites @list(name: "FavoriteSpecies") {
    id
    ...FavoritePreview
  }
}
```

`FavoritesContainer` reads it with `useQuery`, so the bar is a component-level read: the layout renders
it and outlives navigation between species, so the bar needs no loader of its own. Each entry is a
`FavoritePreview` with an id, a dex number, a name and a sprite, so once the star is set the bar shows
that sprite. With no favourites yet it reads `No Favorites Selected`.

::: note The route-level shape for chrome
A sidebar, a favourites bar, a modal or a wizard step is better served by a route-level document: a
layout's `+layout.gql` read through a fragment by the component that needs it, or a nested route's
document. A section whose data no loader selected reads it with a query of its own. `useRouteQuery` is
the explicit-API escape hatch for an app that builds its own loaders.
:::

## The page and its `Info` document

The page query is the colocated document the generator turns into the route's loader:

```graphql:src/pages/[[id]]/+page.gql
query Info($id: Int! = 1) @loading {
  species(id: $id, delay: 500) {
    id
    pokedexNumber
    name
    flavor_text
    favorite
    ...SpriteInfo
    ... @defer(label: "evolutionChain") {
      evolution_chain @loading(count: 3) { id ...SpeciesPreview }
    }
    moves(first: 1) @paginate(mode: SinglePage) {
      edges @loading(count: 1) {
        node { learned_at method move { name accuracy power pp type } ...MoveDisplay }
      }
      pageInfo { hasNextPage hasPreviousPage }
    }
  }
}
```

Each line does something visible:

- `$id: Int! = 1` has a default, so `/` renders species 1. `@loading` produces placeholder frames while
  the request is in flight, which the shimmers render, and `delay: 500` keeps that state visible.
- `... @defer(label: "evolutionChain")` makes the chain a delivery target of its own: the first payload
  carries the species without it, and the evolution slots render placeholders until the patch.
- `@paginate(mode: SinglePage)` gives the handle `pageInfo` and the paging methods, and makes the compiler
  inject the connection's `id`, `__typename` and `cursor` fields.
- The move fields are selected beside `...MoveDisplay` because `SpeciesMove` is an embedded type.

The page component reads it with no argument and computes the three states it can be in:

```ts:src/pages/[[id]]/+page.vue (excerpt)
const query = usePageQuery<Info$result>();
const { data, errors, fetching, refetch, hasNextPage, loadNextPage } = query;

/** `isLoaded` removes the loading frame, so the panels only ever see readable fields. */
const species = computed(() => {
  const value = data.value?.species ?? null;
  return value !== null && isLoaded(value) ? value : null;
});

/** The error row: no data, no request in flight, and at least one error. */
const failed = computed(() => species.value === null && !fetching.value && (errors.value?.length ?? 0) > 0);

/** Shimmer state: no readable species and no error to show. */
const loading = computed(() => species.value === null && !failed.value);
```

In the browser: the left panel shows the star, the sprite, the species name, the dex number, the type chips
and the flavour text; the right panel shows one move with its method, type, power, accuracy and PP, the up
and down arrows, and previous and next species links. A slow request shows the same layout with
placeholders. `/152` shows the error panel instead: the fixture answers
`{ "data": null, "errors": [{ "message": "No Pokémon found with id 152" }] }`, and the panel renders that
message with a **Retry** button wired to `refetch()`. That view is reachable because the router's
`dataLoader()` lists `QueryLoaderError`, so a failed loader read lands on the page's `errors`.

## The species' types row

A second query document on the page's own surface would be a `FLM3004` warning, and a parenthesised
directory is not the answer either: it adds no URL segment and holds a layout, not a page. The chips
row is a **fragment** declared next to the component that paints it:

```ts:src/components/SpeciesTypes.vue (excerpt)
const document = graphql(`
	fragment SpeciesTypes on Species @loading {
		id
		types
	}
`);

const { data, pending } = useFragment(() => props.species, document);
```

The page's own document spreads it, so `types` is a field of the request the navigation already runs:

```graphql:src/pages/[[id]]/+page.gql (excerpt)
query Info($id: Int! = 1) @loading {
  species(id: $id) {
    id
    pokedexNumber
    name
    ...SpeciesTypes
  }
}
```

The page renders the row into the species panel's `types` slot, handing it the same masked species the
rest of the screen paints from:

```vue:src/pages/[[id]]/+page.vue (excerpt)
<SpeciesPanel :species="species" :loading="loading">
  <template #types><SpeciesTypes :species="shown" /></template>
</SpeciesPanel>
```

The chips therefore arrive **with** the page's payload, in the same frame, and neither side can read
the other's fields: the row sees `SpeciesTypes`, the page sees `Info`, and the fragment is what states
which fields the row is allowed to paint.

## The fragments each component declares

Six fragments make up the graph, five of them written next to the component that reads them:

| Fragment                 | On type       | Declared in            | Spread by                                  |
| ------------------------ | ------------- | ---------------------- | ------------------------------------------ |
| `SpriteInfo`             | `Species`     | `Sprite.vue`           | `Info`, and `SpeciesPreview`               |
| `SpeciesTypes`           | `Species`     | `SpeciesTypes.vue`     | `Info`                                     |
| `SpeciesPreview`         | `Species`     | `SpeciesPreview.vue`   | `Info`, under `species.evolution_chain`    |
| `MoveDisplay`            | `SpeciesMove` | `MoveDisplay.vue`      | `Info`, under `species.moves.edges.node`   |
| `FavoritePreview`        | `Species`     | `FavoritePreview.vue`  | `favorites @list(name: "FavoriteSpecies")` |
| `FavoriteSpecies_toggle` | `Species`     | generated from `@list` | `ToggleFavorite`                           |

The leaf component declares its fields and reads them through a reference the parent hands down:

```vue:src/components/Sprite.vue (excerpt)
const document = graphql(`
  fragment SpriteInfo on Species @loading {
    name
    sprites { front }
  }
`);

const props = defineProps<{ readonly species: SpriteInfo$key | null }>();
const { data, pending } = useFragment(() => props.species, document);

/** The loaded leaves, or `null` while the read is a placeholder. */
const info = computed(() => {
  const value = data.value;
  if (value === null || pending.value) return null;
  return isPending(value.name) || isPending(value.sprites.front)
    ? null
    : { name: value.name, front: value.sprites.front };
});
```

`useFragment` returns `$data` whose leaves are `LoadingType | T`, because a fragment read can mix a loaded
field with a pending one. `isPending` narrows a leaf to its loaded branch, and the `computed` does that
once instead of in the template. In the browser the sprite is a shimmer until the request answers and an
image after it.

Masking keeps the panel honest: `SpeciesPanel` receives the `Info` read and can reach only the fields
`Info` selected, so `props.species.sprites.front` is not readable there even though a child selects it.
Its prop type comes from the artifact rather than from a hand-written shape:
`InfoSpecies = NonNullable<LoadedBranchOf<Info$result['species']>>`, and the chain keeps `EVOLUTION_SLOTS`
(3) slots with a placeholder for each missing form.

::: warning The one embedded-type exception
`SpeciesMove` has no key field, so it has no record id and cannot carry a `$fragments` reference. The
compiler reports that as `FLM1023` and inlines the `...MoveDisplay` spread into the parent's read, so
`MoveBrowser` reads the move fields from `Info` directly through a `MoveEntry` alias instead of calling
`useFragment`. The masking boundary is documented there.
:::

## Pagination: the move browser

`moves(first: 1) @paginate(mode: SinglePage)` keeps one cached page per cursor window, so the arrows move
through a single-move window and the page tracks no cursor:

```vue:src/components/MoveBrowser.vue (excerpt)
/** In `SinglePage` mode the connection is replaced, so the first edge is the current page. */
const firstMove = computed<MoveEntry | null>(() => props.species?.moves.edges[0]?.node ?? null);

<button type="button" :disabled="loading || loadingPreviousPage || !hasPreviousPage" @click="emit('previous')">previous</button>
<button type="button" :disabled="loading || loadingNextPage || !hasNextPage" @click="emit('next')">next</button>
```

The page wires those buttons to the handle it already has, with `@next="loadNextPage()"` and
`@previous="loadPreviousPage()"` and the four loading and availability props beside them. Three
behaviours are visible. A page request runs on a second document store with subscriptions disabled, so
fetching a page does not flip the main handle's `fetching`; the arrows read `loadingNextPage` instead.
In `SinglePage` mode, moving back to a window that is already cached adopts it with no request. And a
page request materialises the `@loading(count: 1)` placeholder list, which yields no node, so the
previous move's stats are replaced by a shimmer rather than by a layout jump.

## The favourite mutation and its optimistic payload

The star is the interesting mutation, because the thing it updates belongs to a different component and a
different document. The layout query registered the list; the mutation spreads the list's generated
fragment:

```ts:src/pages/[[id]]/+page.vue (excerpt)
const toggleFavoriteDocument = graphql(`
  mutation ToggleFavorite($id: Int!) {
    toggleFavorite(id: $id) {
      species { id favorite ...FavoriteSpecies_toggle }
    }
  }
`);
```

`@list(name: "FavoriteSpecies")` generated `FavoriteSpecies_insert`, `FavoriteSpecies_remove` and
`FavoriteSpecies_toggle`. Spreading `_toggle` in the payload inserts or removes the species, so the bar
updates with no refetch and no manual list surgery. The call is the ordinary `useMutation`, with an
optimistic payload written before anything is sent:

```ts:src/pages/[[id]]/+page.vue (excerpt)
const { mutate, pending: favoritePending, errors: mutationErrors } = useMutation(toggleFavoriteDocument);

async function toggleFavorite(): Promise<void> {
  const current = species.value;
  if (current === null) return;
  await mutate({
    variables: { id: current.id },
    optimistic: { toggleFavorite: { species: { id: current.id, favorite: !current.favorite } } },
  });
  mutationError.value = mutationErrors.value?.[0]?.message ?? null;
}
```

In the browser the star fills the moment it is clicked, and the bar gains or loses the species in the same
frame. Because the app is local-first, the write is queued durably as well: offline the star stays filled,
the banner reads `Offline, changes are saved locally` or `1 change waiting to sync`, and a reload brings the
star back from the device. Going online replays the write once and the banner disappears. `favoritePending`
is the handle's own state, true only between this click's call and its outcome, which is what disables the
star. The queue's count comes from `useSyncStatus()`.

## The deferred evolution chain

`Info` marks the chain with `... @defer(label: "evolutionChain")`, and `SpeciesPanel` renders a `Deferred`
boundary around the three slots:

```vue:src/components/SpeciesPanel.vue (excerpt)
<Deferred :result="props.result" label="evolutionChain">
  <template #default>
    <template v-for="(form, index) in forms" :key="index">
      <SpeciesPreview v-if="form" :species="form" :number="index + 1" />
      <SpeciesPreviewPlaceholder v-else :number="index + 1" />
    </template>
  </template>
  <template #fallback="{ failed }">
    <span v-if="failed" class="warning">the evolution chain could not be loaded</span>
    <SpeciesPreviewPlaceholder v-else v-for="index in EVOLUTION_SLOTS" :key="index" :number="index" />
  </template>
</Deferred>
```

The name, dex number, sprite, flavour text and move arrive with the first payload, so the panel paints
immediately. The evolution row shows three placeholders for the 600 ms the fixture holds the patch, then
the forms appear with their mini sprites and links. The patch belongs to the same request, so nothing is
refetched, and if it fails the boundary's `failed` slot renders the warning instead of leaving the row
empty. `<Deferred>` reads the label's state from the page's query handle (`props.result`), which is the
`hasNext` and `deferred` surface every query result carries.

## Running it

```bash
pnpm --filter ./apps/pokedex exec vite                                  # Vite dev server with the fixture API at /graphql
pnpm --filter ./apps/pokedex exec flamme generate                       # writes .flamme/**
pnpm --filter ./apps/pokedex exec vitest run --config vitest.config.ts  # the app suite and the fixture suite
pnpm --filter ./apps/pokedex exec flamme check                          # compile without writing, the way CI does
```

Open the printed URL for `/`, click the star, page through the moves with the arrows, and navigate to
`/152` for the error panel; the fixture keeps its favourites in memory, so a restart empties the bar.

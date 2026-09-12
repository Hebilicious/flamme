# Tutorial: the Pokedex example

> **The application is not built yet.**
>
> On branch `slice/contracts`, `apps/pokedex` is a placeholder shell. `src/App.vue` renders a counter and
> a footer that says "Placeholder shell: the real Pokédex UI lands in a later slice". `src/main.ts` is
> five lines with no client, no router and no hydration. There is no `houdini-vue.config.ts`, no
> `.houdini-vue/` directory, no documents, and no `@houdini-vue/vite`, `@houdini-vue/cli`,
> `@houdini-vue/router` or `vue-router` dependency.
>
> What **does** exist and is tested is the fixture GraphQL API under `apps/pokedex/server/` and the
> dataset generator under `apps/pokedex/data/`. This page walks the intended example end to end, using
> the repository's fixture and `research/pokedex-example-spec.md`. Every piece that is not in the
> repository is called out.

The example is a Vue port of Houdini's official Pokedex from the `HoudiniGraphql/intro` repository. It
keeps the same schema, the same single route and the same three operations.

## What is in the repository

| Path | State |
| --- | --- |
| `apps/pokedex/server/schema.graphql` | The fixture SDL. Real. |
| `apps/pokedex/server/resolvers.ts` | Resolvers for the queries, the mutation and the subscription. Real. |
| `apps/pokedex/server/handler.ts` | The `/graphql` HTTP handler. Real. |
| `apps/pokedex/server/connections.ts` | Relay-style cursor pagination over arrays. Real. |
| `apps/pokedex/server/pubsub.ts` | In-process pub/sub for the subscription. Real. |
| `apps/pokedex/data/generate.ts` | Deterministic dataset generator. Real. |
| `apps/pokedex/data/dataset.json` | 151 species and 38 moves. Real. |
| `apps/pokedex/src/App.vue`, `main.ts`, `counter.ts` | Placeholder shell. |
| Documents, components, config | Not present. |

## The fixture API

The Vite config mounts `graphqlHandler` at `/graphql` in both the dev server and the preview server:

```ts
import vue from '@vitejs/plugin-vue';
import { defineConfig, type Connect, type Plugin } from 'vite';

import { graphqlHandler } from './server/handler.js';

const mount: Connect.NextHandleFunction = (request, response) => {
  void graphqlHandler(request, response);
};

function pokedexApi(): Plugin {
  return {
    name: 'pokedex-api',
    configureServer(server) {
      server.middlewares.use('/graphql', mount);
    },
    configurePreviewServer(server) {
      server.middlewares.use('/graphql', mount);
    },
  };
}

export default defineConfig({
  plugins: [vue(), pokedexApi()],
  build: { outDir: 'dist', sourcemap: true },
});
```

The handler accepts GET and POST, answers JSON, supports OPTIONS for CORS, returns 405 for other methods
and 400 for a malformed body or a validation error. GraphQL execution errors are returned with HTTP 200,
which is the normal GraphQL convention.

The schema:

```graphql
scalar Map

type Query {
  pokemon(first: Int, after: String): SpeciesConnection!
  species(id: Int!, delay: Int): Species
  favorites: [Species!]!
}

type Species {
  id: Int!
  pokedexNumber: Int!
  name: String!
  flavor_text: String!
  base_stats: Map!
  favorite: Boolean!
  evolution_chain: [Species!]!
  moves(first: Int, after: String, last: Int, before: String): SpeciesMoveConnection!
  types: [Type!]!
  sprites: SpeciesSprites!
}

type SpeciesSprites { front: String!  back: String! }
type SpeciesMove { learned_at: Int!  method: String!  move: Move! }
type Move { name: String!  power: Int  accuracy: Int  pp: Int!  type: Type }

enum Type { Grass Poison Fire Flying Water Bug Normal Electric Ground Fairy
            Fighting Psychic Rock Steel Ice Ghost Dragon Dark }

type SpeciesConnection { edges: [SpeciesEdge!]!  pageInfo: PageInfo!  totalCount: Int! }
type SpeciesEdge { cursor: String  node: Species }
type SpeciesMoveConnection { edges: [SpeciesMoveEdge!]!  pageInfo: PageInfo!  totalCount: Int! }
type SpeciesMoveEdge { cursor: String  node: SpeciesMove }
type PageInfo { endCursor: String  hasNextPage: Boolean!  hasPreviousPage: Boolean!  startCursor: String }

type Mutation { toggleFavorite(id: Int!): ToggleFavoriteOutput }
type ToggleFavoriteOutput { species: Species }

type Subscription { speciesFavoriteToggled: SpeciesFavoriteToggledOutput! }
type SpeciesFavoriteToggledOutput { species: Species! }
```

Notable resolver behavior:

- `Query.species` sleeps for `delay` milliseconds when `delay` is truthy, then returns
  `dataset.species[id - 1]`. It throws `new GraphQLError("No Pokémon found with id <id>")` when the entry
  is missing, which is how the error view is exercised.
- `Species.pokedexNumber` is the id; `name` and the type names are capitalised on read.
- `Species.favorite` is computed from the request context's favorite id set.
- `Mutation.toggleFavorite` toggles the id in that set and returns the species.
- `Species.moves` wraps the species' move records in `connectionFromArray`.
- Cursors are base64 strings of the form `offset:<zero-based index>`. `hasPreviousPage` is `start > 0`
  and `hasNextPage` is `end < length`.

The dataset generator is deterministic: a fixed seed, `mulberry32`, no clock and no randomness. Run it
with:

```sh
pnpm --filter ./apps/pokedex generate
```

That runs `node --experimental-strip-types data/generate.ts` and rewrites `data/dataset.json`. A test
fails when the committed file drifts from a fresh generation.

The fixture has no configurable error injection. The only error paths are the out-of-range species id, a
400 for a malformed request, and a 500 for an unexpected exception.

## The route

One route, `/[[id]]`, with an optional id that defaults to 1. There is no list route; the `pokemon`
connection exists in the schema and no document uses it.

The route carries the `Info` query's data loader in `meta.loaders` and the app installs
`DataLoaderPlugin` before the router, so navigation issues the request and the page renders from a warm
cache. See [router.md](router.md) for the adapter and [ssr.md](ssr.md) for the prefetch pattern.

## The operations

### `Info`

The main query. It selects the species, its sprite fragment, its evolution chain, and one page of moves.

```graphql
query Info($id: Int! = 1) @loading {
  species(id: $id, delay: 500) {
    id
    pokedexNumber
    name
    flavor_text
    favorite
    ...SpriteInfo
    evolution_chain {
      id
      ...SpeciesPreview
    }
    moves(first: 1) @paginate(mode: SinglePage) {
      edges @loading(count: 1) {
        node {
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

- `$id: Int! = 1` has a default, so the artifact's `$input` makes `id` optional at the call site
  (`readonly id?: number`). `marshalInputs` applies the default.
- `@loading` on the operation makes the artifact loading-aware. `evolution_chain` and the move edges get
  placeholders while the request is in flight, so the shimmers have something to render.
- `delay: 500` keeps the loading state visible; without it the local API answers inside one frame.
- `@paginate(mode: SinglePage)` on `moves(first: 1)` gives the handle `pageInfo`, `hasNextPage`,
  `hasPreviousPage`, `loadNextPage()` and `loadPreviousPage()`. The compiler injects `id`, `__typename`
  and `cursor` into the connection as needed.

A component:

```vue
<script setup lang="ts">
import { useQuery } from '@houdini-vue/vue';
import { Info } from '$houdini-vue';
import Sprite from './Sprite.vue';
import SpeciesPreview from './SpeciesPreview.vue';

const props = defineProps<{ id: number }>();

const { data, errors, fetching } = useQuery(Info, () => ({ id: props.id }));
</script>

<template>
  <p v-if="fetching && !data">Loading</p>
  <p v-else-if="errors">{{ errors[0]?.message }}</p>
  <template v-else-if="data">
    <h1>{{ data.species?.name }}</h1>
    <Sprite v-if="data.species" :species="data.species" />
    <SpeciesPreview
      v-for="form in data.species?.evolution_chain ?? []"
      :key="form.id"
      :species="form"
    />
  </template>
</template>
```

`useQuery` watches the variables getter and re-points the handle at a second store when `id` changes,
keeping the previous data on screen until the new one settles (`keepPreviousData`, on by default). That
is what makes previous and next navigation smooth.

### `Favorites`

The favorites bar lives in a layout query, so it outlives navigation between species.

```graphql
query Favorites @loading {
  favorites @list(name: "FavoriteSpecies") {
    id
    ...FavoritePreview
  }
}
```

`@list(name: "FavoriteSpecies")` registers an ordered list. The first response seeds its membership;
after that only list operations change it.

### `ToggleFavorite`

```graphql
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

The payload selects `id` and `favorite`, which is what writes the toggled flag back into the species
record, and spreads the generated `FavoriteSpecies_toggle` fragment, which is what inserts or removes the
species from the favorites list. Because the list fragment is applied through the cache, the layout
query updates without a refetch.

The component uses the optimistic payload so the star flips immediately:

```vue
<script setup lang="ts">
import { useMutation } from '@houdini-vue/vue';
import { ToggleFavorite } from '$houdini-vue';

const props = defineProps<{ id: number; favorite: boolean }>();

const { mutate, pending, errors } = useMutation(ToggleFavorite);

async function toggle(): Promise<void> {
  await mutate({
    variables: { id: props.id },
    optimistic: { toggleFavorite: { species: { id: props.id, favorite: !props.favorite } } },
  });
}
</script>

<template>
  <button type="button" :disabled="pending" @click="toggle">
    {{ favorite ? 'Unfavorite' : 'Favorite' }}
  </button>
</template>
```

`optimistic` is written as a layer before the request. On success the layer is resolved and the data is
committed as `source: 'network'`. On failure the layer is rolled back, the affected data is marked
`stale`, and `mutate` rejects with the first error.

## The fragment graph

| Fragment | On type | Declared in | Consumed by |
| --- | --- | --- | --- |
| `SpriteInfo` | `Species` | `Sprite.vue` | `Info` directly, and `SpeciesPreview` |
| `SpeciesPreview` | `Species` | `SpeciesPreview.vue` | `Info` under `species.evolution_chain` |
| `MoveDisplay` | `SpeciesMove` | `MoveDisplay.vue` | `Info` under `species.moves.edges.node` |
| `FavoritePreview` | `Species` | `FavoritePreview.vue` | `favorites @list(name: "FavoriteSpecies")` |
| `FavoriteSpecies_toggle` | `Species` | generated from `@list` | `ToggleFavorite` under `toggleFavorite.species` |

The four hand-written fragments are colocated with their components:

```graphql
fragment SpriteInfo on Species {
  name
  sprites {
    front
  }
}
```

```graphql
fragment SpeciesPreview on Species {
  name
  id
  pokedexNumber
  ...SpriteInfo
}
```

```graphql
fragment MoveDisplay on SpeciesMove {
  learned_at
  method
  move {
    name
    accuracy
    power
    pp
    type
  }
}
```

```graphql
fragment FavoritePreview on Species {
  id
  pokedexNumber
  name
  sprites {
    front
  }
}
```

`SpeciesPreview` spreads `SpriteInfo`, so its generated `$key` includes both names and its masked read
carries a ` $fragments` entry for `SpriteInfo`. That lets the preview pass its own `data` straight to the
sprite component without the parent reading the sprite fields. See [fragments.md](fragments.md).

Each leaf component follows the `$key` contract:

```vue
<script setup lang="ts">
import { useFragment } from '@houdini-vue/vue';
import { SpriteInfo } from '$houdini-vue';
import type { SpriteInfo$key } from '$houdini-vue';

const props = defineProps<{ species: SpriteInfo$key }>();

const { data, pending } = useFragment(() => props.species, SpriteInfo);
</script>

<template>
  <span v-if="pending">Loading</span>
  <img v-else-if="data" :src="data.sprites.front" :alt="data.name" />
</template>
```

## Pagination

The move browser shows one move per page with previous and next arrows.

- `moves(first: 1) @paginate(mode: SinglePage)` keeps one cached page per cursor window.
- `pageInfo.hasNextPage` and `pageInfo.hasPreviousPage` come from the connection at
  `artifact.refetch.path` and gate the arrows.
- `loadNextPage()` and `loadPreviousPage()` fetch and adopt a page. In `SinglePage` mode a cached page is
  adopted without a request, so going back and forward re-uses what is already stored.
- A page request runs on a second store with subscriptions disabled, so it does not flip the main
  handle's `fetching`. Use `loadingNextPage` and `loadingPreviousPage` for the arrows' pending state.

```vue
<script setup lang="ts">
import { useQuery } from '@houdini-vue/vue';
import { Info } from '$houdini-vue';

const props = defineProps<{ id: number }>();

const { hasNextPage, hasPreviousPage, loadingNextPage, loadingPreviousPage, loadNextPage,
        loadPreviousPage } = useQuery(Info, () => ({ id: props.id }));
</script>

<template>
  <button type="button" :disabled="!hasPreviousPage || loadingPreviousPage" @click="loadPreviousPage">
    Previous
  </button>
  <button type="button" :disabled="!hasNextPage || loadingNextPage" @click="loadNextPage">
    Next
  </button>
</template>
```

The React example's `types: { SpeciesMove: { keys: ['name'] } }` config entry is a no-op here:
`SpeciesMove` has no `name` field. Correct move paging rests on the page cache, not on that entry. See
[limitations.md](limitations.md).

## The error view

`Info` has three states:

| State | Condition | UI |
| --- | --- | --- |
| Data | `data.species !== null` and `errors === null` | The species panel and shimmers. |
| Partial | `data.species !== null` and `errors !== null` | The panel plus an inline warning row. |
| Error | `data.species === null` and `errors !== null` | The error panel, with a retry that calls `refetch()`. |

The fixture answers an out-of-range id, for example `/152`, with
`{ "data": null, "errors": [{ "message": "No Pokémon found with id 152" }] }`, because the resolver
throws a `GraphQLError`. The `data: null, errors: null` combination is unreachable for this query.

A minimal error panel:

```vue
<script setup lang="ts">
import type { GraphQLResponseError } from '@houdini-vue/runtime';

const props = defineProps<{
  errors: readonly GraphQLResponseError[] | null;
  retry?: () => void;
}>();
</script>

<template>
  <section v-if="errors">
    <p>Something went wrong.</p>
    <ul>
      <li v-for="(error, index) in errors" :key="index">{{ error.message }}</li>
    </ul>
    <button v-if="retry" type="button" @click="retry">Retry</button>
  </section>
</template>
```

A transport failure never reaches `errors` as a GraphQL message from the server; it is a
`HoudiniRuntimeError` subclass in the same list. See [errors.md](errors.md).

## The intended config

The source example's Houdini config maps to this:

```ts
import { defineConfig } from '@houdini-vue/core';

export default defineConfig({
  url: '/graphql',
  schemaPath: './server/schema.graphql',
  include: ['src/**/*.{vue,ts,graphql,gql}'],
  exclude: ['server/schema.graphql'],
  types: { SpeciesMove: { keys: ['name'] } },
});
```

Two caveats. The fixture schema is a local file, so `schemaPath` is enough and `url` is unused for
codegen; the app still needs `createFetchTransport({ url: '/graphql' })` at runtime. And the `types`
entry is the no-op described above; it is kept only for fidelity with the original example.

The app also needs `@houdini-vue/vite` in `vite.config.ts` (`plugins: [houdiniVue(), vue(), pokedexApi()]`)
or a `houdini-vue generate` step, plus `@houdini-vue/vue` and `@houdini-vue/runtime` as dependencies.

## Running the pieces that exist

```sh
# Fixture API plus the placeholder shell
pnpm --filter ./apps/pokedex dev
# Rewrite data/dataset.json from the deterministic generator
pnpm --filter ./apps/pokedex generate
# Fixture server tests
pnpm --filter ./apps/pokedex test
```

Once the documents and config exist, add `moon run pokedex:typecheck` after codegen, as
[getting-started.md](getting-started.md) describes.

## Related pages

- [getting-started.md](getting-started.md) for install, config and codegen.
- [fragments.md](fragments.md) for the `$key` contract and masking.
- [cache.md](cache.md) for lists, pagination and optimistic layers.
- [errors.md](errors.md) for the error-view states.
- [limitations.md](limitations.md) for what is not built.

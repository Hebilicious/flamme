---
title: "Pokedex tutorial"
---

# Tutorial: build the Pokedex

This is the worked example. It is the app in `apps/pokedex`, which is a Vue port of Houdini's
official Pokedex: one route, four documents, four fragments, a paginated move browser, a favourite
toggle and an error view. Every snippet below is the shape of the code that runs; the files under
`apps/pokedex/src` are the source of truth.

**The app is local-first, and that is part of the story rather than a step at the end.** Its data
lives in a durable store on the device: a reload paints from it, the app answers with the network
off, a write that cannot be delivered is queued and replayed when the connection returns, and a warm
page load sends no request at all. Two places in the tour are about that, because everything else
already works the same way: `src/client.ts` turns on the container's `local` mode, and `src/main.ts`
awaits `flamme.ready` before the first render. [The favourite
mutation](#the-favourite-mutation-and-its-list-fragment) is where a local write appears, and
[Proving it offline](#proving-it-offline) runs the whole path in a browser against the same code the
app's tests run.

The order is the order you would actually build it: the route, then the documents, then the
fragments that let each component read its own fields, then pagination, then the mutation that
updates a list it does not own, then the error view.

## What you need first

A Vue app with `@flamme/vue`, `@flamme/runtime`, `@flamme/router`, `@flamme/vite` and the fixture
GraphQL API. The setup is [getting started](/getting-started); the app's own client is one file, and
local-first is one option on the container:

```ts:src/client.ts (excerpt)
import { browserAdapter, type LocalAdapter, type LocalFirst, type OnlineSource } from '@flamme/local';
import type { SerializedCache, TransportFn } from '@flamme/runtime';
import { createFlamme, type FlammeApp } from '@flamme/vue';
import { cacheKeys, defaultKeys } from '$flamme';

export const ENDPOINT = '/graphql';
export const LOCAL_SNAPSHOT_KEY = 'pokedex.local.v1';

// Above this block the same file declares `createTransport(endpoint)` and
// `transport = createTransport(ENDPOINT)`: a POST of `{ query, variables, operationName }` that asks
// for `multipart/mixed` when the document declares `@defer`.

export interface AppClientOptions {
  /** Transport override; defaults to the app's POST to `/graphql`. */
  readonly fetch?: TransportFn;
  /** A cache payload to hydrate synchronously before the app mounts. */
  readonly hydrate?: SerializedCache;
  /** Where the durable snapshot lives. Default IndexedDB, then `localStorage`, then memory. */
  readonly adapter?: LocalAdapter;
  /** The adapter key of the snapshot. Default `LOCAL_SNAPSHOT_KEY`. */
  readonly key?: string;
  /** Connectivity source. Default the platform's (`navigator.onLine`). */
  readonly online?: OnlineSource;
}

/** The app's Flamme container, plus the store that makes it durable and offline-capable. */
export interface AppClient extends FlammeApp {
  readonly local: LocalFirst;
}

export function createAppClient(options: AppClientOptions = {}): AppClient {
  // `local` is a mode of the container: it builds the store, puts the store's plugin in the client
  // it is building, and installs the store with `flamme.plugin`. `flamme.ready` is the restore.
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
  const local = flamme.local;
  if (local === null) {
    throw new Error('createFlamme() built no local store although the app asked for one');
  }
  return { ...flamme, local };
}
```

Three details matter later. The client is built inside a function, never at module scope, so tests and
server renders each get their own cache. `keys: cacheKeys` is the compiler's per-type record key map:
without it the cache would compute ids with the default `id` key and quietly key records differently
from the documents. And `local` is a mode of the same call, so there is no second client and no second
install: `flamme.plugin` carries both.

## The route

One route, `/:id?`, and the app does not write it. `src/pages/**` is the route table:

| File | Route | Its query |
| --- | --- | --- |
| `src/pages/+layout.vue` | wraps every page | `Favorites`, as a component read (the bar has no route of its own) |
| `src/pages/[[id]].vue` | `/:id?` | (the page component: it reads the query with `usePageQuery()`) |
| `src/pages/[[id]]/+page.gql` | the page's query | `Info` |

`src/main.ts` is the whole wiring. The client is named once, the snapshot is restored before the
router is built, `createFlammeRouter` reads the generated table and binds every page's loader to that
client, and `DataLoaderPlugin` goes in before the router:

```ts:src/main.ts (excerpt)
import { DataLoaderPlugin } from '@flamme/router';
import { createApp, h } from 'vue';
import { RouterView, createWebHistory } from 'vue-router';

import { createAppClient } from './client.js';
import { createAppRouter } from './routes.js';

async function start(): Promise<void> {
  const flamme = createAppClient();
  // before the router and before the first render: the loaders read the restored cache, and this is
  // what re-derives a queued local write into its optimistic layer
  await flamme.ready;
  const { router, dataLoader } = await createAppRouter({
    client: flamme.client,
    history: createWebHistory(),
  });
  // A bare `RouterView` root: the generated table already nests every page under the root layout
  // record, so mounting `+layout.vue` here as well would render the shell twice.
  const app = createApp({ render: () => h(RouterView) });

  app.use(flamme.plugin); // the client and, with `local`, the durable store
  app.use(DataLoaderPlugin, dataLoader()); // before the router
  app.use(router);
  app.mount('#app');
}
```

`src/routes.ts` is a thin wrapper over the generated factory, so `src/main.ts` and the test helpers
mount the same wiring. It takes `{ client, history?, loaders? }`, re-exports `createFlammeRouter`,
and returns the router together with the route table it built:

```ts:src/routes.ts (excerpt)
import { createFlammeRouter, type FlammeRoute, type FlammeRouter } from '@flamme/router/auto';
import type { Client } from '@flamme/runtime';
import type { RouteLocation, RouteLocationRaw, RouterHistory } from 'vue-router';

import { records } from '$flamme/routes';

/** The one route `src/pages/**` cannot express: the app's legacy species URL. */
export const handwrittenRoutes: readonly FlammeRoute[] = [
  {
    name: 'legacy-species',
    path: '/pokemon/:id',
    parent: '+layout',
    meta: { flamme: 'page' },
    redirect: (to: RouteLocation): RouteLocationRaw => ({
      name: '[[id]]',
      params: { id: String(to.params['id']) },
    }),
  },
];

export interface AppRouterOptions {
  readonly client: Client;
  /** Defaults to `createWebHistory()`; tests pass a memory history. */
  readonly history?: RouterHistory;
  /** `false` runs none of the generated loaders: the test-only pending-paint variant. */
  readonly loaders?: boolean;
}

export async function createAppRouter(
  options: AppRouterOptions,
): Promise<FlammeRouter & { readonly routes: readonly FlammeRoute[] }> {
  const routes = options.loaders === false ? stripLoaders(records) : records;
  const created = await createFlammeRouter({
    client: options.client,
    ...(options.history === undefined ? {} : { history: options.history }),
    routes,
    handwritten: handwrittenRoutes,
  });
  return { ...created, routes };
}
```

`stripLoaders(generated)` moves a record's loaders out of the navigation guard's list, which is how a
test reproduces the pending first paint; the app never calls it.

The app has exactly one hand-written route: `/pokemon/:id`, its URL before the pages tree existed,
redirects onto the generated `[[id]]` page (`createFlammeRouter({ handwritten })`), so `/pokemon/1`
lands on `/1` and the generated record runs the loader. It renders nothing and declares no document
of its own. Everything else is the file tree: no `meta.loaders` to write, no loader factory module
and no variables getter. The generated `records` entry for the page carries
`createPageLoader(client, DocInfo, [{ variable: 'id', param: 'id', coercion: 'int' }])`, which is how
`/:id?` becomes `$id: Int!` without anyone writing the mapping.

The one thing the page still resolves itself is the id it hands to its children, because a component
needs a number and a route param is a string:

```ts:src/species-id.ts
export const DEFAULT_SPECIES_ID = 1;

/** A missing or non-numeric segment falls back to the default; an out-of-range id passes through. */
export function speciesIdOf(value: unknown): number {
  const parsed = typeof value === 'string' ? Number(value) : Number.NaN;
  return Number.isInteger(parsed) ? parsed : DEFAULT_SPECIES_ID;
}
```

The loader's own coercion does the same job for the request, from the document's variable type rather
than from this function: `$id: Int!` turns the URL's `"152"` into `152`, and a param that cannot be
coerced is dropped so the document's default applies. The narrative, with the request counts, is
[Routing and route loaders](/routing).

## The documents

Four documents, deliberately written in the surfaces the convention gives each one, because the
surface follows ownership. The page query is a route contract, so it is a file the router can find.
The layout query is the same. The mutation is an operation no route owns, so it may be declared
inline in the page component that sends it, which is what this app does. The page's second query sits
in a route group beside it, which is how one route reads two independent documents.

**`Info`, the page query, as `src/pages/[[id]]/+page.gql`:**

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

Each line is doing something:

- `$id: Int! = 1` has a default, so the generated `$input` makes `id` optional at the call site and
  `marshalInputs` applies the default.
- `@loading` on the operation makes the artifact loading-aware: the read produces placeholder frames
  while the request is in flight, which is what the shimmers render.
- `delay: 500` is the fixture's sleep, kept so the loading state is visible; without it the local API
  answers inside one frame.
- `... @defer(label: "evolutionChain")` makes the evolution chain its own delivery target: the first
  payload carries the species without it, and the chain arrives in a patch whose label the page's
  `<Deferred>` boundary reads.
- `@paginate(mode: SinglePage)` gives the handle `pageInfo`, `hasNextPage`, `hasPreviousPage`,
  `loadNextPage()` and `loadPreviousPage()`, and makes the compiler inject the connection's `id`,
  `__typename` and `cursor` fields.
- The move fields are selected directly, `learned_at` and `method` beside the move's own fields,
  because `SpeciesMove` is an embedded type: `...MoveDisplay` is inlined into this read (`FLM1023`
  below) rather than read through a fragment reference.
- The three spreads are the fragments the components declare for themselves.

**`Favorites`, the layout query, as a `.gql` file** so the favourites bar outlives navigation:

```graphql:src/documents/Favorites.gql
query Favorites @loading {
  favorites @list(name: "FavoriteSpecies") {
    id
    ...FavoritePreview
  }
}
```

`@list(name: "FavoriteSpecies")` registers an ordered list under that name. The first response seeds
its membership; after that only list operations change it, which a later section uses.

**`ToggleFavorite`, as a `graphql()` template in the page component**, because it is a one-off and
no route owns it. A query would be `FLM1027` here; a mutation is fine:

```ts:src/pages/[[id]].vue
import { graphql } from '$flamme';

const toggleFavoriteDocument = graphql(`
  mutation ToggleFavorite($id: Int!) {
    toggleFavorite(id: $id) {
      species {
        id
        favorite
        ...FavoriteSpecies_toggle
      }
    }
  }
`);
```

**`SpeciesTypes`, the page's second query, as `src/pages/[[id]]/(types)/+page.gql`**, because one
route can own more than one document. A route group is a directory named in parentheses: it adds no
URL segment, and it declares a nested record of its own, with its own loader, its own component and
its own read:

```graphql:src/pages/[[id]]/(types)/+page.gql
query SpeciesTypes($id: Int! = 1) @loading {
  species(id: $id, delay: 500) {
    id
    types
  }
}
```

```vue:src/pages/[[id]]/(types)/+page.vue
<script setup lang="ts">
import { usePageQuery } from '@flamme/router/auto';
import type { SpeciesTypes$result } from '$flamme';

// No argument: this component is rendered by the group's own record, so it reads the group's own
// document. The page cannot read this one, and this component cannot read the page's.
const { data } = usePageQuery<SpeciesTypes$result>();
</script>
```

The page renders the group where the section goes, through a `<RouterView />` in `SpeciesPanel`'s
`types` slot:

```vue:src/pages/[[id]].vue (excerpt)
<SpeciesPanel :species="species" :loading="loading">
  <template #types><RouterView /></template>
</SpeciesPanel>
```

Both requests are issued during navigation, one per record, and neither comes from the component.
Two primary query documents on the page's own surface would be a `FLM3004` warning; a second query is
a route group instead. The retired spellings fail loudly rather than fetching nothing:
`usePageQuery({ document })` is `FLM4015`, and `+page.<handle>.gql` is `FLM3007` and never becomes a
loader. See [routing.md](/routing#a-second-document-a-route-group).

## The fragments

Five fragments, four of them hand-written next to their components. This table is the whole
fragment graph; the "consumed by" column is what the compiler resolves for you.

| Fragment | On type | Declared in | Spread by |
| --- | --- | --- | --- |
| `SpriteInfo` | `Species` | `Sprite.vue` | `Info`, and `SpeciesPreview` |
| `SpeciesPreview` | `Species` | `SpeciesPreview.vue` | `Info` under `species.evolution_chain` |
| `MoveDisplay` | `SpeciesMove` | `MoveDisplay.vue` | `Info` under `species.moves.edges.node` |
| `FavoritePreview` | `Species` | `FavoritePreview.vue` | `favorites @list(name: "FavoriteSpecies")` |
| `FavoriteSpecies_toggle` | `Species` | generated from `@list` | `ToggleFavorite` |

The leaf component declares its fragment with `graphql()` and reads it with `useFragment`:

```vue:src/components/Sprite.vue
<script setup lang="ts">
import { computed } from 'vue';
import { isPending, useFragment } from '@flamme/vue';
import { graphql } from '$flamme';
import type { SpriteInfo$key } from '$flamme';

const document = graphql(`
  fragment SpriteInfo on Species @loading {
    name
    sprites {
      front
    }
  }
`);

const props = defineProps<{ readonly species: SpriteInfo$key | null }>();
const { data, pending } = useFragment(() => props.species, document);

/** The loaded leaves, or `null` while the read is a placeholder. */
const info = computed(() => {
  const value = data.value;
  if (value === null || pending.value) return null;
  const name = value.name;
  const front = value.sprites.front;
  return isPending(name) || isPending(front) ? null : { name, front };
});
</script>

<template>
  <img v-if="info" :src="info.front" :alt="`${info.name} sprite`" />
</template>
```

`useFragment` returns `$data` whose leaves are `LoadingType | T`, because a fragment read can mix a
loaded field with a pending one. `isPending` narrows a leaf to its loaded branch, and the `computed`
is where that narrowing happens once instead of in the template.

Where the masking bites: `SpeciesPanel.vue` receives the `Info` read and can only reach the fields
`Info` selected. It passes the same masked object down to `Sprite` and to each `SpeciesPreview`:

```vue:src/components/SpeciesPanel.vue (excerpt)
<script setup lang="ts">
import { computed } from 'vue';
import { Deferred, type DeferredSource } from '@flamme/vue';
import { EVOLUTION_SLOTS, type InfoSpecies } from '../species-types.js';
import Sprite from './Sprite.vue';
import SpeciesPreview from './SpeciesPreview.vue';
import SpeciesPreviewPlaceholder from './SpeciesPreviewPlaceholder.vue';

const props = defineProps<{
  readonly species: InfoSpecies | null;
  readonly loading: boolean;
  readonly favoritePending: boolean;
  /** The page's query handle: the boundary reads its `@defer(label: "evolutionChain")` state. */
  readonly result: DeferredSource;
}>();

const emit = defineEmits<{ readonly toggle: [] }>();

// props.species.sprites.front   <-- not selected by Info directly, so not readable here

// The chain padded to EVOLUTION_SLOTS; a missing form renders as a placeholder.
const forms = computed(() =>
  Array.from({ length: EVOLUTION_SLOTS }, (_, index) => props.species?.evolution_chain?.[index] ?? null),
);
</script>

<template>
  <Sprite :species="props.species" class="species-sprite" />
  <!-- The page's `<RouterView />` goes here: the types are a route group, not a prop. -->
  <slot name="types" />
  <Deferred :result="props.result" label="evolutionChain">
    <template #default>
      <template v-for="(form, index) in forms" :key="index">
        <SpeciesPreview v-if="form" :species="form" :number="index + 1" />
        <SpeciesPreviewPlaceholder v-else :number="index + 1" />
      </template>
    </template>
    <template #fallback>
      <SpeciesPreviewPlaceholder v-for="index in EVOLUTION_SLOTS" :key="index" :number="index" />
    </template>
  </Deferred>
</template>
```

`InfoSpecies` is derived from the artifact rather than hand-written, which is how a panel's prop type
stays in step with the document:

```ts:src/species-types.ts
import type { Info$result, LoadedBranchOf } from '$flamme';

/** The loaded form of `Info.species`: no loading frame, no null. */
export type InfoSpecies = NonNullable<LoadedBranchOf<Info$result['species']>>;
```

::: warning The one embedded-type exception
`SpeciesMove` has no key field, so it has no record id and cannot carry a ` $fragments` reference.
The compiler reports that as `FLM1023`: the `...MoveDisplay` spread is inlined into the parent's read
instead. `MoveBrowser` therefore reads the move fields from `Info` directly, through the
`MoveEntry` alias, rather than calling `useFragment`. This is the documented boundary of masking, not
a bug in the app.
:::

## Pagination: the move browser

`moves(first: 1) @paginate(mode: SinglePage)` keeps one cached page per cursor window, so the arrow
buttons move through a single-move window. The page does not track a cursor:

```vue:src/components/MoveBrowser.vue (excerpt)
<script setup lang="ts">
import { computed } from 'vue';
import type { InfoSpecies, MoveEntry } from '../species-types.js';

const props = defineProps<{
  readonly species: InfoSpecies | null;
  readonly loading: boolean;
  readonly id: number;
  readonly hasNextPage: boolean;
  readonly hasPreviousPage: boolean;
  readonly loadingNextPage: boolean;
  readonly loadingPreviousPage: boolean;
}>();

const emit = defineEmits<{ readonly next: []; readonly previous: []; }>();

/** In `SinglePage` mode the connection is replaced, so the first edge is the current page. */
const firstMove = computed<MoveEntry | null>(() => props.species?.moves.edges[0]?.node ?? null);
</script>

<template>
  <button type="button" :disabled="loading || loadingPreviousPage || !hasPreviousPage" @click="emit('previous')">
    previous
  </button>
  <button type="button" :disabled="loading || loadingNextPage || !hasNextPage" @click="emit('next')">
    next
  </button>
</template>
```

The page wires those events to the handle it already has:

```vue:src/pages/[[id]].vue
<MoveBrowser
  :id="props.id"
  :species="species"
  :has-next-page="hasNextPage"
  :has-previous-page="hasPreviousPage"
  :loading-next-page="loadingNextPage"
  :loading-previous-page="loadingPreviousPage"
  @next="loadNextPage()"
  @previous="loadPreviousPage()"
/>
```

Three behaviours are worth knowing. A page request runs on a second document store with
subscriptions disabled, so fetching a page does not flip the main handle's `fetching`; that is why
the arrows read `loadingNextPage` instead. In `SinglePage` mode, moving back to a window that is
already cached adopts it without a request. And a page request materializes the
`@loading(count: 1)` placeholder list, which yields no node, so the previous page's stats are
replaced by a shimmer rather than by a layout jump.

## The favourite mutation and its list fragment

The star is the interesting mutation, because the thing it must update is in a different component
that owns a different document. The layout query registered the list; the mutation spreads the list's
generated fragment:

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

`@list(name: "FavoriteSpecies")` generated `FavoriteSpecies_insert`, `FavoriteSpecies_remove` and
`FavoriteSpecies_toggle`. Spreading `_toggle` in the payload is what inserts or removes the species,
so the bar updates with no refetch and no manual list surgery.

The favourite is a **local** write, so the star survives a reload and replays when the network comes
back. The call is `useMutation()`, the ordinary composable, because the container is in local-first
mode:

```ts:src/pages/[[id]].vue
const { online, pending } = useSyncStatus();
const { mutate, pending: favoritePending, errors: mutationErrors } = useMutation(toggleFavoriteDocument);
const mutationError = shallowRef<string | null>(null);

async function toggleFavorite(): Promise<void> {
  const current = species.value;
  if (current === null) return;
  mutationError.value = null;
  await mutate({
    variables: { id: current.id },
    optimistic: {
      toggleFavorite: { species: { id: current.id, favorite: !current.favorite } },
    },
  });
  mutationError.value = mutationErrors.value?.[0]?.message ?? null;
}
```

`optimistic` is written into a cache layer before anything is sent, so the star flips immediately and
the `...FavoriteSpecies_toggle` spread moves the bar with it. `mutate()` then queues the entry
durably: offline it stays visible and is replayed when the connection returns, and a GraphQL error
parks the entry instead of rejecting the call, so the server's reason arrives in `mutationErrors` and
the page reports it in the same error row. `favoritePending` is the handle's own `pending`: true only
between this click's call and its outcome, which is what disables the star, so a delivery pass for
some other entry never does. `useSyncStatus()` is the queue's own state: `online` and the count of
entries waiting for a delivery pass. See [local-first.md](/local-first) for the queue rules and the
conflict policy, and [cache.md](/cache) for the layer mechanics.

## The loading and error views

`Info` has three states, and the page computes which one it is showing:

```ts:src/pages/[[id]].vue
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

| State | Condition | UI |
| --- | --- | --- |
| Data | `species !== null` and no errors | Species panel and move browser. |
| Partial | `species !== null` and errors | The same, plus an inline warning row. |
| Error | `species === null`, not fetching, errors present | The error panel, whose retry calls `refetch()`. |

The fixture answers an out-of-range id, `/152`, with
`{ "data": null, "errors": [{ "message": "No Pokémon found with id 152" }] }`. The error view is a
component that takes the errors and a retry:

```vue:src/pages/[[id]].vue
<ErrorPanel v-if="failed" :errors="errors ?? []" :retry="refetch" />
<Container v-else>
  <p v-if="mutationError" class="warning">{{ mutationError }}</p>
  <p v-else-if="(errors?.length ?? 0) > 0" class="warning">{{ errors?.[0]?.message }}</p>
  <!-- panels -->
</Container>
```

The error view is reachable because the app tells the router that a failed read is expected:
`createFlammeRouter`'s `dataLoader()` already lists `QueryLoaderError`, so the navigation completes and
the failure lands on the page's `errors` (and on `loaderError`) instead of cancelling the navigation.
A hand-written route table has to say so explicitly:

```ts
app.use(DataLoaderPlugin, { router, errors: [QueryLoaderError] });
```

## Wrapping up: what each piece bought you

- The filesystem convention means the route table and its loaders are generated: navigation issues
  the request before the page mounts, so the first paint has data or an error rather than a spinner,
  and the page names no document, client or variables getter.
- The fragments mean each component declares its own fields; adding one field to `Sprite` is a
  one-file change that widens every operation that spreads it.
- The masking means `SpeciesPanel` cannot read `sprites.front`, which is what keeps the panel from
  growing a dependency on its child's data.
- The list fragment means the favourite toggle updates a bar in a different component with no
  refetch and no shared state.
- The pagination surface means the move browser has no cursor state of its own.
- `@flamme/local` makes the whole app local-first without changing how any of that is written: the
  page still calls `usePageQuery()` and the components still declare their own fragments; only the
  mutation call and one sync banner are new. A warm reload paints with no request, and the favourite
  survives a reload and replays on reconnect. See [Local-first apps](/local-first).

## Running it

The tutorial builds this repository's example app, so the commands below select it by path. In an
app of your own they are the scripts in `package.json` (`vite`, `vite build`, `vitest`,
`flamme check`).

```bash
# Vite dev server with the fixture API mounted at /graphql, plus codegen
pnpm --filter ./apps/pokedex dev

# Regenerate the deterministic dataset (151 species, 38 moves)
pnpm --filter ./apps/pokedex generate

# The app's tests, including the fixture server and the acceptance behaviours
pnpm --filter ./apps/pokedex test

# Compile without writing, the way CI does
pnpm --filter ./apps/pokedex exec flamme check
```

## Proving it offline

The app is local-first, so the browser is where to see it rather than take it on trust. The five
steps below are the whole path: a durable read, an offline write in the queue, a reload that sends
nothing, and a replay. They are the same steps the app's own test runs.

1. Load a species and let it render once (that fills the durable snapshot).
2. DevTools → Network → **Offline**. The banner appears at once: `@flamme/local` follows
   `navigator.onLine` and the browser's `offline` event.
3. Click the star: it flips immediately and the banner counts `1 change waiting to sync`, with no
   request on the wire.
4. Reload: the species, its sprite and the star come back from IndexedDB with **zero** requests. (A
   plain reload with the whole network off needs the app shell served locally; this app has no
   service worker, so cut `/graphql` rather than the document, which DevTools request blocking does.)
5. Go back online: the queued toggle is sent once, the banner disappears, and the server agrees.

`apps/pokedex/test/local-first.test.ts` runs the same five steps against the real client, the real
generated routes and a memory adapter. [Local-first apps](/local-first) is the reference behind them:
the queue rules, the conflict policy and the sync status.

## Related pages

- [fragments.md](/fragments) for the concept behind the component boundaries.
- [routing.md](/routing) for the routing conventions and the loader walkthrough.
- [cache.md](/cache) for lists, pagination and optimistic layers.
- [errors.md](/errors) for the error states and the diagnostic table.

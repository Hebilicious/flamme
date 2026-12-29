---
title: "Pokedex guide"
group: "Guides"
order: 1
slug: "tutorial-pokedex"
---

# Pokedex guide

This guide walks through the Pokédex reference app, a pure Vue 3.6 Vapor app built with Flamme. Every file path and code excerpt below comes from the working app (with runtime and route imports adapted to the default `virtual:flamme/*` virtual modules): compiler configuration, HTTP transport and local-first client setup, file-based routing with background loaders, fragment masking, `@loading` skeletons, `@partial` cache hydration, fragment-owned `@defer`, missing-field recovery with `createFragmentRef` and `useFragment().refetch()`, local and device-only mutations, and real-time telemetry plugins.

Start with [Getting started](/getting-started) if you need the minimal `package.json`, `tsconfig.json`, and `vite.config.ts` scaffold.

## 1. Compiler configuration

`flamme.config.ts` declares entity keys, non-`Node` refetch resolvers, embedded value-object merge rules, and background route loaders:

```ts:flamme.config.ts
import { defineConfig } from '@flamme-graphql/core';
import { flammeRoutesPlugin } from '@flamme-graphql/vite';

export default defineConfig({
  schemaPath: './server/schema.graphql',
  include: ['src/**/*.{gql,graphql,vue}'],
  runtimeDir: '.flamme',
  types: {
    Move: {
      keys: ['slug'],
      resolveQuery: {
        field: 'move',
        arg: 'slug',
        key: 'slug',
        batchField: 'moves',
        batchArg: 'slugs',
      },
    },
    Ability: {
      keys: ['slug'],
      resolveQuery: {
        field: 'ability',
        arg: 'slug',
        key: 'slug',
        batchField: 'abilities',
        batchArg: 'slugs',
      },
    },
    Item: { keys: ['slug'] },
    SpeciesMove: {
      keys: ['learned_at', 'method', 'generation', 'move'],
    },
    SpeciesSprites: { merge: true },
    SpeciesMedia: { merge: true },
    SpeciesClassification: { merge: true },
    SpeciesChampions: { merge: true },
  },
  routing: {
    loaders: 'background',
  },
  plugins: [flammeRoutesPlugin()],
});
```

Four decisions in this file shape the rest of the app:

- **Composite and slug keys (`keys`):** `Move`, `Ability`, and `Item` key by `slug` instead of `id`. `SpeciesMove` keys by all four learnset coordinates (`learned_at`, `method`, `generation`, `move`) so each learnset row normalizes without colliding across generations.
- **Non-`Node` resolution (`resolveQuery`):** `Move` and `Ability` point single-record `refetch()` at `Query.move(slug:)` and `Query.ability(slug:)`, and bulk missing-field recovery at `Query.moves(slugs:)` and `Query.abilities(slugs:)` via `batchField` / `batchArg`, without requiring Relay's `Node` interface.
- **Embedded value-object merging (`merge: true`):** `SpeciesSprites`, `SpeciesMedia`, `SpeciesClassification`, and `SpeciesChampions` have no ID of their own, yet different routes select different subsets of their fields (for example, `SpeciesList` selects `media { has3d }` while `Info` selects `media { artwork artworkShiny }`). Marking them `merge: true` emits them into `cacheMerge` so overlapping writes merge cleanly without dev warnings.
- **Background loaders (`loaders: 'background'`):** Navigation commits immediately so the next page paints its `@loading` frame while the loader fetches in flight.

## 2. Transport, client factory, and local-first setup

`src/client.ts` wraps `createFetchTransport` with an offline fallback and builds a per-app container with `createFlamme`:

```ts:src/client.ts (excerpt)
import { browserAdapter, createLocalFirst, type LocalFirst } from '@flamme-graphql/local';
import {
  GraphQLHttpError,
  HttpError,
  createFetchTransport,
  type TransportFn,
} from '@flamme-graphql/runtime';
import { createFlamme, type FlammeApp } from '@flamme-graphql/vue';
import { cacheKeys, cacheMerge, defaultKeys } from 'virtual:flamme/runtime';
import { RETIRED_MUTATION, withDeviceTeams } from './device-teams.js';
import Teams from './documents/Teams.gql';
import {
  attachTelemetry,
  createTelemetryPlugin,
  createTelemetryStore,
  instrumentTransport,
  recordSyncEvent,
} from './telemetry.js';

async function start({ client, ready }: FlammeApp, local: LocalFirst): Promise<void> {
  await ready;
  for (const { id, artifact } of local.queue)
    if (artifact.name === RETIRED_MUTATION) void local.discard(id);
  await client.query(Teams, { policy: 'NetworkOnly' });
}

export function createTransport(endpoint: string, options: TransportOptions = {}): TransportFn {
  const http = createFetchTransport({ url: endpoint });
  if (options.offlineFallback !== true) {
    return http;
  }
  return async (request, signal) => {
    const isMutation = request.artifact.kind === 'mutation';
    if (!isMutation && typeof navigator !== 'undefined' && !navigator.onLine) {
      return runOfflineFallback(request);
    }
    try {
      return await http(request, signal);
    } catch (error) {
      if (
        !isMutation &&
        !signal?.aborted &&
        !(error instanceof HttpError) &&
        !(error instanceof GraphQLHttpError)
      ) {
        return runOfflineFallback(request);
      }
      throw error;
    }
  };
}

export function createAppClient(options: AppClientOptions = {}): AppClient {
  const telemetry = createTelemetryStore();
  const flamme = createFlamme({
    ...withDeviceTeams(
      instrumentTransport(options.fetch ?? transport, false, telemetry),
      options.teams,
    ),
    plugins: [createTelemetryPlugin(telemetry)],
    keys: cacheKeys,
    mergeTypes: cacheMerge,
    defaultKeys,
    local: createLocalFirst({
      adapter: options.adapter ?? browserAdapter(),
      key: options.key ?? LOCAL_SNAPSHOT_KEY,
      maxAge: DEFAULT_POKEDEX_MAX_AGE,
      queryMaxAge: POKEDEX_QUERY_MAX_AGE,
    }),
  });
  attachTelemetry(flamme.client, telemetry);
  const local = flamme.local;
  if (local === null) {
    throw new Error('createFlamme() built no local store although the app asked for one');
  }
  local.subscribe((event) => recordSyncEvent(event, telemetry));
  const ready = start(flamme, local);
  ready.catch(() => undefined);
  return { ...flamme, local, ready };
}
```

Key pieces in `createAppClient()`:

- `createFetchTransport({ url: endpoint })` handles JSON POST bodies, automatic `Accept: multipart/mixed; deferSpec=20220824, application/json` for `@defer`/`@stream` operations, multipart response parsing, and typed `HttpError` / `GraphQLHttpError` failures.
- `keys: cacheKeys`, `mergeTypes: cacheMerge`, and `defaultKeys` come straight from `virtual:flamme/runtime` (or from `$flamme` if you materialize `.flamme/` via `flamme({ virtual: false })` / `flamme generate` and extend `./.flamme/tsconfig.json`) so runtime normalization matches `flamme.config.ts`.
- `local` persists the base cache layer to IndexedDB (with `localStorage` fallback), expires detail pages after 1 hour (`queryMaxAge`) while keeping catalog indexes for 24 hours (`maxAge`), and queues offline mutations durably.
- `createTelemetryPlugin(telemetry)` attaches a `ClientPlugin` whose `end` hook counts real cache hits per `Client` instance (`WeakMap<Client, TelemetryStore>`), so SSR requests and tests never share module-level counters.

## 3. Bootstrapping pure Vue 3.6 Vapor

`src/main.ts` awaits `flamme.ready` before creating the router, then mounts with `createVaporApp` (no VDOM runtime and no `vaporInteropPlugin`):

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

Awaiting `flamme.ready` before `createAppRouter` ensures restored IndexedDB snapshots and pending optimistic layers are already in the cache before the first route loader runs.

## 4. File-based routes, loaders, and prefetch

`flammeRoutesPlugin()` scans `src/pages/**` and exposes the route records via `virtual:flamme/routes` (or `$flamme/routes` when `.flamme/` is materialized on disk). `src/routes.ts` passes those records to `createFlammeRouter` alongside two handwritten redirects (`/pokemon/:id` and the catch-all fallback):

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
  {
    name: 'unknown',
    path: '/:rest(.*)*',
    parent: '+layout',
    meta: { flamme: 'page' },
    redirect: { name: 'dex' },
  },
];

export async function createAppRouter(options: AppRouterOptions) {
  return createFlammeRouter({
    client: options.client,
    history: options.history,
    routes: records,
    handwritten: handwrittenRoutes,
  });
}
```

The generated record for `src/pages/[[id]]/+page.vue` coerces `params.id` into `$id: Int!`. Hovering a species card calls `prefetchRoute(client, router, speciesPath(id))` so the destination query starts before click and joins the navigation loader with zero duplicate requests.

## 5. Root `@loading` frames with `isLoaded` and `LoadedBranchOf`

`src/pages/dex/+page.gql` declares a root `@loading` query with a counted skeleton list:

```graphql:src/pages/dex/+page.gql
query SpeciesList @loading {
  speciesCount
  types
  speciesList(limit: 1025) @loading(count: 8) {
    id
    name
    types
    generation
    baseStatTotal
    base_stats
    classification {
      genus
      japaneseName
      isStarter
      isLegendary
      isMythical
      isBaby
      isUltraBeast
      isParadox
    }
    media {
      has3d
    }
    ...DexRow
  }
}
```

The compiler brands both root and nested loading frames with `" $loadingFrame": true`. `src/dex-types.ts` and `src/species-types.ts` narrow both at compile time and at runtime with `LoadedBranchOf` and `isLoaded` from `@flamme-graphql/vue`:

```ts:src/dex-types.ts
import { isLoaded, type LoadedBranchOf } from '@flamme-graphql/vue';
import type { SpeciesList$result } from './pages/dex/+page.gql';

export type LoadedSpeciesList = LoadedBranchOf<SpeciesList$result>;
export type DexNode = LoadedSpeciesList['speciesList'][number];

export function loadedSpeciesList(
  value: SpeciesList$result | null | undefined,
): LoadedSpeciesList | null {
  if (value === undefined || value === null || !isLoaded(value)) {
    return null;
  }
  return value;
}
```

On the species detail page (`src/pages/[[id]]/+page.vue`), `usePageQuery(Info)` reads the background loader result and uses the same `isLoaded(value)` guard on `data.value?.species`.

## 6. Colocated fragments and masking

Components declare their own GraphQL requirements either in a sibling `.gql` file inside the component folder or inline with `<fragment lang="graphql">` inside the `.vue` file. Inspect the paired files below to trace how `SpeciesList` spreads `...DexRow`, `DexRow.vue` unmasks its own fields while handing the opaque `row.masked` reference down to `<Sprite />`, and `AbilityHolders.gql` composes the inline `<fragment>` SFC `SpeciesTile.vue`:

::: files Colocated fragments and masking
```graphql:src/pages/dex/+page.gql
query SpeciesList @loading {
  speciesCount
  types
  speciesList(limit: 1025) @loading(count: 8) {
    id
    name
    types
    generation
    baseStatTotal
    base_stats
    classification {
      genus
      japaneseName
      isStarter
      isLegendary
      isMythical
      isBaby
      isUltraBeast
      isParadox
    }
    media {
      has3d
    }
    ...DexRow
  }
}
```

```graphql:src/components/DexRow/DexRow.gql
fragment DexRow on Species @loading {
  id
  pokedexNumber
  name
  types
  favorite
  baseStatTotal
  base_stats
  classification {
    genus
  }
  media {
    has3d
  }
  ...SpriteInfo
}
```

```vue:src/components/DexRow/DexRow.vue (excerpt)
<script setup vapor lang="ts">
import { computed } from 'vue';
import { isPending, useFragment } from '@flamme-graphql/vue';

import DexRow, { type DexRow$key } from './DexRow.gql';
import Sprite from '../Sprite/Sprite.vue';

const props = defineProps<{
  readonly species: DexRow$key;
}>();

const { data, pending } = useFragment(() => props.species, DexRow);

const row = computed(() => {
  const value = data.value;
  if (value === null || pending.value) return null;
  const { id, pokedexNumber, name, types } = value;
  if (isPending(id) || isPending(pokedexNumber) || isPending(name) || isPending(types)) return null;
  return { id, pokedexNumber, name, masked: value };
});
</script>

<template>
  <tr v-if="row" class="dex-row">
    <td>
      <Sprite class="dex-row-sprite" :species="row.masked" eager />
      <span class="dex-row-name">{{ row.name }}</span>
    </td>
  </tr>
</template>
```

```graphql:src/components/Sprite/SpriteInfo.gql
fragment SpriteInfo on Species @loading {
  name
  sprites {
    front
  }
}
```

```graphql:src/components/AbilityHolders.gql
fragment AbilityHolders on Ability {
  slug
  speciesCount
  species {
    id
    name
    ...SpeciesTile
    abilities {
      isHidden
      ability {
        slug
      }
    }
  }
}
```

```vue:src/components/SpeciesTile.vue (excerpt)
<fragment lang="graphql">
fragment SpeciesTile on Species {
  id
  name
  sprites {
    front
  }
}
</fragment>

<script setup vapor lang="ts">
import { useFragment } from '@flamme-graphql/vue';
import type { RouteLocationRaw } from 'vue-router';
import { formatDexNumber } from '../../shared/dex-search.js';
import NavLink from './NavLink.vue';
import SpecimenDial from './SpecimenDial.vue';

const props = defineProps<{
  readonly species: SpeciesTile$key;
  readonly to: RouteLocationRaw;
  readonly alone: boolean;
}>();
const { data: species } = useFragment(() => props.species, SpeciesTile);
</script>

<template>
  <NavLink v-if="species" class="tile" :class="{ alone }" :to="to">
    <SpecimenDial v-if="alone" :id="species.id" />
    <img
      v-else
      class="sprite-icon"
      width="62"
      height="62"
      loading="lazy"
      :src="species.sprites.front"
      alt=""
    />
    <span
      ><small class="tool-meta">{{ formatDexNumber(species.id) }}</small>{{ species.name }}</span
    >
  </NavLink>
</template>
```
:::

Parents pass masked `$key` objects down without seeing child fields (`DexRow.vue` never sees `sprites.front`; `Sprite.vue` unmasks `SpriteInfo$key` with `useFragment` and narrows leaves with `isPending`). When a parent needs reactive masked reads across a list (as `FavoritesContainer.vue` does for favorite drawer search), `useFragments(favorites, FavoriteFragment)` subscribes to every deduplicated entry in one handle with 1:1 index alignment and zero churn on reorder, avoiding imperative `client.readFragment` calls inside `computed`.

## 7. Opt-in partial rendering with `@partial` and `isComplete`

By default, Flamme holds back incomplete cache reads as `null` so components never render half-populated records. The Team Builder (`src/pages/party/+page.vue`) deliberately opts into partial rendering on `PartyBoard` so saved team slots render immediately from device storage while linked species, abilities, items, and moves hydrate from the server:

```vue:src/pages/party/+page.vue (excerpt)
<fragment lang="graphql">
fragment PartyBoard on TeamBox @partial {
  activeTeam {
    id
  }
  teams {
    id
    members {
      id
      ...MemberTraining
      species {
        id
        name
        types
      }
      ability {
        slug
        name
      }
      item {
        slug
        name
        icon
      }
      moves {
        slug
        type
        damageClass
        ...MoveTag
      }
    }
  }
}
</fragment>

<script setup vapor lang="ts">
import { computed } from 'vue';
import { isComplete, useFragment } from '@flamme-graphql/vue';
import { useTeamRecords } from '../../team-records.js';
import { useTeams } from '../../teams.js';

const { box } = useTeams();
const { data } = useFragment(box, PartyBoard);
const incomplete = computed(() => data.value !== null && !isComplete(data.value));
const { errors, fetching, refetch } = useTeamRecords(incomplete);
</script>
```

Every field in `PartyBoard$data` is deeply optional because of `@partial`. Checking `isComplete(data.value)` detects when any linked species, ability, item, or move is still missing from cache and drives `useTeamRecords()` to hydrate them in one request.

## 8. Fragment-owned `@defer` in pure Vapor

In `src/components/MemberMovesStation.vue`, the fragment itself owns `@defer(label: "champions")`. Because the app runs pure Vue 3.6 Vapor without `vaporInteropPlugin`, it reads the deferred status with `useDeferred(championsLoadout, 'champions')`:

```vue:src/components/MemberMovesStation.vue (excerpt)
<fragment lang="graphql">
fragment MemberChampionsLearnset on Species {
  id
  types
  ... @defer(label: "champions") {
    champions {
      status
      moves {
        slug
        name
        type
        damageClass
        power
        accuracy
        pp
        ...MoveTag
      }
    }
  }
}
</fragment>

<script setup vapor lang="ts">
import { computed } from 'vue';
import { useDeferred, useFragment } from '@flamme-graphql/vue';

const props = defineProps<{
  readonly species: MemberChampionsLearnset$key | null | undefined;
}>();

const championsLoadout = useFragment(() => props.species, MemberChampionsLearnset);
const championsBoundary = useDeferred(championsLoadout, 'champions');
const learnsetFailed = computed(
  () => championsBoundary.failed.value || Boolean(championsLoadout.errors.value?.length),
);
const learnsetPending = computed(
  () => !learnsetFailed.value && (!championsLoadout.data.value?.champions || championsBoundary.pending.value),
);
</script>
```

Each mounted occurrence tracks its own deferred status independently, so opening the loadout sheet paints base species data immediately and swaps in the Champions learnset when the multipart patch arrives.

## 9. On-demand fragments with `createFragmentRef` and `useFragment().refetch()`

The Moves (`/moves`) and Abilities (`/abilities`) compendium indexes load lightweight rows without every species that learns a move or holds an ability. When a user expands one row, `AbilityHolders.vue` constructs a typed fragment reference from its slug with `createFragmentRef`, enables `fetchMissing: true`, and wires the retry button straight to `refetch()`:

```vue:src/components/AbilityHolders.vue (excerpt)
<script setup vapor lang="ts">
import { createFragmentRef, useFragment } from '@flamme-graphql/vue';
import AbilityHolders from './AbilityHolders.gql';

const props = defineProps<{ readonly slug: string; readonly count: number }>();
const { data, pending, refetch } = useFragment(
  () => createFragmentRef(AbilityHolders, props.slug),
  AbilityHolders,
  { fetchMissing: true },
);
</script>
```

While scrolling, `useRecordSpecies` pre-warms visible rows in a single batched request per tick using `client.readFragment(artifact, ref)` and `client.fetchMissingFields(artifact, ref)`, both of which accept the `createFragmentRef` key directly.

## 10. Idempotent local-first mutations and device-only mutations

The Pokédex uses two distinct mutation patterns through `useMutation`:

### Queued, idempotent server mutations (`mutateOutcome` and `discard`)

Favorites use two idempotent documents (`SetFavoriteOn.gql` with `...FavoriteSpecies_insert` and `SetFavoriteOff.gql` with `...FavoriteSpecies_remove`) so replaying an offline queue after reload can never invert a user's choice. `src/favorite-write.ts` calls `mutateOutcome()` and `discard()` on `useMutation` so concurrent clicks each get their own `confirmed`, `queued`, `parked`, or `failed` result without overwriting a shared ref:

```ts:src/favorite-write.ts (excerpt)
import { useMutation } from '@flamme-graphql/vue';
import SetFavoriteOff from './SetFavoriteOff.gql';
import SetFavoriteOn from './SetFavoriteOn.gql';

const favoriteOn = useMutation(SetFavoriteOn);
const favoriteOff = useMutation(SetFavoriteOff);

if (request.discard !== null) {
  await favoriteOn.discard(request.discard);
}

const outcome = await (favorite ? favoriteOn : favoriteOff).mutateOutcome({
  variables: { id },
  optimistic: { setFavorite: { species: { id, favorite } } },
});

if (outcome.status === 'parked') {
  rejectFavorite(id, outcome.error.message, outcome.id, made, seq);
}
```

When a write parks, the state machine retains `outcome.id` so the UI can offer a retry and discards that queue entry only when a superseding write or retry replaces it.

### Device-local mutations (`{ local: false }`) and cross-tab subscriptions

Teams live in browser storage behind the `withDeviceTeams` transport adapter (`src/device-teams.ts`). Because edits write directly to device storage without entering the offline network queue, `src/teams.ts` opts each team mutation out of the local-first queue with `{ local: false }` while `useSubscription(TeamBoxChanged)` syncs changes from other tabs into the normalized cache:

```ts:src/teams.ts (excerpt)
import { useMutation, useQuery, useSubscription } from '@flamme-graphql/vue';
import ArrangeTeam from './documents/ArrangeTeam.gql';
import TeamBoxChanged from './documents/TeamBoxChanged.gql';
import Teams from './documents/Teams.gql';

const { data } = useQuery(Teams);
useSubscription(TeamBoxChanged);
const arrangeTeam = useMutation(ArrangeTeam, { local: false });
```

## 11. Run and verify

Start Vite directly and verify types and GraphQL documents in CI:

```bash
pnpm exec vite
pnpm exec tsc --runExternalCode --noEmit
pnpm exec flamme check
```

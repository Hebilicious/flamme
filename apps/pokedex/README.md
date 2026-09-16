# Pokédex — the Houdini example, ported to Vue, through Gen 9

The acceptance app for `@flamme`: Houdini's Pokédex example
(`HoudiniGraphql/intro`, branches `svelte-final` / `react-final`) rebuilt with this
library, and then taken where the 2015 pokedex.org article pointed: the **whole National Dex**
(1025 species, Gen 1..9), a **list view with offline search**, **View Transitions**, a
**purpose-built mobile layout**, and a **service worker** so the installed app cold-starts with the
network gone.

Two routes: `/dex` (the list: search, type and generation filters, windowed rows) and `/[[id]]` (the
species page, the optional id defaulting to `1`). The original three operations (`Info`, `Favorites`,
`ToggleFavorite`) are still there, the fragment graph is still
(`SpriteInfo`, `SpeciesPreview` → `SpriteInfo`, `MoveDisplay`, `FavoritePreview`,
`FavoriteSpecies_toggle`, `DexRow`), and the bundled fixture GraphQL API under `server/` serves the
real data.

| What | Where |
|---|---|
| 1025 species of real data, generated from PokeAPI | `data/generate.ts`, `data/pokeapi.ts` |
| The sprite set, local and offline (1.93 MB, 2051 files) | `public/sprites/**` + `manifest.json` |
| The list view, its window and its filters | `src/pages/dex/`, `src/components/DexList.vue`, `src/components/DexRow.vue`, `shared/dex-search.ts` |
| View Transitions | `src/view-transition.ts`, `src/favorite-transition.ts`, `src/styles.css` |
| The mobile shell | `src/pages/+layout.vue`, `src/components/MobileTabBar.vue`, `src/use-swipe.ts` |
| Installable + cold-start offline | `public/manifest.webmanifest`, `public/sw.js`, `src/pwa.ts` |

## Run it

```bash
pnpm install                       # workspace root
moon run pokedex:codegen           # writes apps/pokedex/.flamme (gitignored)
moon run pokedex:dev               # or: cd apps/pokedex && pnpm dev
```

`vite.config.ts` mounts the fixture API from `server/handler.ts` at `/graphql` for
both `vite dev` and `vite preview`, so there is no external service to start.

Useful tasks (all runnable from the repository root):

| Task | What it does |
|---|---|
| `moon run pokedex:codegen` | `flamme generate`; writes `.flamme/**` |
| `moon run pokedex:typecheck` | `vue-tsc -p tsconfig.json` + the fixture's `tsc -p server/tsconfig.json` (depends on `codegen`) |
| `moon run pokedex:test` | the app suite (jsdom) and the fixture suite (node) with coverage |
| `moon run pokedex:build` | `vite build` → `dist/` (depends on `codegen` and `typecheck`) |
| `moon run pokedex:build-vize` | `vite build --config vite.config.vize.ts` → `dist-vize/` |
| `moon run pokedex:lint` | `oxlint --type-aware --deny-warnings` |

`pnpm dev:vize` and `pnpm build:vize` are the two Vize equivalents.

### The dataset

`data/dataset.json` (964 KB) is derived from `data/pokeapi.json` (896 KB), the committed extraction of
the PokeAPI responses: names, dex numbers, types, base stats, height, weight, generation, one English
flavour line, evolution families and move sets, per species. `data/generate.ts` also writes the sprite
set:

| Asset | Size |
|---|---|
| `public/sprites/**` (1025 front + 1025 back + placeholder + manifest) | 1.93 MB (2051 files, about 990 B each) |
| `public/icons/icon-192.png`, `icon-512.png` | 9.3 KB |
| `data/dataset.json` + `data/pokeapi.json` (committed) | 1.86 MB |
| `data/.cache/**` (gitignored, the raw responses) | 194 MB on disk, never committed |

The set is **local**: the app renders every sprite with the network off, and the largest generated
directory is the sprite set (about 2 MB of content, 8.3 MB of disk blocks). It should be committed,
not gitignored: it is an app asset, not build output (`public/**` is a build input in `moon.yml`).

Regenerating, and the provenance and licensing of the data: [data/NOTICE.md](data/NOTICE.md).

```bash
pnpm --filter ./apps/pokedex generate          # derive data/dataset.json (offline)
pnpm --filter ./apps/pokedex generate:fetch    # refresh the extraction and the sprites (network)
pnpm --filter ./apps/pokedex generate:report   # the footprints above
```

### The list view, and what it costs on the wire

`/dex` is one route, one document (`src/pages/dex/+page.gql`) and **one request**: `speciesCount`,
the type list and all 1025 rows (105 KB of JSON). Everything after that is local:

| Action | Requests |
|---|---|
| open `/dex` (cold) | 1 (plus the layout's `Favorites`, which every route renders) |
| type in the search box | **0** - the cached rows are filtered with `shared/dex-search.ts` |
| tap a type or generation chip | **0** |
| open a species from a row | 1 (its `Info` + `SpeciesTypes` composed document), or **0** when the hover/press prefetch warmed it first |
| arrow through species | **0** per step: the screen warms two species each way, so the walk is a run of cache reads |
| reload with the network off | **0** - the document comes from the durable store |

The same rules run server-side (`Query.speciesList(search:, type:, generation:, limit:, offset:)`,
`speciesListCount`, `types`), so a client that would rather page a filtered dex gets the same rows;
the app filters locally because that is what makes search work with the network off.

### View Transitions

`src/view-transition.ts` owns `document.startViewTransition`, the direction attribute the stylesheet
reads, the fallback for a browser without the API, and the `prefers-reduced-motion` skip. Three
animations exist, and each one carries a state change:

- **`sprite-<id>`**: the list row's sprite and the species screen's sprite, so the browser morphs one
  into the other. It is the app's one shared element, and the transition the app is built around;
- **`root`**: a short cross-fade with **no transform**, because the chrome is the same chrome and must
  not move;
- **`favorite-toggle`**: the star whose write is animating, registered only for the toggling species
  (two elements under one name would abort the transition). It is content, not chrome.

Nothing else animates. A filter or a search change starts **no** transition at all: the rows are what
changed, so the rows replay a short staggered fade-in (`components/DexList.vue`) while the toolbar
stays put. The old version slid the whole page — header included — in the direction of the dex, which
said nothing about what had changed.

### A transition never waits for a fetch

`router.push` resolves when the route's loader has answered, so a transition wrapped around a *cold*
navigation holds the browser's snapshot of the old screen for the whole request and the click or the
key press feels stuck. `src/species-cache.ts` answers "can the cache pay for this move?" from the same
two documents the route's loader reads, and `NavLink`/`useDexNavigation` skip the transition when the
answer is no: the state change happens, the animation is the bonus. The device's status strip says
`loading…` while that request is in the air.

Browser back/forward is wrapped too (`installHistoryTransitions`): the router starts that navigation
from its own `popstate` listener, so the transition starts synchronously in the same event and its
callback waits for the route to settle, with a bounded wait so a `popstate` that navigates nowhere
cannot leave a transition pending forever.

### The shell's geometry does not move

Every strip of the device has a **reserved** height, and nothing in the chrome is conditionally
mounted. The status line, the favourites drawer and the tab bar are always rendered, so a
connectivity change, a queued write or a navigation changes a word, never the layout. A page reports
what it has to say to the device's status strip (`src/device-message.ts`) instead of inserting a
paragraph into its own flow: that paragraph moved both panels 67px every time a write was parked, and
the document never scrolls (the LCD does), so a navigation cannot add or remove a scrollbar either.

### Looking like a Pokédex

The target is the Houdini Pokédex example (`HoudiniGraphql/example-react-pokedex`, the one the docs
link to): a red clamshell, a blue lens and three lights on the lid, black-outlined panels, green LCD
readouts with the games' dot leaders, pixelated sprites on a framed panel, black navigation slabs, and
VT323 for every readout (shipped from `public/fonts/`, precached by the worker, because the app has to
render offline). The three lights are wired to the app's own state: red offline, yellow while writes
wait, green when everything is settled. `pokedex.org` is the second reference, and what this app takes
from it is the *behaviour* of its list: it never animates a filter, a search or a scroll.

### The mobile layout

The breakpoint strategy is **media queries**, because everything that switches is a viewport property:
the device *is* the viewport on a phone, and the tab bar owns the safe-area inset. One DOM, so a resize
cannot leave the app half-switched, and the desktop layout is untouched above 48rem.

- the bottom of the device (`Dex`, `Search`, `Random`) with 52px targets and `padding-bottom: env(safe-area-inset-bottom)`;
- a compact lid (52px);
- rows built for one hand: sprite left, name and number stacked, type badges, the star on the right edge;
- the list's scroll container is bounded by the shell's flex column, which is what keeps its windowed
  rendering honest (a browser check caught the unbounded version rendering all 1025 rows);
- swipe left/right on the species page walks the dex (`src/use-swipe.ts`), with the arrow keys as the
  keyboard equivalent and the existing prev/next links for a pointer;
- the search box is 16px, so iOS Safari does not zoom the page when it is focused.

### Progressive and installable

`public/manifest.webmanifest` (standalone, `start_url: /dex`, the two icons) plus `public/sw.js`:
network-first for navigations with the shell as the fallback, cache-first for sprites and icons,
stale-while-revalidate for the hashed assets, and **never** for `/graphql` (the local-first store owns
the data). The worker is registered in production builds only (`src/pwa.ts`), because in development it
would sit between Vite and the module graph.

### No web worker, on the numbers

A worker was considered for the dataset load and the search index. Measured in the browser
(`playwright-cli`, Chromium, on the built app):

| Work | Cost on the main thread |
|---|---|
| `JSON.parse` of the durable snapshot (227 KB, 1025 species) | 1.1 ms |
| building a normalized search index over those 1025 entries | 0.7 ms |
| one keystroke's filter pass over the index | 0.05 ms |
| `JSON.parse` of the list document's response (105 KB) | 0.3 ms |
| navigation start to the first painted row (cold) | 212 ms |

Under 2 ms once per cold start, with 0.05 ms per keystroke. A worker's `postMessage` round trip and
structured clone cost more than the work they would move, so there is none: a worker here would be for
show.

### Simulating offline in the browser

The app is local-first, so it keeps working with the network gone. To watch that:

1. `moon run pokedex:dev`, open the printed URL and let a species render once (that is what fills the
   durable snapshot).
2. Open DevTools → Network → **Offline** (or **Network conditions → Offline**), or stop the fixture by
   running the app against a dead endpoint. `navigator.onLine` is what the store follows, and DevTools'
   offline switch fires the real `offline` event, so the banner appears without a reload.
3. Click the star: it fills immediately, the banner says `1 change waiting to sync`, and the request
   stays queued. Reload the page with the network still off: the same species paints from the device,
   the star is still filled, and no request is made at all.
4. Go back online: the queued toggle replays once, the banner disappears, and the server's state
   agrees. DevTools → Application → IndexedDB → `flamme.local` holds the snapshot; the queue is the
   `queue` half of the record under `pokedex.local.v1`.

The same walk, scripted, against the **built** app (this is the check that was run; `dist/` is
required because the service worker is registered in production builds only):

```bash
npx vite build                                    # or: moon run pokedex:build
npx vite preview --port 5312 --strictPort &
playwright-cli -s=off open http://127.0.0.1:5312/dex   # one online visit fills the store and the worker caches
playwright-cli -s=off reload                            # the worker now controls the page
playwright-cli -s=off network-state-set offline
playwright-cli -s=off reload                            # cold start: shell from the worker, data from IndexedDB
```

Observed, with the network off: `nav.controller === true`, `1025 of 1025` rows, `#0001 Bulbasaur`
in the DOM, the search box filtering to `1 of 1025` for `charizard`, **zero** `/graphql` requests and
zero console errors. A star toggled in that state fills immediately (`1 change waiting to sync`), and
going back online delivers exactly one `ToggleFavorite`: the server then answers
`{ species(id: 25) { favorite } }` with `true` and `favorites` with `[25]`, so the write was applied
once, not twice.

## Local-first (the point of this example)

Local-first is a **mode of the app's one container**, so no component and almost no wiring is
specific to it:

```ts
// src/client.ts — the factory builds the client, so the store's plugin is in its plugin list
const flamme = createFlamme({
  fetch, keys: cacheKeys, defaultKeys,
  local: { adapter: browserAdapter(), key: LOCAL_SNAPSHOT_KEY },
})

// src/main.ts — before the router and before the first render
await flamme.ready
app.use(flamme.plugin)   // installs the client *and* the local store
```

`browserAdapter()` is IndexedDB, then `localStorage`, then memory; the snapshot lives under
`pokedex.local.v1` (`LOCAL_SNAPSHOT_KEY` in `src/client.ts`). The snapshot holds the **confirmed**
cache plus the **pending** queue; the optimistic layers are re-derived from the queue on restore, so
a reload can neither lose a queued write nor apply one twice.

**The page did not change shape.** `src/pages/[[id]].vue` still reads its query with `usePageQuery()`
(no argument, no document, no variables), its fragments through the components that declare them, and
its mutation with the ordinary `useMutation`. It imports nothing from `@flamme/local`. Going
local-first cost exactly one thing there:

| Was | Is |
|---|---|
| `const { mutate, pending } = useMutation(toggleFavoriteDocument)` | the same call; `useSyncStatus()` adds `online` and the queue's `pending`, and the star's disabled state is the handle's own `pending` |
| no sync UI | one banner: `data-testid="sync-status"`, offline or `N change(s) waiting to sync` |

Everything else is unchanged: the favourites bar re-renders from the cache the moment the star moves
(the mutation's `...FavoriteSpecies_toggle` operation lands in the same layer), online or offline, and
the loader still issues exactly one request per document on a cold cache.

Queue rules, conflict policy and the API surface:
[apps/docs/content/local-first.md](../../apps/docs/content/local-first.md).
`test/local-first.test.ts` is the acceptance suite: a warm cache paints with **zero** requests, an
offline favourite is visible, queued and still there after a reload, reconnecting replays exactly one
mutation, and the banner reflects each state. It runs the real client, the real generated routes and a
`memoryAdapter()`, so a "reload" is a second app on the same adapter. The list and the search are
covered the same way: `/dex` paints from the device with the network off, typing in the search box
costs no request, a generation chip costs none either, and a star toggled **from a row** queues,
survives a reload and replays once (`ToggleFavoriteFromList`).

## The tests

| File | What it covers |
|---|---|
| `test/dex-list.test.ts` | the list view: one request for the whole dex, the window (not 1025 rows), search by name and number, the type and generation filters, the keyboard navigation, the row star, the error view |
| `test/dex-search.test.ts` | the shared filter rules both the app and the API run |
| `test/virtual-window.test.ts` | the windowing arithmetic: the viewport plus overscan, scrolling, clamping, a shrinking list |
| `test/transitions.test.ts` | the app's animations: the navigation runs inside `startViewTransition`, the sprite names match across the two pages, the star registers its own name, the fallback and the reduced-motion path |
| `test/view-transition.test.ts` | the wrapper itself, including the bounded history-transition wait |
| `test/mobile.test.ts` | the bottom bar, the swipe gesture, the arrow keys, the breakpoint and touch-target contract |
| `test/pwa.test.ts` | the manifest, the service worker's strategies, the document head, the registration paths |
| `server/test/sprites.test.ts` | the sprite set on disk matches the dataset and stays under budget |
| `server/test/dataset.test.ts` | the committed dataset is exactly what the committed extraction derives, all 1025 species, real values |

## The three document surfaces

| Surface | Where |
|---|---|
| `.gql` file not colocated with a page | `src/documents/Favorites.gql` → `src/components/FavoritesContainer.vue` |
| `graphql()` tagged template | `Sprite.vue`, `SpeciesPreview.vue`, `FavoritePreview.vue`, `MoveDisplay.vue`, and the `ToggleFavorite` mutation in `src/pages/[[id]].vue` |
| page document (`+page.gql`) | the `Info` query in `src/pages/[[id]]/+page.gql`, which the generator turns into the route's loader |

`Info` writes `moves(first: 1) @paginate(mode: SinglePage)` and lets the compiler bind the cursor
arguments: the wire document declares `$first: Int = 1, $after: String, $last: Int, $before: String`
itself, so the app writes no `$after`/`$last`/`$before` variables and still pages against the real
fixture endpoint.

## Route loader and the page's query handle (REQ-4.1)

`src/pages/**` is the route table. `src/pages/[[id]]/+page.gql` declares the `Info` query next to the
page that renders it, and `src/pages/+layout.vue` is the shared layout; the generator
(`flamme()` in `vite.config.ts`, `flamme generate` for the CLI) writes `$flamme/routes` from them, and
`createFlammeRouter` in `src/routes.ts` binds every page's loader to the app's client. There is no
hand-written loader list and no `meta.loaders` in the app.

One route is hand-written, because a redirect is not something a page file can express:
`src/routes.ts` passes `handwritten: [legacySpecies]` to `createFlammeRouter`, and `legacySpecies`
(`/pokemon/:id`, nested under the generated `+layout` record) redirects onto the generated `[[id]]`
page, which loads the species. That is the whole record: no component, no document, no loader. The
composition rules (a matching `name` replaces a record, a `parent` nests under one, `path: ''` is a
pathless child, a path collision is `FLM4017`) are on
[apps/docs/content/router.md](../docs/content/router.md#hand-written-routes-beside-the-generated-table),
and `test/handwritten-route.test.ts` drives the redirect through the app's own router and asserts the
composed table.

`src/pages/[[id]].vue` renders that read through `usePageQuery()` with **no argument**: it reads the
loader of the page currently rendering from vue-router's own records, so the component names no
document, no client and no variables. The handle is `useQuery`'s (data, errors, fetching, partial,
stale, pageInfo, refetch, the paging pair), so the page renders and pages exactly as before, and the
loader's own failure is merged into `errors` (deduplicated) — a missing species renders the error view
instead of cancelling the navigation, which is why `createFlammeRouter`'s `dataLoader()` passes
`errors: [QueryLoaderError]`.

The request count is the point: one `Info` request per navigation, and every colocated fragment under
the page (`SpeciesPreview → SpriteInfo`, `SpriteInfo`, `FavoritePreview` in the layout) resolves out
of the cache the loader filled, with no request of its own. `test/route-query.test.ts` asserts the
one-request count, the layout fragment alongside the page fragment, the param change without a
remount, the loader error on the handle, the aborted navigation and the cache-only back navigation;
`test/router-loader.test.ts` keeps the navigation-level loader assertions.

Hovering a species link warms that species through `prefetchFragment`
(`useSpeciesPrefetch` in `src/prefetch.ts`): the fragment the target page renders first is in the
cache, and the navigation's loader joins the same request.

## Layout

```
flamme.config.ts     schemaPath server/schema.graphql, include src/**/*.{vue,ts,gql},
                          types.SpeciesMove.keys (the example's verified no-op)
vite.config.ts            flamme() + @vitejs/plugin-vue + the fixture API
vite.config.vize.ts       flamme() + vize() + the fixture API
vite.fixture-api.ts       the /graphql middleware both configs mount
vitest.config.ts          the app suite (jsdom) + the fixture suite (node)
src/client.ts             createTransport('/graphql'), createFlamme({ local }), createAppClient()
src/main.ts               await flamme.ready before the router, app.use(flamme.plugin)
src/routes.ts             createFlammeRouter over the generated records
src/pages/+layout.vue     the shell (header, Favorites bar, mobile bottom bar)
src/pages/dex/index.vue   the list view: usePageQuery() + useMutation + useSyncStatus
src/pages/dex/+page.gql   the list's SpeciesList document, and therefore its route loader
src/pages/[[id]].vue      the species page: usePageQuery() + useMutation + useSyncStatus,
                          the swipe gesture and the arrow keys
src/pages/[[id]]/+page.gql the page's Info document, and therefore its route loader
src/dex-types.ts          the list row's type, narrowed from the generated artifact
src/dex-navigation.ts     the one place a programmatic navigation goes through a transition
src/view-transition.ts    startViewTransition, direction, fallback, reduced motion, history
src/favorite-transition.ts the star's own transition name
src/use-virtual-window.ts the list's windowing arithmetic
src/use-swipe.ts          the species page's touch gesture
src/pwa.ts                the service worker registration (production only)
src/species-id.ts         the [[id]] → { id } mapping the generator's coercion shares
src/prefetch.ts           the hover/press prefetch that warms a species' two documents
src/species-cache.ts      "can the cache pay for this move?" (the transition decision)
src/sprite-preload.ts     the bounded sprite registry the list warms around the viewport
src/sprite-url.ts         reading `sprites.front` through the fragment that selects it
src/device-message.ts     the page → device status strip channel (no paragraph in a page's flow)
shared/dex-search.ts      the search and filter rules the app and the fixture API share
src/components/           DexList, DexRow, TypeBadge, MobileTabBar, Sprite, SpeciesPreview
                          (+Number/+Placeholder), MoveDisplay, MoveBrowser, SpeciesPanel,
                          FavoritesContainer, FavoritePreview, NavLink, ErrorPanel, Shimmer,
                          Display, Panel, Container, Icon, UpButton, DownButton
data/                     the generator (generate.ts, pokeapi.ts, png.ts), the committed
                          extraction and dataset, NOTICE.md
public/                   manifest.webmanifest, sw.js, icons/**, sprites/** (local, offline)
test/                     component, page, list, transition, mobile, pwa, integration,
                          local-first and performance-contract specs (mock transport, the
                          real fixture handler, a memory adapter)
```

## The Vize build

`vite.config.vize.ts` compiles the same app with `vize()` instead of `@vitejs/plugin-vue`
(`moon run pokedex:build-vize`, `pnpm dev:vize`). Vize's plugin is also `enforce: 'pre'` and resolves
every `.vue` request to its own compiled module `<abs>.vue.ts?vue&vize`, so `flamme()`'s primary
SFC rewrite never sees the file. Its transform instead recognises that id (`vizeCompiledFile`),
rewrites the `graphql()` tags and `.gql` imports that survive in the compiled module, appends the
artifact import each `<gql>` block needs, and throws `FLM2004` if any `graphql()` document is still
uncompiled. The bundle runs: `vite preview --config vite.config.vize.ts` serves `dist-vize/` with the
same fixture API mounted. `FavoritesContainer`'s `Array.isArray` guard is still required: a bare list
loading frame is a `LoadingType`, not an array.

## Known limitations

**A one-step warm is not enough for a document with a deferred branch.** When a warm has settled, a
composed route read is answered from it: warming `Info` + `SpeciesTypes` for a species and then reading
the route's composed document reports `partial: false` (checked at the client level against the real
fixture handler). In the browser a warm that is still in flight leaves the composed read partial, and
this fixture's species document is a `@defer` one: its first payload arrives after the simulated 500ms
and its `evolution_chain` patch 600ms after that, so a one-step warm only makes the move free if the
reader waits ~1.1s. Two steps of reach is the app's answer, and it is why the arrow-key walk is free
today. A library change that let the app warm a route's composed document directly (or that made a
composed read ignore a deferred branch that has not patched yet) would let one step suffice.

**A cold navigation still costs one round trip.** The app cannot answer a species the cache has never
held; `src/species-cache.ts` makes that case skip the transition rather than freeze on it, and the
status strip says `loading…`, but the reader waits for the network. Against this fixture, whose
`species(id:, delay:)` argument simulates 500ms, that is half a second on a cold click and near zero
on a hovered row or an arrow-key step.

`MoveDisplay` reads its move node from the parent's selection rather than through
`useFragment` (`@mask_disable` was not available when the page was written); the fragment is still
declared with `graphql()`, so the fragment graph is unchanged. The Vize compiler's own divergences
from `@vue/compiler-sfc` are upstream behaviour, not app configuration.

The list's route is `/dex` rather than `/`, because `/` belongs to the species page (the app's
original contract, and what the existing acceptance tests pin): the route generator hands `/` to the
first *root-level static* page, and the list is therefore `dex/index.vue`. `speciesList`'s
`search`/`type`/`generation`/`limit`/`offset` arguments are covered by the fixture's own suite; the app
asks for the whole dex once and filters the cache, which is what makes the search work offline.

Browser caveats worth knowing when reading the offline check: Chromium's `setOffline` in
`playwright-cli` does not flip `navigator.onLine` in this environment, so the offline write is driven
by dispatching the browser's own `offline` event (the same event DevTools' offline switch fires, and
the one the store follows) while the network is genuinely down. The durable snapshot is written
shortly after data lands, so a reload *immediately* after a first visit can paint less than a visit
that has settled; that is the store's persist window, not a missing cache entry.

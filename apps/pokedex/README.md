# Pokédex — the Houdini example, ported to Vue, through Gen 9

The acceptance app for `@flamme`: Houdini's Pokédex example
(`HoudiniGraphql/intro`, branches `svelte-final` / `react-final`) rebuilt with this
library, and then taken where the 2015 pokedex.org article pointed: the **whole National Dex**
(1025 species, Gen 1..9), a **list view with offline search**, **View Transitions**, a
**purpose-built mobile layout**, and a **service worker** so the installed app cold-starts with the
network gone.

Start at `/dex` to browse the list, `/[[id]]` to open a species (default `1`), or `/stats/[[id]]`
to see biometrics and base stats arrive through `@defer`. The original operations (`Info`,
`Favorites`, and the favourite write, idempotent as `setFavorite` now) are still there, the fragment
graph is still (`SpriteInfo`, `SpeciesPreview` → `SpriteInfo`, `MoveDisplay`, `FavoritePreview`,
`FavoriteSpecies_toggle`, `DexRow`), and the bundled fixture GraphQL API under `server/` serves the
real data (including `multipart/mixed; deferSpec=20220824` controlled by `POKEDEX_DEFER_DELAY_MS`).

| What                                                    | Where                                                                                               |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| 1025 species of real data, generated from PokeAPI       | `data/generate.ts`, `data/pokeapi.ts`                                                               |
| The sprite set, local and offline (1.93 MB, 2051 files) | `public/sprites/**` + `manifest.json`                                                               |
| The list view, its window and its filters               | `src/pages/dex/`, `src/components/DexList.vue`, `src/components/DexRow.vue`, `shared/dex-search.ts` |
| View Transitions                                        | `src/view-transition.ts`, `src/sprite-slot.ts`, `src/favorite-feedback.ts`, `src/styles.css`        |
| The mobile shell                                        | `src/pages/+layout.vue`, `src/components/MobileTabBar.vue`, `src/use-swipe.ts`                      |
| Installable + cold-start offline                        | `public/manifest.webmanifest`, `public/sw.js`, `src/pwa.ts`                                         |

## Species dossier

Open `/6` to inspect Charizard. The local sprite stays in the same square while the official art
decodes. Choose **Sprite** to flip between front and back, or **HD** to see shiny artwork. The
optional media come from the PokeAPI artwork and cry repositories and the Pokémon 3D API assets
repository. Unavailable media leave the local sprite and species data usable.

- **3D Studio** loads Three.js and the chosen model on demand. The Vite plugin serves the decoder
  files from the installed Three.js package at `/draco/` and includes them in the production assets.
  Drag to orbit, use the arrow keys to rotate, press + or − to zoom and Home to reset. The selectors
  show forms in the asset manifest and clips embedded in the model. Stats describe the base species.
- **Holo Card** uses HTML and CSS, with HTML-in-Canvas where supported. Export creates a
  1080 × 1512 PNG. If the browser cannot read the artwork, choose **Use local sprite**.
- **Cry** starts playback on demand. The oscilloscope shows the sound's time-domain samples.
  Browsers without Web Audio use native controls.
- **Overview** includes versioned descriptions, abilities, training, breeding and a stat calculator.
  Select a stat to adjust IVs, EVs and nature at level 50 or 100. **Defense** shows incoming damage
  before abilities and items. **Evolution** follows the recorded edges, including alternate triggers.
- **Moves** reads generations I–IX together. Search, filter, sort and page the selected generation
  locally. Use `?gen=1` to link to the first generation. A species without that learnset shows its
  newest one. STAB marks damaging moves matching either species type.
- **Notes** saves each draft on the device as you type. **Save** sends up to 1,000 UTF-16 code units
  to the shared demo server through the local write queue. Confirming **Clear** sends an empty note.
  Other users can see saved notes on the same server instance, and the server forgets them on restart.

## Power Tools

- **Battle Party** at `/party` saves up to six members in order. Preview a replacement, select an
  incoming type to inspect each member’s damage, or check the team’s estimated same-type attack
  coverage. Edits update the dock immediately and queue for sync when offline.
- **Compare** at `/compare?ids=6,9` starts with Charizard and Blastoise. Add up to six species to
  the roster, choose a pair and compare stats, level ranges, size, abilities and defenses.
- **Type chart** at `/types?attack=rock&type=fire&type2=flying` shows why Rock deals 4× damage.
  The built-in chart works offline. The app checks all 324 matchups against the API when available.
- **Moves** at `/moves?move=thunderbolt` and **Abilities** at `/abilities?ability=lightning-rod`
  filter their indexes locally. Open an entry for its full effect summary and links to learners
  or regular and hidden ability holders. Flamme keys both records by slug and caches each page of
  24 learners separately.

On the first tool visit, the production app warms the other tool screens, indexes and default
comparison for offline use when the service worker is active and Data Saver is off. Detail lists
are fetched on demand.

Open the **Telemetry Lens** with the blue lens or pulse button. **Wire** counts transport calls,
**Cache hits** counts completed, fresh query reads that Flamme served from cache, and **Local
lookups** counts searches and filters on loaded data. **JSON KB** estimates parsed response size
and excludes unmeasured streams. The panel also shows the Vue Vapor runtime, route, sync status
and recent operations. Pausing or clearing the display leaves the cache and sync queue intact.

## Run it

```bash
pnpm install                       # workspace root
moon run pokedex:codegen           # writes apps/pokedex/.flamme (gitignored)
moon run pokedex:dev               # vite dev server with the fixture API
```

`vite.config.ts` mounts the fixture API from `server/handler.ts` at `/graphql` for
both `vite dev` and `vite preview`, so there is no external service to start.

Useful tasks (all runnable from the repository root):

| Task                          | What it does                                                                                    |
| ----------------------------- | ----------------------------------------------------------------------------------------------- |
| `moon run pokedex:codegen`    | `flamme generate`; writes `.flamme/**`                                                          |
| `moon run pokedex:typecheck`  | `vue-tsc -p tsconfig.json` + the fixture's `tsc -p server/tsconfig.json` (depends on `codegen`) |
| `moon run pokedex:test`       | the app suite (jsdom) and the fixture suite (node) with coverage                                |
| `moon run pokedex:build`      | `vite build` → `dist/` (depends on `codegen` and `typecheck`)                                   |
| `moon run pokedex:build-vize` | `vite build --config vite.config.vize.ts` → `dist-vize/`                                        |
| `moon run pokedex:lint`       | `oxlint --type-aware --deny-warnings`                                                           |

`moon run pokedex:dev-vize` and `moon run pokedex:build-vize` are the two Vize equivalents.

### The dataset

`data/pokeapi.json` (1.4 MB) is the committed fixture: the PokeAPI extraction in the compact encoding
`data/compact.ts` documents (interned learn details and generation masks, a move name table, integer
ids for moves, learn methods and types, one tuple per species), holding names, dex numbers, types, base
stats, height, weight, generation, one English flavour line, evolution families and the **learnset of
every generation**, per species. It is the only data file committed for the app: `server/dataset.ts`
decodes it and derives the app-shaped records (local sprite paths, stats in render order) at import, so
the 18.9 MB expansion is never on disk, let alone in the tree twice. `data/generate.ts` also writes the
sprite set:

| Asset                                                                 | Size                                                                                                                                                                                                                                      |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `public/sprites/**` (1025 front + 1025 back + placeholder + manifest) | 1.93 MB (2051 files, about 990 B each)                                                                                                                                                                                                    |
| `public/icons/icon-192.png`, `icon-512.png`                           | 9.3 KB                                                                                                                                                                                                                                    |
| `data/pokeapi.json` (committed)                                       | 1.4 MB (every generation's learnset, 276,365 references in 111,877 generation-masked entries; the widest single learnset is Mew's 246 in Gen 8, the union of its nine is 375; the cap of eight that used to hold this at 1.86 MB is gone) |
| `data/.cache/**` (gitignored, the raw responses)                      | 197 MB on disk, never committed                                                                                                                                                                                                           |

The set is **local**: the app renders every sprite with the network off, and the largest generated
directory is the sprite set (about 2 MB of content, 8.3 MB of disk blocks). It should be committed,
not gitignored: it is an app asset, not build output (`public/**` is a build input in `moon.yml`).

Regenerating, and the provenance and licensing of the data: [data/NOTICE.md](data/NOTICE.md).

```bash
moon run pokedex:generate              # decode + derive the committed fixture (offline)
moon run pokedex:generate -- --dump    # also write the expanded data/dataset.json
moon run pokedex:generate-fetch        # refresh the fixture and the sprites (network)
moon run pokedex:generate-report       # the footprints above
```

### The list view, and what it costs on the wire

`/dex` is one route, one document (`src/pages/dex/+page.gql`) and **one request**: `speciesCount`,
the type list and all 1025 rows (105 KB of JSON). Everything after that is local:

| Action                        | Requests                                                                                                                                                                                                                                                                                                                          |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| open `/dex` (cold)            | 1 (plus the layout's `Favorites`, which every route renders)                                                                                                                                                                                                                                                                      |
| type in the search box        | **0** - the cached rows are filtered with `shared/dex-search.ts`                                                                                                                                                                                                                                                                  |
| tap a type or generation chip | **0**                                                                                                                                                                                                                                                                                                                             |
| open a species from a row     | 1 (the route's composed `Info` document, which carries the chips row's `SpeciesTypes` fragment), or **0** when the hover/press warm answered it first                                                                                                                                                                             |
| arrow through species         | **0** per step: the screen warms the species either side through its route's own composed read, so the walk is a run of cache reads                                                                                                                                                                                               |
| scroll the dex fast           | **0** per row for the reader: the sprites of 250 rows either side are fetched ahead of the viewport at six in flight, and the remainder of the list is warmed at idle once the scroll settles. Measured on the 15-step/800px fling: 73 requests during the gesture and 125 after it settled, one per URL, against 167 rows passed |
| reload with the network off   | **0** - the document comes from the durable store                                                                                                                                                                                                                                                                                 |

The same rules run server-side (`Query.speciesList(search:, type:, generation:, limit:, offset:)`,
`speciesListCount`, `types`), so a client that would rather page a filtered dex gets the same rows;
the app filters locally because that is what makes search work with the network off.

### View Transitions

`src/view-transition.ts` owns `document.startViewTransition`, the direction attribute, the fallback for
a browser without the API, and the `prefers-reduced-motion` skip. `src/sprite-slot.ts` owns the app's
**one** shared element: the sprite slot (`sprite-slot`), which **both ends** of a move wear — the row
the reader activated, or the hero they are leaving, and the destination species hero (bound on
`.species-sprite-frame` in `SpecimenStage.vue`).

The browser interpolates the two named squares. Only the activated row and the species poster
participate. The WebGL surface and the foil card have no transition name. A pending route can use
the previously decoded bitmap while its own local sprite loads.

- **The sprite is opaque on every frame.** The old snapshot is hidden, the new one fills the group,
  and neither animates its own opacity: a fade was tried and rejected, because a translucent sprite
  lets the panel behind it show through (the probe computes that share on every frame and requires
  zero). A species → species move is the same slot on both sides, so it swaps in place at scale 1.
- **`root` does not animate.** It used to cross-fade (the old snapshot out over 130ms, the new one in
  over 170ms) and mid-animation both were partly transparent, so the page's own background showed
  through the device: measured, 33% of the composite inside the LCD. Both snapshots are painted opaque
  with no animation, and the probe reads both opacities on every frame.

A **favourite toggle starts no view transition**. It used
to: the write ran inside `document.startViewTransition` under a `favorite-toggle` name, which captured
`root` as well, so the browser cross-faded a bitmap of the entire page for a change that touches one
star — every toggle made the page blink. The star's feedback is now its own: the `favorite-pop`
keyframe plus a fill transition, applied to that one button by `src/favorite-feedback.ts`
(`.favorite-pop` in `styles.css`).

A filter or a search change starts **no** transition either, and animates nothing: the rows are simply
there, in the new order, at full opacity, while the toolbar stays put. The staggered `row-in` fade that
used to run here (and on every scroll, because it was attached to every windowed row) is gone, and so
is the version before it that slid the whole page — header included — in the direction of the dex.

### Route documents load in the background, so every move animates

`flamme.config.ts` sets `routing: { loaders: 'background' }`. A generated loader's read still starts
in the navigation guard, exactly as before (one request, deduplicated and joinable), but the
navigation no longer **waits** for it: the route commits, the page mounts and renders its own pending
state (`fetching` is true, `data` is null, the panels shimmer), and the payload lands in the cache and
fills the screen in place. Errors are the same story: an out-of-range id lands on `ErrorPanel` from
the handle's `errors`, because a background loader cannot cancel a navigation it has already
committed.

That is what the animations are built on. `router.push` used to resolve only when the loader had
answered, so a transition wrapped around a _cold_ navigation held the browser's snapshot of the old
screen for the whole round trip (500ms against this app's fixture) and the click felt stuck; the app
answered with a gate — `src/species-cache.ts` asked "can the cache pay for this move?" and
`NavLink`/`useDexNavigation` skipped the transition when it could not. The gate is gone, along with
the module: every move animates now, cold or warm, and what the reader sees arrive is the target
**screen** with its pending state.

The device's status strip no longer reads `loading…` for a cold move either. It reported the router
holding the navigation, which is exactly what no longer happens; what says "not yet" is the screen
itself. The strip still reports what it is for: offline, and writes waiting to sync.

`src/components/Sprite/Sprite.vue` draws the local sprite inside the responsive square reserved
by `SpecimenStage.vue`. Selecting another mode or waiting for artwork preserves its geometry.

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

**The LCD is the app's one scroll container, at every size.** A panel is exactly as tall as what it
holds (`components/Container.vue`: the row grows into the LCD when the content is shorter and never
shrinks below it), so nothing a panel contains is ever cut off. The version before this one made each
panel body its own `overflow: auto` scroller, which on a 720px-tall window clipped 339px of species
data into a 297px box and 384px of moves into 298px, with no affordance and the prev/next slabs below
the fold.

Because a platform scrollbar is not an affordance the app can rely on (an overlay scrollbar, which is
what macOS, touch and headless Chromium draw, is invisible until the reader has _already_ scrolled),
the layout draws its own cue: a shadow along the LCD's bottom edge, shown while an
`IntersectionObserver` watching a sentinel after the routed page reports that the page continues
below. `scrollbar-gutter: stable` reserves the scrollbar's width at every size, so crossing the
threshold cannot shift the readouts sideways.

The type palette is the same kind of rule: `src/styles.css` is the **only** place `--type-color` is
declared, and a component's default belongs in the `var()` reference (`var(--type-color, #7c8088)`). A
scoped declaration on the same element as `data-type` is specificity 0,2,0 against the palette's
0,1,0 and silently wins, which is how every badge and every row stripe rendered one fallback colour.

### Looking like a Pokédex

The target is the Houdini Pokédex example (`HoudiniGraphql/example-react-pokedex`, the one the docs
link to): a red clamshell, a blue lens and three lights on the lid, black-outlined panels, green LCD
readouts with the games' dot leaders, pixelated sprites on a framed panel, black navigation slabs, and
VT323 for every readout (shipped from `public/fonts/`, precached by the worker, because the app has to
render offline). The three lights are wired to the app's own state: red offline, yellow while writes
wait, green when everything is settled. The lid's two section slabs mark the screen the reader is on:
the current one is lit with the LCD's own material, carries `aria-current="page"`, and is painted
differently from the black default, from the hover and from the press (`+layout.vue`; the browser check
reads all four computed paints). `pokedex.org` is the second reference, and what this app takes
from it is the _behaviour_ of its list: it never animates a filter, a search or a scroll.

### The mobile layout

The breakpoint strategy is **media queries**, because everything that switches is a viewport property:
the device _is_ the viewport on a phone, and the tab bar owns the safe-area inset. One DOM, so a resize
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

| Work                                                        | Cost on the main thread |
| ----------------------------------------------------------- | ----------------------- |
| `JSON.parse` of the durable snapshot (227 KB, 1025 species) | 1.1 ms                  |
| building a normalized search index over those 1025 entries  | 0.7 ms                  |
| one keystroke's filter pass over the index                  | 0.05 ms                 |
| `JSON.parse` of the list document's response (105 KB)       | 0.3 ms                  |
| navigation start to the first painted row (cold)            | 212 ms                  |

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
going back online delivers exactly one `SetFavoriteOn`: the server then answers
`{ species(id: 25) { favorite } }` with `true` and `favorites` with `[25]`, so the write was applied
once, not twice.

## Local-first (the point of this example)

Local-first is a **mode of the app's one container**, so no component and almost no wiring is
specific to it:

```ts
// src/client.ts — the factory builds the client, so the store's plugin is in its plugin list
const flamme = createFlamme({
  fetch,
  keys: cacheKeys,
  defaultKeys,
  local: { adapter: browserAdapter(), key: LOCAL_SNAPSHOT_KEY },
});

// src/main.ts — before the router and before the first render
await flamme.ready;
app.use(flamme.plugin); // installs the client *and* the local store
```

`browserAdapter()` is IndexedDB, then `localStorage`, then memory; the snapshot lives under
`pokedex.local.v1` (`LOCAL_SNAPSHOT_KEY` in `src/client.ts`). The snapshot holds the **confirmed**
cache plus the **pending** queue; the optimistic layers are re-derived from the queue on restore, so
a reload can neither lose a queued write nor apply one twice.

**The page did not change shape.** `src/pages/[[id]]/+page.vue` still reads its query with `usePageQuery()`
(no argument, no document, no variables), its fragments through the components that declare them, and
its mutation with the ordinary `useMutation`. It imports nothing from `@flamme-graphql/local`. Going
local-first cost exactly one thing there:

| Was                                           | Is                                                                                                                                                                                                              |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `const { write, retry } = useFavoriteWrite()` | the same call, with the idempotent `setFavorite` documents and the favourite state machine; `useSyncStatus()` adds `online` and the queue's `pending`, and the star's disabled state is the machine's `writing` |
| no sync UI                                    | one banner: `data-testid="sync-status"`, offline or `N change(s) waiting to sync`                                                                                                                               |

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
survives a reload and replays once (`SetFavoriteOn`).

## The tests

| File                            | What it covers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test/dex-list.test.ts`         | the list view: one request for the whole dex, the window (not 1025 rows), search by name and number, the type and generation filters, the keyboard navigation, the row star, the error view                                                                                                                                                                                                                                                                                                                                |
| `test/dex-search.test.ts`       | the shared filter rules both the app and the API run                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `test/virtual-window.test.ts`   | the windowing arithmetic: the viewport plus overscan, scrolling, clamping, a shrinking list                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `test/transitions.test.ts`      | the app's animations: the navigation runs inside `startViewTransition`, the sprite names match across the two pages, a favourite toggle starts no transition and pops the star it was pressed on, the fallback and the reduced-motion path                                                                                                                                                                                                                                                                                 |
| `test/view-transition.test.ts`  | the wrapper itself, including the bounded history-transition wait, and the star's own feedback (the class is dropped and re-applied so the keyframe replays)                                                                                                                                                                                                                                                                                                                                                               |
| `test/favorite-removal.test.ts` | a right-click removes one favourite: the drawer entry, the species star and a row star, the same optimistic write each time, the browser's menu suppressed only where the app acts                                                                                                                                                                                                                                                                                                                                         |
| `test/mobile.test.ts`           | the bottom bar, the random button's warm and its immediate first paint, the swipe gesture, the arrow keys, the breakpoint, the shell's one-scroll-container model and the touch-target contract                                                                                                                                                                                                                                                                                                                            |
| `test/browser-checks.ts`        | the built app in Chromium: the computed type colours, the toggle's paint isolation (frames of the lid across a click), the shell's overflow invariant and scroll census, the LCD's scroll cue, the random button's click-to-content time, the move list's cost per press, the sprite census under a continuous scroll, every control's hover and press, the navigation's frames for all three triggers (the names each one publishes, the animations that run, and whether a group's box moves), and the D-pad (see below) |
| `test/pwa.test.ts`              | the manifest, the service worker's strategies, the document head, the registration paths                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `server/test/sprites.test.ts`   | the sprite set on disk matches the dataset and stays under budget                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `server/test/dataset.test.ts`   | the committed dataset is exactly what the committed extraction derives, all 1025 species, real values                                                                                                                                                                                                                                                                                                                                                                                                                      |

### The browser check

jsdom has no layout, resolves no `var()` and starts no view transition, so the claims about what the
browser _paints_ are measured in Chromium, against the **built** app (`vite preview` on 5312; point the
script elsewhere with `POKEDEX_ORIGIN`):

```bash
moon run pokedex:build
moon run pokedex:preview -- --port 5312 --strictPort &
moon run pokedex:browser-check
```

It drives `playwright-cli` in its own session (the pattern `apps/docs/scripts/*-check.ts` uses) and
prints every measurement. What it asserts:

| Claim                                            | Measurement                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| the type palette reaches the badges              | computed `background-color` of fire `rgb(240, 128, 48)`, water `rgb(104, 144, 240)`, grass `rgb(120, 200, 80)`, for the chip and for the dex row's stripe                                                                                                                                                                                                                                                  |
| a toggle does not blink the page                 | zero `startViewTransition` calls, the only running animation is `favorite-pop`, and the lid's pixels (a region outside the star) move by **0.10%** across sampled frames, against ~100% for a cross-fade; the star's own region moves 300px, so the probe can see a change                                                                                                                                 |
| the shell has no horizontal overflow             | `scrollWidth <= clientWidth` for every element in `.shell` at 1280x900, 1280x720 and 390x844, on the list and on two species pages, and nothing clipped without a scrollbar                                                                                                                                                                                                                                |
| the scroll model holds                           | the census: at 1280x720 and on a phone the **LCD** is the only species-page scroller (450>364 and 868>610); the list's windowed `.dex-scroll` is its own; nothing else scrolls                                                                                                                                                                                                                             |
| the cue is honest                                | `.lcd-more` shown while the LCD overflows, hidden when the whole page fits and once the reader reaches the end                                                                                                                                                                                                                                                                                             |
| the random button warms its target and paints it | exactly one read of the landed species, issued 3ms after the press (with the press, not with the push) and joined by the navigation: one request, not two. Click-to-first-paint ~70-110ms (the target screen is on display with its placeholders), click-to-content ~520ms (the fixture's own `Info` latency), and the move animates                                                                       |
| the trigger makes no difference                  | a warm and a cold row click, the lid's `species` slab, a next/previous move, an arrow key, a first load and the browser's back button each start exactly one view transition, name the hero at the destination, and run the same `sprite-morph` keyframe (240ms forward, 190ms back); the root snapshots carry no animation, are painted at opacity 1, and the panel behind the sprite never shows through |
| the sprite grows and moves, on every trigger     | the group's painted box, derived from its computed matrix every 8ms, starts at the source box (a dex row's 52px slot, or the hero), passes through boxes strictly between the two, ends on the hero's box, and stays inside the LCD on every frame                                                                                                                                                         |
| the frames catch it in flight                    | four triggers photographed with the morph slowed to 4.2s: the sprite's own pixels outside the hero's box appear in more than one frame, grow, move from the row's centre toward the hero's, and are gone once the move is over                                                                                                                                                                             |
| the whole learnset, paged in memory              | Bulbasaur in Gen 9: `1 / 48` -> `5 / 48` over four presses with **0** GraphQL reads and 36-49ms per press (the fixture's own latency is 500ms); the arrows walk to `48 / 48` and disable there                                                                                                                                                                                                             |
| one counter box across generations               | the counter holds `1 / 234` (Mew's Gen 9 default), `1 / 246` (Mew's Gen 8, the widest partition in the dex) and `1 / 23` (Bulbasaur in Gen 1) at the same width and the same right edge, selected with the dex list's own generation chip                                                                                                                                                                  |
| a visible row is never imageless                 | the fast gesture (15 steps of 800px, one frame apart, ~167 rows): 0 visible checkerboards and 0 visible undecoded sprites at every step, in both directions, and 73 sprite requests during the gesture against 167 rows passed (one per URL, six in flight). The checkerboard is now the _failure_ state only: a row whose sprite is on its way shows its framed panel                                     |
| every control answers                            | a real hover and a real press change a computed style for each of the 13 control classes (a disabled arrow stays inert, by design), and a 22-stop Tab walk shows the app's yellow `:focus-visible` ring on every control it reaches                                                                                                                                                                        |

## The three document surfaces

| Surface                               | Where                                                                                                                                                       |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.gql` file not colocated with a page | `src/documents/Favorites.gql` → `src/components/FavoritesContainer.vue`                                                                                     |
| `graphql()` tagged template           | `Sprite.vue`, `SpeciesPreview.vue`, `FavoritePreview.vue`, `MoveDisplay.vue`, and the `SetFavoriteOn`/`SetFavoriteOff` documents in `src/favorite-write.ts` |
| page document (`+page.gql`)           | the `Info` query in `src/pages/[[id]]/+page.gql`, which the generator turns into the route's loader                                                         |

`Info` reads the move connection **whole** (`moves(generation: 0) { edges { node { ... } } }`, with no
window and no `@paginate`) and the species screen pages that array in memory: the arrows move a local
index, so a press is arithmetic rather than a request. `generation: 0` is "every generation"
(`shared/learnset.ts`): a learnset is per game, so the connection is partitioned and one read of every
partition is what lets the generation chips — the same control on both screens, over one shared
selection (`src/generation-filter.ts`) — change the learnset with no request at all: the list's chips
filter the rows, and the species screen's own chips (`GenerationChips.vue`, in the moves panel) select
the partition the counter and the arrows page. The counter (`1 / 48` for Bulbasaur in Gen 9, `1 / 23`
for Gen 1) reads the filtered list's own length, not the connection's `totalCount`, which counts every
generation the species has.
The document used to write `moves(first: 1) @paginate(mode: SinglePage)` and let the compiler bind the
cursor arguments, which made every press a round trip and hid every move past the eighth (the dataset
capped each learnset at eight for exactly that reason).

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

`src/pages/[[id]]/+page.vue` renders that read through `usePageQuery()` with **no argument**: it reads the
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

Hovering a species link warms that species' **route** through `prefetchRoute`
(`useSpeciesPrefetch` in `src/prefetch.ts`): the record's own composed document is requested with the
variables its loader resolves, so the navigation that follows is a cache read, or, when the warm is
still in flight, a **join** of the request the warm started. The loader settles on that request's
first payload, exactly as it does on its own.

## Layout

```
flamme.config.ts          schemaPath server/schema.graphql, include src/**/*.{vue,ts,gql},
                          types.SpeciesMove.keys (['learned_at', 'method', 'generation', 'move'])
vite.config.ts            flamme() + @vitejs/plugin-vue + the fixture API
vite.config.vize.ts       flamme() + vize() + the fixture API
vite.fixture-api.ts       the /graphql middleware both configs mount
vitest.config.ts          the app suite (jsdom) + the fixture suite (node)
src/client.ts             createTransport('/graphql'), createFlamme({ local }), createAppClient()
src/main.ts               await flamme.ready before the router, app.use(flamme.plugin)
src/routes.ts             createFlammeRouter over the generated records
src/pages/+layout.vue     the shell (header, Favorites bar, mobile bottom bar)
src/pages/dex/+page.vue   the list view: usePageQuery() + useMutation + useSyncStatus
src/pages/dex/+page.gql   the list's SpeciesList document, and therefore its route loader
src/pages/[[id]]/+page.vue      the species page: usePageQuery() + useMutation + useSyncStatus,
                          the swipe gesture and the arrow keys
src/pages/[[id]]/+page.gql the page's Info document, and therefore its route loader
src/pages/stats/[[id]]/+page.vue secondary biometrics screen: useQuery(SpeciesStats) + <Deferred>
src/documents/SpeciesStats.gql   SpeciesStats query with @defer(label: "biometrics")
src/dex-types.ts          the list row's type, narrowed from the generated artifact
src/dex-navigation.ts     the one place a programmatic navigation goes through a transition
src/view-transition.ts    startViewTransition, direction, fallback, reduced motion, history
src/sprite-slot.ts        the one shared element: its name, the measured travel, the pending bitmap
src/favorite-feedback.ts  the star's own feedback (the pop class, never a view transition)
src/use-virtual-window.ts the list's windowing arithmetic
src/use-swipe.ts          the species page's touch gesture
src/pwa.ts                the service worker registration (production only)
src/species-id.ts         the [[id]] → { id } mapping the generator's coercion shares
src/prefetch.ts           the hover/press warm of a species' route (`prefetchRoute`)
src/sprite-preload.ts     the three-tier sprite warm: urgent warms, the scroll window (decoded), the idle remainder (bytes)
src/sprite-url.ts         reading `sprites.front` through the fragment that selects it
src/device-message.ts     the page → device status strip channel (no paragraph in a page's flow)
shared/dex-search.ts      the search and filter rules the app and the fixture API share
shared/learnset.ts        the learnset's generation rule (the newest a species appears in, "every")
src/components/           DexList, DexRow, TypeBadge, MobileTabBar, Sprite, SpeciesPreview
                          (+Number/+Placeholder), MoveDisplay, MoveBrowser, SpeciesPanel,
                          FavoritesContainer, FavoritePreview, NavLink, ErrorPanel, Shimmer,
                          Display, Panel, Container, Icon, UpButton, DownButton
data/                     the generator (generate.ts, pokeapi.ts, compact.ts, dataset.ts, png.ts),
                          the committed fixture and its encoding, NOTICE.md
public/                   manifest.webmanifest, sw.js, icons/**, sprites/** (local, offline)
test/                     component, page, list, transition, mobile, pwa, integration,
                          local-first and performance-contract specs (mock transport, the
                          real fixture handler, a memory adapter)
```

## The Vize build

`vite.config.vize.ts` compiles the same app with `vize()` instead of `@vitejs/plugin-vue`
(`moon run pokedex:build-vize`, `moon run pokedex:dev-vize`). Vize's plugin is also `enforce: 'pre'` and resolves
every `.vue` request to its own compiled module `<abs>.vue.ts?vue&vize`, so `flamme()`'s primary
SFC rewrite never sees the file. Its transform instead recognises that id (`vizeCompiledFile`),
rewrites the `graphql()` tags and `.gql` imports that survive in the compiled module, appends the
artifact import each `<gql>` block needs, and throws `FLM2004` if any `graphql()` document is still
uncompiled. The bundle runs: `vite preview --config vite.config.vize.ts` serves `dist-vize/` with the
same fixture API mounted. `FavoritesContainer`'s `Array.isArray` guard is still required: a bare list
loading frame is a `LoadingType`, not an array.

## Known limitations

**A cold navigation still costs one round trip.** The app cannot answer a species the cache has never
held: the route commits and the screen paints immediately (`routing.loaders: 'background'`), but the
readouts inside it stay placeholders until the payload lands. The app asks the fixture for no
artificial latency (`species(id:, delay:)` still exists and still sleeps when a document asks it to,
which no screen's document does), so that is one local round trip plus the sprites of the screen: the
panels' own pending state is the feedback, and the status strip reports the queue, not the read.

**The species screen paints from one read, held whole.** `[[id]]/+page.gql` selects everything the
screen paints (species, flavour, sprite, evolution chain, the whole learnset, and the types through
the `SpeciesTypes` fragment the chips row declares) with no `delay` and no `@defer`, and the page
renders its pending state until that read has settled and its bitmaps are decoded
(`src/screen-gate.ts`). The screen therefore cannot assemble itself in stages in front of the reader:
name, flavour, moves, chain, types and sprite land in one frame. The trade is that a cold load waits
for its own sprites before painting text, which on a warm move costs nothing because `useSpeciesWarm`
has already decoded them.

`MoveDisplay` declares its `SpeciesMove` fragment with `graphql()` and reads it through
`useFragment` (addressable via `types.SpeciesMove.keys` in `flamme.config.ts`). The Vize
compiler's own divergences from `@vue/compiler-sfc` are upstream behaviour, not app configuration.

The list's route is `/dex` rather than `/`, because `/` belongs to the species page (the app's
original contract, and what the existing acceptance tests pin): the route generator gives the root
layout's `/` to the page that can serve it, which is the defaulted `[[id]]` page, so `/` redirects to
`/1` and the list is `dex/+page.vue`. `speciesList`'s
`search`/`type`/`generation`/`limit`/`offset` arguments are covered by the fixture's own suite; the app
asks for the whole dex once and filters the cache, which is what makes the search work offline.

Browser caveats worth knowing when reading the offline check: Chromium's `setOffline` in
`playwright-cli` does not flip `navigator.onLine` in this environment, so the offline write is driven
by dispatching the browser's own `offline` event (the same event DevTools' offline switch fires, and
the one the store follows) while the network is genuinely down. The durable snapshot is written
shortly after data lands, so a reload _immediately_ after a first visit can paint less than a visit
that has settled; that is the store's persist window, not a missing cache entry.

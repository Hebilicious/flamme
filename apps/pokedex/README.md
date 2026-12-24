# Pokédex — the Houdini example, ported to Vue, through Gen 9

The acceptance app for `@flamme`: Houdini's Pokédex example
(`HoudiniGraphql/intro`, branches `svelte-final` / `react-final`) rebuilt with this
library, and then taken where the 2015 pokedex.org article pointed: the **whole National Dex**
(1025 species, Gen 1..9), a **list view with offline search**, **View Transitions**, a
**purpose-built mobile layout**, and a **service worker** so the installed app cold-starts with the
network gone.

Start at `/dex` to browse the list or `/[[id]]` to open a species (default `1`) and inspect its
base stats, height and weight. The original operations (`Info`,
`Favorites`, and the favourite write, idempotent as `setFavorite` now) are still there, the fragment
graph is still (`SpriteInfo`, `SpeciesPreview` → `SpriteInfo`, `MoveDisplay`, `FavoritePreview`,
`FavoriteSpecies_toggle`, `DexRow`), and the bundled fixture GraphQL API under `server/` serves the
real data (including `multipart/mixed; deferSpec=20220824` controlled by `POKEDEX_DEFER_DELAY_MS`).

Each component that shows data declares it in a `<fragment lang="graphql">` block beside its
template: `SpeciesOverview`, `FieldGuideSpecies`, `EntryArchive`, `DefenseProfile` and
`EvolutionFamily` for the species screens, `MoveRow`, `AbilityRow`, `ItemRow`, `MoveFacts` and
`BagItem` for the lists and their records. A page selects only what it filters, sorts or links by,
and `TypeExample` reads the name and number for the portrait on the Types screen. A read withholds incomplete data until its fields are cached; only screens marked `@partial`
(`PartyBoard` and `PartyPreview`) opt into partial frames and check `isComplete(data)`.

| What                                                    | Where                                                                                               |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| 1025 species of real data, generated from PokeAPI       | `data/generate.ts`, `data/pokeapi.ts`                                                               |
| The sprite set, local and offline (1.93 MB, 2051 files) | `public/sprites/**` + `manifest.json`                                                               |
| The list view, its window and its filters               | `src/pages/dex/`, `src/components/DexList.vue`, `src/components/DexRow.vue`, `shared/dex-search.ts` |
| View Transitions                                        | `src/view-transition.ts`, `src/sprite-slot.ts`, `src/favorite-feedback.ts`, `src/styles.css`        |
| The device shell                                        | `src/pages/+layout.vue`, `src/components/MobileTabBar.vue`, `src/use-swipe.ts`                      |
| Installable + cold-start offline                        | `public/manifest.webmanifest`, `public/sw.js`, `src/pwa.ts`                                         |

## Species dossier

Open `/6` to inspect Charizard. Choose **Art**, **Sprite**, **3D** or **Card**. The URL keeps your
choice as you browse, including when you follow an evolution. Try
`/6?view=sprite&shiny=1&facing=back` for Charizard’s shiny back sprite. The default view is Art,
with Shiny off and the sprite facing forward. The URL omits these defaults.

All four views share a 52px control strip beneath the image. The scene extends behind the name,
entry and radar. A dual-type species brings both types’ light and particles into the scene.
Move the pointer across the display to shift the foreground against the horizon. The terrain
matches the recorded habitat. Where the dataset has no habitat, the readout says **Region**
and uses the species’ generation to identify its home region.

In browsers with HTML-in-Canvas, `AmbientTypeCanvas.vue` projects the live Dex number through
the weather. Fire bends the digits like heated air and water ripples through them. Other browsers
show the number in HTML. The name, number, stats and entry remain in the document in both cases.
The scene pauses when the page is hidden or the overview scrolls out of view. On slower devices
it reduces the particle count and frame rate. Reduced motion keeps the scene still.

- **Art** shows the official artwork. **Sprite** switches between front and back. Both have a
  **Shiny** switch. If an image fails to load, the local front sprite appears with a retry button.
- **3D** loads Three.js and the chosen model on demand. The Vite plugin serves the decoder
  files from the installed Three.js package at `/draco/` and includes them in the production assets.
  Drag to orbit, use the arrow keys to rotate, press + or − to zoom and Home to reset. Choose a
  form and animation, pause playback or cycle the lighting in the strip. The viewer plays
  **Idle** when the model has it. Any other model holds still on the **Turntable**, which rotates it
  slowly unless motion is reduced. Use the same strip to toggle **Wireframe**, reset the
  view or enter **Fullscreen**. Stats describe the base species. If a species has no model, 3D
  stays selected until you choose another view.
- **Card** uses HTML and CSS, with HTML-in-Canvas where supported. Export creates a
  1080 × 1512 PNG. If the browser cannot read the artwork, choose **Use local sprite**.
- **Cry** starts playback on demand. The oscilloscope shows the sound's time-domain samples.
  Browsers without Web Audio use native controls.

Artwork, shiny sprites and cries come from PokeAPI. Models come from the Pokémon 3D API assets
repository. The species panel starts with the latest English Pokédex entry. Choose **Previous
entry** or **Next entry**, swipe the entry, or focus it and use the left and right arrow keys.
The counter shows your position and the game names identify the editions that share the text.
Each of the 38 games has its own SVG mark. A single entry has no paging controls.
Choose **All entries** to open the game selector.

The seven keys along the bottom switch screens. Each screen has a link you can bookmark,
reload or revisit with Back. The name stays in view as you scroll. Swiping or using the left
and right arrow keys changes the species and keeps the selected screen.

- **Overview** opens at `/6`. Switch between artwork, sprites, the model and the card here.
- **Stats** at `/6#stats` shows all six ranges and trained values. Select a row or a point on
  the radar and change IVs and EVs with the sliders or number fields. Tap either end value
  to set the minimum or maximum. Pick a nature to see its effect on the selected stat and
  compare levels 50 and 100. Nature leaves HP unchanged. **?** explains the stat ranges.
- **Field** at `/6#field` compares height with a 1.7 m trainer. Select an ability to see its
  effect and the other species with that ability. The capture gauge assumes a Poké Ball, full
  HP and no status condition. Friendship, training yields, growth and breeding follow.
- **Entries** at `/6#entries` groups games that share the same text. Select any edition to read
  the entry. A species with just one entry opens directly to the text.
- **Defense** at `/6#defense` shows incoming damage before abilities and items. Read clockwise
  from the top, or across the keys on a small screen. Weaknesses come first, strongest first.
  Arrows point inward for weaknesses and outward for resistances. Double arrows and solid
  badges mark 4× and ¼×. Two bars mark immunity. Neutral keys have no multiplier.
  Select an attack to see how each defending type contributes.
- **Evolution** at `/133#evolution` shows all eight paths from Eevee. Focus a species to
  highlight its ancestors. Choose a condition for its alternate triggers or follow an item to the Bag.
- **Moves** reads generations I–IX together. Use `/6?gen=1#moves` to link to the first generation.
  The generation key shows the current game and opens both choices. Unavailable generations
  are disabled. If a link asks for one, the key names it and shows the newest available generation.
  Search by name or pick a method above the list. **Filters** changes the sort order, move type
  and damage class. Method counts update with the filters. Each row identifies the games
  that teach the move. STAB marks damaging moves matching either species type. Scroll the whole
  list, use the arrow keys to preview a move or select one to inspect its effect in the move index.

## Dialogs and the URL

A dialog is part of the URL: `/party?sheet=loadout-6` opens Charizard’s loadout and
`/6?sheet=generation#moves` the generation picker. Back closes it, a reload keeps it, and a link
followed from inside takes its place in the history. `src/sheet.ts` owns the key. The filters of a
species’ moves are there too (`/6?q=fire&method=machine#moves`). Confirmations and the Telemetry
Lens have no URL.

## Power Tools

On smaller screens the **Tools** tab takes the name and icon of the open tool. Press it to
switch tools. Moves, abilities and items show a compact name and mark when the heading scrolls
out of view. The same holds for a move opened from a species.

- **Battle Box** at `/party` saves up to 12 teams of six on this device. Create, rename, duplicate
  or delete teams. The team count and **Clear party** sit alongside the team switcher.
  You can also switch teams from the dock. **Defense** shows the team’s weaknesses and
  resistances. Select an attack type to see which members it affects. **Offense** uses each
  member’s damaging moves, falling back to its own types if it has none. Teams
  never leave the browser, and a second tab shows a change at once.
- **Add a member** and **Replace a member** share the dock’s picker. Type a name, Japanese name
  or number, or select **Favorites**. Up, Down, Page Up, Page Down, Home and End move the
  highlight through the full roster while typing stays in search. The party page previews how
  many more (+1) or fewer (−1) members would be weak to each attack. The 4× marker flags a
  change in double weaknesses. Tap a species or press Enter to choose it. Escape cancels.
- **Loadout** uses Pokémon Champions rules. Choose an ability, a held item and up to four moves.
  Training is available while the move list loads. If the list fails to load, choose **Retry**.
  Only the member’s own Mega Stones appear. The box flags duplicate items and reminds you that
  only one Pokémon can Mega Evolve per battle. If a species is absent or its Champions moves
  are unpublished, the editor identifies the fallback to its newest mainline game.
  In **Training**, choose one of 25 stat alignments and spend 66 Stat Points, at most 32 per stat.
  Drag a slider, use its arrow keys or press − and + to see the level 50 values with 31 IVs.
- **Types** at `/types` opens **Matchups**. Choose one or two types to see a random Pokémon
  with exactly those types. Roll the die for another when several match, or tap the portrait
  to look up a Pokémon by name or number. The Dex link keeps both filters. **Pairings** ranks
  second types by weaknesses covered and shows which threats remain.
  Press an incoming type to see its damage. Try `/types?attack=rock&type=fire&type2=flying` to
  see how two weaknesses to Rock make a 4× hit. Select a type under **Hits for 2×** to see all
  its targets.
- **Full chart** at `/types?view=chart` groups all 18 opponents by damage. Choose **Attacking**
  to see what a move hits, or **Defending** to see what hurts a single type. Arrow keys move
  between types. Enter or Space selects one. Select an opponent to pin the matchup and Escape
  to clear the attack. Return to **Matchups** for the combined effect of both defending types.
  All 324 matchups work offline. The app checks them against the API when available.
- **Moves** at `/moves?move=thunderbolt` and **Abilities** at `/abilities?ability=lightning-rod`
  filter and sort locally. Select a move to search all its learners or an ability to see which
  species have it in a regular or hidden slot. Scroll for more results without changing pages.
- **Items** opens the Bag at `/items`. Browse nine pockets or search 1,052 items by name or effect.
  The item’s effect comes first. Price and Fling power appear below it when applicable.
  **Champions** beside the search field limits the list to the game’s held items and Mega Stones. Open
  `/items?item=charizardite-y` for a Mega Stone’s owner or `/items?item=water-stone` for evolution
  paths. Global search, evolution conditions and held items all link to the same records.

On the first tool visit, the production app warms the other tool screens and indexes for offline
use when the service worker is active and Data Saver is off.

The species behind a move or an ability are ready before you choose it. Their index leaves them
out. When the list rests, `src/record-species.ts` asks for the rows on screen through each record’s
own fragment key, and Flamme sends them as one request. The panel reads the same fragment from the
cache with `fetchMissing`, so a row that was not ready holds its places until they arrive.

Open the **Telemetry Lens** with the blue lens or dock status. **Wire** counts transport calls,
**Cache hits** counts completed, fresh query reads that Flamme served from cache, and **Local
lookups** counts searches and filters on loaded data. **JSON KB** estimates parsed response size
and excludes unmeasured streams. The panel also shows the Vue Vapor runtime, route, sync status
and recent operations. Pausing or clearing the display leaves the cache and sync queue intact.

**Offline media** counts cached front sprites and official artwork, including shiny artwork.
Choose **Cache all sprites** to save missing front sprites for all 1,025 species on this device.
Up to six downloads run at once. Progress continues when the lens closes. **Retry sprites** picks
up any missing files after an interruption. This feature needs browser Cache Storage.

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
moon run pokedex:generate-items        # rebuild the items, their icon sheet and the Champions data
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
participate. The WebGL surface and the foil card have no transition name.

- **The slot snapshot stays opaque.** The browser hides the old snapshot and fills the group
  with the new one. Changing species clears the previous artwork immediately. A reticle pulses
  until the new image decodes, then the artwork fades in. The local sprite appears on failure.
  Neighbouring species preload their regular artwork and, when selected, their shiny artwork.
  Stepping through the Dex in Art or Card starts the selected artwork up to two places ahead in
  the direction of travel, unless offline or using Data Saver. The route still warms one neighbour
  on either side, after the browser captures the view transition.

- **`root` is not captured.** Only the sprite travels, so the page needs no snapshot. With one, every
  press during the animation went to the snapshot and was lost.

A **favourite toggle starts no view transition**. It used
to: the write ran inside `document.startViewTransition` under a `favorite-toggle` name, which captured
`root` as well, so the browser cross-faded a bitmap of the entire page for a change that touches one
star — every toggle made the page blink. The star's feedback is now its own: the `favorite-pop`
keyframe plus a fill transition, applied to that one button by `src/favorite-feedback.ts`
(`.favorite-pop` in `styles.css`).

Filtering the list starts **no** transition. The rows are simply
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
the module: a move animates cold or warm, and what the reader sees arrive is the target **screen**
with its pending state. The next and previous species inside one chapter swap without a transition,
so a second swipe is never lost to the first one's snapshot.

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

The desktop shell reserves a vertical rail at the right edge for six party slots, favourites,
sync status and the random button. Phones keep the dock and tabs below the display. A
connectivity change, a queued write or a navigation changes a word, never the layout. A page reports
what it has to say to the device's status strip (`src/device-message.ts`) instead of inserting a
paragraph into its own flow: that paragraph moved both panels 67px every time a write was parked, and
the document never scrolls (the LCD does), so a navigation cannot add or remove a scrollbar either.

**The LCD scrolls the overview and the Dex.** Other species screens keep the identity and
chapter keys outside the scrolling area. Long lists of games and moves scroll independently
so the selected entry or move filters stay in sight. The right rail can scroll on short
desktops to keep all six party slots and the action buttons reachable.

Because a platform scrollbar is not an affordance the app can rely on (an overlay scrollbar, which is
what macOS, touch and headless Chromium draw, is invisible until the reader has _already_ scrolled),
the layout draws its own cue: a shadow along the LCD's bottom edge, shown while an
`IntersectionObserver` watching a sentinel after the routed page reports that the page continues
below. `scrollbar-gutter: stable` reserves the scrollbar's width at every size, so crossing the
threshold cannot shift the readouts sideways.

### Hardware and navigation

The blue lens opens telemetry. The three lamps indicate offline or a warning (red), work in
progress (yellow) and ready (green). The sun and moon switch toggles **Light · Crimson Field**
and **Dark · Rotom Obsidian**. The dark finish pairs a deep crimson shell with a graphite display
tinted by the active species. The app remembers the choice on this device and respects the
system’s reduced motion preference. Type buttons release a brief burst of sparks, leaves,
droplets or other particles matching the type. The dice button rolls as it opens a random species.

CSS Forge generates both finishes and the 18 type swatches from `cssforge.config.ts`. The active
species’ primary and secondary types tint the display. The bezel and active section pick up
the primary colour. `RouteIndicator.vue` measures the selected tab and slides the highlight
without moving the tabs.

Choose the magnifying glass or press **⌘K** or **Ctrl+K** to find a species, type, tool or theme
from any screen. The search dialog opens and closes with a View Transition when supported.
In the National Dex, **/** focuses the list filter. Choose **Sort** to add and reorder sort keys.
Each sort or filter change updates the list and URL immediately. **Reset** clears the current
sheet’s choices. **Done** closes the sheet. The filter sheet shows the live result count.

### The mobile layout

On phones and short landscape screens, the bottom rail has **Dex**, **Species**, **Search**,
**Random** and **Tools**. The shell reserves the device’s safe areas. The National Dex keeps the
search field and view controls within reach and opens filters in a sheet. The list renders only
the rows near the viewport. Table rows use the results pane’s width. From 34rem up,
each row is 4.5rem high with six aligned stat columns. A narrow pane stacks the number
and type icons below the name. Below 34rem the six stats move to a second line in a 6.5rem
row. Grid view fits as many cards as the pane allows, up to seven per row.

On the species screen, swipe left or right to move through the Dex,
or use the arrow keys or previous and next links. A swipe inside the entry reader turns the
entry instead of changing species.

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

| File                            | What it covers                                                                                                                                                                                                                             |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `test/dex-list.test.ts`         | the list view: one request for the whole dex, the window (not 1025 rows), search by name and number, the type and generation filters, the keyboard navigation, the row star, the error view                                                |
| `test/dex-search.test.ts`       | the shared filter rules both the app and the API run                                                                                                                                                                                       |
| `test/virtual-window.test.ts`   | the windowing arithmetic: the viewport plus overscan, scrolling, clamping, a shrinking list                                                                                                                                                |
| `test/transitions.test.ts`      | the app's animations: the navigation runs inside `startViewTransition`, the sprite names match across the two pages, a favourite toggle starts no transition and pops the star it was pressed on, the fallback and the reduced-motion path |
| `test/view-transition.test.ts`  | the wrapper itself, including the bounded history-transition wait, and the star's own feedback (the class is dropped and re-applied so the keyframe replays)                                                                               |
| `test/favorite-removal.test.ts` | a right-click removes one favourite: the drawer entry, the species star and a row star, the same optimistic write each time, the browser's menu suppressed only where the app acts                                                         |
| `test/mobile.test.ts`           | the bottom bar, the random button's warm and its immediate first paint, the swipe gesture, the arrow keys, the breakpoint, the shell's one-scroll-container model and the touch-target contract                                            |
| `test/browser-checks.ts`        | the built app in Chromium: fit, layout shift, the chapter bar, the longest entries, the party pickers, teams and offline start (see below)                                                                                                 |
| `test/teams.test.ts`            | teams on the device: offline changes, refused writes, expired snapshots, two tabs, one request for linked records, every earlier format                                                                                                    |
| `test/pwa.test.ts`              | the manifest, the service worker's strategies, the document head, the registration paths                                                                                                                                                   |
| `server/test/sprites.test.ts`   | the sprite set on disk matches the dataset and stays under budget                                                                                                                                                                          |
| `server/test/dataset.test.ts`   | the committed dataset is exactly what the committed extraction derives, all 1025 species, real values                                                                                                                                      |

### The browser check

jsdom has no layout and runs no service worker, so these are measured in Chromium against the
**built** app:

```bash
moon run pokedex:browser-check
```

The browser check serves `dist/` on a free port and runs each probe in its own
`playwright-cli` session. Run it separately from CI.

- The overview and chapter keys fit 1440×900 and 1280×720 without scrolling.
- Phones 390 and 320 pixels wide have no sideways scroll.
- Loading, moving between species and changing the view keep layout shift below 0.01.
- The same seven keys stay in place while scrolling, switching screens and filtering moves
  at five viewport sizes. Keyboard focus, the species name, Back and reload follow the screen.
- Direct links to each chapter open without a jump, including Ditto’s moves and Eevee’s eight evolutions.
- Dragging a stat slider edits the value. Swiping to another species and back keeps the chapter.
- Table and grid views of the Dex reach the final row at 320, 640, 896, 934, 1280 and 1920 pixels.
  Sandy Shocks fits by name in the table at each width.
- The longest Pokédex entries fit the space the header keeps for them at four screen sizes.
- Both pickers reach the last species on scroll and find a Japanese name. The keyboard check
  adds and replaces a member, verifies the announced row and checks focus on Escape.
- Training loads an older team, enforces the 32 and 66 point limits, and persists the results.
- A loadout edited offline survives a reload with nothing waiting to sync, and the first version's
  party still loads. Two tabs show and keep each other's changes.
- The party page stays below 0.01 layout shift at three sizes, on a first and a second visit.
  Moving, removing and switching teams show in the next frame.
- The type chart, moves, abilities and Bag stay below 0.01 layout shift on selection and filtering.
  The Bag opens offline on its first visit, including the sprite sheet and Mega Stone owner.
- A species never visited opens offline after a reload, including its moves and game icons.
- Selected records keep their names in view as the detail panel scrolls. The panel stays in place.
- Switching generations, games or filters keeps the list in place and layout shift below 0.01 at
  1440×900, 934×880 and 390×844. The species screens are checked for 1–80 px of overflow
  across eleven viewport sizes.

## Teams: a part of the graph the device owns

Teams are GraphQL types like any other (`TeamBox`, `Team` and `TeamMember` in
`server/schema.graphql`), but no server stores them. `src/device-teams.ts` stands in front of the
network transport and answers their operations from `localStorage`; everything else passes on. The
API knows the types and answers `null`.

```
component ── fragment ──▶ normalized cache ◀── keys ── device adapter ──▶ localStorage
                                 ▲
                                 └── names, types, icons ── one TeamRecords request ── /graphql
```

- **Links.** The device returns only the keys of a member's species, moves, ability and item. The
  cache joins them to records the app already holds. When a screen's `@partial` fragment data is not
  yet `isComplete(data)`, `useTeamRecords()` asks for the rest of every team in one request: 3 KB
  for a full team, where the four index lists it replaced are 488 KB.
- **Writes.** `useTeams()` sends mutations with an optimistic result through `client.mutate`.
  `useMutation` would put them in the local-first queue, which waits for a network the device does
  not need, so a team edited offline never counts as waiting to sync.
- **Storage.** `flamme.pokedex.teams.v2` keeps the format of earlier versions, so there is nothing to
  migrate. The first version's `flamme.pokedex.party.v1` still loads. `localStorage` commits before
  the press handler's task ends, so closing the tab right after a change loses nothing, and it tells
  the other tabs. The teams are outside the cache snapshot, which expires after 24 hours: the app
  reads them from the device on every start.
- **Two tabs.** A change is applied to what the storage holds, not to what the page last showed.
  `subscription TeamBoxChanged` turns the browser's `storage` event into a payload for the cache. An
  arrangement names the members it started from and is refused if they changed.
- **A refused write** (storage full or blocked) keeps the change for the session, shows
  **Session only**, and is stored with the next change that fits. When another tab makes it
  impossible first, by deleting the team for example, it is given up and the page shows
  **Save failed**.
- **What the network sees.** `TeamRecords` asks the public API for the species, moves, abilities and
  items the teams link to. Team names, who is on which team and how they are trained stay here.

`src/saved-teams.ts` reads saved teams and applies changes without touching storage or cache. The
Stat Point and alignment rules stay in `shared/champions.ts`. `test/teams.test.ts` proves the above.

## The three document surfaces

| Surface                               | Where                                                                                                                                                       |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.gql` file not colocated with a page | `src/documents/Favorites.gql` → `src/components/FavoritesContainer.vue`                                                                                     |
| `graphql()` tagged template           | `Sprite.vue`, `SpeciesPreview.vue`, `FavoritePreview.vue`, `MoveDisplay.vue`, and the `SetFavoriteOn`/`SetFavoriteOff` documents in `src/favorite-write.ts` |
| page document (`+page.gql`)           | the `Info` query in `src/pages/[[id]]/+page.gql`, which the generator turns into the route's loader                                                         |

`Info` reads the whole move connection with `moves(generation: 0)`. The fixture returns every
generation in one request. The generation chips on the list filter species. On the species
screen, the generation and game picker selects a learnset and writes the generation to the URL. `LearnsetTable.vue`
filters, sorts and windows those rows on the device. The count reflects the current filters.
Bulbasaur has 48 moves in Gen 9 and 23 in Gen 1.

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
flamme.config.ts          schemaPath server/schema.graphql, include src/**/*.{gql,graphql,vue},
                          entity keys (Move, Ability, Item, SpeciesMove), resolveQuery, and embedded merge: true
vite.config.ts            flamme() + @vitejs/plugin-vue + the fixture API
vite.config.vize.ts       flamme() + vize() + the fixture API
vite.fixture-api.ts       the /graphql middleware both configs mount
vitest.config.ts          the app suite (jsdom) + the fixture suite (node)
src/client.ts             createFetchTransport('/graphql'), createFlamme({ mergeTypes, local }), createAppClient()
src/device-teams.ts       the device adapter: answers team operations from localStorage
src/saved-teams.ts        reading saved teams of any version, and what each change does
src/teams.ts              useTeams(): the Teams query, its mutations and the other tabs
src/team-records.ts       the records teams link to, in one request
src/note-drafts.ts        the trainer notes as they are typed
src/main.ts               await flamme.ready before the router, app.use(flamme.plugin)
src/routes.ts             createFlammeRouter over the generated records
src/pages/+layout.vue     the shell (header, desktop side rail, mobile bottom bar)
src/pages/dex/+page.vue   the list view: usePageQuery() + useMutation + useSyncStatus
src/pages/dex/+page.gql   the list's SpeciesList document, and therefore its route loader
src/pages/[[id]]/+page.vue      the species page: usePageQuery() + useMutation + useSyncStatus,
                          the swipe gesture and the arrow keys
src/pages/[[id]]/+page.gql the page's Info document, and therefore its route loader
src/components/PokedexEntries.vue the archive of English entries by game
src/components/SpeciesListPicker.vue shared species search and scrolling for both party sheets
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
name, flavour, moves, chain, types and local sprites land in one frame. Optional artwork decodes
separately in the reserved viewer. The trade is that a cold load waits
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

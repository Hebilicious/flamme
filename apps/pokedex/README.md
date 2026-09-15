# Pokédex — the Houdini example, ported to Vue

The acceptance app for `@flamme`: Houdini's Pokédex example
(`HoudiniGraphql/intro`, branches `svelte-final` / `react-final`) rebuilt with this
library. One route (`/[[id]]`, the optional id defaulting to `1`), the same three
operations (`Info`, `Favorites`, `ToggleFavorite`), the same fragment graph
(`SpriteInfo`, `SpeciesPreview` → `SpriteInfo`, `MoveDisplay`, `FavoritePreview`,
`FavoriteSpecies_toggle`), and the same bundled toy GraphQL API under `server/`.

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
`memoryAdapter()`, so a "reload" is a second app on the same adapter.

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
src/pages/+layout.vue     the shell and the Favorites bar
src/pages/[[id]].vue      the species page: usePageQuery() + useMutation + useSyncStatus
src/pages/[[id]]/+page.gql the page's Info document, and therefore its route loader
src/species-id.ts         the [[id]] → { id } mapping the generator's coercion shares
src/prefetch.ts           the hover prefetch for the species link
src/components/           Sprite, SpeciesPreview(+Number/+Placeholder), MoveDisplay,
                          MoveBrowser, SpeciesPanel, FavoritesContainer, FavoritePreview,
                          NavLink, ErrorPanel, Shimmer, Display, Panel, Container, Icon,
                          UpButton, DownButton
test/                     component, page, integration and local-first specs (mock
                          transport, the real fixture handler, a memory adapter)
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

`MoveDisplay` reads its move node from the parent's selection rather than through
`useFragment` (`@mask_disable` was not available when the page was written); the fragment is still
declared with `graphql()`, so the fragment graph is unchanged. The Vize compiler's own divergences
from `@vue/compiler-sfc` are upstream behaviour, not app configuration.

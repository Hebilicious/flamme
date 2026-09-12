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

## The three document surfaces

| Surface | Where |
|---|---|
| `.gql` file imported by a component | `src/documents/Favorites.gql` → `src/components/FavoritesContainer.vue` |
| `graphql()` tagged template | `Sprite.vue`, `SpeciesPreview.vue`, `FavoritePreview.vue`, `MoveDisplay.vue`, and the `ToggleFavorite` mutation in `SpeciesPage.vue` |
| SFC gql block | the `Info` query in `src/pages/SpeciesPage.vue` (typed access through the explicit `import { Info } from '$flamme'`, spec §9.3) |

`Info` writes `moves(first: 1) @paginate(mode: SinglePage)` and lets the compiler bind the cursor
arguments: the wire document declares `$first: Int = 1, $after: String, $last: Int, $before: String`
itself, so the app writes no `$after`/`$last`/`$before` variables and still pages against the real
fixture endpoint.

## Route loader and the page's query handle (REQ-4.1)

`src/loaders.ts` declares the `Info` query once: `createRouteLoaders(client)` binds the client, and
`loaders.query({ artifact: Info, variables: (route) => ({ id: speciesIdOf(route.params.id) }) })` is
the route's read, listed in `meta.loaders` by `src/router.ts`. `src/main.ts` provides the loader map
(`app.provide(LOADERS_KEY, loaders)`) and installs `DataLoaderPlugin` before the router, so
navigation issues the `Info` request before the page renders.

`SpeciesPage` renders that read through `useRouteQuery(useAppLoaders().info)`: no `useQuery`, no
artifact, no client, no variables in the component. The handle is `useQuery`'s (data, errors,
fetching, partial, stale, pageInfo, refetch, the paging pair), so the page renders and pages exactly
as before, and the loader's own failure is merged into `errors` (deduplicated) — a missing species
renders the error view instead of cancelling the navigation, which is why `DataLoaderPlugin` gets
`errors: [QueryLoaderError]`.

The request count is the point: one `Info` request per navigation, and every colocated fragment under
the page (`SpeciesPreview → SpriteInfo`, `SpriteInfo`, `FavoritePreview` in the layout) resolves out
of the cache the loader filled, with no request of its own. `test/route-query.test.ts` asserts the
one-request count, the layout fragment alongside the page fragment, the param change without a
remount, the loader error on the handle, the aborted navigation and the cache-only back navigation;
`test/router-loader.test.ts` keeps the navigation-level loader assertions.

Hovering a species link warms that species through `prefetchFragment`
(`useSpeciesPrefetch` in `src/loaders.ts`): the fragment the target page renders first is in the
cache, and the navigation's loader joins the same request.

## Layout

```
flamme.config.ts     schemaPath server/schema.graphql, include src/**/*.{vue,ts,gql},
                          types.SpeciesMove.keys (the example's verified no-op)
vite.config.ts            flamme() + @vitejs/plugin-vue + the fixture API
vite.config.vize.ts       flamme() + vize() + the fixture API
vite.fixture-api.ts       the /graphql middleware both configs mount
vitest.config.ts          the app suite (jsdom) + the fixture suite (node)
src/client.ts             createTransport('/graphql') + createAppClient()
src/species-id.ts         the [[id]] → { id } mapping the loader and the route props share
src/loaders.ts            the client-bound loaders (Info), the LOADERS_KEY, the hover prefetch
src/router.ts             the /:id? route, id defaulting to 1, and the route's Info loader
src/pages/SpeciesPage.vue Info + ToggleFavorite, the three-state view of spec §12.3
src/components/           Sprite, SpeciesPreview(+Number/+Placeholder), MoveDisplay,
                          MoveBrowser, SpeciesPanel, FavoritesContainer, FavoritePreview,
                          NavLink, ErrorPanel, Shimmer, Display, Panel, Container, Icon,
                          UpButton, DownButton
test/                     component, page and integration specs (mock transport,
                          the real fixture handler, and the route loader)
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

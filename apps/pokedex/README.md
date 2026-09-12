# Pokédex — the Houdini example, ported to Vue

The acceptance app for `@houdini-vue`: Houdini's Pokédex example
(`HoudiniGraphql/intro`, branches `svelte-final` / `react-final`) rebuilt with this
library. One route (`/[[id]]`, the optional id defaulting to `1`), the same three
operations (`Info`, `Favorites`, `ToggleFavorite`), the same fragment graph
(`SpriteInfo`, `SpeciesPreview` → `SpriteInfo`, `MoveDisplay`, `FavoritePreview`,
`FavoriteSpecies_toggle`), and the same bundled toy GraphQL API under `server/`.

## Run it

```bash
pnpm install                       # workspace root
moon run pokedex:codegen           # writes apps/pokedex/.houdini-vue (gitignored)
moon run pokedex:dev               # or: cd apps/pokedex && pnpm dev
```

`vite.config.ts` mounts the fixture API from `server/handler.ts` at `/graphql` for
both `vite dev` and `vite preview`, so there is no external service to start.

Useful tasks (all runnable from the repository root):

| Task | What it does |
|---|---|
| `moon run pokedex:codegen` | `houdini-vue generate`; writes `.houdini-vue/**` |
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
| SFC gql block | the `Info` query in `src/pages/SpeciesPage.vue` (typed access through the explicit `import { Info } from '$houdini-vue'`, spec §9.3) |

## Layout

```
houdini-vue.config.ts     schemaPath server/schema.graphql, include src/**/*.{vue,ts,gql},
                          types.SpeciesMove.keys (the example's verified no-op)
vite.config.ts            houdiniVue() + @vitejs/plugin-vue + the fixture API
vite.config.vize.ts       houdiniVue() + vize() + the fixture API
vite.fixture-api.ts       the /graphql middleware both configs mount
vitest.config.ts          the app suite (jsdom) + the fixture suite (node)
src/client.ts             createTransport('/graphql') + createAppClient()
src/router.ts             the /:id? route, id defaulting to 1
src/pages/SpeciesPage.vue Info + ToggleFavorite, the three-state view of spec §12.3
src/components/           Sprite, SpeciesPreview(+Number/+Placeholder), MoveDisplay,
                          MoveBrowser, SpeciesPanel, FavoritesContainer, FavoritePreview,
                          NavLink, ErrorPanel, Shimmer, Display, Panel, Container, Icon,
                          UpButton, DownButton
test/                     component, page and integration specs (mock transport and the
                          real fixture handler)
```

## Known limitations

The Vize build (`moon run pokedex:build-vize`) bundles but throws
`graphql() must be compiled away: …` at runtime under `vize@0.419.0`, because the
`houdiniVue()` transform never rewrites the `graphql()` tags in `.vue` files when
`vize()` is in the plugin list. The exact failure and the two mitigations that were
tried are recorded in `research/slice7-report.md`. The default
`@vitejs/plugin-vue` build and the dev server are unaffected.

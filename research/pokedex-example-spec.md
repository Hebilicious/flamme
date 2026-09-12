# Houdini "Pokédex" Example App — Exact Reproduction Spec

Research date: clone of `HoudiniGraphql/houdini` @ `00402734889890d2b022f40fdf2b8c9f2325c8e4` (2026-09-08) and
`HoudiniGraphql/intro` @ `main` = `cdbcaf1`, with branches `svelte` = `b126dba`, `svelte-final` = `146d8ea`,
`react` = `b8fea6d`, `react-final` = `ae3d20c`.

Local clones used by this report:
- `/tmp/hv-research/houdini` (full history, `git fetch --unshallow`)
- `/tmp/hv-research/intro-svelte`, `/tmp/hv-research/intro-svelte-final`, `/tmp/hv-research/intro-react`, `/tmp/hv-research/intro-react-final` (git worktrees of `intro`)

## Headline findings (read these first)

1. **There is no `examples/pokedex` or `e2e/**/pokedex` directory in the Houdini repo at HEAD.** A grep for `pokedex`
   across the repo matches only documentation (`docs/svelte/01-your-first-app/*.mdx`, `docs/react/00-your-first-app/*.mdx`)
   and two historical commits (`site/src/components/pokedex/*`, removed long ago). The canonical example lives in a
   **separate repository**: [`HoudiniGraphql/intro`](https://github.com/HoudiniGraphql/intro), which is what
   `npx degit houdinigraphql/intro#svelte hello-houdini` (tutorial, `docs/svelte/01-your-first-app/00-getting-started.mdx:33`)
   installs. Surviving branches: `svelte`, `svelte-final`, `react`, `react-final`. (The README still mentions a `final`
   branch; it no longer exists.)
2. **The app does not talk to a public GraphQL API.** Both versions ship a hand-written toy GraphQL API with a
   vendored schema and JSON dataset, served at `/graphql` by the app itself. The `species(id: Int!)`, `favorites`,
   `SpeciesConnection`, `pokedexNumber`, `ToggleFavorite` types **do not exist** in
   `https://graphql-pokeapi.graphcdn.app/` — I introspected that endpoint successfully and its `Query` only exposes
   `pokemon(name: String!)`, `pokemons(limit, offset)`, `species: BaseList`, `move`, `ability`, etc. The public
   PokéAPI GraphQL endpoint (`https://beta.pokeapi.co/graphql/v1beta`) is used **only offline** by `data/pull.js` to
   generate `data/data.json`, which is committed to the repo.
3. Therefore a 1:1 Vue port must also ship the bundled server (schema + `data.js` + relay-style connection helper +
   resolvers), or the Vue repo must run the same fixture API.

---

## A. PATHS

### A.1 Svelte version — `intro` branch `svelte-final` (`/tmp/hv-research/intro-svelte-final`)

```
README.md  .graphqlrc.yaml  .npmrc  .prettierrc  houdini.config.js  jsconfig.json
package.json  package-lock.json  pnpm-lock.yaml  pnpm-workspace.yaml  svelte.config.js  vite.config.js
data/data.json                 # 431 KB committed dataset (151 species + 165 moves)
data/pull.js                   # offline script that generated data.json from beta.pokeapi.co
src/app.html
src/client.js                  # new HoudiniClient()
src/lib/connections.mjs        # connectionFromArray, copied from graphql-relay-js
src/components/Container.svelte  Display.svelte  DownButton.svelte  FavoritePreview.svelte
src/components/FavoritesContainer.svelte  Icon.svelte  MoveDisplay.svelte  Panel.svelte
src/components/Shimmer.svelte  SpeciesPreview.svelte  SpeciesPreviewNumber.svelte
src/components/SpeciesPreviewPlaceholder.svelte  Sprite.svelte  UpButton.svelte  index.js
src/routes/[[id]]/+page.js     # load(): validates id 1..151, returns load_Info({event, variables})
src/routes/[[id]]/+page.svelte
src/routes/[[id]]/Info.gql
src/routes/[[id]]/ToggleFavorite.gql
src/routes/graphql/+server.js  # POST handler: graphql.execute(schema, parse(query), variables)
src/routes/graphql/schema.js   # createSchema(typeDefs + resolvers)
src/routes/graphql/schema.graphql
src/routes/graphql/data/data.js (396 KB)  data/pull.js
static/favicon.png  static/styles/colors.css  static/styles/elements.css
```

The starter branch `svelte` differs only in where documents live (all under `src/graphql/`, fragments split into
`src/graphql/fragments/{FavoritePreview,MoveDisplay,SpeciesPreview,SpriteInfo}.gql`, query files `Info.gql` and
`ToggleFavorite.gql`) and in `src/client.js`, which sets `url: 'http://localhost:5173/graphql'`. It has no `@paginate`
pageInfo, no `@loading` directives, and no `[[id]]/+page.js` server load of `Info` (that arrived in the final branch).

### A.2 React version — `intro` branch `react-final` (`/tmp/hv-research/intro-react-final`)

```
README.md  .graphqlrc.yaml  houdini.config.js  package.json  pnpm-lock.yaml  pnpm-workspace.yaml
tsconfig.json  vite.config.ts
data/data.json   data/pull.js
public/favicon.png  public/styles/{colors,elements,pokedex}.css
src/+app.d.ts      # App.Session, *.css module decls
src/+client.tsx    # export default new HoudiniClient()
src/+index.tsx     # HTML shell + ErrorBoundary (class component)
src/app.css        # tailwind entry
src/components/Container.tsx  Display.tsx  DownButton.tsx  FavoritePreview.tsx
src/components/FavoritesContainer.tsx  Icon.tsx  MoveDisplay.tsx  Panel.tsx  Shimmer.tsx
src/components/SpeciesPreview.tsx  SpeciesPreviewNumber.tsx  SpeciesPreviewPlaceholder.tsx
src/components/Sprite.tsx  UpButton.tsx  index.ts
src/routes/[[id]]/+error.tsx     # ErrorProps -> renders errors[].message in the left panel
src/routes/[[id]]/+layout.gql    # query Favorites
src/routes/[[id]]/+layout.tsx    # LayoutProps -> favorites bar
src/routes/[[id]]/+page.gql      # query Info
src/routes/[[id]]/+page.tsx      # PageProps -> Info, Info$handle
src/server/+schema.ts            # graphql-yoga createSchema: typeDefs + resolvers + delay arg
src/server/connections.ts
src/server/data/data.js (396 KB)
```

Tutorial docs (verbatim source of the narrative): `houdini/docs/svelte/01-your-first-app/{00-getting-started,01-queries,02-fragments,03-mutations,04-pagination}.mdx`
and `houdini/docs/react/00-your-first-app/{00-getting-started,01-queries,02-fragments,03-mutations,04-pagination}.mdx`.

---

## B. FEATURE INVENTORY

The app is a **single-route** app (`/[[id]]`, optional param defaulting to 1) plus one layout. There is **no Pokémon
list/index route** — the `pokemon(first, after)` connection exists in the schema but **no document uses it** (verified by
grep across both final branches).

| # | Feature | Route | Components | Operation(s) |
|---|---------|-------|-----------|--------------|
| 1 | Species detail (name, dex number, flavor text, front sprite) for `id` | `/[[id]]` (`/` → id 1) | `+page.svelte`/`+page.tsx`, `Panel`, `Display`, `Sprite` | `query Info($id: Int! = 1)` |
| 2 | Id validation, 400 outside 1..151 | `/[[id]]` | Svelte `+page.js` load; React `+error.tsx` via GraphQLError | none |
| 3 | Prev/next species navigation (disabled at id 1) | `/[[id]]` | `nav` in page, React `<Link to="/[[id]]" params={{id}}>`, Svelte `<a href>` | reuses `Info` |
| 4 | Evolution chain (up to 3 forms) with placeholders for missing forms | `/[[id]]` | `SpeciesPreview`, `SpeciesPreviewNumber`, `SpeciesPreviewPlaceholder`, `Sprite` | `evolution_chain { ...SpeciesPreview }` |
| 5 | Move browser, one move per page, up/down arrows | `/[[id]]` | `MoveDisplay`, `UpButton`, `DownButton` | `moves(first: 1) @paginate(mode: SinglePage)` inside `Info` |
| 6 | Move details: name, accuracy, power, PP, type, learn method/level | `/[[id]]` | `MoveDisplay` | `...MoveDisplay` fragment |
| 7 | Favourite toggle (star button, disabled while mutation in flight) | `/[[id]]` | page `button#favorite` + `Icon name="star"` | `mutation ToggleFavorite($id: Int!)` |
| 8 | Favourites bar (horizontal list, "No Favorites Selected" empty state) | layout (React) / page (Svelte) | `FavoritesContainer`, `FavoritePreview` | `favorites @list(name: "FavoriteSpecies")` |
| 9 | Live favourite list update after toggle (no refetch) | layout + page | same | `...FavoriteSpecies_toggle` list fragment inside the mutation payload |
| 10 | Loading shimmers (sprite, name, dex number, flavor text, moves, favourites, evolution placeholders) | all | `Shimmer`, `isPending()` checks | `@loading` / `@loading(count: n)` directives |
| 11 | Delayed navigation loading demo (React only) | `/[[id]]` | page | `species(id: $id, delay: 500)` argument on the local API |
| 12 | Error screen for unknown id (`No Pokémon found with id 152`) | `/[[id]]` | React `+error.tsx`; Svelte SvelteKit error page | thrown `GraphQLError` |

Not features of this example (present in schema, unused): `pokemon` connection, `Species.base_stats`, `Species.types`,
`SpeciesMove` paging beyond first page, `Subscription.speciesFavoriteToggled`, `totalCount`.

---

## C. EXACT GRAPHQL DOCUMENTS

### C.1 React final — `src/routes/[[id]]/+page.gql`

```graphql
query Info($id: Int! = 1) @loading {
	species(id: $id, delay: 500)  {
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

### C.2 React final — `src/routes/[[id]]/+layout.gql`

```graphql
query Favorites @loading {
	favorites @list(name: "FavoriteSpecies") {
		id
		...FavoritePreview
	}
}
```

### C.3 React final — mutation, inline in `src/routes/[[id]]/+page.tsx:17`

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

### C.4 Svelte final — `src/routes/[[id]]/Info.gql` (favourites still live on the page here)

```graphql
query Info($id: Int! = 1) @loading {
	species(id: $id) {
		id
		pokedexNumber
		name
		flavor_text
		favorite
		evolution_chain @loading(count: 3) {
			id
			...SpeciesPreview
		}
		...SpriteInfo

		moves(first: 1) @paginate(mode: SinglePage) @loading(count: 1) {
			edges @loading(count: 3) {
				node @loading {
					...MoveDisplay @loading
				}
			}
			pageInfo {
				hasNextPage
				hasPreviousPage
				startCursor
				endCursor
			}
		}
	}
	favorites @list(name: "FavoriteSpecies") {
		id
		...FavoritePreview
	}
}
```

### C.5 Svelte final — `src/routes/[[id]]/ToggleFavorite.gql`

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

### C.6 Svelte starter — fragments as standalone files (`src/graphql/fragments/*.gql`)

```graphql
# SpriteInfo.gql
fragment SpriteInfo on Species {
	name
	sprites {
		front
	}
}
```
```graphql
# SpeciesPreview.gql
fragment SpeciesPreview on Species {
	name
	id
	pokedexNumber
	...SpriteInfo
}
```
```graphql
# MoveDisplay.gql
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
# FavoritePreview.gql
fragment FavoritePreview on Species {
	id
	pokedexNumber
	name
	sprites {
		front
	}
}
```

In both final branches these four fragments are instead declared **inline, colocated with the component that uses
them**, via the `graphql()` tagged template. Verbatim React (`src/components/Sprite.tsx:16`):

```graphql
fragment SpriteInfo on Species @loading {
	name
	sprites {
		front
	}
}
```
`SpeciesPreview.tsx:17`, `MoveDisplay.tsx:27`, `FavoritePreview.tsx:11` contain the same documents as C.6 with
`@loading` appended to the fragment name line; React's `SpeciesPreview` reorders fields to `name, id, pokedexNumber`.

### C.7 Fragment reuse map (identical in both branches)

| Fragment | On type | Declared in | Consumed by |
|---|---|---|---|
| `SpriteInfo` | `Species` | `Sprite.svelte` / `Sprite.tsx` | `query Info` (directly) **and** `fragment SpeciesPreview` |
| `SpeciesPreview` | `Species` | `SpeciesPreview.svelte` / `.tsx` | `query Info` → `species.evolution_chain` |
| `MoveDisplay` | `SpeciesMove` | `MoveDisplay.svelte` / `.tsx` | `query Info` → `species.moves.edges.node` |
| `FavoritePreview` | `Species` | `FavoritePreview.svelte` / `.tsx` | `favorites @list(name: "FavoriteSpecies")` (Svelte: in `Info`; React: in `query Favorites` / `+layout.gql`) |
| `FavoriteSpecies_toggle` | `Species` | **generated by the compiler** from `@list(name: "FavoriteSpecies")` | `mutation ToggleFavorite` payload → `toggleFavorite.species` |

`FavoriteSpecies_toggle` is the only fragment not written by hand: the `@list(name: X)` directive produces list
operations `X_insert`, `X_remove`, `X_toggle`, which are referenced as `...X_toggle` in a mutation payload.
`docs/react/00-your-first-app/03-mutations.mdx:171` documents the convention.

---

## D. SCHEMA

The documents above are valid only against the app's bundled schema. Full SDL, verbatim from
`intro-svelte-final/src/routes/graphql/schema.graphql`:

```graphql
scalar Map

type Query {
	pokemon(first: Int, after: String): SpeciesConnection!
	species(id: Int!): Species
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
            Fighting Psychic Rock Steel Ice Ghost Dragon }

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

Difference in the React version (`src/server/+schema.ts`): `species(id: Int!, delay: Int): Species` (extra `delay`
argument used by `+page.gql` and implemented in the resolver), and the `Type` enum additionally contains `Dark`.
React implements the API in-process with `graphql-yoga` `createSchema` (`createSchema({ typeDefs, resolvers })`) and
serves it through `houdini-adapter-auto` in `vite.config.ts`; Svelte serves it from a SvelteKit `+server.js` route with
`graphql.execute`.

Resolvers worth copying: `Species.pokedexNumber = id`, `Species.name` capitalised, `Species.types` capitalised,
`Species.favorite` computed from a module-level `favorites: number[]`, `Species.evolution_chain` maps `evo_chain` ids,
`Species.moves` maps `data.moves[name]` into `move` and wraps it with `connectionFromArray`
(`src/server/connections.ts`, copied from graphql-relay-js). Data file shape:
`{ species: [{ name, id, evo_chain: number[], flavor_text, types: string[], sprites: {front, back}, moves: [{learned_at, method, name}], base_stats }], moves: { "<name>": { accuracy, pp, power, name, type } } }`, 151 species, 165 moves.

**Public endpoint check.** `https://graphql-pokeapi.graphcdn.app/` responds 200 to introspection; the SDL I dumped is at
`/tmp/hv-research/pokedex-schema.graphql` (163 lines, types `Pokemon`, `BaseList`, `BaseResponse`, `JSON`, `JSONObject`,
…). It contains **zero** of `SpeciesConnection`, `SpeciesMove`, `SpeciesSprites`, `ToggleFavorite`, `pokedexNumber`
(grep count 0), so it cannot serve this app. `https://graphql-pokeapi.vercel.app/api/graphql` also responds 200.
`https://beta.pokeapi.co/graphql/v1beta` is referenced only in `data/pull.js`.

---

## E. HOUDINI CONFIG

Svelte final (`intro-svelte-final/houdini.config.js`) verbatim:

```js
/// <references types="houdini-svelte">

/** @type {import('houdini').ConfigFile} */
const config = {
	url: '/graphql',
	schemaPath: './src/routes/graphql/schema.graphql',
	include: 'src/**/*.{svelte,gql,js}',
	exclude: 'src/routes/graphql/schema.graphql',
	plugins: {
		'houdini-svelte': {}
	}
}

export default config
```

React final (`intro-react-final/houdini.config.js`) verbatim:

```js
/// <references types="houdini-react">
/** @type {import('houdini').ConfigFile} */
const config = {
	plugins: {
		"houdini-react": {},
	},
	types: {
		SpeciesMove: {
			keys: ["name"],
		},
	},
};

export default config;
```

React relies on conventions instead of `url`/`schemaPath`: `src/+client.tsx` for the client and `src/server/+schema.ts`
for the schema. The `types.SpeciesMove.keys: ["name"]` cache-key override is required because `SpeciesMove` has no `id`
and the same move name appears across species; the Svelte config does **not** set it (**INFERRED**: this is a
React-only fix; the Svelte branch shows stale-move artifacts when paging between species that share moves).

`intro-svelte-final/svelte.config.js` sets the alias `$houdini -> ./.houdini` and `~ -> ./src`, which explains the
import paths used in the Svelte sources. React uses `$houdini` resolved by `houdini/vite` in `vite.config.ts`:

```ts
export default defineConfig({
	plugins: [houdini({ adapter }), tailwindcss(), react()],
})
```
with `import adapter from 'houdini-adapter-auto'` and `import houdini from 'houdini/vite'`.

`.graphqlrc.yaml` (React final; Svelte final additionally lists `./src/routes/graphql/schema.graphql`):

```yaml
projects:
    default:
        schema:
            - .houdini/graphql/schema.graphql
        documents:
            - '**/*.gql'
            - '**/*.jsx'
            - .houdini/graphql/documents.gql
```

**No `.env` file exists in any branch** and no environment variables are read anywhere in either app. Pinned versions
(Svelte final): `houdini 2.0.1`, `houdini-core 2.0.1`, `houdini-svelte 3.0.1`, `svelte ^5.56.3`, `@sveltejs/kit ^2.63.1`,
`graphql-yoga ^3.5.1`. React final: `houdini 2.0.1`, `houdini-react 2.0.2`, `houdini-adapter-auto ^2.0.0`, `react ^19.2.7`,
`graphql-yoga ^5.21.2`, `tailwindcss ^4.3.0`, `vite ^8.0.16`.

---

## F. RUNTIME / COMPONENT CODE

### F.1 Plain query page + pagination + mutation (React, `src/routes/[[id]]/+page.tsx`, abridged to the data-facing lines)

```tsx
import { graphql, useMutation, Link, isPending } from "$houdini";
import type { PageProps } from "./$types";

const toggleFavoriteMutation = graphql(`
  mutation ToggleFavorite($id: Int!) {
    toggleFavorite(id: $id) {
      species { id  favorite  ...FavoriteSpecies_toggle }
    }
  }
`);

export default function Page({ Info, Info$handle }: PageProps) {
  const species = Info.species;
  const isLoading = isPending(species);
  const [toggleFavorite, pending] = useMutation(toggleFavoriteMutation);
  const pokedexNumber = !species || isLoading || isPending(species.pokedexNumber)
    ? "-" : species.pokedexNumber;
  const moves = species?.moves.edges ?? [];
  const firstMove = moves[0]?.node;
  const pageInfo = isLoading ? null : species?.moves.pageInfo;

  return (
    <Container>
      <Panel side="left">
        <button id="favorite" disabled={pending}
          onClick={() => species && !isPending(species.id) &&
            toggleFavorite({ variables: { id: species.id } })}>
          <Icon id="favorite-star" name="star"
            style={!isLoading && !isPending(species?.favorite) && species?.favorite
              ? { fill: "goldenrod", stroke: "goldenrod" } : undefined} />
        </button>
        <Sprite id="species-sprite" species={species ?? null} />
        ...
      </Panel>
      <Panel side="right">
        <div id="move-controls">
          <UpButton disabled={!pageInfo?.hasPreviousPage}
            onClick={() => { if (isLoading) return; Info$handle.loadPrevious?.(); }} />
          <DownButton disabled={!pageInfo?.hasNextPage}
            onClick={() => { if (isLoading) return; Info$handle.loadNext?.(); }} />
        </div>
        <nav>
          <Link to="/[[id]]" params={{ id: pokedexNumber - 1 }} disabled={pokedexNumber <= 1}>previous</Link>
          <Link to="/[[id]]" params={{ id: pokedexNumber + 1 }}>next</Link>
        </nav>
      </Panel>
    </Container>
  );
}
```

### F.2 Fragment-consuming child (React, `src/components/Sprite.tsx`, complete)

```tsx
import { useFragment, graphql, isPending } from "$houdini";
import type { SpriteInfo } from "$houdini";
import { Shimmer } from "./Shimmer";

export function Sprite({ species, id, className }: {
	species: SpriteInfo | null; id?: string; className?: string;
}) {
	const info = useFragment(
		species,
		graphql(`
			fragment SpriteInfo on Species @loading {
				name
				sprites { front }
			}
		`),
	);

	return (
		<div id={id} className={`sprite${className ? ` ${className}` : ""}`}>
			{!info || isPending(info) ? (
				<Shimmer width="90%" height="90%" radius="5px" background="transparent" />
			) : (
				<img className="h-full" src={info.sprites.front} alt={`${info.name} sprite`} />
			)}
		</div>
	);
}
```

### F.3 Nested fragment (React, `src/components/SpeciesPreview.tsx`, complete)

```tsx
import { useFragment, graphql, Link, isPending } from "$houdini";
import type { SpeciesPreview as SpeciesPreviewFragment } from "$houdini";
import { Sprite } from "./Sprite";
import { Display } from "./Display";
import { SpeciesPreviewNumber } from "./SpeciesPreviewNumber";
import { SpeciesPreviewPlaceholder } from "./SpeciesPreviewPlaceholder";

export function SpeciesPreview({ species, number }: {
	species: SpeciesPreviewFragment; number: number;
}) {
	const data = useFragment(species, graphql(`
		fragment SpeciesPreview on Species @loading {
			name
			id
			pokedexNumber
			...SpriteInfo
		}
	`));

	if (!data) return null;
	if (isPending(data)) return <SpeciesPreviewPlaceholder number={number} loading />;

	return (
		<Link to="/[[id]]" params={{ id: data.pokedexNumber }} className="no-underline">
			<SpeciesPreviewNumber value={number} />
			<Sprite species={data} className="h-[102px] w-[102px]" />
			<Display>{data.name}</Display>
		</Link>
	);
}
```

### F.4 Fragment-consuming child, list mutation target (React, `src/components/FavoritePreview.tsx`, complete)

```tsx
import { useFragment, graphql, isPending } from "$houdini";
import type { FavoritePreview as FavoritePreviewFragment } from "$houdini";

export function FavoritePreview({ species }: { species: FavoritePreviewFragment }) {
	const data = useFragment(species, graphql(`
		fragment FavoritePreview on Species @loading {
			id
			pokedexNumber
			name
			sprites { front }
		}
	`));

	return isPending(data) ? null : (
		<a href={`/${data.pokedexNumber}`} className="flex flex-col no-underline h-full">
			<img src={data.sprites.front} alt={`${data.name} sprite`} className="h-full w-auto" />
		</a>
	);
}
```

### F.5 Svelte equivalents (same component, different primitives)

`src/components/Sprite.svelte`, complete script block:

```svelte
<script>
	import { fragment, graphql, isPending } from '$houdini'
	import Shimmer from './Shimmer.svelte'

	let { species, id } = $props()

	const info = $derived(
		fragment(species, graphql(`
		fragment SpriteInfo on Species @loading {
			name
			sprites { front }
		}
	`))
	)
</script>

{#if !$info || isPending($info)}
	<div {id} class="sprite"><Shimmer width="90%" height="90%" radius="5px" background="transparent" /></div>
{:else}
	<div {id} class="sprite"><img src={$info.sprites.front} alt="{$info.name} sprite" height="100%" /></div>
{/if}
```

`src/routes/[[id]]/+page.js` (Svelte server load, complete) — the query is fetched during SSR and delivered as a prop:

```js
import { error } from '@sveltejs/kit'
import { load_Info } from '$houdini'

export async function load(event) {
	const id = event.params.id ? parseInt(event.params.id) : 1
	if (id < 1 || id > 151) {
		throw error(400, 'id must be between 1 and 151')
	}
	return await load_Info({ event, variables: { id } })
}
```

`src/routes/[[id]]/+page.svelte` consumes it as `let { data } = $props()`, `const Info = $derived(data.Info)`,
`const species = $derived($Info.data?.species)`, `new ToggleFavoriteStore()` then
`toggleFavorite.mutate({ id: species.id })`, and paginates with the store methods
`Info.loadPreviousPage()` / `Info.loadNextPage()` (contrast with React's `Info$handle.loadPrevious/loadNext`).

---

## G. FRAMEWORK DIFF

| Concern | Svelte (`houdini-svelte` 3.0.1) | React (`houdini-react` 2.0.2) |
|---|---|---|
| Plugin config | `plugins: { 'houdini-svelte': {} }` + `url`, `schemaPath`, `include`, `exclude` | `plugins: { 'houdini-react': {} }` + `types.SpeciesMove.keys`; url/schema by convention |
| Schema source | `schemaPath: ./src/routes/graphql/schema.graphql` | `src/server/+schema.ts` (`graphql-yoga createSchema`) |
| Client setup | `src/client.js` → `new HoudiniClient()` | `src/+client.tsx` → `new HoudiniClient()` |
| Dev server / routing | SvelteKit (`@sveltejs/kit`), `[[id]]` optional param, `+page.js` load | `houdini-adapter-auto` + `houdini/vite` Vite router, `[[id]]` route pattern |
| Route query binding | `.gql` file + `load_Info({ event, variables })` in `+page.js`; store from `data.Info` | `+page.gql` + generated `PageProps`; plugin passes `Info` and `Info$handle` props |
| Layout query | none (favourites are in `Info.gql`) | `+layout.gql` (`query Favorites`) + `LayoutProps` |
| Fragment primitive | `fragment(propValue, graphql(...))` wrapped in `$derived(...)`, read as `$info` | `useFragment(propValue, graphql(...))`, plain value |
| Query primitive | generated store class (`InfoStore`) or `load_Info`; methods `loadNextPage`/`loadPreviousPage` | generated route props; handle object `Info$handle` with `loadNext`/`loadPrevious`/`data` |
| Imperative query hook | n/a (stores) | `useQuery`, `useQueryHandle` (available, unused in this app) |
| Mutation | `new ToggleFavoriteStore()`, `store.mutate({ id })`, `$store.fetching` | `const [toggleFavorite, pending] = useMutation(doc)`, `toggleFavorite({ variables: { id } })` |
| Loading detection | `isPending(value)`, `!$store.data`, `$store.fetching` | `isPending(value)` |
| Navigation links | plain `<a href>` with `class="disabled"` | `<Link to="/[[id]]" params={{ id }} disabled={...}>` |
| Error rendering | SvelteKit `throw error(400, ...)`; no page-level error component | `+error.tsx` with `ErrorProps.errors[]`; server throws `GraphQLError` |
| Styling | per-component `<style>` + `static/styles/*.css` | Tailwind 4 utility classes + `public/styles/*.css` + inline styles |
| Slot/children API | `{#snippet left()}`, `{@render left()}` | `<Panel side="left">` + `React.Children.toArray` discovery |
| Reactive derived state | `$derived(...)` | plain expressions / `.map()` in render |
| Directives used | `@loading`, `@loading(count:)`, `@paginate(mode: SinglePage)`, `@list(name:)` | same, but `@loading(count:)` only on `edges` |
| Paginated store reach | store method on the query store (`Info.loadNextPage()`) | handle prop (`Info$handle.loadNext()`) |
| SSR data loading | yes (`load_Info` runs server-side) | adapter-dependent; app renders route queries during SSR |
| Subscription support | store classes exist (`stores/subscription.ts`) | `useSubscription` exists; unused by this app |

Framework-agnostic core (shared by both, from `packages/houdini-core` + `houdini/runtime`): document parsing/validation,
artifact/codegen, normalized cache + list (`@list`) operations, `@paginate` page bookkeeping, `isPending` walking,
query/mutation/subscription document stores, client + plugins, and the artifact manifest. Only the binding layer
(store-as-reactive / hook) differs.

---

## H. VUE PORT REQUIREMENTS

Checklist of behaviours the example needs, with the minimal call-site shape we should target. Names are proposals; the
semantics are the requirement.

**1. Compiler / codegen**
- [ ] Load `.graphql`/`.gql` files and `graphql()` tagged templates inside `.vue` `<script setup>`.
- [ ] Enforce unique operation names (`Info`, `Favorites`, `ToggleFavorite`) and reject anonymous operations.
- [ ] Extract fragments declared in components and **auto-inject** them into parent selections; error when a fragment
      used by a child is not reachable from any route document.
- [ ] Generate typed artifacts: per-query result type, per-fragment masked type, `FavoriteSpecies_toggle` list fragment.
- [ ] Support directives `@loading`, `@loading(count: Int)`, `@paginate(mode: SinglePage)`, `@list(name: String!)`.
- [ ] Cache key config `types: { SpeciesMove: { keys: ['name'] } }` (required for correct move paging).

**2. Query (route-level and imperative)** — the page needs `data`, `fetching`, pagination callbacks and a stable
identity across id changes:
```vue
<script setup lang="ts">
import { graphql, useQuery, isPending } from '$houdini'
import InfoQuery from './+page.gql'          // or: const InfoQuery = graphql(`query Info ...`)
const props = defineProps<{ id: number }>()
const Info = useQuery(InfoQuery, () => ({ id: props.id }))
const species = computed(() => Info.data.value?.species)
const loading = computed(() => !species.value || isPending(species.value))
</script>
```
- [ ] `useQuery` returns reactive `{ data, fetching, variables, loadNext, loadPrevious, pageInfo, refetch }`.
- [ ] Re-fetch when reactive variables change; keep previous data visible while pending (needed for shimmer overlap).
- [ ] Fragment-masked data: `species` here is a mask reference, not the raw object.

**3. Fragment**
```vue
<script setup lang="ts">
const props = defineProps<{ species: SpriteInfo | null }>()
const info = useFragment(() => props.species, graphql(`
  fragment SpriteInfo on Species @loading { name  sprites { front } }
`))
</script>
<template>
  <Shimmer v-if="!info || isPending(info)" />
  <img v-else :src="info.sprites.front" :alt="`${info.name} sprite`" />
</template>
```
- [ ] Must be reactive to prop identity changes (Svelte needed `$derived(fragment(...))`; React re-invokes each render).
- [ ] Returns `null`/undefined when the parent did not select the fragment (masking), and a masked object otherwise.
- [ ] Supports fragments containing fragments (`SpeciesPreview` → `SpriteInfo`) with correct nested masking.
- [ ] Parent passes its masked object straight into the child (`<Sprite :species="data" />`).

**4. Mutation**
```ts
const [toggleFavorite, pending] = useMutation(ToggleFavoriteMutation)   // doc from a .gql file or graphql()
await toggleFavorite({ variables: { id: species.id } })
```
- [ ] Tuple/`{ mutate, pending }` shape with a boolean pending flag for `disabled`.
- [ ] Writes `favorite` back into the cache from the payload (`species { id favorite }`).
- [ ] Applies the generated list fragment `...FavoriteSpecies_toggle` so the favourites list updates without refetch.

**5. Pagination**
```ts
Info.loadNext()         // moves(first: 1) @paginate(mode: SinglePage) -> replaces the current edge
Info.loadPrevious()
Info.pageInfo.value?.hasNextPage      // from species.moves.pageInfo
```
- [ ] Cursor bookkeeping per paginated field path; `SinglePage` replaces rather than appends; the arrow buttons
      disable from `pageInfo.hasNextPage` / `hasPreviousPage`.
- [ ] Cached pages are reused: clicking back and forth must not refetch already-seen pages (tutorial: "You should only
      see network requests being sent when loading a move we haven't seen before").

**6. List operations**
- [ ] `@list(name: "FavoriteSpecies")` registers a list; `...FavoriteSpecies_toggle` in a mutation payload inserts or
      removes the object. `_insert` / `_remove` also generated.

**7. Loading**
- [ ] `isPending(anyValue)` recursively detects loading state at any depth and is safe on `null`/masked values.
- [ ] `@loading(count: n)` marks list slots as pending so placeholders render; component code then uses
      `isPending(x)` (as in `SpeciesPreview` → `SpeciesPreviewPlaceholder`).

**8. Routing / links**
- [ ] `<Link to="/[[id]]" :params="{ id }" :disabled="id <= 1">` resolving params into the concrete URL, plus a
      `disabled` state that suppresses navigation but still renders.
- [ ] The Vue router must accept an optional param route `/[[id]]` (defaults to 1) and a route-level error path.

**9. Errors**
- [ ] GraphQL errors from a route query surface as a route error view showing `errors[].message`
      (React `+error.tsx`), and an out-of-range id yields a 400-equivalent view.
- [ ] A top-level error boundary renders "Something went wrong." (`src/+index.tsx`).

**10. Server / data**
- [ ] A local `/graphql` endpoint with the SDL in section D, `connectionFromArray`, and the 151-species dataset;
      the Vue port needs this fixture to be 1:1 reproducible. React's `delay: 500` argument is optional but is what
      makes the delayed-loading shimmers visible.
- [ ] `useQuery` must work during SSR if the Vue app is SSR-rendered; the Svelte version explicitly loads `Info` in
      `+page.js` so the first paint has data. **INFERRED** for a Vite/SPA Vue port: client-only fetching is acceptable
      and `isPending` covers the first render.

**Must be verified before the port is called 1:1** (I could not observe these): the exact
`.houdini` generated artifact names/shapes (not committed to the repo), the precise `@loading(count:)` runtime effect on
`isPending`, and whether the React adapter's route query is fetched on the server or the client.

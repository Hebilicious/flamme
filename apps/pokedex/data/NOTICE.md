# Fixture dataset provenance

`data/pokeapi.json` is **generated** by `data/generate.ts` and committed, so the fixture API has a
stable dataset and the app has something to render offline.

## Where the data comes from

- **PokeAPI** (<https://pokeapi.co>) is the source of every value: species names and English display
  names, National Pokédex numbers 1..1025 (every species through Gen 9), types, base stats, height
  (decimetres), weight (hectograms), the generation a species was introduced in, one English flavour
  line per species, evolution families, move sets with their learn method and level, and each move's
  type, power, accuracy and PP.
- `data/pokeapi.json` is the committed **fixture**: that extraction in a compact encoding, documented
  in `data/compact.ts` (interned learn details and generation masks, one move name table, integer ids
  for the moves, learn methods and types, and one tuple per species). It is the only data file the
  repository holds for the app: the app-shaped dataset, with its local sprite paths and its stat record
  in render order, is derived from it at import by `server/dataset.ts`, so the two can never disagree.
  `generate --dump` writes that expanded form to `data/dataset.json` (gitignored) for inspection.
- A learnset is stored **per generation**, because it is per game rather than per species: Bulbasaur
  learns 23 moves in Red/Blue and 48 in Scarlet/Violet. The generation of a version group is PokeAPI's
  own (`/version-group/{name}`), fetched and cached like every other response, never a table this
  generator keeps in step by hand.
- `data/.cache/` holds the raw responses keyed by URL. It is gitignored and is what makes `--fetch`
  re-runnable offline: a second run replays the cache instead of the network. Deleting it only costs
  one fetch.
- **Sprites** are downloaded from the PokeAPI sprite mirror
  (<https://github.com/PokeAPI/sprites>, `sprites/pokemon/` and `sprites/pokemon/back/`) into
  `apps/pokedex/public/sprites/`, one front and one back PNG per species, plus a placeholder and a
  `manifest.json` recording the byte size of every file. They are vendored so the app works with the
  network off; the set is about 1.9 MB (2051 files of about 1 KB each).

## Rights

Pokémon names, sprites and game data are trademarks and copyright of Nintendo, Creatures Inc. and
GAME FREAK inc. This app is a non-commercial technical demonstration: it vendors the data and the
sprites to show an offline-first client and claims no rights in them. The sprite files come from the
fan-maintained mirror above; check its terms before reusing them anywhere public.

## Regenerating

```bash
pnpm --filter ./apps/pokedex generate              # decode + derive the committed fixture, report
pnpm --filter ./apps/pokedex generate -- --dump    # also write the expanded data/dataset.json
pnpm --filter ./apps/pokedex generate:fetch        # refresh the fixture AND the sprites (network)
pnpm --filter ./apps/pokedex generate:report       # print the footprints
```

`apps/pokedex/server/test/dataset.test.ts` pins the decoded dataset (whole records for Ditto,
Bulbasaur's Gen 1 and Gen 9 learnsets, and Mew's Gen 8) and the generation rule, and
`apps/pokedex/server/test/compact.test.ts` fails when the fixture stops round-tripping or outgrows its
size budget, and `apps/pokedex/server/test/sprites.test.ts` fails when a sprite the dataset points at
is missing or when the set outgrows its budget.

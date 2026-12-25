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

## Items and Pokémon Champions

`data/pokedex-items.json`, `public/items.webp` and `data/pokedex-champions.json` are written by
`data/build-items.ts` from PokeAPI's CSV tables and item sprites, at the commits it pins.

- **Items**: 1,051 of PokeAPI's 2,223. Left out are unused items, technical machines, Dynamax
  crystals, machine materials, species candies, picnic gear and data cards. Seven sprites are corrupt
  upstream and show the missing-sprite tile.
- **Pokémon Champions**: 254 species, of which PokeAPI has move lists for 207. The other 47 report
  `MovesPending`.
- **Allowed items**: PokeAPI does not record these. The list in `data/build-items.ts` is Serebii's
  (<https://www.serebii.net/pokemonchampions/items.shtml>), plus the four Mega Stones Regulation Set
  M-D added on 2 December 2026. It needs updating when the regulation changes after 3 March 2027.

## Rights

Pokémon names, sprites and game data are trademarks and copyright of Nintendo, Creatures Inc. and
GAME FREAK inc. This app is a non-commercial technical demonstration: it vendors the data and the
sprites to show an offline-first client and claims no rights in them. The sprite files come from the
fan-maintained mirror above; check its terms before reusing them anywhere public.

## Regenerating

```bash
moon run pokedex:generate              # decode + derive the committed fixture, report
moon run pokedex:generate -- --dump    # also write the expanded data/dataset.json
moon run pokedex:generate-fetch        # refresh the fixture AND the sprites (network)
moon run pokedex:generate-report       # print the footprints
```

`apps/pokedex/server/test/dataset.test.ts` pins the decoded dataset (whole records for Ditto,
Bulbasaur's Gen 1 and Gen 9 learnsets, and Mew's Gen 8) and the generation rule, and
`apps/pokedex/server/test/compact.test.ts` fails when the fixture stops round-tripping or outgrows its
size budget, and `apps/pokedex/server/test/sprites.test.ts` fails when a sprite the dataset points at
is missing or when the set outgrows its budget.

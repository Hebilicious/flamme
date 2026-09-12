# Fixture dataset provenance

`data/dataset.json` is **generated** by `data/generate.ts` and committed so the
fixture API has a stable dataset. It is an independent reimplementation written
for interoperability testing:

- Nothing is copied from Houdini's `intro` example (which publishes no license),
  from PokéAPI, or from the games. There is no vendored copy of any third-party
  data file.
- Species names and National Pokédex numbers 1..151 are factual identifiers and
  the interoperability surface the example's documents display.
- Flavour text, types, base stats, move sets and evolution chains are produced
  deterministically by the seeded PRNG in `data/generate.ts` from hand-authored
  tables in that file. Flavour text is composed from original templates; move
  names are invented for this fixture.
- `sprites.front` / `sprites.back` are URLs pointing at the public PokéAPI
  sprite mirror (<https://github.com/PokeAPI/sprites>). Only URLs are stored; no
  image bytes are vendored. The images are copyright The Pokémon Company, and
  Pokémon names are trademarks of Nintendo.
- `server/schema.graphql`, the resolvers and the cursor pagination are
  independent implementations of the example's documented shape (type, field and
  argument names are reproduced because they are the interface the documents
  need). The out-of-range error message `No Pokémon found with id N` is kept
  because client behaviour depends on it.

Regenerate the committed file with:

```
pnpm --filter ./apps/pokedex generate
```

`apps/pokedex/server/test/dataset.test.ts` fails when `dataset.json` drifts from
a fresh generation.

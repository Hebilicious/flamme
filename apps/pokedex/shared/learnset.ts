/**
 * The learnset's generation rule, in one place.
 *
 * A species' moves are partitioned by generation, because a learnset is per game rather than per
 * species: Bulbasaur learns 23 moves in Red/Blue and 48 in Scarlet/Violet. Two callers pick the
 * generation to show, and they have to agree:
 *
 * - the fixture API's `Species.moves(generation:)` resolver, when the argument is absent;
 * - the species screen, which reads the whole partitioned learnset in its one request and filters it
 *   locally by the generation chips' selection.
 *
 * "The newest generation" means the newest generation **the species appears in**, not the newest
 * generation that exists: 248 of the 1025 species (Caterpie, Metapod, the Gen 5 starters' evolutions
 * before Gen 9's remakes, ...) have no Gen 9 learnset at all, and a default of `9` would serve them an
 * empty move panel instead of their last games'.
 */

/**
 * The `generation` argument's "every generation" value.
 *
 * The species screen reads the whole partitioned learnset in its one request and filters it locally
 * when the generation chips change, so it has to be able to ask for all of it. Zero is not a
 * generation (the dex's are 1..9), so it is the one value that can mean "all of them" without
 * colliding with a real filter; an **absent** argument still means the newest generation, which is
 * what a client that does not care about the partition wants.
 */
export const EVERY_GENERATION = 0;

/** The newest generation a learnset covers, or `null` when it is empty. */
export function newestGeneration(
  entries: readonly { readonly generation: number }[],
): number | null {
  let newest: number | null = null;
  for (const entry of entries) {
    if (newest === null || entry.generation > newest) {
      newest = entry.generation;
    }
  }
  return newest;
}

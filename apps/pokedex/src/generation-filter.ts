/**
 * The generation the reader is looking at, in one place.
 *
 * Two screens read it, which is why it is not a field of either one:
 *
 * - the dex list's generation chips, which have always filtered the 1025 rows;
 * - the species page, whose learnset is **partitioned by generation** because a learnset is per game
 *   (Bulbasaur learns 23 moves in Red/Blue and 48 in Scarlet/Violet).
 *
 * `null` is "no choice", and both screens then use the newest generation the species appears in
 * (`shared/learnset.ts`) — the same default the fixture API answers with when no `generation` is
 * asked for, so the counter reads `3 / 48` for Bulbasaur without a request.
 *
 * The choice survives a navigation (the chips are on `/dex`, the learnset is on `/:id`) and is
 * deliberately not in the URL: it is one number, and the species screen never refetches for it. Its
 * one read carries every generation (`pages/[[id]]/+page.gql`), so a chip press is a local filter,
 * like the search box on the list, not a request.
 */
import { shallowRef } from 'vue';

/** The chosen generation, or `null` for the newest one each species appears in. */
export const selectedGeneration = shallowRef<number | null>(null);

/** Chooses a generation, or clears the choice with `null`. */
export function selectGeneration(generation: number | null): void {
  selectedGeneration.value = generation;
}

/** The chips' own toggle: choosing the generation that is already chosen clears it again. */
export function toggleGeneration(generation: number): void {
  selectedGeneration.value = selectedGeneration.value === generation ? null : generation;
}

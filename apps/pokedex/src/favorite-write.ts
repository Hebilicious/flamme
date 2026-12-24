/**
 * The favourite write, in one place: two documents and the composable that sends them.
 *
 * ## Two documents, one idempotent field
 *
 * Both documents call `setFavorite(id: $id, favorite: …)`, which **sets** the state instead of
 * flipping it: the same write twice is the same as the write once, so a replayed duplicate (a double
 * click, an offline queue drained after a reload, two tabs) cannot land on the opposite value. The
 * value itself is a literal in each document — `true` in `SetFavoriteOn`, `false` in
 * `SetFavoriteOff` — because a document is static and the *cache list operation* has to be static
 * too: `...FavoriteSpecies_insert` adds the species to the drawer's list when it is starred and
 * `...FavoriteSpecies_remove` takes it out when it is unstarred.
 *
 * ## Per-call outcomes through `useMutation`
 *
 * Both documents use `useMutation().mutateOutcome()` and `discard()`, so concurrent favourite
 * clicks each receive their own `confirmed` / `queued` / `parked` transition event and supersede
 * stale parked entries without importing `@flamme-graphql/local/vue` directly.
 */
import { useMutation } from '@flamme-graphql/vue';

import SetFavoriteOff from './SetFavoriteOff.gql';
import SetFavoriteOn from './SetFavoriteOn.gql';
import { clearDeviceMessage, setDeviceMessage } from './device-message.js';
import { withFavoriteFeedback } from './favorite-feedback.js';
import {
  confirmFavorite,
  favoriteEpoch,
  queueFavorite,
  rejectFavorite,
  requestFavorite,
  retryFavorite,
} from './favorite-machine.js';

/** What the caller of {@link useFavoriteWrite} gets. */
export interface FavoriteWrite {
  /**
   * The reader asked for this value: the machine's `request` transition, then the write. A request
   * for the value the machine already holds sends nothing.
   */
  write(id: number, favorite: boolean): Promise<void>;
  /** The reader asked to try the parked write again: `retry`, then the write of the parked value. */
  retry(id: number): Promise<void>;
}

/** One error's message, whatever shape it arrived in. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function useFavoriteWrite(): FavoriteWrite {
  const favoriteOn = useMutation(SetFavoriteOn);
  const favoriteOff = useMutation(SetFavoriteOff);

  /**
   * Sends one write through `useMutation().mutateOutcome()` and reports it to the machine.
   *
   * `made` is the machine's epoch at the request: a page load (a new module, or a test's reset) makes
   * the answer stale, and a stale answer is dropped rather than written into the new state.
   */
  async function send(id: number, favorite: boolean, made: number, seq: number): Promise<void> {
    const optimistic = { species: { id, favorite } };
    clearDeviceMessage('mutation');
    try {
      const write = favorite
        ? favoriteOn.mutateOutcome({
            variables: { id },
            optimistic: { setFavorite: optimistic },
          })
        : favoriteOff.mutateOutcome({
            variables: { id },
            optimistic: { setFavorite: optimistic },
          });
      void withFavoriteFeedback(id, () => write).catch(() => undefined);
      const outcome = await write;
      if (outcome.status === 'confirmed') {
        const answered = outcome.data?.setFavorite?.species?.favorite;
        confirmFavorite(id, typeof answered === 'boolean' ? answered : favorite, made, seq);
        return;
      }
      if (outcome.status === 'queued') {
        queueFavorite(id, made, seq);
        return;
      }
      if (outcome.status === 'failed') {
        const message = outcome.errors[0]?.message ?? 'Favorite update failed';
        rejectFavorite(id, message, null, made, seq);
        if (made === favoriteEpoch()) {
          setDeviceMessage({ id: 'mutation', testid: 'mutation-error', text: message });
        }
        return;
      }
      rejectFavorite(id, outcome.error.message, outcome.id, made, seq);
      if (made === favoriteEpoch()) {
        setDeviceMessage({ id: 'mutation', testid: 'mutation-error', text: outcome.error.message });
      }
    } catch (error) {
      const message = messageOf(error);
      rejectFavorite(id, message, null, made, seq);
      setDeviceMessage({ id: 'mutation', testid: 'mutation-error', text: message });
    }
  }

  /** Drops a queue entry the request supersedes, so a retried write is not delivered twice. */
  async function drop(entryId: string | null): Promise<void> {
    if (entryId !== null) {
      await favoriteOn.discard(entryId);
    }
  }

  return {
    async write(id, favorite) {
      const request = requestFavorite(id, favorite);
      if (!request.write) {
        return;
      }
      await drop(request.discard);
      await send(id, favorite, request.epoch, request.seq);
    },

    async retry(id) {
      const parked = retryFavorite(id);
      if (parked === null) {
        return;
      }
      await drop(parked.discard);
      await send(id, parked.favorite, parked.epoch, parked.seq);
    },
  };
}

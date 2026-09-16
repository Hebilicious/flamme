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
 * `...FavoriteSpecies_remove` takes it out when it is unstarred. A single document with a
 * `$favorite` variable could only carry one of the two, and `...FavoriteSpecies_toggle` would flip
 * the cached membership for an idempotent write — which is the class of bug this whole change is
 * about.
 *
 * ## The outcome is the transition event
 *
 * The write goes through the local store's own `mutate` (`useLocalFirst`) rather than `useMutation`,
 * because the state machine's `confirm`/`queue`/`reject` transitions *are* the outcome:
 * `confirmed` carries the server's answer (which the machine adopts even when it differs from the
 * request), `queued` says the local store owns the write and the answer is still coming, and
 * `parked` carries the refusal and the queue entry to retry. `useMutation` hands back only data and
 * an errors ref, and its outcome is behind a shared ref that two calls can overwrite.
 */
import { useLocalFirst } from '@flamme/local/vue';
import { graphql } from '$flamme';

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

/**
 * Stars a species: sets `favorite: true` on the server and inserts it into the cached
 * `FavoriteSpecies` list.
 */
const SetFavoriteOn = graphql(`
	mutation SetFavoriteOn($id: Int!) {
		setFavorite(id: $id, favorite: true) {
			species {
				id
				favorite
				...FavoriteSpecies_insert
			}
		}
	}
`);

/**
 * Unstars a species: sets `favorite: false` and removes it from the cached `FavoriteSpecies` list.
 */
const SetFavoriteOff = graphql(`
	mutation SetFavoriteOff($id: Int!) {
		setFavorite(id: $id, favorite: false) {
			species {
				id
				favorite
				...FavoriteSpecies_remove
			}
		}
	}
`);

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
  const local = useLocalFirst();

  /**
   * Sends one write through the local store and reports it to the machine. The caller has already
   * moved the machine to `writing`, so the three outcomes map onto the three transitions.
   *
   * `made` is the machine's epoch at the request: a page load (a new module, or a test's reset) makes
   * the answer stale, and a stale answer is dropped rather than written into the new state.
   */
  async function send(id: number, favorite: boolean, made: number, seq: number): Promise<void> {
    const optimistic = { species: { id, favorite } };
    const document = favorite ? SetFavoriteOn : SetFavoriteOff;
    // the strip reports the live failure: a new attempt clears the previous reason
    clearDeviceMessage('mutation');
    try {
      const write = local.mutate(document, {
        variables: { id },
        optimistic: { setFavorite: optimistic },
      });
      // The star's own feedback runs **alongside** the write: the pop keyframe and the class that
      // carries it outlive the outcome, and the machine must not stay `writing` (with the star
      // disabled) for the length of an animation it is not waiting on.
      void withFavoriteFeedback(id, () => write).catch(() => undefined);
      const outcome = await write;
      if (outcome.status === 'confirmed') {
        // the server's own answer, which is what the machine reconciles to when it disagrees
        const answered = outcome.data?.setFavorite?.species?.favorite;
        confirmFavorite(id, typeof answered === 'boolean' ? answered : favorite, made, seq);
        return;
      }
      if (outcome.status === 'queued') {
        queueFavorite(id, made, seq);
        return;
      }
      rejectFavorite(id, outcome.error.message, outcome.id, made, seq);
      if (made === favoriteEpoch()) {
        // the refusal belongs on the status strip: it is always rendered at a fixed height, so the
        // reason appears without moving a readout under it
        setDeviceMessage({ id: 'mutation', testid: 'mutation-error', text: outcome.error.message });
      }
    } catch (error) {
      // a transport that threw where the store did not classify it: parked, with the reason
      const message = messageOf(error);
      rejectFavorite(id, message, null, made, seq);
      setDeviceMessage({ id: 'mutation', testid: 'mutation-error', text: message });
    }
  }

  /** Drops a queue entry the request supersedes, so a retried write is not delivered twice. */
  async function drop(entryId: string | null): Promise<void> {
    if (entryId !== null) {
      await local.discard(entryId);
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

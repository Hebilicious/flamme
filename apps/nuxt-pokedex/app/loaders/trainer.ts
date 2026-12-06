/**
 * A loader that is not Flamme's: vue-router's own `defineBasicLoader`, fetching a Nitro route. The
 * mixed page exports it beside its generated Flamme loader, and one navigation runs both.
 */
import { defineBasicLoader } from 'vue-router/experimental';

/** The trainer's note the server returns for one species. */
export interface TrainerNote {
  readonly id: number;
  readonly note: string;
}

export const useTrainerNote = defineBasicLoader(
  'mixed-id',
  (to, { signal }) => $fetch<TrainerNote>(`/api/trainer/${to.params.id}`, { signal }),
  { key: 'trainer-note' },
);

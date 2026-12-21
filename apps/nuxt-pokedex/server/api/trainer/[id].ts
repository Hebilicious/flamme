/** The trainer's note for one species: the data a page's non-Flamme loader fetches. */
import { defineEventHandler, getRouterParam } from 'nitro/h3';

export default defineEventHandler((event) => {
  const id = Number(getRouterParam(event, 'id'));
  return { id, note: `Trainer note for species ${String(id)}.` };
});

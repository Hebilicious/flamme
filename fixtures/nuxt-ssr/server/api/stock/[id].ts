/** The stock note for one product: the data a page's non-Flamme loader fetches. */
import { defineEventHandler, getRouterParam } from 'nitro/h3';

export default defineEventHandler((event) => {
  const id = Number(getRouterParam(event, 'id'));
  return { id, note: `Stock note for product ${String(id)}.` };
});

/**
 * The app's router.
 *
 * One route, the example's `/[[id]]` (`research/pokedex-example-spec.md` B): an optional `id` segment
 * that defaults to `1` in the route's `props` function. The species panel and the favourites bar both
 * live under this route, so the bar outlives navigation between species (spec §14.1 row 8).
 *
 * `@houdini-vue/router`'s `queryLoader` is not used: `packages/router` is still the scaffolding
 * placeholder (`createRouteLoader`, no `queryLoader` export) at the time of writing, so the page
 * seeds the cache through `useQuery` instead. That is §14.1 row 1's fallback, noted in the report.
 */
import { createRouter, createWebHistory, type Router, type RouterHistory } from 'vue-router';

import SpeciesPage from './pages/SpeciesPage.vue';

/** The `id` the route resolves to when the segment is absent. */
export const DEFAULT_SPECIES_ID = 1;

/**
 * Reads a route param as an integer. A missing or non-numeric segment falls back to the default
 * (spec §11.2 resolves `[[id]]` with `Number(route.params.id ?? 1)`); an out-of-range id is passed
 * through so the fixture answers with its `No Pokémon found with id N` error and the page renders
 * the error view (PoC behaviour 1).
 */
function speciesIdOf(value: unknown): number {
  const parsed = typeof value === 'string' ? Number(value) : Number.NaN;
  return Number.isInteger(parsed) ? parsed : DEFAULT_SPECIES_ID;
}

/**
 * Builds the app's router. A factory (not a module singleton) so tests get a clean history and can
 * pass a memory history instead of the browser's.
 */
export function createAppRouter(history: RouterHistory = createWebHistory()): Router {
  return createRouter({
    history,
    routes: [
      {
        path: '/:id?',
        name: 'species',
        component: SpeciesPage,
        props: (route) => ({ id: speciesIdOf(route.params['id']) }),
      },
    ],
  });
}

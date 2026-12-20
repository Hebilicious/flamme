/**
 * The typed path of the app's one page route.
 *
 * `src/pages/[[id]]/+page.vue` is planned as route name `'[[id]]'` with the optional `:id?` param, and the
 * generated `$flamme/routes` module exports exactly that path. The app's link components need a
 * location, so this is the one place that spells it: a name-based location would hard-code a
 * generated identifier in five components, and a typo would only surface as a failed navigation at
 * runtime.
 *
 * The value is `pages`'s own `path` field, so a change to the page's file name changes the path and
 * the app follows it. `speciesIdOf` supplies the default when the caller has no id.
 *
 * A species link also has to decide what happens to the reader's **generation choice**, which lives in
 * the URL (`/:id?gen=`, `src/generation-filter.ts`): {@link speciesLocation} is that spelling, and it
 * is what the app's links use.
 */
import { pages } from '$flamme/routes';
import type { RouteLocationRaw } from 'vue-router';

import { generationLinkQuery } from './generation-filter.js';
import { speciesIdOf } from './species-id.js';

/** The route's own path pattern (`/:id?`). */
const SPECIES_ROUTE = pages['[[id]]'].path;

/**
 * The location of one species page: always `/<id>`.
 *
 * The route's `[[id]]` segment is optional, so `/` is a valid URL too, but it is **not** the same
 * location: `/` redirects to the default id (`/1`, the generated record's `redirect`), so a link to
 * `/` would cost a redirect on every click. `/<id>` is the canonical spelling.
 */
export function speciesPath(id: number): string {
  return `/${String(speciesIdOf(id))}`;
}

/**
 * The location of one species page, carrying the reader's generation choice.
 *
 * The choice is URL state, so a link between two species screens has to carry it: otherwise the
 * reader picks Gen 1 on Bulbasaur, presses `next`, and the learnset silently falls back to Ivysaur's
 * newest games. The choice is omitted when there is none, so the canonical URL of an unfiltered
 * screen stays `/<id>`.
 */
export function speciesLocation(id: number, generation: number | null): RouteLocationRaw {
  const query = generationLinkQuery(generation);
  return Object.keys(query).length === 0 ? speciesPath(id) : { path: speciesPath(id), query };
}

/** The location of one species biometrics screen (`/stats/<id>`), preserving any `?gen=` choice. */
export function statsLocation(id: number, generation: number | null): RouteLocationRaw {
  const path = `/stats/${String(speciesIdOf(id))}`;
  const query = generationLinkQuery(generation);
  return Object.keys(query).length === 0 ? path : { path, query };
}

/** The route path the app's page declares; exported so a test can assert the pair. */
export const SPECIES_PATH = SPECIES_ROUTE;

/**
 * The `meta` key a framework integration stamps on a route record whose component is a Flamme page.
 *
 * A module of its own so the Node-side integration (`@flamme-graphql/nuxt` stamps it in the `pages:resolved`
 * hook) and the runtime (`./page-exports.ts` reads it) share one spelling without the Node side
 * importing the runtime.
 */
export const PAGE_META_KEY = 'flammePage';

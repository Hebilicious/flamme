/**
 * Pure list of registered proof check names.
 *
 * Kept separate from `registry.ts` so components that render the check list during SSR prerendering
 * (`ProofLab.vue`) do not statically pull browser-only Vapor proof harnesses into `entry-server.js`.
 */
export const CHECK_NAMES: readonly string[] = [
  'warm-cache-paints',
  'fragment-sees-cache-write',
  'partial-read-reports-partial',
  'masked-read-hides-parent-fields',
  'masked-read-is-compile-error',
  'direct-selection-drops-optional-field',
  'defer-renders-fallback-first',
  'when-filter-mismatch-keeps-list',
  'fragment-page-joins-the-read',
  'offline-write-replays-once',
  'optimistic-write-visible-first',
  'subscription-receives-frame',
  'subscription-runs-over-graphql-sse',
  'ssr-renders-a-route',
  'hydration-keeps-the-cache',
  'client-plugin-sees-request',
  'transport-failure-is-network-error',
  'flamme-check-reports-error',
  'flamme-check-exit-code',
  'flamme-check-json-diagnostic',
  'effect-program-runs-a-query',
  'one-request-per-navigation',
  'composition-one-request',
  'component-query-owns-its-request',
  'graphql-document-is-typed',
  'persisted-query-sends-id-first',
  'every-registered-check-passes',
];

/**
 * The registry: `check:` name → the function that decides the claim.
 *
 * The content's `proof` blocks name a check by string, so this map is the contract between the prose
 * and the code. `test/checks.test.ts` asserts that every proof in the content names a registered check
 * and that every registered check is named by at least one proof, which is what keeps a rename from
 * shipping as a button that reports "unknown check".
 *
 * Every entry is one function, run twice from the same source line: in the reader's browser by the
 * proof panel, and in CI by the check suite. Nothing here mocks the thing it claims: a check builds the
 * app's own container, reads the app's own compiled documents and counts the app's own transport.
 */

import { everyRegisteredCheckPasses } from './checks/all-checks.js';
import { flammeCheckExitCode } from './checks/check-exit-code.js';
import { flammeCheckJsonDiagnostic } from './checks/check-json.js';
import { clientPluginSeesRequests } from './checks/client-plugin.js';
import { compositionOneRequest } from './checks/composition.js';
import { componentQueryOwnsItsRequest } from './checks/own-query.js';
import { deferRendersFallbackFirst } from './checks/defer.js';
import { directSelectionDropsOptionalField } from './checks/direct-selection.js';
import { effectProgramRunsQuery } from './checks/effect-program.js';
import { fragmentPageJoinsTheRead } from './checks/fragment-pagination.js';
import { fragmentSeesCacheWrite } from './checks/fragment-cache-write.js';
import { graphqlDocumentIsTyped } from './checks/graphql-document.js';
import { whenFilterMismatchKeepsList } from './checks/list-filters.js';
import { maskedReadHidesParentFields } from './checks/masked-read.js';
import { maskedReadIsCompileError } from './checks/masked-read-type.js';
import { offlineWriteReplaysOnce } from './checks/offline-write.js';
import { oneRequestPerNavigation } from './checks/one-navigation.js';
import { optimisticWriteVisibleFirst } from './checks/optimistic-write.js';
import { partialReadReportsPartial } from './checks/partial-read.js';
import { persistedQuerySendsIdFirst } from './checks/persisted-query.js';
import { ssrRendersARoute } from './checks/ssr-render.js';
import { subscriptionRunsOverSse } from './checks/sse-subscription.js';
import { subscriptionReceivesFrame } from './checks/subscription.js';
import { transportFailureIsNetworkError } from './checks/transport-error.js';
import { warmCachePaints } from './checks/warm-cache.js';
import type { ProofCheck } from './types.js';

/** Every check the content may name, by name. */
export const CHECKS: ReadonlyMap<string, ProofCheck> = new Map<string, ProofCheck>([
  // The cache and the records it holds.
  ['warm-cache-paints', warmCachePaints],
  ['fragment-sees-cache-write', fragmentSeesCacheWrite],
  ['partial-read-reports-partial', partialReadReportsPartial],
  // Fragments and what a component may read.
  ['masked-read-hides-parent-fields', maskedReadHidesParentFields],
  ['masked-read-is-compile-error', maskedReadIsCompileError],
  // Directives.
  ['direct-selection-drops-optional-field', directSelectionDropsOptionalField],
  ['defer-renders-fallback-first', deferRendersFallbackFirst],
  // The list surface: the filters a list operation applies under, and the page surface a fragment owns.
  ['when-filter-mismatch-keeps-list', whenFilterMismatchKeepsList],
  ['fragment-page-joins-the-read', fragmentPageJoinsTheRead],
  // Local-first writes.
  ['offline-write-replays-once', offlineWriteReplaysOnce],
  ['optimistic-write-visible-first', optimisticWriteVisibleFirst],
  // Subscriptions, server rendering and the plugin seam.
  ['subscription-receives-frame', subscriptionReceivesFrame],
  ['subscription-runs-over-graphql-sse', subscriptionRunsOverSse],
  ['ssr-renders-a-route', ssrRendersARoute],
  ['hydration-keeps-the-cache', ssrRendersARoute],
  ['client-plugin-sees-request', clientPluginSeesRequests],
  // Errors and the command line.
  ['transport-failure-is-network-error', transportFailureIsNetworkError],
  ['flamme-check-reports-error', flammeCheckJsonDiagnostic],
  ['flamme-check-exit-code', flammeCheckExitCode],
  ['flamme-check-json-diagnostic', flammeCheckJsonDiagnostic],
  // Effect.
  ['effect-program-runs-a-query', effectProgramRunsQuery],
  // The route chain a navigation resolves, and what a second navigation costs.
  ['one-request-per-navigation', oneRequestPerNavigation],
  // The composed operation: one request per navigation, named after the composed artifact.
  ['composition-one-request', compositionOneRequest],
  // The escape hatch: a region whose data no loader in its chain selected owns its own request.
  ['component-query-owns-its-request', componentQueryOwnsItsRequest],
  // The document extensions: a `.graphql` document is a `.gql` document.
  ['graphql-document-is-typed', graphqlDocumentIsTyped],
  // Persisted queries: the id on the wire, and the retry that carries the document.
  ['persisted-query-sends-id-first', persistedQuerySendsIdFirst],
  // The whole registry, as one verdict a reader can press. Last, and it skips itself.
  ['every-registered-check-passes', everyRegisteredCheckPasses],
]);

/** The check a `proof` block names, or `null` when the content is ahead of the code. */
export function checkNamed(name: string): ProofCheck | null {
  return CHECKS.get(name) ?? null;
}

/** Every registered name, for the report and for the tests. */
export function checkNames(): readonly string[] {
  return [...CHECKS.keys()];
}

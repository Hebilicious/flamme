/**
 * "Is this species' page already in the cache?" — the question every navigation asks before it
 * decides how to animate.
 *
 * The app's species route is the one route that can be slow to *answer*: the route's loader reads
 * `Info` and the `(types)` group's `SpeciesTypes` through `CacheOrNetwork`, so a species the cache
 * cannot fully answer costs a request, and `router.push` does not resolve until that request does.
 * A View Transition wraps the push, which means a cold navigation would hold the browser's snapshot
 * of the old screen for the whole request: the reader sees a frozen page and the key or the tap
 * feels stuck.
 *
 * So the rule is: **transition a move the cache can pay for, and navigate plainly when it cannot**.
 * The state change is what the reader asked for; the animation is a bonus that must never be the
 * reason the app waits. This module is that question, asked against the same two documents the
 * route's loader reads, through the client's own cache read (no request).
 */
import { hasInjectionContext, inject } from 'vue';

import { FLAMME_KEY } from '@flamme/vue';
import type { Client } from '@flamme/runtime';
import { Info, SpeciesTypes } from '$flamme';

/** The surface a navigation asks before it starts a transition. */
export interface SpeciesCache {
  /** `true` when both of the species route's documents can be answered by the cache alone. */
  isCached(id: number): boolean;
}

/** Reads a document's cached answer and reports whether it is complete and fresh. */
function answerable(result: { readonly data: unknown; readonly partial: boolean }): boolean {
  return result.data !== null && !result.partial;
}

/**
 * The client, or `null` when there is none.
 *
 * `NavLink` is a component a unit test can mount on its own, and the app's link primitive must not
 * become unusable without a client: with no cache to ask, the answer is "not cached", which means
 * the navigation still happens, only without a transition. `useFlamme()` throws in that case, so the
 * lookup here goes through the same injection without the assertion.
 */
function useOptionalClient(): Client | null {
  if (!hasInjectionContext()) {
    return null;
  }
  return inject<Client | null>(FLAMME_KEY, null);
}

export function useSpeciesCache(): SpeciesCache {
  const client = useOptionalClient();
  return {
    isCached(id: number): boolean {
      if (client === null) {
        return false;
      }
      try {
        return (
          answerable(client.readQuery(Info, { id })) &&
          answerable(client.readQuery(SpeciesTypes, { id }))
        );
      } catch {
        // a disposed client has no cache to ask; "not cached" is the safe answer
        return false;
      }
    },
  };
}

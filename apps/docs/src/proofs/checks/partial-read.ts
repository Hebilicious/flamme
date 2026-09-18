/**
 * Proof: a read whose selected fields are not all cached reports `partial`.
 *
 * The state is the app's own, built by the app's own documents. Two documents read the same page
 * record and select different fields: the landing page's `Home` (`page(slug: "index")` with the prose
 * and the site facts) and the page route's `DocPage` (the same record with the pager and the proofs
 * as well). A client that has answered the landing page has the page's title and prose but not the
 * pager, so:
 *
 *   1. `Home`'s read answers completely, and it cost one request;
 *   2. the **record** read for `DocPage`'s selection reports `partial: true` with data present: the
 *      title is cached, the pager is not, which is the state the flag describes, and the read itself
 *      made no request;
 *   3. after `DocPage` is actually fetched, the same read is complete.
 */

import { DocPage, Home } from '$flamme';
import type { SubscriptionSelection } from '@flamme/runtime';

import type { ProofCheck, ProofClient, ProofOutcome } from '../types.js';

/** The record both documents read: the landing page, whose slug is `index`. */
const SLUG = 'index';

/** The route document's selection, unmasked, so a missing field is visible to the read. */
function routeSelection(): SubscriptionSelection {
  return DocPage.selection;
}

/** The pager as the cache holds it, read without the mask. */
function nextOf(client: ProofClient, slug: string): string | null {
  const read = client.client.cache.read<{ readonly page?: { readonly next?: { readonly path?: string } } }>({
    selection: DocPage.selection,
    mask: false,
    variables: { slug },
  });
  return read.hasData ? (read.data?.page?.next?.path ?? null) : null;
}

/** The cache's own verdict on the route document's selection. */
function cacheState(client: ProofClient): { readonly partial: boolean; readonly hasData: boolean } {
  const read = client.client.cache.read({ selection: routeSelection(), mask: false, variables: { slug: SLUG } });
  return { partial: read.partial, hasData: read.hasData };
}

export const partialReadReportsPartial: ProofCheck = async (host): Promise<ProofOutcome> => {
  // Its own adapter and key: the proof is about the state one client's cache is in.
  const client = await host.createClient({ key: 'proof.partial-read', adapter: host.memoryAdapter(), local: false });
  try {
    const home = await client.client.query(Home);
    const requestsAfterHome = client.requests().length;
    const homeTitle = home.data?.page?.title ?? null;
    if (homeTitle === null) {
      return { ok: false, observed: `Home answered no page, so there is nothing to narrow` };
    }
    const pagerBefore = nextOf(client, SLUG);
    const partialState = cacheState(client);
    const requestsAfterRead = client.requests().length;

    // `NetworkOnly` (`QueryOptions.policy`): a loader asks the network for its own document, and the
    // claim is about the state the cache is in before that request, not about a cache-first read.
    await client.client.query(DocPage, { variables: { slug: SLUG }, policy: 'NetworkOnly' });
    const after = cacheState(client);

    const ok =
      !home.partial &&
      requestsAfterHome === 1 &&
      pagerBefore === null &&
      partialState.partial &&
      partialState.hasData &&
      requestsAfterRead === requestsAfterHome &&
      !after.partial;
    return {
      ok,
      observed:
        `the landing read title=${JSON.stringify(homeTitle)} with partial=${String(home.partial)} in ` +
        `${String(requestsAfterHome)} request(s); the page record held no pager ` +
        `(next=${JSON.stringify(pagerBefore)}) while its record read reported ` +
        `partial=${String(partialState.partial)}, hasData=${String(partialState.hasData)}, requests ` +
        `${String(requestsAfterHome)} -> ${String(requestsAfterRead)}; after the route document was ` +
        `fetched: partial=${String(after.partial)}`,
    };
  } finally {
    client.dispose();
  }
};

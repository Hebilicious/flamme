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
import type { SubscriptionSelection } from '@flamme-graphql/runtime';

import type { ProofCheck, ProofClient, ProofOutcome } from '../types.js';

/** The record both documents read: the landing page, whose slug is `index`. */
const SLUG = 'index';

/** The route document's selection, unmasked, so a missing field is visible to the read. */
function routeSelection(): SubscriptionSelection {
  return DocPage.selection;
}

/** The pager as the cache holds it, read without the mask. */
function nextOf(client: ProofClient, slug: string): string | null {
  const read = client.client.cache.read<{
    readonly page?: { readonly next?: { readonly path?: string } };
  }>({
    selection: DocPage.selection,
    mask: false,
    variables: { slug },
  });
  return read.hasData ? (read.data?.page?.next?.path ?? null) : null;
}

/** The cache's own verdict on the route document's selection. */
function cacheState(client: ProofClient): { readonly partial: boolean; readonly hasData: boolean } {
  const read = client.client.cache.read({
    selection: routeSelection(),
    mask: false,
    variables: { slug: SLUG },
  });
  return { partial: read.partial, hasData: read.hasData };
}

export const partialReadReportsPartial: ProofCheck = async (host): Promise<ProofOutcome> => {
  const client = await host.createClient({
    key: 'proof.partial-read',
    adapter: host.memoryAdapter(),
    local: false,
  });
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

    await client.client.query(DocPage, { variables: { slug: SLUG }, policy: 'NetworkOnly' });
    const after = cacheState(client);

    const homeOk = !home.partial && requestsAfterHome === 1;
    const partialOk =
      pagerBefore === null &&
      partialState.partial &&
      partialState.hasData &&
      requestsAfterRead === requestsAfterHome;
    const completeOk = !after.partial;
    const ok = homeOk && partialOk && completeOk;
    return {
      ok,
      observed: ok
        ? `After fetching Home ("${homeTitle}"), reading the wider DocPage selection from cache reported partial data with the uncached pager absent and 0 extra requests; fetching DocPage completed the record.`
        : `Home partial=${String(home.partial)}, cache read partial=${String(partialState.partial)} (hasData=${String(partialState.hasData)}), after full fetch partial=${String(after.partial)}.`,
      metrics: [
        { label: 'After Home fetch', value: `${String(requestsAfterHome)} request` },
        {
          label: 'Wider cache read',
          value: partialState.partial ? 'partial: true' : 'partial: false',
        },
        {
          label: 'Uncached field',
          value: pagerBefore === null ? 'Absent (not invented)' : pagerBefore,
        },
        { label: 'After DocPage fetch', value: after.partial ? 'Still partial' : 'Complete' },
      ],
      steps: [
        {
          label: 'Populate partial record fields via Home query',
          detail: homeOk
            ? `Fetched "${homeTitle}" in 1 request with partial: false (no pager fields requested).`
            : `Home query did not complete cleanly in 1 request.`,
          ok: homeOk,
        },
        {
          label: 'Read wider DocPage selection directly from cache',
          detail: partialOk
            ? 'Returned cached data with partial: true, kept uncached next-page link absent, and made 0 network requests.'
            : `Cache read returned partial=${String(partialState.partial)}, hasData=${String(partialState.hasData)}, requests=${String(requestsAfterRead)}.`,
          ok: partialOk,
        },
        {
          label: 'Fetch full DocPage and confirm completeness',
          detail: completeOk
            ? 'After fetching DocPage, reading the same selection reported partial: false.'
            : 'Selection remained partial even after fetching DocPage.',
          ok: completeOk,
        },
      ],
    };
  } finally {
    client.dispose();
  }
};

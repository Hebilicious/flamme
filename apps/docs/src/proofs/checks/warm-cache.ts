/**
 * Proof 1: a warm cache paints a page with zero requests.
 *
 * The claim is the app's whole reason for being local-first, and it is falsifiable in one place: the
 * transport's request log. The check reads the page's own document (`DocPage`, the artifact
 * `src/pages/[slug]/+page.vue` renders) through a cold client, takes the client's own
 * `serialize()` output, and reads the same document again through a **new** client hydrated with it,
 * which is exactly what `createDocsClient({ hydrate })` does on a reload. The warm read must produce
 * the same title and must not reach the transport at all.
 */

import { DocPage } from '$flamme';

import type { ProofCheck, ProofOutcome } from '../types.js';

/**
 * The slug the check reads. `proofs` is this app's own page, so the claim cannot be satisfied by a
 * page whose content happens to be in the cache for another reason.
 */
const SLUG = 'proofs';

export const warmCachePaints: ProofCheck = async (host): Promise<ProofOutcome> => {
  const cold = await host.createClient({
    key: 'proof.warm-cache.cold',
    adapter: host.memoryAdapter(),
  });
  try {
    const first = await cold.client.query(DocPage, { variables: { slug: SLUG } });
    const coldRequests = cold.requests().length;
    const coldTitle = first.data?.page?.title ?? null;
    const snapshot = cold.client.serialize();

    const warm = await host.createClient({
      key: 'proof.warm-cache.warm',
      adapter: host.memoryAdapter(),
      hydrate: snapshot,
    });
    try {
      const second = await warm.client.query(DocPage, { variables: { slug: SLUG } });
      const warmRequests = warm.requests().length;
      const warmTitle = second.data?.page?.title ?? null;
      const coldOk = coldRequests > 0 && coldTitle !== null;
      const warmOk = warmTitle === coldTitle && warmRequests === 0;
      const ok = coldOk && warmOk;
      return {
        ok,
        observed: ok
          ? `The cold client fetched "${coldTitle}" in ${String(coldRequests)} request, and a fresh client hydrated from its serialized snapshot returned the same page with 0 network requests.`
          : `Cold client made ${String(coldRequests)} request(s) for "${coldTitle ?? 'missing'}"; hydrated client made ${String(warmRequests)} request(s) for "${warmTitle ?? 'missing'}".`,
        metrics: [
          { label: 'Cold fetch', value: `${String(coldRequests)} request` },
          { label: 'Warm cache hit', value: `${String(warmRequests)} requests` },
          { label: 'Page title', value: warmTitle ?? 'missing' },
        ],
        steps: [
          {
            label: 'Fetch DocPage on a cold client',
            detail: coldOk
              ? `Fetched "${coldTitle}" in ${String(coldRequests)} request and serialized the normalized cache.`
              : 'Cold query did not populate the page record as expected.',
            ok: coldOk,
          },
          {
            label: 'Hydrate a fresh client and re-read DocPage',
            detail: warmOk
              ? `Answered "${warmTitle}" immediately from the hydrated snapshot with 0 transport requests.`
              : `Warm client issued ${String(warmRequests)} request(s) instead of 0.`,
            ok: warmOk,
          },
        ],
      };
    } finally {
      warm.dispose();
    }
  } finally {
    cold.dispose();
  }
};

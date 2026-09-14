/**
 * Proof 1: a warm cache paints a page with zero requests.
 *
 * The claim is the app's whole reason for being local-first, and it is falsifiable in one place: the
 * transport's request log. The check reads the page's own document (`DocBody`, the artifact
 * `src/pages/[slug]/(body)/+page.vue` renders) through a cold client, takes the client's own
 * `serialize()` output, and reads the same document again through a **new** client hydrated with it,
 * which is exactly what `createDocsClient({ hydrate })` does on a reload. The warm read must produce
 * the same title and must not reach the transport at all.
 */

import { DocBody } from '$flamme';

import type { ProofCheck, ProofOutcome } from '../types.js';

/**
 * The slug the check reads. `proofs` is this app's own page, so the claim cannot be satisfied by a
 * page whose content happens to be in the cache for another reason.
 */
const SLUG = 'proofs';

export const warmCachePaints: ProofCheck = async (host): Promise<ProofOutcome> => {
  // A memory adapter, in both hosts: the claim is about a client with an empty cache, and a browser
  // reader has already loaded this page once, so their device holds a snapshot that would answer the
  // "cold" read for free. The cold half of the claim is only meaningful from nothing.
  const cold = await host.createClient({ key: 'proof.warm-cache.cold', adapter: host.memoryAdapter() });
  try {
    const first = await cold.client.query(DocBody, { variables: { slug: SLUG } });
    const coldRequests = cold.requests().length;
    const coldTitle = first.data?.page?.title ?? null;
    const snapshot = cold.client.serialize();

    const warm = await host.createClient({
      key: 'proof.warm-cache.warm',
      adapter: host.memoryAdapter(),
      hydrate: snapshot,
    });
    try {
      const second = await warm.client.query(DocBody, { variables: { slug: SLUG } });
      const warmRequests = warm.requests().length;
      const warmTitle = second.data?.page?.title ?? null;
      const ok =
        coldRequests > 0 && coldTitle !== null && warmTitle === coldTitle && warmRequests === 0;
      return {
        ok,
        observed:
          `cold read: ${coldRequests} request(s), title ${JSON.stringify(coldTitle)}; ` +
          `warm read from the serialized cache: ${warmRequests} request(s), title ${JSON.stringify(warmTitle)}`,
      };
    } finally {
      warm.dispose();
    }
  } finally {
    cold.dispose();
  }
};

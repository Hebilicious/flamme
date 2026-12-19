/**
 * Proof 1: a warm cache paints a page with zero requests.
 *
 * Inside the live website (`host.appClient`), this check inspects the website's own normalized
 * cache first:
 *
 *   - if `DocPage("proofs")` is already cached (because you visited `/proofs`, restored it from
 *     IndexedDB, or ran this check once already), it answers directly from the live cache and
 *     verifies a fresh client hydrated from `appClient.serialize()` with a throwing transport —
 *     issuing **0 network requests**;
 *   - if the website's live cache does not yet hold `DocPage("proofs")`, it populates the website's
 *     real cache with 1 `DocPage` request over the website's own transport, then verifies the warm
 *     re-read and hydrated snapshot answer with 0 extra requests.
 *
 * In CI (where no live app client is mounted), it builds a cold client, serializes its cache, and
 * verifies a fresh hydrated client answers with 0 requests.
 */

import { DocPage } from '$flamme';

import type { ProofCheck, ProofOutcome } from '../types.js';

/** The slug the check reads: this app's own proofs page. */
const SLUG = 'proofs';

export const warmCachePaints: ProofCheck = async (host): Promise<ProofOutcome> => {
  const appClient = host.appClient;
  if (appClient !== undefined) {
    const existing = appClient.readQuery(DocPage, { slug: SLUG });
    const wasWarm = !existing.partial && existing.data?.page?.title !== undefined;
    let title = existing.data?.page?.title ?? null;
    if (!wasWarm) {
      const fetched = await appClient.query(DocPage, { variables: { slug: SLUG } });
      title = fetched.data?.page?.title ?? null;
    }
    const reread = appClient.readQuery(DocPage, { slug: SLUG });
    const rereadTitle = reread.data?.page?.title ?? null;

    const snapshot = appClient.serialize();
    let hydrationRequests = 0;
    const hydrated = await host.createClient({
      key: 'proof.warm-cache.hydrated',
      adapter: host.memoryAdapter(),
      local: false,
      hydrate: snapshot,
      transport: () => {
        hydrationRequests += 1;
        return Promise.reject(new Error('warm hydrated client must not touch the network'));
      },
    });
    try {
      const fromSnapshot = await hydrated.client.query(DocPage, { variables: { slug: SLUG } });
      const snapshotTitle = fromSnapshot.data?.page?.title ?? null;
      const warmOk =
        title !== null &&
        !reread.partial &&
        rereadTitle === title &&
        snapshotTitle === title &&
        hydrationRequests === 0;
      const coldRequests = wasWarm ? 0 : 1;
      return {
        ok: warmOk,
        observed: warmOk
          ? wasWarm
            ? `Read "${title}" directly from the website's live warm Flamme cache with 0 network requests, and verified its serialized snapshot hydrated a fresh client with 0 requests.`
            : `Populated the website's live cache with 1 DocPage request ("${title}"), then answered both the warm re-read and a hydrated client snapshot with 0 requests. Click Run again (or navigate to /proofs) to see a 0-request cache hit.`
          : `Live cache check failed for "${SLUG}": title="${title ?? 'missing'}", partial=${String(reread.partial)}, hydration requests=${String(hydrationRequests)}.`,
        metrics: [
          {
            label: 'Website cache',
            value: wasWarm ? 'Warm hit (0 requests)' : 'Seeded (1 request)',
          },
          { label: 'Warm re-read', value: '0 requests' },
          { label: 'Hydrated snapshot', value: `${String(hydrationRequests)} requests` },
          { label: 'Page title', value: title ?? 'missing' },
        ],
        steps: [
          {
            label: wasWarm
              ? 'Read DocPage("proofs") from the website’s live cache'
              : 'Populate the website’s live cache with DocPage("proofs")',
            detail: wasWarm
              ? `Found "${title}" already in the live website's normalized cache (0 network requests).`
              : `Fetched "${title}" once through the website's own GraphQL transport (${String(coldRequests)} request) into the live cache.`,
            ok: title !== null,
          },
          {
            label: 'Verify warm re-read and serialized snapshot with transport blocked',
            detail: warmOk
              ? `Re-read "${title}" from the live cache and hydrated a fresh client from appClient.serialize() with 0 network requests.`
              : `Warm verification failed (partial=${String(reread.partial)}, hydration requests=${String(hydrationRequests)}).`,
            ok: warmOk,
          },
        ],
      };
    } finally {
      hydrated.dispose();
    }
  }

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

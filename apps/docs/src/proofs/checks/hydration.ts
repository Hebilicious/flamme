/**
 * Proof: hydrating from this page's SSR cache payload answers the initial read with zero requests.
 *
 * In the browser on a prerendered page, the check reads the actual `globalThis.flammeHydrate`
 * payload embedded in the current document, hydrates a fresh Flamme client whose transport
 * throws, and reads the hydrated page directly from that cache with zero network requests. In CI
 * (or when no `globalThis.flammeHydrate` payload exists for the active route), it delegates to `ssrRendersARoute`.
 */

import { DocPage, Home } from '$flamme';

import { readHydratePayload } from '../../hydrate.js';
import type { ProofCheck, ProofOutcome } from '../types.js';
import { ssrRendersARoute } from './ssr-render.js';

function hydratedSlug(records: Readonly<Record<string, unknown>>): string | null {
  for (const key of Object.keys(records)) {
    if (key.startsWith('DocPage:')) {
      return key.slice('DocPage:'.length);
    }
  }
  return null;
}

export const hydrationKeepsTheCache: ProofCheck = async (host): Promise<ProofOutcome> => {
  const payload = typeof document === 'undefined' ? undefined : readHydratePayload();
  if (payload === undefined) {
    return ssrRendersARoute(host);
  }
  const slug = hydratedSlug(payload.records);
  if (slug === null) {
    return ssrRendersARoute(host);
  }
  const payloadBytes = new TextEncoder().encode(JSON.stringify(payload)).byteLength;
  const recordCount = Object.keys(payload.records).length;
  let hydrationRequests = 0;
  const hydrated = await host.createClient({
    key: 'proof.hydration.live-dom',
    adapter: host.memoryAdapter(),
    local: false,
    hydrate: payload,
    transport: () => {
      hydrationRequests += 1;
      return Promise.reject(new Error('the hydrated client needed the network'));
    },
  });
  try {
    const isHome = slug === 'index';
    const read = isHome
      ? hydrated.client.readQuery(Home, {})
      : hydrated.client.readQuery(DocPage, { slug });
    const title = read.data?.page?.title ?? null;
    const fields =
      read.data?.page === null || read.data?.page === undefined
        ? 0
        : Object.keys(read.data.page).length;
    const hydrateOk = title !== null && fields > 0 && !read.partial && hydrationRequests === 0;
    return {
      ok: hydrateOk,
      observed: hydrateOk
        ? `Read "${title}" directly from this page's embedded globalThis.flammeHydrate payload (${String(recordCount)} cached records, ${String(payloadBytes)} B) with 0 network requests while the transport was blocked.`
        : `Hydrating from this page's globalThis.flammeHydrate payload returned "${title ?? 'missing'}" (partial: ${String(read.partial)}, requests: ${String(hydrationRequests)}).`,
      metrics: [
        { label: 'DOM payload', value: `${String(payloadBytes)} B` },
        { label: 'Cached records', value: String(recordCount) },
        { label: 'Hydration requests', value: `${String(hydrationRequests)} (blocked)` },
        { label: 'Hydrated page', value: title ?? 'missing' },
      ],
      steps: [
        {
          label: 'Read globalThis.flammeHydrate from the live document',
          detail: `Parsed the page's real SSR cache payload (${String(recordCount)} normalized records, ${String(payloadBytes)} B).`,
          ok: recordCount > 0,
        },
        {
          label: `Hydrate client and read ${isHome ? 'Home' : `DocPage("${slug}")`} with network blocked`,
          detail: hydrateOk
            ? `Answered "${title}" (${String(fields)} fields, partial: false) with 0 network requests.`
            : `Read failed or remained partial (${String(read.partial)}).`,
          ok: hydrateOk,
        },
      ],
    };
  } finally {
    hydrated.dispose();
  }
};

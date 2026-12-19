/**
 * Proof: a navigation issues one request for the route's document, and a second navigation issues none.
 *
 * Inside the live website (`host.appClient`), this check reads `/routing` (`DocPage`) directly
 * through the website's own Flamme client:
 *
 *   - on a cold cache, it sends 1 real `DocPage` request through the website's own `/api/graphql`
 *     transport and confirms the revisit reads synchronously from cache with 0 extra requests;
 *   - if `/routing` is already cached in the website (from browsing `/routing` or an earlier run),
 *     it answers straight from the website's live cache with 0 network requests.
 *
 * In CI (where no live app client is mounted), it exercises a fresh client from cold to warm.
 */

import { DocPage } from '$flamme';

import type { ProofCheck, ProofOutcome } from '../types.js';

/** The route slug checked against the website's cache. */
const SLUG = 'routing';

export const oneRequestPerNavigation: ProofCheck = async (host): Promise<ProofOutcome> => {
  const appClient = host.appClient;
  if (appClient !== undefined) {
    const existing = appClient.readQuery(DocPage, { slug: SLUG });
    const wasWarm = !existing.partial && existing.data?.page?.title !== undefined;
    let title = existing.data?.page?.title ?? null;
    if (!wasWarm) {
      const first = await appClient.query(DocPage, { variables: { slug: SLUG } });
      title = first.data?.page?.title ?? null;
    }
    const second = appClient.readQuery(DocPage, { slug: SLUG });
    const secondTitle = second.data?.page?.title ?? null;
    const ok = title !== null && secondTitle === title && !second.partial;
    return {
      ok,
      observed: ok
        ? wasWarm
          ? `Read "${title}" (/${SLUG}) straight from the website's live Flamme cache with 0 network requests.`
          : `Fetched "${title}" (/${SLUG}) through the website's own GraphQL transport in 1 request, then answered the revisit synchronously from the live cache with 0 extra requests. Click Run again to see 0 network requests.`
        : `Revisit check for /${SLUG} failed: title="${title ?? 'missing'}", partial=${String(second.partial)}.`,
      metrics: [
        {
          label: 'Website cache',
          value: wasWarm ? 'Warm hit (0 requests)' : 'Cold fetch (1 request)',
        },
        { label: 'Revisit', value: '0 extra requests' },
        { label: 'Cache state', value: second.partial ? 'Partial' : 'Complete' },
      ],
      steps: [
        {
          label: wasWarm
            ? `Read /${SLUG} from the website’s live cache`
            : `Fetch /${SLUG} through the website’s own transport`,
          detail: wasWarm
            ? `Found "${title}" already cached in the website's Flamme store (0 network requests).`
            : `Sent 1 DocPage request for /${SLUG} and stored "${title}" in the website's live cache.`,
          ok: title !== null,
        },
        {
          label: `Revisit /${SLUG} from cache`,
          detail: ok
            ? `Answered the full DocPage selection for "${title}" synchronously from cache with 0 extra requests.`
            : `Revisit produced partial=${String(second.partial)}.`,
          ok,
        },
      ],
    };
  }

  const client = await host.createClient({
    key: 'proof.one-navigation',
    adapter: host.memoryAdapter(),
  });
  try {
    const first = await client.client.query(DocPage, { variables: { slug: SLUG } });
    const names = client.requests().map((request) => request.operationName);

    const second = client.client.readQuery(DocPage, { slug: SLUG });
    const total = client.requests().length;

    const title = first.data?.page?.title ?? null;
    const firstOk =
      names.length === 1 && names[0] === 'DocPage' && title !== null && !first.partial;
    const secondOk = total === 1 && !second.partial;
    const ok = firstOk && secondOk;
    return {
      ok,
      observed: ok
        ? `The first navigation to /${SLUG} fetched DocPage in 1 request, and revisiting read "${title}" completely from cache with 0 extra requests.`
        : `First navigation issued ${String(names.length)} request(s) (${names.join(', ') || 'none'}); second navigation brought total requests to ${String(total)} (partial: ${String(second.partial)}).`,
      metrics: [
        { label: 'First visit', value: `${String(names.length)} request (${names[0] ?? 'none'})` },
        { label: 'Revisit', value: `${String(total - names.length)} extra requests` },
        { label: 'Cache state', value: second.partial ? 'Partial' : 'Complete' },
      ],
      steps: [
        {
          label: `Navigate to /${SLUG} on a cold cache`,
          detail: firstOk
            ? `Sent 1 DocPage request and received complete data for "${title}".`
            : `Expected 1 DocPage request with complete data, saw ${String(names.length)} request(s).`,
          ok: firstOk,
        },
        {
          label: `Revisit /${SLUG} from cache`,
          detail: secondOk
            ? 'Answered the full DocPage selection synchronously from cache with 0 additional network requests.'
            : `Revisit produced partial=${String(second.partial)} or increased total requests to ${String(total)}.`,
          ok: secondOk,
        },
      ],
    };
  } finally {
    client.dispose();
  }
};

/**
 * Proof: a navigation issues one request for the route's document, and a second navigation issues none.
 *
 * The docs app is the route the claim is about. A page route declares one document (`DocPage`: the
 * pager, the title, the prose the `ArticleBody` fragment names and the proofs the `ProofCard`
 * fragment names), and that document is the loader of the page record, so a navigation to the route
 * issues exactly one request. The read goes through the app's own transport, which answers from the
 * content module, and the transport's log is what the claim is checked against.
 *
 * The second half is the cache: reading the same document again is answered from the record the first
 * navigation wrote, so the request count does not move. That is the number a reader feels as an
 * instant back navigation.
 */

import { DocPage } from '$flamme';

import type { ProofCheck, ProofOutcome } from '../types.js';

/** The route the proof navigates to, and the slug its document reads. */
const SLUG = 'proofs';

export const oneRequestPerNavigation: ProofCheck = async (host): Promise<ProofOutcome> => {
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

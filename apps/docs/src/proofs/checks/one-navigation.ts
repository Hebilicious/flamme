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
  // Its own adapter and key: the claim is about the requests one navigation makes.
  const client = await host.createClient({ key: 'proof.one-navigation', adapter: host.memoryAdapter() });
  try {
    // The document, as the loader issues it: one request for the whole page.
    const first = await client.client.query(DocPage, { variables: { slug: SLUG } });
    const names = client.requests().map((request) => request.operationName);

    // The same route again: the document is in the cache, so nothing is issued.
    const second = client.client.readQuery(DocPage, { slug: SLUG });
    const total = client.requests().length;

    const ok =
      names.length === 1 &&
      names[0] === 'DocPage' &&
      total === 1 &&
      first.data?.page?.title !== null &&
      !first.partial &&
      !second.partial;
    return {
      ok,
      observed:
        `the first navigation issued ${String(names.length)} request(s) ${JSON.stringify(names)}; ` +
        `the second navigation answered the document from the cache with partial=` +
        `${String(second.partial)} and brought the total to ${String(total)}`,
    };
  } finally {
    client.dispose();
  }
};

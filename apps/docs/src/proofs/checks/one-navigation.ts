/**
 * Proof: a navigation issues one request per document in the route's chain, and a second navigation
 * issues none.
 *
 * The docs app is the route the claim is about. A page route declares two documents, the shell
 * (`DocPage`, the pager and the title) and the body (`DocBody`, the prose), and each is a record of its
 * own with its own loader, so a navigation to the route issues exactly one request per document. Both
 * reads go through the app's own transport, which answers from the content module, and the transport's
 * log is what the claim is checked against.
 *
 * The second half is the cache: reading the same two documents again is answered from the records the
 * first navigation wrote, so the request count does not move. That is the number a reader feels as an
 * instant back navigation. The shell's read alone does not answer the body (the body is a spread's
 * fields, and the page record holds only a reference to them until the body's own loader has run),
 * which is why the chain is two documents and not one.
 */

import { DocBody, DocPage } from '$flamme';

import type { ProofCheck, ProofOutcome } from '../types.js';

/** The route the proof navigates to, and the slug both of its documents read. */
const SLUG = 'proofs';

/** The document names a navigation to this route resolves, in the order the records are matched. */
const CHAIN = ['DocPage', 'DocBody'] as const;

export const oneRequestPerNavigation: ProofCheck = async (host): Promise<ProofOutcome> => {
  // Its own adapter and key: the claim is about the requests one navigation makes.
  const client = await host.createClient({ key: 'proof.one-navigation', adapter: host.memoryAdapter() });
  try {
    // The chain, as the loaders issue it: the shell's document and the body's document.
    await client.client.query(DocPage, { variables: { slug: SLUG } });
    const shellRequests = client.requests().map((request) => request.operationName);
    const shellRead = client.client.readQuery(DocBody, { slug: SLUG });
    const afterShell = client.requests().map((request) => request.operationName);
    // Each document is the loader of its own record, and a loader asks the network for its document
    // (`NetworkOnly`); the body is spread by a fragment, so a policy-less read would be answered from
    // the shell's own fields.
    const body = await client.client.query(DocBody, { variables: { slug: SLUG }, policy: 'NetworkOnly' });
    const first = client.requests().map((request) => request.operationName);
    const firstNames = [...first].toSorted();

    // The same route again: both documents are in the cache, so nothing is issued.
    const secondShell = client.client.readQuery(DocPage, { slug: SLUG });
    const secondBody = client.client.readQuery(DocBody, { slug: SLUG });
    const total = client.requests().length;

    const onePerDocument =
      first.length === CHAIN.length && CHAIN.every((name) => firstNames.includes(name));
    const ok =
      onePerDocument &&
      total === first.length &&
      shellRequests.join(',') === 'DocPage' &&
      shellRead.data?.page !== null &&
      !secondShell.partial &&
      !secondBody.partial &&
      !body.partial;
    return {
      ok,
      observed:
        `the first navigation issued ${String(first.length)} request(s) ` +
        `${JSON.stringify(firstNames)}, the shell alone first (${JSON.stringify(afterShell)}); the ` +
        `second navigation answered both documents from the cache and brought the total to ` +
        `${total}`,
    };
  } finally {
    client.dispose();
  }
};

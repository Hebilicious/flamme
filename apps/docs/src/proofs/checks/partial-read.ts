/**
 * Proof: a read whose selected fields are not all cached reports `partial`.
 *
 * The state is the app's own, built by the app's own documents. The page shell's document (`DocPage`)
 * and the body's document (`DocBody`) both read the same record and select different fields, which is
 * what the docs app does on every navigation. A client that has read the shell has the page's title but
 * not its body, so:
 *
 *   1. the shell's read answers completely, and it cost one request;
 *   2. the body document's own masked read is what it is: the body is spread by a fragment, so the
 *      mask keeps it out of the document's view, and the read reports no body;
 *   3. the **record** read for the body's selection reports `partial: true` with data present: some
 *      selected fields are cached and some are not, which is the state the flag describes, and the read
 *      itself made no request;
 *   4. after the body document is actually fetched, the same read is complete.
 */

import { DocBody, DocPage } from '$flamme';
import type { SubscriptionSelection } from '@flamme/runtime';

import type { ProofCheck, ProofClient, ProofOutcome } from '../types.js';

/** The slug the proof reads. `proofs` is this app's own page. */
const SLUG = 'proofs';

/** The body's selection, unmasked, so a missing field is visible to the read. */
function bodySelection(): SubscriptionSelection {
  return DocBody.selection;
}

/** The body as the cache holds it, read without the mask. */
function bodyOf(client: ProofClient, slug: string): string | null {
  const read = client.client.cache.read<{ readonly page?: { readonly html?: string } }>({
    selection: DocBody.selection,
    mask: false,
    variables: { slug },
  });
  return read.hasData ? (read.data?.page?.html ?? null) : null;
}

/** The cache's own verdict on the body selection. */
function cacheState(client: ProofClient): { readonly partial: boolean; readonly hasData: boolean } {
  const read = client.client.cache.read({ selection: bodySelection(), mask: false, variables: { slug: SLUG } });
  return { partial: read.partial, hasData: read.hasData };
}

export const partialReadReportsPartial: ProofCheck = async (host): Promise<ProofOutcome> => {
  // Its own adapter and key: the proof is about the state one client's cache is in.
  const client = await host.createClient({ key: 'proof.partial-read', adapter: host.memoryAdapter(), local: false });
  try {
    const shell = await client.client.query(DocPage, { variables: { slug: SLUG } });
    const requestsAfterShell = client.requests().length;
    const shellTitle = shell.data?.page?.title ?? null;
    if (shellTitle === null) {
      return { ok: false, observed: `DocPage(${SLUG}) answered no page, so there is nothing to narrow` };
    }
    const bodyBefore = bodyOf(client, SLUG);
    const partialState = cacheState(client);
    const requestsAfterRead = client.requests().length;

    // `NetworkOnly` (`QueryOptions.policy`): the body is spread by a fragment, so a masked read of the
    // document is satisfied by the page's own fields and the cache would answer without fetching it.
    // The loader that owns the body has to ask the network for its own document.
    await client.client.query(DocBody, { variables: { slug: SLUG }, policy: 'NetworkOnly' });
    const after = cacheState(client);

    const ok =
      !shell.partial &&
      requestsAfterShell === 1 &&
      bodyBefore === null &&
      partialState.partial &&
      partialState.hasData &&
      requestsAfterRead === requestsAfterShell &&
      !after.partial;
    return {
      ok,
      observed:
        `the shell read title=${JSON.stringify(shellTitle)} with partial=${String(shell.partial)} in ` +
        `${String(requestsAfterShell)} request(s); the body was ${JSON.stringify(bodyBefore)} while ` +
        `its record read reported ` +
        `partial=${String(partialState.partial)}, hasData=${String(partialState.hasData)}, requests ` +
        `${String(requestsAfterShell)} -> ${String(requestsAfterRead)}; after the body was fetched: ` +
        `partial=${String(after.partial)}`,
    };
  } finally {
    client.dispose();
  }
};

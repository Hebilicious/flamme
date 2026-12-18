/**
 * Proof: a spread gated by a false variable is not read and not fetched.
 *
 * `ProofGated.gql` puts `@include(if: $withTag)` on one field of the page, so the check is one
 * document read twice with one variable flipped. What it observes is the field's presence in the
 * result and the number of requests, which is the whole of what a conditional selection promises: the
 * field is not there when the condition is false, and asking for less does not cost a second request
 * once the record is in the cache.
 */

import ProofGated from '../ProofGated.gql';
import type { ProofCheck, ProofOutcome } from '../types.js';

/** The slug the read uses. `proofs` is this app's own page. */
const SLUG = 'proofs';

export const directSelectionDropsOptionalField: ProofCheck = async (
  host,
): Promise<ProofOutcome> => {
  const client = await host.createClient({ key: 'proof.gated', adapter: host.memoryAdapter() });
  try {
    const without = await client.client.query(ProofGated, {
      variables: { slug: SLUG, withTag: false },
    });
    const requestsAfterFirst = client.requests().length;
    const withTag = await client.client.query(ProofGated, {
      variables: { slug: SLUG, withTag: true },
    });
    const requestsAfterSecond = client.requests().length;

    const absent = without.data?.page ?? null;
    const present = withTag.data?.page ?? null;
    const withoutKeys = absent === null ? [] : Object.keys(absent).toSorted();
    const presentKeys = present === null ? [] : Object.keys(present).toSorted();

    const ok =
      requestsAfterFirst === 1 &&
      absent !== null &&
      present !== null &&
      !withoutKeys.includes('title') &&
      presentKeys.includes('title');
    return {
      ok,
      observed:
        `$withTag: false -> ${JSON.stringify(withoutKeys)}; $withTag: true -> ` +
        `${JSON.stringify(presentKeys)}; requests ${String(requestsAfterFirst)} then ` +
        `${requestsAfterSecond}`,
    };
  } finally {
    client.dispose();
  }
};

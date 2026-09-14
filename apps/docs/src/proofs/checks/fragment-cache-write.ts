/**
 * Proof: a fragment child re-renders from a cache write, with no request.
 *
 * The claim has two halves and each is measured on its own:
 *
 *   1. `CacheProbe` mounts an ordinary `useFragment` over the page object the **parent** document read
 *      (`ProofParent.gql`, which spreads `ProofChildCache`). The check then delivers a second response
 *      for that record, which is how a cache write really happens: the transport answers, the cache
 *      plugin writes the field, and the record's subscribers wake. The check reads every value the
 *      mounted child reported;
 *   2. the check counts the requests the client makes, so "with no request" is a number: the child's
 *      re-render added none.
 */

import type { TransportFn, TransportRequest, TransportResponse } from '@flamme/runtime';

import { createDocsSource, createLocalTransport } from '../../transport.js';
import CacheProbe from '../CacheProbe.vue';
import ProofParent from '../ProofParent.gql';
import { mountProbe } from '../probe.js';
import type { ProofCheck, ProofOutcome } from '../types.js';

/** The slug every fragment proof reads. `proofs` is this app's own page. */
const SLUG = 'proofs';
/** What the second response carries, so the assertion names a value no real page holds. */
const WRITTEN = 'Proofs (written by the check)';

export const fragmentSeesCacheWrite: ProofCheck = async (host): Promise<ProofOutcome> => {
  const source = createDocsSource();
  const base = createLocalTransport(source);
  /** Every request the client made, counted here: this wrapper is the client's transport. */
  let requests = 0;
  /** How many `ProofParent` responses were delivered. */
  let delivered = 0;
  /**
   * The first response is the app's own payload; the second is the same payload with the page's `title`
   * replaced. That is a server answering a later request with a changed field, which is the write the
   * claim is about.
   */
  const transport: TransportFn = async (
    request: TransportRequest,
    signal: AbortSignal,
  ): Promise<TransportResponse> => {
    requests += 1;
    const response = await base(request, signal);
    if (request.operationName !== 'ProofParent') {
      return response;
    }
    delivered += 1;
    if (delivered === 1) {
      return response;
    }
    const page = response.data?.['page'];
    const wrapper = typeof page === 'object' && page !== null ? page : null;
    return {
      data: {
        page: {
          __typename: 'DocPage',
          slug: wrapper === null ? null : Reflect.get(wrapper, 'slug'),
          title: WRITTEN,
          ...(wrapper === null ? {} : { ' $fragments': Reflect.get(wrapper, ' $fragments') }),
        },
      },
      ...(response.extensions === undefined ? {} : { extensions: response.extensions }),
    };
  };

  const client = await host.createClient({
    transport,
    key: 'proof.fragment-cache',
    adapter: host.memoryAdapter(),
    online: () => true,
  });
  try {
    const read = await client.client.query(ProofParent, { variables: { slug: SLUG } });
    const page = read.data?.page ?? null;
    if (page === null) {
      return {
        ok: false,
        observed: `ProofParent(${SLUG}) answered no page, so there is nothing to write`,
      };
    }
    const requestsAfterRead = requests;
    const before = page.title;

    const probe = await mountProbe(client.client, CacheProbe, { value: page });
    let requestsAfterWrite = 0;
    let text = '';
    try {
      // `NetworkOnly` (`QueryOptions.policy`): the point is a second response arriving, which the cache
      // would otherwise answer without asking the transport.
      await client.client.query(ProofParent, { variables: { slug: SLUG }, policy: 'NetworkOnly' });
      requestsAfterWrite = requests;
      text = probe.log.text();
    } finally {
      probe.unmount();
    }

    // The probe prints the object it read, which carries the fragment's key field alongside the
    // field it selected, so the assertion looks for the value rather than for an exact shape.
    const sawBefore = text.includes(`"title":${JSON.stringify(before)}`);
    const sawWritten = text.includes(`"title":${JSON.stringify(WRITTEN)}`);
    // The one extra request is the `NetworkOnly` read itself: nothing the child did added another.
    const ok =
      sawBefore &&
      sawWritten &&
      delivered === 2 &&
      requestsAfterRead === 1 &&
      requestsAfterWrite === requestsAfterRead + 1;
    return {
      ok,
      observed:
        `the child read ${text}; the second response carried ${JSON.stringify(WRITTEN)}; ` +
        `responses delivered=${String(delivered)}, requests ${String(requestsAfterRead)} (the first ` +
        `read) + 1 (the NetworkOnly read) = ${String(requestsAfterWrite)}`,
    };
  } finally {
    client.dispose();
  }
};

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

import type { TransportFn, TransportRequest, TransportResponse } from '@flamme-graphql/runtime';

import { createDocsSource, createLocalTransport } from '../../transport.js';
import CacheProbe from '../CacheProbe/CacheProbe.vue';
import ProofParent from '../ProofParent.gql';
import { mountProbe } from '../probe.js';
import type { ProofCheck, ProofOutcome } from '../types.js';

/** The slug every fragment proof reads. `proofs` is this app's own page. */
const SLUG = 'proofs';
/** What the second response carries, so the assertion names a value no real page holds. */
const WRITTEN = 'Proofs (written by the check)';

export const fragmentSeesCacheWrite: ProofCheck = async (host): Promise<ProofOutcome> => {
  const source = createDocsSource();
  const localBase = createLocalTransport(source);
  const httpFirst = host.httpTransport;
  const httpSecond = host.createHttpTransport?.({ 'x-flamme-override-title': WRITTEN });
  /** Every request the client made, counted here: this wrapper is the client's transport. */
  let requests = 0;
  /** How many `ProofParent` responses were delivered. */
  let delivered = 0;
  /**
   * The first response is the app's own payload; the second is the same payload with the page's `title`
   * replaced on the server (or local transport offline). That is a server answering a later request
   * with a changed field, which is the write the claim is about.
   */
  const transport: TransportFn = async (
    request: TransportRequest,
    signal: AbortSignal,
  ): Promise<TransportResponse> => {
    requests += 1;
    if (request.operationName !== 'ProofParent') {
      return (httpFirst ?? localBase)(request, signal);
    }
    delivered += 1;
    if (delivered === 1) {
      return (httpFirst ?? localBase)(request, signal);
    }
    if (httpSecond !== undefined) {
      return httpSecond(request, signal);
    }
    const response = await localBase(request, signal);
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
      await client.client.query(ProofParent, { variables: { slug: SLUG }, policy: 'NetworkOnly' });
      requestsAfterWrite = requests;
      text = probe.log.text();
    } finally {
      probe.unmount();
    }

    const sawBefore = text.includes(`"title":${JSON.stringify(before)}`);
    const sawWritten = text.includes(`"title":${JSON.stringify(WRITTEN)}`);
    const childRequests = requestsAfterWrite - requestsAfterRead - 1;
    const initialOk = sawBefore && requestsAfterRead === 1;
    const updateOk = sawWritten && delivered === 2 && requestsAfterWrite === requestsAfterRead + 1;
    const ok = initialOk && updateOk;
    return {
      ok,
      observed: ok
        ? `The mounted fragment child initially displayed "${before}" and updated automatically to "${WRITTEN}" when the second parent response wrote to DocPage:${SLUG}, without issuing any child request.`
        : `Fragment child saw initial=${String(sawBefore)}, updated=${String(sawWritten)} across ${String(requestsAfterWrite)} total request(s).`,
      metrics: [
        { label: 'Initial title', value: before },
        { label: 'Updated title', value: sawWritten ? WRITTEN : 'not updated' },
        { label: 'Child requests', value: String(Math.max(0, childRequests)) },
      ],
      steps: [
        {
          label: 'Mount useFragment child on initial query',
          detail: initialOk
            ? `Child read "${before}" from the parent query's cached record (1 initial request).`
            : `Child did not observe initial title "${before}".`,
          ok: initialOk,
        },
        {
          label: 'Deliver updated record to normalized cache',
          detail: updateOk
            ? `Second parent response wrote "${WRITTEN}", and the mounted fragment re-rendered automatically with 0 child requests.`
            : `Expected child to observe "${WRITTEN}" after second response.`,
          ok: updateOk,
        },
      ],
    };
  } finally {
    client.dispose();
  }
};

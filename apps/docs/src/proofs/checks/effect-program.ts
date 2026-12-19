/**
 * Proof: a query written as an Effect program answers with the data a component would read.
 *
 * The program is the package's own shape: `query(DocPage, { variables })` needs the `Flamme` service,
 * and `Effect.provide(clientLayer(client))` supplies it over a client built from the app's transport.
 * The check then compares the program's answer with a direct read of the same document through a second
 * client, and counts the requests both made, so "the same data" is not the whole claim: the program
 * went through the runtime once, and the second client's read came from the cache it filled.
 */

import { DocPage } from '$flamme';
import { clientLayer, query } from '@flamme-graphql/effect';
import { Effect } from 'effect';

import type { ProofCheck, ProofOutcome } from '../types.js';

/** The slug the program reads. `proofs` is this app's own page. */
const SLUG = 'proofs';

export const effectProgramRunsQuery: ProofCheck = async (host): Promise<ProofOutcome> => {
  const client = await host.createClient({ key: 'proof.effect', adapter: host.memoryAdapter() });
  try {
    const program = Effect.provide(
      query(DocPage, { variables: { slug: SLUG } }),
      clientLayer(client.client),
    );
    const result = await Effect.runPromise(program);
    const requestsAfterProgram = client.requests().length;

    const direct = client.client.readQuery(DocPage, { slug: SLUG });
    const requestsAfterRead = client.requests().length;

    const programTitle = result.data?.page?.title ?? null;
    const directTitle = direct.data?.page?.title ?? null;
    const programOk = programTitle !== null && requestsAfterProgram === 1;
    const cacheOk = programTitle === directTitle && requestsAfterRead === 1 && !direct.partial;
    const ok = programOk && cacheOk;
    return {
      ok,
      observed: ok
        ? `The Effect program fetched "${programTitle}" in ${String(requestsAfterProgram)} request, and a direct readQuery read the same complete record from cache with 0 extra requests.`
        : `Effect query returned "${programTitle ?? 'missing'}" (${String(requestsAfterProgram)} requests); direct cache read returned "${directTitle ?? 'missing'}" (partial: ${String(direct.partial)}).`,
      metrics: [
        { label: 'Effect fetch', value: `${String(requestsAfterProgram)} request` },
        {
          label: 'Cache read',
          value: `${String(requestsAfterRead - requestsAfterProgram)} extra requests`,
        },
        { label: 'Page title', value: programTitle ?? 'missing' },
      ],
      steps: [
        {
          label: 'Run query(DocPage) through clientLayer',
          detail: programOk
            ? `Effect.runPromise resolved "${programTitle}" via ${String(requestsAfterProgram)} transport request.`
            : `Effect query failed to resolve page title in 1 request.`,
          ok: programOk,
        },
        {
          label: 'Verify shared normalized cache',
          detail: cacheOk
            ? `client.readQuery returned the identical complete title "${directTitle}" with 0 extra requests.`
            : `Cache read diverged (title: ${directTitle ?? 'missing'}, partial: ${String(direct.partial)}).`,
          ok: cacheOk,
        },
      ],
    };
  } finally {
    client.dispose();
  }
};

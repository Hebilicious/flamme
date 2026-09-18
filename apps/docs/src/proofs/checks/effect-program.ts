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
import { clientLayer, query } from '@flamme/effect';
import { Effect } from 'effect';

import type { ProofCheck, ProofOutcome } from '../types.js';

/** The slug the program reads. `proofs` is this app's own page. */
const SLUG = 'proofs';

export const effectProgramRunsQuery: ProofCheck = async (host): Promise<ProofOutcome> => {
  // Its own adapter and key, so the read that follows the program is about the cache the program filled.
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
    const ok =
      programTitle !== null &&
      programTitle === directTitle &&
      requestsAfterProgram === 1 &&
      requestsAfterRead === 1 &&
      !direct.partial;
    return {
      ok,
      observed:
        `the Effect program answered title=${JSON.stringify(programTitle)} with ` +
        `${String(requestsAfterProgram)} request(s); the direct read answered ` +
        `${JSON.stringify(directTitle)} from the same cache ` +
        `(requests ${String(requestsAfterRead)}, partial=${String(direct.partial)})`,
    };
  } finally {
    client.dispose();
  }
};

/**
 * Proof: a client plugin sees every request the app makes and none it does not.
 *
 * The plugin is a two-hook one (`start`, `end`), which is the smallest thing the `ClientPlugin`
 * interface accepts, and it is passed to `createFlamme` exactly as an app passes one through
 * `createDocsClient`. The check reads the page document twice: the first read is a request, the second
 * is served from the cache the first one filled. The plugin's log decides the claim, so a plugin that
 * stopped being called for a real request, or started being called for a cache hit, fails the check.
 */

import { DocPage } from '$flamme';
import type { ClientPlugin } from '@flamme-graphql/runtime';

import type { ProofCheck, ProofOutcome } from '../types.js';

/** The slug the reads use. `proofs` is this app's own page. */
const SLUG = 'proofs';

export const clientPluginSeesRequests: ProofCheck = async (host): Promise<ProofOutcome> => {
  const seen: string[] = [];
  const plugin: ClientPlugin = {
    name: 'proof-recorder',
    start: (context) => {
      seen.push(`start:${context.artifact.name}`);
    },
    end: (context) => {
      seen.push(`end:${context.artifact.name}`);
    },
  };

  const client = await host.createClient({
    key: 'proof.plugin',
    adapter: host.memoryAdapter(),
    plugins: [plugin],
  });
  try {
    await client.client.query(DocPage, { variables: { slug: SLUG } });
    const afterFirst = [...seen];
    const warm = client.client.readQuery(DocPage, { slug: SLUG });
    const afterSecond = [...seen];

    const expected = ['start:DocPage', 'end:DocPage'];
    const ok =
      afterFirst.join(',') === expected.join(',') &&
      afterSecond.length === afterFirst.length &&
      warm.data?.page?.title !== null;
    return {
      ok,
      observed:
        `the first read (a request) logged ${JSON.stringify(afterFirst)}; the second read (from the ` +
        `cache, title ${JSON.stringify(warm.data?.page?.title ?? null)}) logged ` +
        JSON.stringify(afterSecond.slice(afterFirst.length)),
    };
  } finally {
    client.dispose();
  }
};

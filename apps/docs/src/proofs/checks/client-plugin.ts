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
    const firstMatched = afterFirst.join(',') === expected.join(',');
    const cacheBypassed = afterSecond.length === afterFirst.length;
    const title = warm.data?.page?.title ?? null;
    const ok = firstMatched && cacheBypassed && title !== null;
    const extraEvents = afterSecond.slice(afterFirst.length);
    return {
      ok,
      observed: ok
        ? `The plugin recorded start and end in order for the DocPage network fetch, and received zero callbacks when "${title}" was read from the cache.`
        : `Plugin recorded ${String(afterFirst.length)} hook(s) on network read and ${String(extraEvents.length)} extra hook(s) on cache read.`,
      metrics: [
        { label: 'Network hooks', value: firstMatched ? 'start -> end' : afterFirst.join(', ') },
        { label: 'Cache-hit hooks', value: `${String(extraEvents.length)} fired` },
        { label: 'Cached title', value: title ?? 'missing' },
      ],
      steps: [
        {
          label: 'Run network query through plugin pipeline',
          detail: firstMatched
            ? 'Plugin received start and end hooks in order for DocPage.'
            : `Expected start and end for DocPage, saw ${afterFirst.join(', ') || 'none'}.`,
          ok: firstMatched,
        },
        {
          label: 'Read same document directly from cache',
          detail:
            cacheBypassed && title !== null
              ? `Returned "${title}" from cache with 0 plugin hook invocations.`
              : `Cache read triggered ${String(extraEvents.length)} unexpected hook(s).`,
          ok: cacheBypassed && title !== null,
        },
      ],
    };
  } finally {
    client.dispose();
  }
};

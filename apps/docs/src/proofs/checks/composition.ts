/**
 * Proof: a navigation to a layout and a page is one composed request.
 *
 * The app's own route table is the subject. `src/pages/+layout.vue` and `src/pages/[slug]/+page.vue` each
 * declare a document, and the compiler emits one composed operation per record that merges the
 * record's own document with every ancestor's. The generated loader carries the participant names as
 * its chain, and `createComposedPageLoader` arbitrates: the deepest matched record wins, so a
 * navigation issues one request no matter how many records matched.
 *
 * The check drives the real thing: the app's client over a transport that counts, the app's generated
 * route table, a real router with a memory history, `DataLoaderPlugin` installed ahead of the router
 * the way `src/main.ts` installs it, and a mount so the page components actually render and their own
 * reads run. It then asserts:
 *
 *   1. the navigation matched the layout and the page;
 *   2. exactly one request went out;
 *   3. its operation name is the composed artifact of the deepest matched record;
 *   4. none of the participant documents was requested, which is what makes the claim about
 *      composition rather than about a warm cache;
 *   5. that record's own document loader is still on `meta.pageLoaders`, which is what
 *      `usePageQuery()` reads and what keeps masking written against the record's own selection.
 */

import { localFirstPlugin } from '@flamme/local/vue';
import { DataLoaderPlugin } from '@flamme/router';
import { createFlammeRouter } from '@flamme/router/auto';
import type { Artifact, TransportFn, TransportRequest, TransportResponse } from '@flamme/runtime';
import { FLAMME_KEY } from '@flamme/vue';
import { createApp, h, type App } from 'vue';
import { RouterView, createMemoryHistory, type Router } from 'vue-router';

import { records } from '$flamme/routes';

import { createLocalTransport, type TransportRequestRecord } from '../../transport.js';
import type { ProofCheck, ProofOutcome } from '../types.js';

/** The URL the proof navigates to: the page route. */
const URL = '/proofs';

/** The operation the app's "Linked from" region owns. Its requests are not a navigation's. */
const REGION_OPERATION = 'LinkedFrom';

/** The records the navigation matches, in chain order. */
const MATCHED = ['+layout', '[slug]'] as const;

/** The documents the deepest composed operation merges, by artifact name. */
const PARTICIPANTS = ['Chrome', 'DocPage'] as const;

/** A transport that answers the app's documents and records what it was asked. */
function countingTransport(): {
  readonly transport: TransportFn;
  readonly requests: () => readonly TransportRequestRecord[];
} {
  const local = createLocalTransport();
  const requests: TransportRequestRecord[] = [];
  const transport: TransportFn = (
    request: TransportRequest,
    signal: AbortSignal,
  ): Promise<TransportResponse> => {
    requests.push({ operationName: request.operationName, variables: request.variables });
    return local(request, signal);
  };
  return { transport, requests: () => requests };
}

/** One record's `meta`, read without asserting a shape vue-router does not type. */
interface RecordMeta {
  /** The guard's loaders; the first one is the composed loader on a composed record. */
  readonly loaders?: readonly RouteLoaderLike[];
  /** The record's own document loaders, which `usePageQuery()` reads. */
  readonly pageLoaders?: readonly RouteLoaderLike[];
  /** `true` on a record whose composed document is what the navigation runs. */
  readonly composed?: boolean;
}

/** A route loader, to the extent this check reads it: a callable carrying its artifact. */
interface RouteLoaderLike {
  readonly artifact?: Artifact;
}

/** The `meta` of one matched record, or `undefined` when it carries none. */
function metaOf(record: { readonly meta: unknown }): RecordMeta | undefined {
  const meta: unknown = record.meta;
  return typeof meta === 'object' && meta !== null ? meta : undefined;
}

/** The first loader's artifact of one `meta` member, or `undefined`. */
function artifactOf(meta: RecordMeta | undefined, member: 'loaders' | 'pageLoaders'): Artifact | undefined {
  return meta?.[member]?.[0]?.artifact;
}

/** Mounts one component behind the router, with `DataLoaderPlugin` installed ahead of it. */
function mount(router: Router, provide: (app: App) => void): App {
  const app = createApp({ render: () => h(RouterView) });
  provide(app);
  app.use(DataLoaderPlugin, { router, errors: [] });
  app.use(router);
  app.mount(document.createElement('div'));
  return app;
}

export const compositionOneRequest: ProofCheck = async (host): Promise<ProofOutcome> => {
  const counter = countingTransport();
  const client = await host.createClient({
    transport: counter.transport,
    key: 'proof.composition',
    adapter: host.memoryAdapter(),
  });
  let app: App | undefined;
  try {
    const { router } = await createFlammeRouter({
      client: client.client,
      history: createMemoryHistory(),
      routes: records,
    });
    app = mount(router, (created) => {
      created.provide(FLAMME_KEY, client.client);
      // The layout renders the sync badge, so the store the app's client built has to be installed
      // with it: `app.use(flamme.plugin)` is the one line of `src/main.ts` this mount replaces.
      if (client.local !== null) {
        created.use(localFirstPlugin(client.local));
      }
    });
    // `DataLoaderPlugin` runs `meta.loaders` as a navigation guard, so the composed request is issued
    // by this call and the promise settles after it answered.
    await router.push(URL);
    await router.isReady();

    /**
     * The requests a navigation issued.
     *
     * `src/components/LinkedFrom.vue` owns a query of its own and starts it when the page mounts, so
     * its request is in the log and is not the navigation's: the claim here is about the composed
     * route request, and `component-query-owns-its-request` is the check that the region pays for its
     * own read.
     */
    function navigationRequests(): readonly TransportRequestRecord[] {
      return counter.requests().filter((request) => request.operationName !== REGION_OPERATION);
    }

    const matched = router.currentRoute.value.matched;
    const names = matched.map((record) => String(record.name));
    const winner = matched.at(-1);
    const winnerMeta = winner === undefined ? undefined : metaOf(winner);
    const composed = artifactOf(winnerMeta, 'loaders');
    const own = artifactOf(winnerMeta, 'pageLoaders');
    // A snapshot, not a live view: the navigations below add to the transport's log, and the
    // observation has to report the numbers this navigation produced.
    const asked = navigationRequests().map((request) => request.operationName);
    const cold = asked.length;

    // A second navigation: a different route, then the same URL again. The route that was already
    // answered is answered from its records, so a return costs nothing.
    await router.push('/concepts');
    const afterOther = navigationRequests().length;
    await router.push(URL);
    const afterReturn = navigationRequests().length;

    const ok =
      names.join(',') === MATCHED.join(',') &&
      winnerMeta?.composed === true &&
      composed !== undefined &&
      composed.name.startsWith('Route') &&
      own !== undefined &&
      own.name === 'DocPage' &&
      cold === 1 &&
      asked[0] === composed.name &&
      !PARTICIPANTS.some((name) => asked.includes(name)) &&
      afterReturn === afterOther;

    return {
      ok,
      observed:
        `the navigation matched ${JSON.stringify(names)} and issued ${String(cold)} ` +
        `request(s) ${JSON.stringify(asked)}; the deepest record's composed artifact is ` +
        `${composed?.name ?? 'none'} over ${String(winnerMeta?.composed === true)}, its own document ` +
        `loader is ${own?.name ?? 'none'} on meta.pageLoaders, and a navigation away and back ` +
        `brought the total to ${String(afterReturn)} (${String(afterOther)} after the other route)`,
    };
  } finally {
    app?.unmount();
    client.dispose();
  }
};

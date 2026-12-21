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

import { localFirstPlugin } from '@flamme-graphql/local/vue';
import { DataLoaderPlugin } from '@flamme-graphql/router';
import { createFlammeRouter } from '@flamme-graphql/router/auto';
import type {
  Artifact,
  TransportFn,
  TransportRequest,
  TransportResponse,
} from '@flamme-graphql/runtime';
import { FLAMME_KEY } from '@flamme-graphql/vue';
import { nextTick, type App } from 'vue';
import { createMemoryHistory, type Router } from 'vue-router';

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
function countingTransport(base: TransportFn): {
  readonly transport: TransportFn;
  readonly requests: () => readonly TransportRequestRecord[];
  readonly settle: () => Promise<void>;
} {
  const requests: TransportRequestRecord[] = [];
  const active = new Set<Promise<unknown>>();
  const transport: TransportFn = (
    request: TransportRequest,
    signal: AbortSignal,
  ): Promise<TransportResponse> => {
    requests.push({ operationName: request.operationName, variables: request.variables });
    const pending = base(request, signal);
    active.add(pending);
    void pending.finally(() => {
      active.delete(pending);
    });
    return pending;
  };
  const settle = async (): Promise<void> => {
    await nextTick();
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    if (active.size > 0) {
      await Promise.allSettled(active);
    }
  };
  return { transport, requests: () => requests, settle };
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
function artifactOf(
  meta: RecordMeta | undefined,
  member: 'loaders' | 'pageLoaders',
): Artifact | undefined {
  return meta?.[member]?.[0]?.artifact;
}

/** Mounts one component behind the router, with `DataLoaderPlugin` installed ahead of it. */
async function mount(router: Router, provide: (app: App) => void): Promise<App> {
  const [{ createComponent, createVaporApp, defineVaporComponent }, { RouterView }] =
    await Promise.all([import('vue'), import('vue-router/experimental/vapor')]);
  const root = defineVaporComponent({
    name: 'CompositionProofRoot',
    setup() {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- vue-router/experimental/vapor RouterView is a VaporComponent at runtime
      return createComponent(RouterView as unknown as Parameters<typeof createComponent>[0]);
    },
  });
  const app = createVaporApp(root);
  provide(app);
  app.use(DataLoaderPlugin, { router, errors: [] });
  app.use(router);
  app.mount(document.createElement('div'));
  return app;
}

export const compositionOneRequest: ProofCheck = async (host): Promise<ProofOutcome> => {
  const counter = countingTransport(host.httpTransport ?? createLocalTransport());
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
    app = await mount(router, (created) => {
      created.provide(FLAMME_KEY, client.client);
      if (client.local !== null) {
        created.use(localFirstPlugin(client.local));
      }
    });
    await router.push(URL);
    await router.isReady();
    await nextTick();
    await counter.settle();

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
    const asked = navigationRequests().map((request) => request.operationName);
    const cold = asked.length;

    await router.push('/concepts');
    await nextTick();
    await counter.settle();
    const afterOther = navigationRequests().length;
    await router.push(URL);
    await nextTick();
    await counter.settle();
    const afterReturn = navigationRequests().length;
    const regionCalls = counter
      .requests()
      .filter((request) => request.operationName === REGION_OPERATION).length;

    const matchedOk = names.join(',') === MATCHED.join(',');
    const composedOk =
      winnerMeta?.composed === true &&
      composed !== undefined &&
      composed.name.startsWith('Route') &&
      cold === 1 &&
      asked[0] === composed.name &&
      !PARTICIPANTS.some((name) => asked.includes(name));
    const pageLoaderOk = own !== undefined && own.name === 'DocPage';
    const returnOk = afterReturn === afterOther;
    const ok = matchedOk && composedOk && pageLoaderOk && returnOk;

    return {
      ok,
      observed: ok
        ? `Navigating to ${URL} matched ${names.join(' + ')} and sent 1 composed route request (${composed.name}) instead of separate Chrome and DocPage queries, kept ${own.name} on meta.pageLoaders, and returned from /concepts with 0 extra route requests${regionCalls > 0 ? ` (the standalone LinkedFrom widget issued ${String(regionCalls)} separate component request(s))` : ''}.`
        : `Navigation to ${URL} issued ${String(cold)} request(s) (${asked.join(', ') || 'none'}) across matched records ${names.join(' + ')}; return navigation reached ${String(afterReturn)} total request(s).`,
      metrics: [
        { label: 'Matched chain', value: names.join(' -> ') },
        { label: 'Initial fetch', value: `${String(cold)} composed request` },
        { label: 'Page loader', value: own?.name ?? 'missing' },
        { label: 'Return hit', value: `${String(afterReturn - afterOther)} extra requests` },
      ],
      steps: [
        {
          label: 'Navigate to nested layout + page route',
          detail: matchedOk
            ? `Matched ${names.join(' and ')} on ${URL} with route composition active.`
            : `Expected ${MATCHED.join(' and ')}, matched ${names.join(' and ')}.`,
          ok: matchedOk,
        },
        {
          label: 'Send one composed operation',
          detail: composedOk
            ? `Sent 1 request (${composed.name}) and avoided separate ${PARTICIPANTS.join(' and ')} fetches.`
            : `Sent ${String(cold)} request(s): ${asked.join(', ') || 'none'}.`,
          ok: composedOk,
        },
        {
          label: 'Preserve page-scoped loader metadata',
          detail: pageLoaderOk
            ? `Kept ${own.name} on meta.pageLoaders so usePageQuery reads only the page selection.`
            : `Expected DocPage on meta.pageLoaders, found ${own?.name ?? 'none'}.`,
          ok: pageLoaderOk,
        },
        {
          label: 'Navigate away and back from cache',
          detail: returnOk
            ? `Visited /concepts (${String(afterOther)} requests total), then returned to ${URL} with 0 extra requests.`
            : `Return navigation triggered ${String(afterReturn - afterOther)} extra request(s).`,
          ok: returnOk,
        },
      ],
    };
  } finally {
    app?.unmount();
    client.dispose();
  }
};

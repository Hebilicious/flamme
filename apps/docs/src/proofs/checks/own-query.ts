/**
 * Proof: a component's own query is its own request, and the route's document does not carry it.
 *
 * The subject is the app's own `src/components/LinkedFrom.vue`, the "Linked from" region under every
 * page's pager. Its document (`src/components/LinkedFrom.gql`) is not the loader of any record: the
 * page route's document selects the page and the fragments its components declare, and the pages that
 * link to it are a property of the whole corpus. The region therefore owns a query, and the check
 * observes the three things that makes true:
 *
 *   1. the route's own document has no `backlinks` field, so nothing else pays for the region;
 *   2. mounting only the region sends exactly one request, named `LinkedFrom`, with the page's own
 *      slug as its variables, and the region renders its own loading line while that request is open;
 *   3. when the request answers, the region renders the pages that link there, and it did not send a
 *      second request to do it.
 *
 * The transport holds the region's request open until the check has read the loading render, which is
 * the window the claim is about: a request the region owns is one the reader can watch arrive.
 */

import type { TransportFn, TransportRequest, TransportResponse } from '@flamme-graphql/runtime';
import { FLAMME_KEY } from '@flamme-graphql/vue';
import { nextTick } from 'vue';

import { DocPage } from '$flamme';

import LinkedFrom from '../../components/LinkedFrom/LinkedFrom.vue';
import { createLocalTransport, type TransportRequestRecord } from '../../transport.js';
import { mountVaporProbe } from '../probe.js';
import type { ProofCheck, ProofOutcome } from '../types.js';

/** The page the region reads. `/routing` is where the shape is documented. */
const SLUG = 'routing';

/** The operation the region owns. Nothing else in the app declares it. */
const OPERATION = 'LinkedFrom';

/** A promise and the one call that settles it. */
function deferred(): { readonly promise: Promise<void>; resolve(): void } {
  const box: { resolve: () => void } = { resolve: () => undefined };
  const promise = new Promise<void>((resolve) => {
    box.resolve = resolve;
  });
  return {
    promise,
    resolve: () => {
      box.resolve();
    },
  };
}

/** A transport that records what it was asked and holds the region's own request until released. */
function gatedTransport(base: TransportFn): {
  readonly transport: TransportFn;
  readonly requests: () => readonly TransportRequestRecord[];
  readonly release: () => void;
} {
  const requests: TransportRequestRecord[] = [];
  const gate = deferred();
  const transport: TransportFn = async (
    request: TransportRequest,
    signal: AbortSignal,
  ): Promise<TransportResponse> => {
    requests.push({ operationName: request.operationName, variables: request.variables });
    if (request.operationName === OPERATION) {
      await gate.promise;
    }
    return base(request, signal);
  };
  return {
    transport,
    requests: () => requests,
    release: () => {
      gate.resolve();
    },
  };
}

/** `true` when `selection` declares `field` at its own root. */
function selects(field: string): boolean {
  return Object.hasOwn(DocPage.selection.fields ?? {}, field);
}

/** Waits for `ready`, or gives up after enough turns that a hung render fails instead of hanging. */
async function until(ready: () => boolean): Promise<boolean> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (ready()) return true;
    // oxlint-disable-next-line eslint/no-await-in-loop -- the wait is the point: each turn re-reads
    await nextTick();
    // oxlint-disable-next-line eslint/no-await-in-loop -- the store settles off the tick queue
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
  return ready();
}

export const componentQueryOwnsItsRequest: ProofCheck = async (host): Promise<ProofOutcome> => {
  const gated = gatedTransport(host.httpTransport ?? createLocalTransport());
  const client = await host.createClient({
    key: 'proof.own-query',
    adapter: host.memoryAdapter(),
    transport: gated.transport,
    local: false,
  });
  let unmount: (() => void) | undefined;
  try {
    const mounted = await mountVaporProbe(LinkedFrom, { slug: SLUG }, (app) => {
      app.provide(FLAMME_KEY, client.client);
    });
    unmount = mounted.unmount;
    const root = mounted.host;

    const started = await until(() => gated.requests().length === 1);
    const during = gated.requests().map((request) => request.operationName);
    const variables = gated.requests()[0]?.variables ?? {};
    const loadingShown = root.querySelector('[data-testid=linked-from-loading]') !== null;
    const listBefore = root.querySelector('[data-testid=linked-from-list]') !== null;

    gated.release();
    const rendered = await until(
      () => root.querySelector('[data-testid=linked-from-list]') !== null,
    );
    const anchors = [...root.querySelectorAll('[data-testid=linked-from-list] a')];
    const paths = anchors.map((anchor) => anchor.getAttribute('href'));
    const after = gated.requests().length;

    const routeClean = !selects('backlinks');
    const loadingOk =
      started &&
      during.join(',') === OPERATION &&
      variables['slug'] === SLUG &&
      loadingShown &&
      !listBefore;
    const resolvedOk = rendered && paths.includes('/') && after === 1;
    const ok = routeClean && loadingOk && resolvedOk;
    return {
      ok,
      observed: ok
        ? `DocPage omits backlinks completely; mounting LinkedFrom sent 1 standalone ${OPERATION} request for "/${SLUG}", showed its loading state while waiting, and rendered ${String(paths.length)} backlink(s) once answered.`
        : `Standalone query check failed: route selects backlinks=${String(!routeClean)}, requests=${String(after)}, loading shown=${String(loadingShown)}, rendered links=${String(paths.length)}.`,
      metrics: [
        { label: 'In route query', value: routeClean ? 'No (excluded)' : 'Yes (leaked)' },
        { label: 'Component fetch', value: `${String(after)} ${OPERATION} request` },
        { label: 'Loading UI', value: loadingShown ? 'Shown in flight' : 'Missing' },
        { label: 'Backlinks rendered', value: String(paths.length) },
      ],
      steps: [
        {
          label: 'Verify route query excludes backlinks',
          detail: routeClean
            ? 'DocPage does not select backlinks, so route navigation does not pay for the region.'
            : 'DocPage unexpectedly includes a backlinks selection.',
          ok: routeClean,
        },
        {
          label: 'Mount LinkedFrom and observe loading state',
          detail: loadingOk
            ? `Sent ${OPERATION} with slug "${SLUG}" and rendered the loading indicator while the request was held open.`
            : `Expected 1 ${OPERATION} request showing loading state, observed ${during.join(', ') || 'none'}.`,
          ok: loadingOk,
        },
        {
          label: 'Release response and render backlinks',
          detail: resolvedOk
            ? `Rendered ${String(paths.length)} backlink(s) including "/" with ${String(after)} total request.`
            : `Rendered ${String(paths.length)} link(s) across ${String(after)} request(s).`,
          ok: resolvedOk,
        },
      ],
    };
  } finally {
    unmount?.();
    client.dispose();
  }
};

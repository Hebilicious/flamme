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

import type { TransportFn, TransportRequest, TransportResponse } from '@flamme/runtime';
import { FLAMME_KEY } from '@flamme/vue';
import { createApp, h, nextTick, type App } from 'vue';

import { DocPage } from '$flamme';

import LinkedFrom from '../../components/LinkedFrom.vue';
import { createLocalTransport, type TransportRequestRecord } from '../../transport.js';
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
function gatedTransport(): {
  readonly transport: TransportFn;
  readonly requests: () => readonly TransportRequestRecord[];
  readonly release: () => void;
} {
  const local = createLocalTransport();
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
    return local(request, signal);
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
  const gated = gatedTransport();
  const client = await host.createClient({
    key: 'proof.own-query',
    adapter: host.memoryAdapter(),
    transport: gated.transport,
    local: false,
  });
  const root = document.createElement('div');
  let app: App | undefined;
  try {
    app = createApp({ render: () => h(LinkedFrom, { slug: SLUG }) });
    app.provide(FLAMME_KEY, client.client);
    app.mount(root);

    const started = await until(() => gated.requests().length === 1);
    const during = gated.requests().map((request) => request.operationName);
    const variables = gated.requests()[0]?.variables ?? {};
    // The template's own loading state, read while the region's request is still open.
    const loadingShown = root.querySelector('[data-testid=linked-from-loading]') !== null;
    const listBefore = root.querySelector('[data-testid=linked-from-list]') !== null;

    gated.release();
    const rendered = await until(() => root.querySelector('[data-testid=linked-from-list]') !== null);
    const anchors = [...root.querySelectorAll('[data-testid=linked-from-list] a')];
    const paths = anchors.map((anchor) => anchor.getAttribute('href'));
    const after = gated.requests().length;

    // The landing page's own prose links to `/routing`, so the region has a page to name and the
    // check is not satisfied by an empty list.
    const ok =
      !selects('backlinks') &&
      started &&
      during.join(',') === OPERATION &&
      variables['slug'] === SLUG &&
      loadingShown &&
      !listBefore &&
      rendered &&
      paths.includes('/') &&
      after === 1;
    return {
      ok,
      observed:
        `the route's document selects backlinks=${String(selects('backlinks'))}; the mounted ` +
        `region sent ${JSON.stringify(during)} with variables ${JSON.stringify(variables)}, showed ` +
        `its loading state=${String(loadingShown)} while the request was open, and rendered ` +
        `${JSON.stringify(paths)} after it answered, for ${String(after)} request(s) in total`,
    };
  } finally {
    app?.unmount();
    client.dispose();
  }
};

/**
 * Proof: a deferred fragment renders nothing until its patch arrives, and the patch does not refetch.
 *
 * The document is real (`src/proofs/ProofDefer.gql`, the app's own schema, compiled by the app's
 * compiler). What the check supplies is the *timing*: a transport that answers the first payload with
 * the deferred fields absent and `hasNext: true`, and holds the patch until the check has looked at
 * that first result. That is what a server does, and it is the only way to observe the window the
 * claim is about from one process.
 *
 * Four facts are measured:
 *
 *   1. the first payload reports the label `pending`, and the parent's own fields are already there;
 *   2. a `<Deferred>` boundary mounted on that result renders its fallback, not the fragment;
 *   3. after the patch the label is `ready`, the record holds the deferred field, and the mounted
 *      boundary renders the fragment without a second mount;
 *   4. the transport answered once, so nothing refetched.
 */

import type {
  DeferredState,
  IncrementalPatch,
  TransportFn,
  TransportRequest,
  TransportResponse,
} from '@flamme/runtime';
import { FLAMME_KEY, useDeferred, type DeferredSource } from '@flamme/vue';
import {
  createApp,
  defineComponent,
  h,
  nextTick,
  shallowRef,
  type PropType,
} from 'vue';

import { createDocsSource, createLocalTransport } from '../../transport.js';
import ProofDefer from '../ProofDefer.gql';
import type { ProofCheck, ProofClient, ProofOutcome } from '../types.js';

/** The slug the proof reads. `proofs` is this app's own page. */
const SLUG = 'proofs';
/** The label `ProofDefer.gql` gives the deferred spread. */
const LABEL = 'body';
/** What the patch delivers, so the assertion names a value no real page carries. */
const PATCH_HTML = '<p>deferred body</p>';

/**
 * An async iterable of one patch, which the cache plugin consumes after the first payload has been
 * committed. The `await` is the latch: the patch is not delivered until the check releases it.
 */
function patchStream(gate: Promise<void>, patch: IncrementalPatch): AsyncIterable<IncrementalPatch> {
  return {
    async *[Symbol.asyncIterator](): AsyncGenerator<IncrementalPatch> {
      await gate;
      yield patch;
    },
  };
}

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

/**
 * The deferred field as the cache holds it, or `null` before the patch.
 *
 * The record is keyed `DocPage:<slug>` (`flamme.config.ts`), and the field is read one step below the
 * document's own masked read, which is where a spread's fields live: the parent must not see them
 * until the patch, and the cache is what tells the two states apart.
 */
function readHtml(client: ProofClient, slug: string): string | null {
  const read = client.client.cache.read<{ readonly html?: string }>({
    selection: {
      fields: { html: { type: 'String', modifiers: 'String!', keyRaw: 'html', visible: true } },
    },
    parent: `DocPage:${slug}`,
    variables: {},
  });
  return read.hasData ? (read.data?.html ?? null) : null;
}

export const deferRendersFallbackFirst: ProofCheck = async (host): Promise<ProofOutcome> => {
  const source = createDocsSource();
  const base = createLocalTransport(source);
  const latch = deferred();
  const gate = latch.promise;
  /** Every request the client made, counted here: this wrapper is the client's transport. */
  let asked = 0;
  const incremental: TransportFn = async (
    request: TransportRequest,
    signal: AbortSignal,
  ): Promise<TransportResponse> => {
    asked += 1;
    if (request.operationName !== 'ProofDefer') {
      return base(request, signal);
    }
    // The first payload: the parent's own fields, the deferred fragment's fields absent, `hasNext`.
    // The spread's fields are the ones the patch will deliver, so they are the only ones dropped.
    const first = await base(request, signal);
    const page = first.data?.['page'];
    const wrapper = typeof page === 'object' && page !== null ? page : null;
    const own: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(wrapper ?? {})) {
      if (key === 'html' || key === 'headings') continue;
      own[key] = value;
    }
    return {
      data: { page: { __typename: 'DocPage', ...own } },
      hasNext: true,
      patches: patchStream(gate, {
        path: ['page'],
        data: { __typename: 'DocPage', html: PATCH_HTML },
        label: LABEL,
        hasNext: false,
      }),
    };
  };

  const client = await host.createClient({
    transport: incremental,
    key: 'proof.defer',
    adapter: host.memoryAdapter(),
    online: () => true,
  });
  try {
    const store = client.client.observe({ artifact: ProofDefer, variables: { slug: SLUG } });
    // One subscriber starts the store's cache subscription, so the mounted boundary re-renders as
    // each payload is committed rather than reading one frozen result. Both the subscription and the
    // mount happen before the send: the first payload has to be observed while the patch is held.
    const off = store.subscribe(() => undefined);
    const boundary = mountBoundary(client, store, off);
    const sending = store.send({ variables: { slug: SLUG } });
    await firstPayload(store);

    const first = store.state;
    const firstLabel = first?.deferred?.[LABEL] ?? 'absent';
    const firstTitle = first?.data?.page?.title ?? null;
    const firstHtml = readHtml(client, SLUG);
    // This check's transport is a wrapper, so the client's own log belongs to the transport the host
    // built; the wrapper counts what the client asked it for.
    const requestsDuring = asked;
    const duringFallback = boundary.text();

    latch.resolve();
    await sending;
    await nextTick();
    const after = store.state;
    const afterHtml = readHtml(client, SLUG);
    const renderedAfter = boundary.text();
    boundary.unmount();
    const requestsAfter = asked;

    const ok =
      firstLabel === 'pending' &&
      firstTitle !== null &&
      firstHtml === null &&
      requestsDuring === 1 &&
      duringFallback === 'fallback' &&
      after?.deferred?.[LABEL] === 'ready' &&
      afterHtml === PATCH_HTML &&
      renderedAfter === 'default' &&
      requestsAfter === 1;
    return {
      ok,
      observed:
        `first payload: label=${firstLabel}, title=${JSON.stringify(firstTitle)}, ` +
        `body=${JSON.stringify(firstHtml)}, boundary=${JSON.stringify(duringFallback)}, ` +
        `requests=${requestsDuring}; after the patch: ` +
        `label=${after?.deferred?.[LABEL] ?? 'absent'}, ` +
        `body=${JSON.stringify(afterHtml)}, ` +
        `boundary=${JSON.stringify(renderedAfter)}, requests=${requestsAfter}`,
    };
  } finally {
    client.dispose();
  }
};

/**
 * Waits for the store's first payload: the state every `@defer` document starts from.
 *
 * The patch is held by the transport's own latch, so this never waits for the response to finish, only
 * for the first payload to be committed. A state with `hasNext` is that payload; the fallback timeout
 * is what keeps a broken transport from hanging the check instead of failing it.
 */
async function firstPayload(
  store: { readonly state: { readonly hasNext: boolean; readonly data: unknown } | undefined },
): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    // The flag is set on the commit that also carries the payload, so both are there together.
    if (store.state !== undefined && store.state.hasNext && store.state.data !== null) return;
    // oxlint-disable-next-line eslint/no-await-in-loop -- the wait is the point: each turn re-reads
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}

/** What the mounted boundary rendered, and the teardown the check must run. */
interface Boundary {
  text(): string;
  unmount(): void;
}

/**
 * The boundary as a component: `<Deferred :result="result" label="body">`, with the two slots.
 *
 * It is defined here rather than in a `.vue` file because it is one line of template and the check is
 * the only thing that mounts it. The `result` it renders is what the check has observed so far, which
 * is what makes the mounted boundary the reader's view rather than a second read.
 */
const Boundary = defineComponent({
  name: 'ProofDeferredBoundary',
  props: {
    result: { type: Object as PropType<DeferredSource>, required: true },
  },
  setup(props, { slots }) {
    const boundary = useDeferred(() => props.result, LABEL);
    return () =>
      boundary.ready.value
        ? slots['default']?.()
        : slots['fallback']?.({ pending: boundary.pending.value, failed: boundary.failed.value });
  },
});

/**
 * Mounts the app's own `<Deferred label="body">` over the store and returns what it rendered.
 *
 * The boundary is handed a `shallowRef` the store subscription keeps current, because that is what a
 * page does: the handle's `deferred`/`hasNext` reach the component as reactive values, and mounting the
 * component is what turns "the label is pending" into "the fallback is what the reader sees".
 */
function mountBoundary(client: ProofClient, store: Store, off: () => void): Boundary {
  const host = document.createElement('div');
  const source = shallowRef<DeferredSource>({
    deferred: store.state?.deferred ?? {},
    hasNext: store.state?.hasNext === true,
  });
  const stop = store.subscribe(() => {
    source.value = {
      deferred: store.state?.deferred ?? {},
      hasNext: store.state?.hasNext === true,
    };
  });
  const app = createApp({
    render: () =>
      h(
        Boundary,
        { result: source.value },
        { default: () => 'default', fallback: () => 'fallback' },
      ),
  });
  app.provide(FLAMME_KEY, client.client);
  app.mount(host);
  return {
    text: () => (host.textContent ?? '').trim(),
    unmount: () => {
      stop();
      off();
      app.unmount();
      host.remove();
    },
  };
}

/** The store shape the boundary needs: a current result and a way to hear about the next one. */
interface Store {
  readonly state:
    | {
        readonly deferred?: DeferredState;
        readonly hasNext?: boolean;
        readonly data?: unknown;
      }
    | undefined;
  subscribe(run: () => void): () => void;
}

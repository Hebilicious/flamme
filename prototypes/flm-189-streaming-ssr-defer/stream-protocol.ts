/**
 * PROTOTYPE (FLM-189): Throwaway streaming SSR `@defer` protocol and Nuxt 5 disposal spike.
 *
 * Evaluates Strategy A (post-hydration patch buffer) vs Strategy B (out-of-order HTML DOM swap)
 * for Vue 3.6 Vapor + VDOM SSR, plus deferred disposal past Nuxt 5's `app:rendered` hook.
 *
 * Run via:
 *   pnpm exec vitest run --config prototypes/flm-189-streaming-ssr-defer/vitest.config.ts
 */
import { Readable } from 'node:stream';

import {
  readDocument,
  ROOT_RECORD,
  type Artifact,
  type Client,
  type DeferredStatus,
  type DocumentStore,
  type FieldSpec,
  type IncrementalPatch,
  type SerializedCache,
  type SerializedDeferredOccurrence,
  type SubscriptionSelection,
  type Variables,
} from '@flamme-graphql/runtime';

export const STREAM_GLOBAL_KEY = '__FLAMME_STREAM_PROTO__';

/** One incremental patch message emitted as a streamed `<script>` chunk (Strategy A). */
export interface StreamedPatchChunk {
  readonly kind: 'patch';
  readonly label: string;
  readonly path: readonly (string | number)[];
  readonly data?: Readonly<Record<string, unknown>> | null;
  readonly hasNext: boolean;
}

/** Initial shell bootstrap payload emitted immediately after the Vue SSR shell finishes. */
export interface StreamedShellBootstrap {
  readonly snapshot: SerializedCache;
  readonly pendingDeferred: readonly SerializedDeferredOccurrence[];
}

/** Escapes JSON for safe embedding inside an HTML `<script>` element (`</script>`, `<!--`, U+2028/U+2029). */
export function escapeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

function escapeAttr(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function scriptOpenTag(nonce?: string): string {
  return nonce === undefined || nonce.length === 0
    ? '<script>'
    : `<script nonce="${escapeAttr(nonce)}">`;
}

/** Emits the initial shell bootstrap script defining the client patch queue and initial snapshot. */
export function renderBootstrapScript(bootstrap: StreamedShellBootstrap, nonce?: string): string {
  const payload = escapeJsonForScript(bootstrap);
  return `${scriptOpenTag(nonce)}window.${STREAM_GLOBAL_KEY}=window.${STREAM_GLOBAL_KEY}||{bootstrap:null,queue:[],sink:null,push(c){this.sink?this.sink(c):this.queue.push(c)}};window.${STREAM_GLOBAL_KEY}.bootstrap=${payload};</script>`;
}

/** Emits one Strategy A patch script chunk that buffers before mount or applies live after mount. */
export function renderPatchScriptChunk(chunk: StreamedPatchChunk, nonce?: string): string {
  const encoded = escapeJsonForScript(chunk);
  return `${scriptOpenTag(nonce)}window.${STREAM_GLOBAL_KEY}.push(${encoded});</script>`;
}

/** Emits one Strategy B out-of-order HTML swap chunk (`<template>` + inline DOM swap script). */
export function renderOutOfOrderSwapChunk(
  boundaryId: string,
  resolvedHtml: string,
  nonce?: string,
): string {
  const safeId = escapeAttr(boundaryId);
  const safeJsonId = escapeJsonForScript(boundaryId);
  const safeHtml = resolvedHtml.replaceAll('</template', '<\\/template');
  return `<template id="flm-chunk-${safeId}">${safeHtml}</template>${scriptOpenTag(nonce)}(function(){var t=document.getElementById("flm-chunk-"+${safeJsonId});var b=document.querySelector('[data-flm-boundary='+${safeJsonId}+']');if(t&&b){b.replaceWith(t.content.cloneNode(true));t.remove();}})();</script>`;
}

export interface StreamingHtmlOptions {
  readonly shellStream: ReadableStream<Uint8Array>;
  readonly bootstrap: StreamedShellBootstrap;
  readonly patches: AsyncIterable<StreamedPatchChunk>;
  readonly nonce?: string;
  readonly signal: AbortSignal;
  readonly onCancel: () => void;
}

/**
 * Strategy A Web Streams (`renderToWebStream`) pipeline: flushes the initial Vue SSR HTML shell
 * and bootstrap script immediately before awaiting slow `@defer` patches, and cancels the upstream
 * transport via `onCancel` on client disconnect.
 */
export function createStreamingWebResponse(
  options: StreamingHtmlOptions,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const shellReader = options.shellStream.getReader();
  let finished = false;
  const cleanup = (): void => {
    if (!finished) {
      finished = true;
      options.onCancel();
    }
  };
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        controller.enqueue(encoder.encode('<!doctype html><html><body><div id="app">'));
        const pumpShell = async (): Promise<boolean> => {
          const next = await shellReader.read();
          if (next.done) {
            return true;
          }
          if (options.signal.aborted) {
            cleanup();
            controller.close();
            return false;
          }
          controller.enqueue(next.value);
          return pumpShell();
        };
        if (!(await pumpShell())) {
          return;
        }
        controller.enqueue(
          encoder.encode(`</div>${renderBootstrapScript(options.bootstrap, options.nonce)}`),
        );

        for await (const patch of options.patches) {
          if (options.signal.aborted) {
            cleanup();
            controller.close();
            return;
          }
          controller.enqueue(encoder.encode(renderPatchScriptChunk(patch, options.nonce)));
        }
        controller.enqueue(encoder.encode('</body></html>'));
        controller.close();
      } catch (error) {
        cleanup();
        controller.error(error);
      } finally {
        cleanup();
      }
    },
    async cancel() {
      cleanup();
      await shellReader.cancel().catch(() => undefined);
    },
  });
}

/**
 * Strategy A Node Streams (`renderToNodeStream`) pipeline: pipes the Vue SSR `Readable` shell
 * immediately, appends the bootstrap script, streams `@defer` chunks, and triggers `onCancel`
 * if the downstream consumer destroys or closes the stream early.
 */
export function createStreamingNodeResponse(options: {
  readonly shellStream: NodeJS.ReadableStream;
  readonly bootstrap: StreamedShellBootstrap;
  readonly patches: AsyncIterable<StreamedPatchChunk>;
  readonly nonce?: string;
  readonly signal: AbortSignal;
  readonly onCancel: () => void;
}): Readable {
  let cleaned = false;
  const cleanup = (): void => {
    if (!cleaned) {
      cleaned = true;
      options.onCancel();
    }
  };

  const out = new Readable({
    read() {},
    destroy(error, callback) {
      cleanup();
      callback(error);
    },
  });

  void (async () => {
    try {
      out.push('<!doctype html><html><body><div id="app">');
      for await (const chunk of options.shellStream) {
        if (options.signal.aborted || out.destroyed) {
          cleanup();
          return;
        }
        out.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk));
      }
      out.push(`</div>${renderBootstrapScript(options.bootstrap, options.nonce)}`);
      for await (const patch of options.patches) {
        if (options.signal.aborted || out.destroyed) {
          cleanup();
          return;
        }
        out.push(renderPatchScriptChunk(patch, options.nonce));
      }
      if (!out.destroyed) {
        out.push('</body></html>');
        out.push(null);
      }
    } catch (error) {
      cleanup();
      if (!out.destroyed) {
        out.destroy(error instanceof Error ? error : new Error(String(error)));
      }
    } finally {
      cleanup();
    }
  })();

  return out;
}

/** Client-side buffer queue shape written by streamed `<script>` chunks before/after mount. */
export interface ClientPatchQueue {
  bootstrap: StreamedShellBootstrap | null;
  readonly queue: StreamedPatchChunk[];
  sink: ((chunk: StreamedPatchChunk) => void) | null;
  push(chunk: StreamedPatchChunk): void;
}

/**
 * Creates the Strategy A post-hydration patch buffer on the client:
 * - Before `mount()` finishes, incoming chunks queue in `queue` without mutating cache or DOM.
 * - Calling `attachAfterMount(...)` replays buffered patches and binds live delivery directly
 *   into `client.cache` and `store.set(...)` with zero duplicate GraphQL requests.
 */
export function createClientPatchBuffer(): ClientPatchQueue {
  return {
    bootstrap: null,
    queue: [],
    sink: null,
    push(chunk) {
      if (this.sink !== null) {
        this.sink(chunk);
      } else {
        this.queue.push(chunk);
      }
    },
  };
}

/** Applies one streamed Strategy A patch directly into the hydrated client cache and query store. */
export function applyStreamedPatchToStore<TData>(
  client: Client,
  store: DocumentStore<TData>,
  artifact: Artifact<'query', TData>,
  variables: Variables,
  chunk: StreamedPatchChunk,
): void {
  if (chunk.data !== undefined && chunk.data !== null) {
    let selection: SubscriptionSelection | undefined = artifact.selection;
    let recordId = ROOT_RECORD;
    for (const step of chunk.path) {
      if (typeof step !== 'string') {
        break;
      }
      const field: FieldSpec | undefined = selection?.fields?.[step];
      if (field === undefined) {
        selection = undefined;
        break;
      }
      const link = client.cache.storage.getLink(recordId, field.keyRaw);
      if (typeof link !== 'string') {
        selection = undefined;
        break;
      }
      recordId = link;
      selection = field.selection;
    }
    if (selection !== undefined) {
      client.cache.write({
        selection,
        parent: recordId,
        data: chunk.data,
        variables,
      });
      client.cache.subscriptions.flush();
    }
  }
  const prev = store.state;
  const nextDeferred: Record<string, DeferredStatus> = {
    ...prev.deferred,
    [chunk.label]: 'ready',
  };
  const read = readDocument<TData>(client.cache, artifact, variables, { previous: prev.data });
  store.set({
    ...prev,
    data: read.data,
    partial: read.partial,
    stale: read.stale,
    source: 'network',
    deferred: Object.freeze(nextDeferred),
    hasNext: chunk.hasNext,
  });
}

/** Connects a buffered `ClientPatchQueue` to a hydrated store after `app.mount()` completes. */
export function attachPatchBufferAfterMount<TData>(
  buffer: ClientPatchQueue,
  client: Client,
  store: DocumentStore<TData>,
  artifact: Artifact<'query', TData>,
  variables: Variables,
): () => void {
  const apply = (chunk: StreamedPatchChunk): void => {
    applyStreamedPatchToStore(client, store, artifact, variables, chunk);
  };
  const pending = buffer.queue.splice(0);
  for (const chunk of pending) {
    apply(chunk);
  }
  buffer.sink = apply;
  return () => {
    if (buffer.sink === apply) {
      buffer.sink = null;
    }
  };
}

/** Minimal Nuxt 5 server hook harness modeling `app:rendered` vs `onRequestEnd` disposal. */
export interface NuxtDisposalHarness {
  readonly mode: 'current-early-dispose' | 'streaming-deferred-dispose';
  readonly hasPendingDeferred: () => boolean;
  readonly serializeInitialPayload: () => void;
  readonly disposeClient: () => void;
}

/**
 * Prototypes the Nuxt 5 `packages/nuxt/src/runtime/setup.ts` disposal lifecycle:
 * - `current-early-dispose`: mirrors today's `setup.ts:311` (disposes inside `app:rendered`).
 * - `streaming-deferred-dispose`: serializes initial shell at `app:rendered`, keeps the client
 *   alive while `@defer` streams remain pending, and disposes on stream completion or `onRequestEnd`.
 */
export function wireNuxtDisposalPrototype(harness: NuxtDisposalHarness): {
  readonly fireAppRendered: () => void;
  readonly fireStreamComplete: () => void;
  readonly fireResponseEnd: () => void;
  readonly isDisposed: () => boolean;
} {
  let disposed = false;
  let waitingForStream = false;

  const disposeOnce = (): void => {
    if (!disposed) {
      disposed = true;
      waitingForStream = false;
      harness.disposeClient();
    }
  };

  return {
    fireAppRendered() {
      if (disposed) {
        return;
      }
      harness.serializeInitialPayload();
      if (harness.mode === 'current-early-dispose' || !harness.hasPendingDeferred()) {
        disposeOnce();
      } else {
        waitingForStream = true;
      }
    },
    fireStreamComplete() {
      if (waitingForStream) {
        disposeOnce();
      }
    },
    fireResponseEnd() {
      disposeOnce();
    },
    isDisposed: () => disposed,
  };
}

/** Shared `@defer` test fixture (`SpeciesPage` + `EvolutionChain`). */
export const PROTO_TYPENAME: FieldSpec = {
  type: 'String',
  modifiers: 'String!',
  keyRaw: '__typename',
};

export const PROTO_CHAIN_DEFER = {
  label: 'chain',
  path: ['species'],
  kind: 'fragment' as const,
  fragment: 'EvolutionChain',
};

export const protoChainSelection: SubscriptionSelection = {
  fields: {
    __typename: PROTO_TYPENAME,
    evolution_chain: {
      type: 'Species',
      modifiers: '[Species!]!',
      keyRaw: 'evolution_chain',
      visible: true,
      selection: {
        fields: {
          __typename: PROTO_TYPENAME,
          id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
          name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
        },
      },
    },
  },
};

export const protoChainArtifact: Artifact<
  'fragment',
  { evolution_chain?: readonly { id: number; name: string }[] }
> = {
  name: 'EvolutionChain',
  kind: 'fragment',
  hash: 'proto-chain-hash',
  raw: 'fragment EvolutionChain on Species { evolution_chain { id name } }',
  rootType: 'Species',
  stripVariables: [],
  pluginData: {},
  selection: protoChainSelection,
};

export const protoPageArtifact: Artifact<
  'query',
  { species?: ({ id: number; name: string } & Record<string, unknown>) | null }
> = {
  name: 'SpeciesPage',
  kind: 'query',
  hash: 'proto-page-hash',
  raw: 'query SpeciesPage { species { id name ...EvolutionChain @defer(label: "chain") } }',
  rootType: 'Query',
  stripVariables: [],
  pluginData: {},
  policy: 'CacheOrNetwork',
  partial: true,
  deferred: [PROTO_CHAIN_DEFER],
  selection: {
    fields: {
      __typename: PROTO_TYPENAME,
      species: {
        type: 'Species',
        modifiers: 'Species',
        keyRaw: 'species',
        nullable: true,
        visible: true,
        selection: {
          fields: {
            __typename: PROTO_TYPENAME,
            id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
            name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
            evolution_chain: {
              type: 'Species',
              modifiers: '[Species!]!',
              keyRaw: 'evolution_chain',
              visible: false,
              defer: PROTO_CHAIN_DEFER,
              ...(protoChainSelection.fields?.['evolution_chain']?.selection === undefined
                ? {}
                : { selection: protoChainSelection.fields['evolution_chain'].selection }),
            },
          },
          fragments: { EvolutionChain: { arguments: {}, defer: PROTO_CHAIN_DEFER } },
        },
      },
    },
  },
};

export function createDeferredGate<T>(): {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
} {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

export type StreamPatchProducer = AsyncIterable<IncrementalPatch>;

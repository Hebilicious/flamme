/**
 * Nuxt 5 / Nitro streaming SSR `@defer` helpers.
 *
 * Bridges per-request Flamme `SsrDeferredStream` controllers created inside the Nuxt runtime plugin
 * (`./setup.ts`) with Nitro's `render:response` hook (`./nitro-plugin.ts`), appending CSP
 * nonce-aware `<script>` patch chunks after the initial HTML shell and cancelling upstream
 * transports on client disconnect (Node `res` close/finish or Web `Request.signal` abort).
 */
import type { SerializedStreamPatch, SsrDeferredStream } from '@flamme-graphql/runtime';
import { renderPatchScriptChunk, type HtmlShellStream } from '@flamme-graphql/vue/ssr';

/** Context property storing the active per-request deferred stream handle on Nitro's `event.context`. */
export const FLAMME_STREAM_CONTEXT_KEY = '_flammeDeferredStream';

/** Per-request streaming `@defer` state attached to a Nitro SSR event when deferred targets remain pending. */
export interface NuxtDeferredStreamHandle {
  /** Active `SsrDeferredStream` controllers keyed by client name (`''` for single-client apps). */
  readonly streams: Readonly<Record<string, SsrDeferredStream>>;
  /** Optional Content-Security-Policy nonce read from the SSR event context. */
  readonly nonce?: string;
  /** Idempotently disposes the per-request Flamme container and aborts in-flight transports. */
  readonly dispose: () => void;
}

/** Minimal Nitro `render:response` payload shape modified in place to enable HTML streaming. */
export interface NitroRenderResponseLike {
  body?: unknown;
  headers?: Record<string, unknown>;
}

/** Extracts a CSP nonce from Nitro / Nuxt SSR event context (`event.context.nonce` or `cspNonce`). */
export function nonceOf(event: unknown): string | undefined {
  if (typeof event !== 'object' || event === null) {
    return undefined;
  }
  const context: unknown = Reflect.get(event, 'context');
  if (typeof context !== 'object' || context === null) {
    return undefined;
  }
  const nonce: unknown = Reflect.get(context, 'nonce');
  if (typeof nonce === 'string' && nonce.length > 0) {
    return nonce;
  }
  const cspNonce: unknown = Reflect.get(context, 'cspNonce');
  if (typeof cspNonce === 'string' && cspNonce.length > 0) {
    return cspNonce;
  }
  return undefined;
}

/** Extracts a Web `AbortSignal` from an H3 / Nitro request event (`event.req.signal` or `event.web.request.signal`). */
export function requestSignalOf(event: unknown): AbortSignal | undefined {
  if (typeof event !== 'object' || event === null) {
    return undefined;
  }
  const req: unknown = Reflect.get(event, 'req');
  const reqSignal: unknown =
    typeof req === 'object' && req !== null ? Reflect.get(req, 'signal') : undefined;
  if (isAbortSignal(reqSignal)) {
    return reqSignal;
  }
  const web: unknown = Reflect.get(event, 'web');
  const webRequest: unknown =
    typeof web === 'object' && web !== null ? Reflect.get(web, 'request') : undefined;
  const webSignal: unknown =
    typeof webRequest === 'object' && webRequest !== null
      ? Reflect.get(webRequest, 'signal')
      : undefined;
  return isAbortSignal(webSignal) ? webSignal : undefined;
}

function isAbortSignal(value: unknown): value is AbortSignal {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'aborted') === 'boolean' &&
    typeof Reflect.get(value, 'addEventListener') === 'function'
  );
}

/** Attaches `handle` to `event.context` so Nitro's `render:response` hook streams deferred patches. */
export function attachNuxtDeferredStream(event: unknown, handle: NuxtDeferredStreamHandle): void {
  if (typeof event !== 'object' || event === null) {
    return;
  }
  const context: unknown = Reflect.get(event, 'context');
  if (typeof context === 'object' && context !== null) {
    Reflect.set(context, FLAMME_STREAM_CONTEXT_KEY, handle);
  }
}

function isNuxtDeferredStreamHandle(value: unknown): value is NuxtDeferredStreamHandle {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const streams: unknown = Reflect.get(value, 'streams');
  const dispose: unknown = Reflect.get(value, 'dispose');
  const nonce: unknown = Reflect.get(value, 'nonce');
  return (
    typeof streams === 'object' &&
    streams !== null &&
    !Array.isArray(streams) &&
    typeof dispose === 'function' &&
    (nonce === undefined || typeof nonce === 'string')
  );
}

/** Reads the active {@link NuxtDeferredStreamHandle} attached to `event.context`, if any. */
export function readNuxtDeferredStream(event: unknown): NuxtDeferredStreamHandle | undefined {
  if (typeof event !== 'object' || event === null) {
    return undefined;
  }
  const context: unknown = Reflect.get(event, 'context');
  if (typeof context !== 'object' || context === null) {
    return undefined;
  }
  const handle: unknown = Reflect.get(context, FLAMME_STREAM_CONTEXT_KEY);
  return isNuxtDeferredStreamHandle(handle) ? handle : undefined;
}

interface ActiveSlot {
  readonly clientName: string;
  readonly iterator: AsyncIterator<SerializedStreamPatch>;
  nextPromise: Promise<{
    readonly slot: ActiveSlot;
    readonly result: IteratorResult<SerializedStreamPatch>;
  }>;
}

function advanceSlot(slot: ActiveSlot): void {
  slot.nextPromise = slot.iterator.next().then((result) => ({ slot, result }));
}

function mergeClientStreams(
  streams: Readonly<Record<string, SsrDeferredStream>>,
  signal: AbortSignal | undefined,
): AsyncIterable<SerializedStreamPatch> {
  const entries = Object.entries(streams);
  return {
    [Symbol.asyncIterator](): AsyncIterator<SerializedStreamPatch> {
      const active = new Set<ActiveSlot>();
      for (const [clientName, stream] of entries) {
        const slot: ActiveSlot = {
          clientName,
          iterator: stream.patches[Symbol.asyncIterator](),
          nextPromise: new Promise(() => undefined),
        };
        advanceSlot(slot);
        active.add(slot);
      }
      const closeAll = async (): Promise<IteratorResult<SerializedStreamPatch>> => {
        const closing = Array.from(active, (slot) =>
          Promise.resolve(slot.iterator.return?.()).catch(() => undefined),
        );
        active.clear();
        await Promise.all(closing);
        return { value: undefined, done: true };
      };
      const pullNext = async (): Promise<IteratorResult<SerializedStreamPatch>> => {
        if (active.size === 0 || signal?.aborted === true) {
          return closeAll();
        }
        const settled = await Promise.race(Array.from(active, (slot) => slot.nextPromise));
        if (settled.result.done === true) {
          active.delete(settled.slot);
          return pullNext();
        }
        const patch = settled.result.value;
        advanceSlot(settled.slot);
        const tagged =
          settled.slot.clientName.length > 0 && patch.client === undefined
            ? { ...patch, client: settled.slot.clientName }
            : patch;
        return { value: tagged, done: false };
      };
      return { next: pullNext, return: closeAll };
    },
  };
}

function isReadableStream(value: unknown): value is ReadableStream<Uint8Array> {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'getReader') === 'function'
  );
}

function isAsyncIterable(value: unknown): value is AsyncIterable<string | Uint8Array> {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, Symbol.asyncIterator) === 'function'
  );
}

function splitHtmlBodyTail(html: string): { readonly head: string; readonly tail: string } {
  const lower = html.toLowerCase();
  const bodyEnd = lower.lastIndexOf('</body>');
  if (bodyEnd === -1) {
    return { head: html, tail: '' };
  }
  return { head: html.slice(0, bodyEnd), tail: html.slice(bodyEnd) };
}

function shellIterableOf(
  body: string | Uint8Array | HtmlShellStream,
  signal: AbortSignal | undefined,
): { readonly head: AsyncIterable<string | Uint8Array>; readonly tail: string } {
  if (typeof body === 'string') {
    const { head, tail } = splitHtmlBodyTail(body);
    return {
      head: {
        async *[Symbol.asyncIterator]() {
          yield head;
        },
      },
      tail,
    };
  }
  if (body instanceof Uint8Array) {
    return {
      head: {
        async *[Symbol.asyncIterator]() {
          yield body;
        },
      },
      tail: '',
    };
  }
  if (isReadableStream(body)) {
    return {
      head: {
        [Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
          const reader = body.getReader();
          let done = false;
          const finish = async (): Promise<IteratorResult<Uint8Array>> => {
            if (!done) {
              done = true;
              await reader.cancel().catch(() => undefined);
              reader.releaseLock();
            }
            return { value: undefined, done: true };
          };
          const next = async (): Promise<IteratorResult<Uint8Array>> => {
            if (done || signal?.aborted === true) {
              return finish();
            }
            const chunk = await reader.read();
            if (chunk.done) {
              done = true;
              reader.releaseLock();
              return { value: undefined, done: true };
            }
            return { value: chunk.value, done: false };
          };
          return { next, return: finish };
        },
      },
      tail: '',
    };
  }
  return { head: body, tail: '' };
}

/**
 * Wraps an initial Nitro HTML response body (`string`, `Uint8Array`, `ReadableStream`, or
 * `AsyncIterable`) into a Web `ReadableStream<Uint8Array>` that flushes the shell immediately,
 * streams CSP-nonce-aware `<script>` `@defer` patch chunks before `</body>`, and disposes the
 * per-request Flamme client on stream completion or client disconnect.
 */
export function createNuxtDeferredResponseStream(
  initialBody: string | Uint8Array | HtmlShellStream,
  handle: NuxtDeferredStreamHandle,
  options: { readonly signal?: AbortSignal } = {},
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const signal = options.signal;
  const isAborted = (): boolean => signal?.aborted === true;

  async function* generate(): AsyncGenerator<Uint8Array> {
    const onAbort = (): void => {
      for (const stream of Object.values(handle.streams)) {
        stream.close();
      }
      handle.dispose();
    };
    if (isAborted()) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const { head, tail } = shellIterableOf(initialBody, signal);
      for await (const chunk of head) {
        if (isAborted()) {
          return;
        }
        yield typeof chunk === 'string' ? encoder.encode(chunk) : chunk;
      }
      const scriptOptions = handle.nonce === undefined ? {} : { nonce: handle.nonce };
      for await (const patch of mergeClientStreams(handle.streams, signal)) {
        if (isAborted()) {
          return;
        }
        yield encoder.encode(renderPatchScriptChunk(patch, scriptOptions));
      }
      if (!isAborted() && tail.length > 0) {
        yield encoder.encode(tail);
      }
    } finally {
      signal?.removeEventListener('abort', onAbort);
      for (const stream of Object.values(handle.streams)) {
        stream.close();
      }
      handle.dispose();
    }
  }

  const iterator = generate()[Symbol.asyncIterator]();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await iterator.next();
        if (next.done === true) {
          controller.close();
          return;
        }
        controller.enqueue(next.value);
      } catch (error) {
        controller.error(error);
      }
    },
    async cancel() {
      await iterator.return(undefined).catch(() => undefined);
    },
  });
}

/**
 * Nitro `render:response` hook body: when the request has pending `@defer` streams attached on
 * `event.context`, replaces `response.body` with a streaming `ReadableStream<Uint8Array>` and
 * strips `content-length`. No-op for routes with no pending `@defer` streams.
 */
export function applyNitroStreamingResponse(
  response: NitroRenderResponseLike,
  event: unknown,
): void {
  const handle = readNuxtDeferredStream(event);
  if (handle === undefined) {
    return;
  }
  const body = response.body;
  if (
    typeof body !== 'string' &&
    !(body instanceof Uint8Array) &&
    !isReadableStream(body) &&
    !isAsyncIterable(body)
  ) {
    return;
  }
  if (response.headers !== undefined) {
    for (const key of Object.keys(response.headers)) {
      if (key.toLowerCase() === 'content-length') {
        delete response.headers[key];
      }
    }
  }
  const signal = requestSignalOf(event);
  response.body = createNuxtDeferredResponseStream(
    body,
    handle,
    signal === undefined ? {} : { signal },
  );
}

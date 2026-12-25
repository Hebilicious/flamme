/**
 * Nuxt 5 / Nitro 3 streaming SSR `@defer` helpers.
 *
 * Bridges per-request Flamme `SsrDeferredStream` controllers created inside the Nuxt runtime plugin
 * (`./setup.ts`) with an H3 v2 / Nitro 3 server middleware (`./nitro-middleware.ts`), returning a
 * streaming Web `Response` that flushes the initial HTML shell immediately, injects CSP
 * nonce-aware `<script>` patch chunks before `</body>`, and cancels upstream transports on client
 * disconnect (Node `res` close/finish, Web `Request.signal` abort, or `ReadableStream.cancel()`).
 */
import type { SsrDeferredStream } from '@flamme-graphql/runtime';
import {
  mergeDeferredStreams,
  renderPatchScriptChunk,
  type HtmlShellStream,
} from '@flamme-graphql/vue/ssr';

/** Context property storing the active per-request deferred stream slot on Nitro's `event.context`. */
export const FLAMME_STREAM_CONTEXT_KEY = '_flammeDeferredStream';

/** Per-request streaming `@defer` state attached to a Nitro SSR event when deferred targets remain pending. */
export interface NuxtDeferredStreamHandle {
  /** Active `SsrDeferredStream` controllers keyed by client name (`''` for default). */
  readonly streams: Readonly<Record<string, SsrDeferredStream>>;
  /** Optional Content-Security-Policy nonce read from the SSR event context. */
  readonly nonce?: string;
  /** Idempotently disposes the per-request Flamme container and aborts in-flight transports. */
  readonly dispose: () => void;
}

interface NuxtDeferredStreamSlot {
  pending: boolean;
  handle: NuxtDeferredStreamHandle | undefined;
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

function isNuxtDeferredStreamSlot(value: unknown): value is NuxtDeferredStreamSlot {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const pending: unknown = Reflect.get(value, 'pending');
  const handle: unknown = Reflect.get(value, 'handle');
  return (
    typeof pending === 'boolean' && (handle === undefined || isNuxtDeferredStreamHandle(handle))
  );
}

/**
 * Reserves a per-request deferred stream slot on `event.context` before `app:rendered` fires so
 * Nuxt 5 streaming routes (`experimental.ssrStreaming`) can splice `@defer` patches once the shell
 * stream finishes rendering.
 */
export function prepareNuxtDeferredSlot(event: unknown): void {
  if (typeof event !== 'object' || event === null) {
    return;
  }
  const context: unknown = Reflect.get(event, 'context');
  if (typeof context === 'object' && context !== null) {
    const slot: NuxtDeferredStreamSlot = { pending: true, handle: undefined };
    Reflect.set(context, FLAMME_STREAM_CONTEXT_KEY, slot);
  }
}

/** Marks a prepared deferred stream slot as complete when no `@defer` targets remain pending. */
export function clearNuxtDeferredSlot(event: unknown): void {
  if (typeof event !== 'object' || event === null) {
    return;
  }
  const context: unknown = Reflect.get(event, 'context');
  if (typeof context !== 'object' || context === null) {
    return;
  }
  const entry: unknown = Reflect.get(context, FLAMME_STREAM_CONTEXT_KEY);
  if (isNuxtDeferredStreamSlot(entry)) {
    entry.pending = false;
  }
}

/** Attaches `handle` to `event.context` so Nitro streaming middleware streams deferred patches. */
export function attachNuxtDeferredStream(event: unknown, handle: NuxtDeferredStreamHandle): void {
  if (typeof event !== 'object' || event === null) {
    return;
  }
  const context: unknown = Reflect.get(event, 'context');
  if (typeof context === 'object' && context !== null) {
    const entry: unknown = Reflect.get(context, FLAMME_STREAM_CONTEXT_KEY);
    if (isNuxtDeferredStreamSlot(entry)) {
      entry.pending = false;
      entry.handle = handle;
      return;
    }
    const slot: NuxtDeferredStreamSlot = { pending: false, handle };
    Reflect.set(context, FLAMME_STREAM_CONTEXT_KEY, slot);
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

function readSlot(event: unknown): NuxtDeferredStreamSlot | undefined {
  if (typeof event !== 'object' || event === null) {
    return undefined;
  }
  const context: unknown = Reflect.get(event, 'context');
  if (typeof context !== 'object' || context === null) {
    return undefined;
  }
  const entry: unknown = Reflect.get(context, FLAMME_STREAM_CONTEXT_KEY);
  if (isNuxtDeferredStreamSlot(entry)) {
    return entry;
  }
  if (isNuxtDeferredStreamHandle(entry)) {
    return { pending: false, handle: entry };
  }
  return undefined;
}

/** Reads the active {@link NuxtDeferredStreamHandle} attached to `event.context`, if any. */
export function readNuxtDeferredStream(event: unknown): NuxtDeferredStreamHandle | undefined {
  return readSlot(event)?.handle;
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

function iterateShellText(
  body: string | Uint8Array | HtmlShellStream,
  signal: AbortSignal,
): AsyncIterable<string> {
  const decoder = new TextDecoder();
  if (typeof body === 'string') {
    return {
      async *[Symbol.asyncIterator]() {
        if (body.length > 0) {
          yield body;
        }
      },
    };
  }
  if (body instanceof Uint8Array) {
    return {
      async *[Symbol.asyncIterator]() {
        const text = decoder.decode(body);
        if (text.length > 0) {
          yield text;
        }
      },
    };
  }
  const isAborted = (): boolean => signal.aborted;
  if (isReadableStream(body)) {
    return {
      [Symbol.asyncIterator](): AsyncIterator<string> {
        const reader = body.getReader();
        let done = false;
        const onAbort = (): void => {
          void reader.cancel().catch(() => undefined);
        };
        if (isAborted()) {
          onAbort();
        } else {
          signal.addEventListener('abort', onAbort, { once: true });
        }
        const finish = async (): Promise<IteratorResult<string>> => {
          signal.removeEventListener('abort', onAbort);
          if (!done) {
            done = true;
            await reader.cancel().catch(() => undefined);
            reader.releaseLock();
          }
          return { value: undefined, done: true };
        };
        const next = async (): Promise<IteratorResult<string>> => {
          if (done || isAborted()) {
            return finish();
          }
          const chunk = await reader.read();
          if (chunk.done || isAborted()) {
            signal.removeEventListener('abort', onAbort);
            if (!done) {
              done = true;
              reader.releaseLock();
            }
            if (isAborted()) {
              return { value: undefined, done: true };
            }
            const rest = decoder.decode();
            return rest.length > 0
              ? { value: rest, done: false }
              : { value: undefined, done: true };
          }
          const text = decoder.decode(chunk.value, { stream: true });
          return text.length > 0 ? { value: text, done: false } : next();
        };
        return { next, return: finish };
      },
    };
  }
  return {
    [Symbol.asyncIterator](): AsyncIterator<string> {
      const iterator = body[Symbol.asyncIterator]();
      let done = false;
      const finish = async (): Promise<IteratorResult<string>> => {
        if (!done) {
          done = true;
          await iterator.return?.().catch(() => undefined);
        }
        return { value: undefined, done: true };
      };
      const next = async (): Promise<IteratorResult<string>> => {
        if (done || isAborted()) {
          return finish();
        }
        let onAbort: (() => void) | undefined;
        const aborted = new Promise<IteratorResult<string | Uint8Array>>((resolve) => {
          onAbort = () => {
            resolve({ value: undefined, done: true });
            try {
              void Promise.resolve(iterator.return?.()).catch(() => undefined);
            } catch {
              return;
            }
          };
          signal.addEventListener('abort', onAbort, { once: true });
        });
        let chunk: IteratorResult<string | Uint8Array>;
        try {
          chunk = await Promise.race([iterator.next(), aborted]);
        } finally {
          if (onAbort !== undefined) {
            signal.removeEventListener('abort', onAbort);
          }
        }
        if (chunk.done === true || isAborted()) {
          done = true;
          if (isAborted()) {
            return { value: undefined, done: true };
          }
          const rest = decoder.decode();
          return rest.length > 0 ? { value: rest, done: false } : { value: undefined, done: true };
        }
        const text =
          typeof chunk.value === 'string'
            ? chunk.value
            : decoder.decode(chunk.value, { stream: true });
        return text.length > 0 ? { value: text, done: false } : next();
      };
      return { next, return: finish };
    },
  };
}

/** Number of trailing characters held while scanning for a closing `</body>` tag. */
const TAIL_WINDOW = 32;

/**
 * Wraps an initial Nitro HTML response body (`string`, `Uint8Array`, `ReadableStream`, or
 * `AsyncIterable`) into a Web `ReadableStream<Uint8Array>` that flushes the shell immediately,
 * streams CSP-nonce-aware `<script>` `@defer` patch chunks before `</body>`, and disposes the
 * per-request Flamme client on stream completion or client disconnect without deadlocking parked
 * reads.
 *
 * Accepts either a resolved {@link NuxtDeferredStreamHandle} (buffered Nuxt SSR) or a lazy
 * resolver `() => NuxtDeferredStreamHandle | undefined` (Nuxt `experimental.ssrStreaming`, where
 * `app:rendered` attaches the handle right before the shell stream emits `</body>`).
 */
export function createNuxtDeferredResponseStream(
  initialBody: string | Uint8Array | HtmlShellStream,
  handleOrResolve: NuxtDeferredStreamHandle | (() => NuxtDeferredStreamHandle | undefined),
  options: { readonly signal?: AbortSignal } = {},
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const cancelController = new AbortController();
  const forwardAbort = (): void => {
    cancelController.abort(options.signal?.reason);
  };
  if (options.signal?.aborted === true) {
    forwardAbort();
  } else {
    options.signal?.addEventListener('abort', forwardAbort, { once: true });
  }

  const resolveHandle =
    typeof handleOrResolve === 'function'
      ? handleOrResolve
      : (): NuxtDeferredStreamHandle => handleOrResolve;
  let activeHandle: NuxtDeferredStreamHandle | undefined =
    typeof handleOrResolve === 'function' ? undefined : handleOrResolve;

  let closed = false;
  const closeAll = (): void => {
    if (closed) {
      return;
    }
    closed = true;
    options.signal?.removeEventListener('abort', forwardAbort);
    cancelController.abort();
    const handle = activeHandle ?? resolveHandle();
    if (handle !== undefined) {
      for (const stream of Object.values(handle.streams)) {
        stream.close();
      }
      handle.dispose();
    }
  };

  async function* generate(): AsyncGenerator<Uint8Array> {
    if (cancelController.signal.aborted) {
      closeAll();
      return;
    }
    try {
      let tailBuf = '';
      for await (const text of iterateShellText(initialBody, cancelController.signal)) {
        if (cancelController.signal.aborted) {
          return;
        }
        tailBuf += text;
        if (tailBuf.length > TAIL_WINDOW) {
          const flushLen = tailBuf.length - TAIL_WINDOW;
          yield encoder.encode(tailBuf.slice(0, flushLen));
          tailBuf = tailBuf.slice(flushLen);
        }
      }
      if (cancelController.signal.aborted) {
        return;
      }
      const { head, tail } = splitHtmlBodyTail(tailBuf);
      if (head.length > 0) {
        yield encoder.encode(head);
      }
      const handle = activeHandle ?? resolveHandle();
      activeHandle = handle;
      if (handle !== undefined) {
        const scriptOptions = handle.nonce === undefined ? {} : { nonce: handle.nonce };
        for await (const patch of mergeDeferredStreams(handle.streams, cancelController.signal)) {
          if (cancelController.signal.aborted) {
            return;
          }
          yield encoder.encode(renderPatchScriptChunk(patch, scriptOptions));
        }
      }
      if (!cancelController.signal.aborted && tail.length > 0) {
        yield encoder.encode(tail);
      }
    } finally {
      closeAll();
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
        closeAll();
        controller.error(error);
      }
    },
    async cancel() {
      closeAll();
      await iterator.return(undefined).catch(() => undefined);
    },
  });
}

function isStreamableHtmlResponse(response: Response, requireHtmlContentType: boolean): boolean {
  const status = response.status;
  if (
    status === 204 ||
    status === 205 ||
    status === 304 ||
    (status >= 300 && status < 400) ||
    response.body === null
  ) {
    return false;
  }
  if (!requireHtmlContentType) {
    return true;
  }
  const contentType = response.headers.get('content-type');
  return contentType === null || contentType.length === 0 || contentType.includes('text/html');
}

/**
 * H3 v2 / Nitro 3 response wrapper: when `event.context` holds pending `@defer` streams (or a
 * streaming Nuxt SSR route whose `app:rendered` will fire before `</body>`), returns a streaming
 * Web `Response` (removing `content-length` and streaming `<script>` patch chunks before
 * `</body>`). Returns `result` unchanged when no deferred stream can be emitted.
 */
export function wrapNuxtStreamingResponse(result: unknown, event: unknown): unknown {
  const slot = readSlot(event);
  if (slot === undefined || (!slot.pending && slot.handle === undefined)) {
    return result;
  }
  const signal = requestSignalOf(event);
  const streamOptions = signal === undefined ? {} : { signal };
  const handleOrResolve: NuxtDeferredStreamHandle | (() => NuxtDeferredStreamHandle | undefined) =
    slot.handle ?? (() => readNuxtDeferredStream(event));

  if (result instanceof Response) {
    if (!isStreamableHtmlResponse(result, slot.handle === undefined)) {
      slot.handle?.dispose();
      return result;
    }
    const headers = new Headers(result.headers);
    headers.delete('content-length');
    const body = createNuxtDeferredResponseStream(
      result.body ?? '',
      handleOrResolve,
      streamOptions,
    );
    return new Response(body, {
      status: result.status,
      statusText: result.statusText,
      headers,
    });
  }
  if (
    slot.handle !== undefined &&
    (typeof result === 'string' ||
      result instanceof Uint8Array ||
      isReadableStream(result) ||
      isAsyncIterable(result))
  ) {
    const body = createNuxtDeferredResponseStream(result, slot.handle, streamOptions);
    return new Response(body, {
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });
  }
  slot.handle?.dispose();
  return result;
}

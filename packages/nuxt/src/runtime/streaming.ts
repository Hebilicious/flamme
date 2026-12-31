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
  iterateHtmlShell,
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

type NuxtDeferredStreamSlot =
  | { readonly state: 'pending'; readonly disposers: Set<() => void> }
  | { readonly state: 'complete'; readonly disposers: Set<() => void> }
  | {
      readonly state: 'streaming';
      readonly handle: NuxtDeferredStreamHandle;
      readonly disposers: Set<() => void>;
    }
  | { readonly state: 'disposed' };

/** `true` when `event` carries a Node `ServerResponse` (`event.node.res.once`) owning request-end lifecycle. */
export function hasNodeResponse(event: unknown): boolean {
  const node: unknown =
    typeof event === 'object' && event !== null ? Reflect.get(event, 'node') : undefined;
  const response: unknown =
    typeof node === 'object' && node !== null ? Reflect.get(node, 'res') : undefined;
  return (
    typeof response === 'object' &&
    response !== null &&
    typeof Reflect.get(response, 'once') === 'function'
  );
}

function contextOf(event: unknown): object | undefined {
  if (typeof event !== 'object' || event === null) {
    return undefined;
  }
  const context: unknown = Reflect.get(event, 'context');
  return typeof context === 'object' && context !== null ? context : undefined;
}

/** Extracts a CSP nonce from Nitro / Nuxt SSR event context (`event.context.nonce` or `cspNonce`). */
export function nonceOf(event: unknown): string | undefined {
  const context = contextOf(event);
  if (context === undefined) {
    return undefined;
  }
  const nonce: unknown = Reflect.get(context, 'nonce');
  if (typeof nonce === 'string' && nonce.length > 0) {
    return nonce;
  }
  const cspNonce: unknown = Reflect.get(context, 'cspNonce');
  return typeof cspNonce === 'string' && cspNonce.length > 0 ? cspNonce : undefined;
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

function isNuxtDeferredStreamSlot(value: unknown): value is NuxtDeferredStreamSlot {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const state: unknown = Reflect.get(value, 'state');
  if (state === 'disposed') {
    return true;
  }
  const disposers: unknown = Reflect.get(value, 'disposers');
  if (!(disposers instanceof Set)) {
    return false;
  }
  if (state === 'pending' || state === 'complete') {
    return true;
  }
  return state === 'streaming' && isNuxtDeferredStreamHandle(Reflect.get(value, 'handle'));
}

function writeSlot(event: unknown, slot: NuxtDeferredStreamSlot): void {
  const context = contextOf(event);
  if (context !== undefined) {
    Reflect.set(context, FLAMME_STREAM_CONTEXT_KEY, slot);
  }
}

/**
 * Reserves a per-request deferred stream slot on `event.context` before `app:rendered` fires so
 * Nuxt 5 streaming routes (`experimental.ssrStreaming`) can splice `@defer` patches once the shell
 * stream finishes rendering, and registers `dispose` so Nitro middleware disposes the client at
 * request end on pure Web/H3 runtimes without `event.node.res`.
 */
export function prepareNuxtDeferredSlot(event: unknown, dispose?: () => void): void {
  if (contextOf(event) === undefined) {
    return;
  }
  const existing = readSlot(event);
  const disposers =
    existing !== undefined && existing.state !== 'disposed'
      ? existing.disposers
      : new Set<() => void>();
  if (dispose !== undefined) {
    disposers.add(dispose);
  }
  writeSlot(event, { state: 'pending', disposers });
}

/** Marks a prepared deferred stream slot as complete when no `@defer` targets remain pending. */
export function clearNuxtDeferredSlot(event: unknown): void {
  const slot = readSlot(event);
  if (slot !== undefined && slot.state === 'pending') {
    writeSlot(event, { state: 'complete', disposers: slot.disposers });
  }
}

/** Detaches a single per-request disposer from `event.context` once its container has been disposed. */
export function releaseNuxtDeferredDisposer(event: unknown, dispose: () => void): void {
  const slot = readSlot(event);
  if (slot === undefined || slot.state === 'disposed') {
    return;
  }
  slot.disposers.delete(dispose);
  if (slot.state === 'streaming' && slot.handle.dispose === dispose) {
    writeSlot(
      event,
      slot.disposers.size === 0
        ? { state: 'disposed' }
        : { state: 'complete', disposers: slot.disposers },
    );
    return;
  }
  if (slot.disposers.size === 0 && slot.state !== 'streaming') {
    writeSlot(event, { state: 'disposed' });
  }
}

/** Disposes every per-request Flamme container attached to `event.context` idempotently. */
export function disposeNuxtRequest(event: unknown): void {
  const slot = readSlot(event);
  if (slot === undefined || slot.state === 'disposed') {
    return;
  }
  const handle = slot.state === 'streaming' ? slot.handle : undefined;
  const disposers = [...slot.disposers];
  slot.disposers.clear();
  writeSlot(event, { state: 'disposed' });
  if (handle !== undefined) {
    for (const stream of Object.values(handle.streams)) {
      stream.close();
    }
    handle.dispose();
  }
  for (const dispose of disposers) {
    dispose();
  }
}

/** Attaches `handle` to `event.context` so Nitro streaming middleware streams deferred patches. */
export function attachNuxtDeferredStream(event: unknown, handle: NuxtDeferredStreamHandle): void {
  if (contextOf(event) === undefined) {
    return;
  }
  const existing = readSlot(event);
  const disposers =
    existing !== undefined && existing.state !== 'disposed'
      ? existing.disposers
      : new Set<() => void>();
  disposers.add(handle.dispose);
  writeSlot(event, { state: 'streaming', handle, disposers });
}

function readSlot(event: unknown): NuxtDeferredStreamSlot | undefined {
  const context = contextOf(event);
  if (context === undefined) {
    return undefined;
  }
  const entry: unknown = Reflect.get(context, FLAMME_STREAM_CONTEXT_KEY);
  return isNuxtDeferredStreamSlot(entry) ? entry : undefined;
}

/** Reads the active {@link NuxtDeferredStreamHandle} attached to `event.context`, if any. */
export function readNuxtDeferredStream(event: unknown): NuxtDeferredStreamHandle | undefined {
  const slot = readSlot(event);
  return slot !== undefined && slot.state === 'streaming' ? slot.handle : undefined;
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
  const bodyEnd = html.toLowerCase().lastIndexOf('</body>');
  if (bodyEnd === -1) {
    return { head: html, tail: '' };
  }
  return { head: html.slice(0, bodyEnd), tail: html.slice(bodyEnd) };
}

function iterateBodyText(
  body: string | Uint8Array | HtmlShellStream,
  signal: AbortSignal,
): AsyncIterable<string> {
  if (typeof body === 'string' || body instanceof Uint8Array) {
    const text = typeof body === 'string' ? body : new TextDecoder().decode(body);
    return {
      async *[Symbol.asyncIterator]() {
        if (text.length > 0) {
          yield text;
        }
      },
    };
  }
  return iterateHtmlShell(body, signal);
}

/** Number of trailing characters held while scanning for a closing `</body>` tag. */
const TAIL_WINDOW = 32;

/**
 * Wraps an initial Nitro HTML response body (`string`, `Uint8Array`, `ReadableStream`, or
 * `AsyncIterable`) into a Web `ReadableStream<Uint8Array>` that flushes the shell immediately,
 * streams CSP-nonce-aware `<script>` `@defer` patch chunks before `</body>`, and disposes the
 * per-request Flamme client on stream completion or client disconnect without deadlocking parked
 * reads.
 */
export function createNuxtDeferredResponseStream(
  initialBody: string | Uint8Array | HtmlShellStream,
  handleOrResolve: NuxtDeferredStreamHandle | (() => NuxtDeferredStreamHandle | undefined),
  options: { readonly signal?: AbortSignal; readonly onClose?: () => void } = {},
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
    options.onClose?.();
  };

  async function* generate(): AsyncGenerator<Uint8Array> {
    if (cancelController.signal.aborted) {
      closeAll();
      return;
    }
    try {
      let tailBuf = '';
      for await (const text of iterateBodyText(initialBody, cancelController.signal)) {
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
 * `</body>`). On pure Web/H3 runtimes without `event.node.res`, disposes non-streaming per-request
 * containers on response completion while Node runtimes defer non-streaming disposal to
 * `event.node.res` `finish`/`close`.
 */
export function wrapNuxtStreamingResponse(result: unknown, event: unknown): unknown {
  const slot = readSlot(event);
  if (slot === undefined || slot.state === 'disposed') {
    return result;
  }
  if (slot.state === 'complete') {
    if (!hasNodeResponse(event)) {
      disposeNuxtRequest(event);
    }
    return result;
  }
  const signal = requestSignalOf(event);
  const streamOptions = {
    ...(signal === undefined ? {} : { signal }),
    onClose: () => {
      disposeNuxtRequest(event);
    },
  };
  const attachedHandle = slot.state === 'streaming' ? slot.handle : undefined;
  const handleOrResolve: NuxtDeferredStreamHandle | (() => NuxtDeferredStreamHandle | undefined) =
    attachedHandle ?? (() => readNuxtDeferredStream(event));

  if (result instanceof Response) {
    if (!isStreamableHtmlResponse(result, attachedHandle === undefined)) {
      if (attachedHandle !== undefined || !hasNodeResponse(event)) {
        disposeNuxtRequest(event);
      }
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
    attachedHandle !== undefined &&
    (typeof result === 'string' ||
      result instanceof Uint8Array ||
      isReadableStream(result) ||
      isAsyncIterable(result))
  ) {
    const body = createNuxtDeferredResponseStream(result, attachedHandle, streamOptions);
    return new Response(body, {
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });
  }
  if (attachedHandle !== undefined || !hasNodeResponse(event)) {
    disposeNuxtRequest(event);
  }
  return result;
}

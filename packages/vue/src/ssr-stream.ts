/**
 * Streaming SSR `@defer` HTML transform and client post-hydration patch buffer
 * (`@flamme-graphql/vue/ssr`).
 *
 * Implements Strategy A (post-hydration patch buffer) with zero `node:*` imports so the same
 * module runs on Node 24+, Cloudflare Workers, Deno, Bun, and browsers:
 *
 * 1. Server flushes the Vue SSR HTML shell (`renderToWebStream` or `renderToNodeStream`) as soon
 *    as the initial GraphQL payload settles, followed by the bootstrap script (`snapshot` +
 *    `pendingDeferred`).
 * 2. As `@defer` patches arrive, the server streams `<script nonce="...">` chunks pushing
 *    normalized `SerializedStreamPatch` deltas into `window[globalKey]`.
 * 3. On the browser, patches arriving before `app.mount()` queue in memory without mutating the
 *    cache or DOM (0 Vue 3.6 Vapor hydration warnings, 0 duplicate GraphQL requests). Calling
 *    {@link attachDeferredStream} after `app.mount()` drains the queue and binds live delivery.
 */
import type {
  Client,
  HydrateOptions,
  SerializedSsrBootstrap,
  SerializedStreamPatch,
  SsrDeferredStream,
} from '@flamme-graphql/runtime';

/** Default `window` property carrying the streaming SSR patch buffer and bootstrap payload. */
export const DEFAULT_STREAM_GLOBAL_KEY = '__FLAMME_STREAM__';

/** Options controlling generated `<script>` tags for streaming SSR `@defer` chunks. */
export interface StreamScriptOptions {
  /** Content-Security-Policy nonce written as `nonce="..."` on every emitted `<script>` tag. */
  readonly nonce?: string;
  /** Global property name on `window` / `globalThis`. Defaults to {@link DEFAULT_STREAM_GLOBAL_KEY}. */
  readonly globalKey?: string;
}

/** Input shell stream accepted by {@link streamDeferredChunks} and {@link streamDeferredHtml}. */
export type HtmlShellStream = ReadableStream<Uint8Array> | AsyncIterable<string | Uint8Array>;

/** Multi-client map of initial SSR bootstrap payloads keyed by client name (`''` for default). */
export type MultiClientSsrBootstrap = Readonly<Record<string, SerializedSsrBootstrap>>;

/** Options for {@link streamDeferredChunks} and {@link streamDeferredHtml}. */
export interface StreamDeferredHtmlOptions extends StreamScriptOptions {
  /** Vue SSR shell stream (`renderToWebStream(app)` or `renderToNodeStream(app)`). */
  readonly shell: HtmlShellStream;
  /** Single-client SSR stream controller created via `client.createSsrStream()`. */
  readonly stream?: SsrDeferredStream;
  /** Multi-client SSR stream controllers keyed by client name (`''` for default). */
  readonly streams?: Readonly<Record<string, SsrDeferredStream>>;
  /** HTML written before the Vue shell. Defaults to `'<!doctype html><html><body><div id="app">'`. */
  readonly prefix?: string;
  /** HTML written immediately after the Vue shell and before the bootstrap script. Defaults to `'</div>'`. */
  readonly shellClose?: string;
  /** HTML written after the last deferred patch settles. Defaults to `'</body></html>'`. */
  readonly suffix?: string;
  /** Cancels streaming and closes upstream deferred streams on client disconnect. */
  readonly signal?: AbortSignal;
  /** Invoked once if the response stream is cancelled, aborted, or errors before finishing. */
  readonly onCancel?: () => void;
  /** Invoked once when the response stream ends, whether it completes normally, is cancelled, aborts, or errors. */
  readonly onFinally?: () => void;
}

/** Client-side buffer object installed on `window[globalKey]` by streamed `<script>` chunks. */
export interface ClientDeferredStreamQueue {
  bootstrap: SerializedSsrBootstrap | MultiClientSsrBootstrap | null;
  readonly queue: SerializedStreamPatch[];
  sink: ((patch: SerializedStreamPatch) => void) | null;
  push(patch: SerializedStreamPatch): void;
}

/** Options for {@link readDeferredBootstrap}. */
export interface ReadDeferredBootstrapOptions {
  /** Global property name to read from. Defaults to {@link DEFAULT_STREAM_GLOBAL_KEY}. */
  readonly globalKey?: string;
  /** Target global object. Defaults to `globalThis`. */
  readonly target?: Record<string, unknown>;
}

/** Options for {@link attachDeferredStream}. */
export interface AttachDeferredStreamOptions extends ReadDeferredBootstrapOptions {
  /** Snapshot validation limits forwarded to `client.applyStreamPatch()`. */
  readonly hydrateOptions?: Omit<HydrateOptions, 'merge'>;
}

/**
 * Serializes `value` as JSON safe for embedding directly inside an HTML `<script>` element.
 * Escapes `<`, `>`, `&`, `U+2028`, and `U+2029` so user data can never break out of `<script>`.
 */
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

function scriptOpenTag(nonce: string | undefined): string {
  return nonce === undefined || nonce.length === 0
    ? '<script>'
    : `<script nonce="${escapeAttr(nonce)}">`;
}

function globalAccessor(globalKey: string): string {
  return `window[${escapeJsonForScript(globalKey)}]`;
}

function queueInitExpression(globalKey: string): string {
  const ref = globalAccessor(globalKey);
  return `${ref}=${ref}||{bootstrap:null,queue:[],sink:null,push(c){this.sink?this.sink(c):this.queue.push(c)}};`;
}

/**
 * Renders the initial shell `<script>` chunk defining the post-hydration patch buffer and initial
 * `{ snapshot, pendingDeferred }` bootstrap payload.
 */
export function renderBootstrapScript(
  bootstrap: SerializedSsrBootstrap | MultiClientSsrBootstrap,
  options: StreamScriptOptions = {},
): string {
  const globalKey = options.globalKey ?? DEFAULT_STREAM_GLOBAL_KEY;
  const ref = globalAccessor(globalKey);
  return `${scriptOpenTag(options.nonce)}${queueInitExpression(globalKey)}${ref}.bootstrap=${escapeJsonForScript(bootstrap)};</script>`;
}

/**
 * Renders one streamed `@defer` `<script>` chunk that buffers before `app.mount()` or applies
 * live into the hydrated Flamme client after {@link attachDeferredStream} runs.
 */
export function renderPatchScriptChunk(
  patch: SerializedStreamPatch,
  options: StreamScriptOptions = {},
): string {
  const globalKey = options.globalKey ?? DEFAULT_STREAM_GLOBAL_KEY;
  return `${scriptOpenTag(options.nonce)}(${queueInitExpression(globalKey).slice(0, -1)}).push(${escapeJsonForScript(patch)});</script>`;
}

function isReadableStream(value: HtmlShellStream): value is ReadableStream<Uint8Array> {
  return typeof Reflect.get(value, 'getReader') === 'function';
}

/**
 * Streams UTF-8 text chunks from a Web `ReadableStream<Uint8Array>` or `AsyncIterable` HTML shell,
 * cancelling parked reads immediately when `signal` aborts.
 */
export function iterateHtmlShell(
  shell: HtmlShellStream,
  signal: AbortSignal | undefined,
): AsyncIterable<string> {
  const decoder = new TextDecoder();
  const isAborted = (): boolean => signal?.aborted === true;
  if (isReadableStream(shell)) {
    return {
      [Symbol.asyncIterator](): AsyncIterator<string> {
        const reader = shell.getReader();
        let done = false;
        const onAbort = (): void => {
          void reader.cancel().catch(() => undefined);
        };
        if (isAborted()) {
          onAbort();
        } else {
          signal?.addEventListener('abort', onAbort, { once: true });
        }
        const finish = async (): Promise<IteratorResult<string>> => {
          signal?.removeEventListener('abort', onAbort);
          if (!done) {
            done = true;
            await reader.cancel().catch(() => undefined);
            reader.releaseLock();
          }
          return { value: undefined, done: true };
        };
        const readNext = async (): Promise<IteratorResult<string>> => {
          if (done || isAborted()) {
            return finish();
          }
          const next = await reader.read();
          if (next.done || isAborted()) {
            signal?.removeEventListener('abort', onAbort);
            if (!done) {
              done = true;
              reader.releaseLock();
            }
            if (isAborted()) {
              return { value: undefined, done: true };
            }
            const tail = decoder.decode();
            return tail.length > 0
              ? { value: tail, done: false }
              : { value: undefined, done: true };
          }
          const text = decoder.decode(next.value, { stream: true });
          return text.length > 0 ? { value: text, done: false } : readNext();
        };
        return { next: readNext, return: finish };
      },
    };
  }
  return {
    [Symbol.asyncIterator](): AsyncIterator<string> {
      const iterator = shell[Symbol.asyncIterator]();
      let done = false;
      const finish = async (): Promise<IteratorResult<string>> => {
        if (!done) {
          done = true;
          await iterator.return?.().catch(() => undefined);
        }
        return { value: undefined, done: true };
      };
      const readNext = async (): Promise<IteratorResult<string>> => {
        if (done || isAborted()) {
          return finish();
        }
        let next: IteratorResult<string | Uint8Array>;
        if (signal === undefined) {
          next = await iterator.next();
        } else {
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
          try {
            next = await Promise.race([iterator.next(), aborted]);
          } finally {
            if (onAbort !== undefined) {
              signal.removeEventListener('abort', onAbort);
            }
          }
        }
        if (next.done === true || isAborted()) {
          done = true;
          if (isAborted()) {
            return { value: undefined, done: true };
          }
          const tail = decoder.decode();
          return tail.length > 0 ? { value: tail, done: false } : { value: undefined, done: true };
        }
        const chunk = next.value;
        const text = typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
        return text.length > 0 ? { value: text, done: false } : readNext();
      };
      return { next: readNext, return: finish };
    },
  };
}

interface ActivePatchSlot {
  readonly clientName: string | undefined;
  readonly iterator: AsyncIterator<SerializedStreamPatch>;
  nextPromise: Promise<{
    readonly slot: ActivePatchSlot;
    readonly result: IteratorResult<SerializedStreamPatch>;
  }>;
}

function advancePatchSlot(slot: ActivePatchSlot): void {
  slot.nextPromise = slot.iterator.next().then((result) => ({ slot, result }));
}

function isSsrDeferredStream(
  value: Readonly<Record<string, SsrDeferredStream>> | SsrDeferredStream,
): value is SsrDeferredStream {
  return typeof Reflect.get(value, 'captureInitial') === 'function';
}

/**
 * Merges one or more {@link SsrDeferredStream} controllers into a single async iterable of
 * {@link SerializedStreamPatch} deltas in arrival order, tagging multi-client patches with their
 * client name and cancelling all underlying iterators immediately when `signal` aborts.
 */
export function mergeDeferredStreams(
  streams: Readonly<Record<string, SsrDeferredStream>> | SsrDeferredStream,
  signal?: AbortSignal,
): AsyncIterable<SerializedStreamPatch> {
  const entries: readonly (readonly [string | undefined, SsrDeferredStream])[] =
    isSsrDeferredStream(streams) ? [[undefined, streams]] : Object.entries(streams);
  return mergePatchStreams(entries, signal);
}

function mergePatchStreams(
  entries: readonly (readonly [string | undefined, SsrDeferredStream])[],
  signal: AbortSignal | undefined,
): AsyncIterable<SerializedStreamPatch> {
  if (entries.length === 0) {
    return {
      [Symbol.asyncIterator]: () => ({
        next: () => Promise.resolve({ value: undefined, done: true }),
      }),
    };
  }

  return {
    [Symbol.asyncIterator](): AsyncIterator<SerializedStreamPatch> {
      const active = new Set<ActivePatchSlot>();
      const closeStreams = (): void => {
        for (const [, stream] of entries) {
          stream.close();
        }
      };
      const onAbort = (): void => {
        closeStreams();
      };
      if (signal?.aborted === true) {
        closeStreams();
      } else {
        signal?.addEventListener('abort', onAbort, { once: true });
      }
      for (const [clientName, stream] of entries) {
        const iterator = stream.patches[Symbol.asyncIterator]();
        const slot: ActivePatchSlot = {
          clientName,
          iterator,
          nextPromise: new Promise(() => undefined),
        };
        advancePatchSlot(slot);
        active.add(slot);
      }
      const closeAll = async (): Promise<IteratorResult<SerializedStreamPatch>> => {
        signal?.removeEventListener('abort', onAbort);
        closeStreams();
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
        advancePatchSlot(settled.slot);
        const clientName = settled.slot.clientName;
        const tagged =
          clientName !== undefined && clientName.length > 0 && patch.client === undefined
            ? { ...patch, client: clientName }
            : patch;
        return { value: tagged, done: false };
      };
      return { next: pullNext, return: closeAll };
    },
  };
}

/**
 * Streams HTML string chunks for Strategy A SSR `@defer`: flushes the Vue SSR shell immediately,
 * emits the bootstrap `<script>` right after the shell closes, streams each `@defer` patch as a
 * CSP-nonce-aware `<script>` chunk, and cleanly cancels upstream streams on disconnect.
 *
 * Works with both `renderToWebStream` and `renderToNodeStream` (pass directly to Node's
 * `Readable.from(streamDeferredChunks(...))` or wrap with {@link streamDeferredHtml}).
 */
export async function* streamDeferredChunks(
  options: StreamDeferredHtmlOptions,
): AsyncGenerator<string> {
  const prefix = options.prefix ?? '<!doctype html><html><body><div id="app">';
  const shellClose = options.shellClose ?? '</div>';
  const suffix = options.suffix ?? '</body></html>';
  const scriptOptions: StreamScriptOptions = {
    ...(options.nonce === undefined ? {} : { nonce: options.nonce }),
    ...(options.globalKey === undefined ? {} : { globalKey: options.globalKey }),
  };

  const namedStreams: readonly (readonly [string | undefined, SsrDeferredStream])[] =
    options.streams !== undefined
      ? Object.entries(options.streams)
      : options.stream !== undefined
        ? [[undefined, options.stream]]
        : [];

  let state: 'streaming' | 'completed' | 'cancelled' = 'streaming';
  const closeStreams = (): void => {
    for (const [, stream] of namedStreams) {
      stream.close();
    }
  };
  const finishCancelled = (): void => {
    if (state !== 'streaming') {
      return;
    }
    state = 'cancelled';
    closeStreams();
    try {
      options.onCancel?.();
    } finally {
      options.onFinally?.();
    }
  };
  const finishCompleted = (): void => {
    if (state !== 'streaming') {
      return;
    }
    state = 'completed';
    closeStreams();
    options.onFinally?.();
  };

  const onAbort = (): void => {
    finishCancelled();
  };
  const isAborted = (): boolean => options.signal?.aborted === true;
  if (isAborted()) {
    if (isReadableStream(options.shell) && !options.shell.locked) {
      await options.shell.cancel().catch(() => undefined);
    }
    finishCancelled();
    return;
  }
  options.signal?.addEventListener('abort', onAbort, { once: true });

  try {
    if (prefix.length > 0) {
      yield prefix;
    }
    for await (const chunk of iterateHtmlShell(options.shell, options.signal)) {
      if (isAborted()) {
        finishCancelled();
        return;
      }
      yield chunk;
    }
    if (isAborted()) {
      finishCancelled();
      return;
    }
    if (shellClose.length > 0) {
      yield shellClose;
    }

    if (options.streams !== undefined) {
      const multiBootstrap: Record<string, SerializedSsrBootstrap> = {};
      for (const [name, stream] of Object.entries(options.streams)) {
        multiBootstrap[name] = stream.captureInitial();
      }
      yield renderBootstrapScript(multiBootstrap, scriptOptions);
    } else if (options.stream !== undefined) {
      yield renderBootstrapScript(options.stream.captureInitial(), scriptOptions);
    }

    for await (const patch of mergePatchStreams(namedStreams, options.signal)) {
      if (isAborted()) {
        finishCancelled();
        return;
      }
      yield renderPatchScriptChunk(patch, scriptOptions);
    }

    if (isAborted()) {
      finishCancelled();
      return;
    }
    if (suffix.length > 0) {
      yield suffix;
    }
    finishCompleted();
  } finally {
    options.signal?.removeEventListener('abort', onAbort);
    if (state === 'streaming') {
      finishCancelled();
    }
  }
}

/**
 * Web Streams wrapper around {@link streamDeferredChunks}, returning a UTF-8
 * `ReadableStream<Uint8Array>` suitable for `new Response(...)` in Node, Cloudflare Workers, Deno,
 * and Bun. Cancelling the response cancels the upstream shell and `@defer` streams immediately.
 */
export function streamDeferredHtml(options: StreamDeferredHtmlOptions): ReadableStream<Uint8Array> {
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
  const iterator = streamDeferredChunks({
    ...options,
    signal: cancelController.signal,
  })[Symbol.asyncIterator]();
  const cleanupBridge = (): void => {
    options.signal?.removeEventListener('abort', forwardAbort);
  };
  let started = false;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      started = true;
      try {
        const next = await iterator.next();
        if (next.done === true) {
          cleanupBridge();
          controller.close();
          return;
        }
        controller.enqueue(encoder.encode(next.value));
      } catch (error) {
        cleanupBridge();
        controller.error(error);
      }
    },
    async cancel() {
      cleanupBridge();
      cancelController.abort();
      if (!started) {
        started = true;
        await iterator.next().catch(() => undefined);
      }
      await iterator.return(undefined).catch(() => undefined);
    },
  });
}

function isClient(value: Client | Readonly<Record<string, Client>>): value is Client {
  return typeof Reflect.get(value, 'applyStreamPatch') === 'function';
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSsrBootstrap(value: unknown): value is SerializedSsrBootstrap {
  if (!isPlainObject(value)) {
    return false;
  }
  const snapshot: unknown = Reflect.get(value, 'snapshot');
  const pending: unknown = Reflect.get(value, 'pendingDeferred');
  return isPlainObject(snapshot) && Reflect.get(snapshot, 'v') === 2 && Array.isArray(pending);
}

function isMultiClientBootstrap(value: unknown): value is MultiClientSsrBootstrap {
  if (!isPlainObject(value)) {
    return false;
  }
  const values = Object.values(value);
  return values.length > 0 && values.every((entry) => isSsrBootstrap(entry));
}

function isClientDeferredStreamQueue(value: unknown): value is ClientDeferredStreamQueue {
  if (!isPlainObject(value)) {
    return false;
  }
  const sink: unknown = Reflect.get(value, 'sink');
  const bootstrap: unknown = Reflect.get(value, 'bootstrap');
  return (
    Array.isArray(Reflect.get(value, 'queue')) &&
    typeof Reflect.get(value, 'push') === 'function' &&
    (sink === null || typeof sink === 'function') &&
    (bootstrap === null || isSsrBootstrap(bootstrap) || isMultiClientBootstrap(bootstrap))
  );
}

function ensureClientQueue(
  target: Record<string, unknown>,
  globalKey: string,
): ClientDeferredStreamQueue {
  const existing: unknown = target[globalKey];
  if (isClientDeferredStreamQueue(existing)) {
    return existing;
  }
  const created: ClientDeferredStreamQueue = {
    bootstrap: null,
    queue: [],
    sink: null,
    push(patch) {
      if (this.sink !== null) {
        this.sink(patch);
      } else {
        this.queue.push(patch);
      }
    },
  };
  target[globalKey] = created;
  return created;
}

/** Reads the initial SSR bootstrap payload written by {@link renderBootstrapScript}, if present. */
export function readDeferredBootstrap(
  options: ReadDeferredBootstrapOptions = {},
): SerializedSsrBootstrap | MultiClientSsrBootstrap | undefined {
  const target: Record<string, unknown> = options.target ?? globalThis;
  const globalKey = options.globalKey ?? DEFAULT_STREAM_GLOBAL_KEY;
  const entry: unknown = target[globalKey];
  if (!isPlainObject(entry)) {
    return undefined;
  }
  const bootstrap: unknown = Reflect.get(entry, 'bootstrap');
  if (isSsrBootstrap(bootstrap) || isMultiClientBootstrap(bootstrap)) {
    return bootstrap;
  }
  return undefined;
}

/**
 * Connects the browser's Strategy A post-hydration patch buffer to one Flamme client (or a
 * multi-client map) **after** `app.mount()` finishes. Drains every chunk buffered while the client
 * bundle booted, then binds live delivery for subsequent streamed `@defer` chunks.
 *
 * Returns an idempotent detach function.
 */
export function attachDeferredStream(
  clients: Client | Readonly<Record<string, Client>>,
  options: AttachDeferredStreamOptions = {},
): () => void {
  const target: Record<string, unknown> = options.target ?? globalThis;
  const globalKey = options.globalKey ?? DEFAULT_STREAM_GLOBAL_KEY;
  const buffer = ensureClientQueue(target, globalKey);

  const apply = (patch: SerializedStreamPatch): void => {
    if (isClient(clients)) {
      clients.applyStreamPatch(patch, options.hydrateOptions);
      return;
    }
    const client = clients[patch.client ?? ''];
    if (client !== undefined) {
      client.applyStreamPatch(patch, options.hydrateOptions);
    }
  };

  const pending = buffer.queue.splice(0);
  for (const patch of pending) {
    apply(patch);
  }
  buffer.sink = apply;

  let active = true;
  return () => {
    if (!active) {
      return;
    }
    active = false;
    if (buffer.sink === apply) {
      buffer.sink = null;
    }
  };
}

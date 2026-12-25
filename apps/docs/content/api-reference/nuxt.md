---
slug: "nuxt"
package: "@flamme-graphql/nuxt"
subpaths: "@flamme-graphql/nuxt/runtime/nitro-middleware, @flamme-graphql/nuxt/runtime/plugin, @flamme-graphql/nuxt/runtime/streaming, @flamme-graphql/nuxt/runtime/transport"
exports: 19
summary: "**Node only.** The Nuxt module (`modules: ['@flamme-graphql/nuxt']`) and the two seams it is built from: the routing plugin that points Flamme at Nuxt's pages, and the page key it stamps on each page record."
---

## `@flamme-graphql/nuxt`

**Node only.** The Nuxt module (`modules: ['@flamme-graphql/nuxt']`) and the two seams it is built from: the routing plugin that points Flamme at Nuxt's pages, and the page key it stamps on each page record.

### `ModuleOptions`

`interface` · `src/module.ts`

```ts
interface ModuleOptions {
  readonly endpoint?: string;
  readonly endpoints?: Readonly<Record<string, string>>;
  readonly forwardHeaders?: readonly string[];
  readonly forwardHeadersTo?: readonly string[];
  readonly configFile?: string;
  readonly prefetchLinks?: boolean;
  readonly devtools?: boolean;
}
```

### `default (@flamme-graphql/nuxt)`

`default` · `src/module.ts`

```ts
export default module;
```

### `nuxtRoutingPlugin`

`function` · `src/pages.ts`

```ts
function nuxtRoutingPlugin(pagesDir: string): CompilerPlugin;
```

### `stampPages`

`function` · `src/pages.ts`

```ts
function stampPages(pages: NuxtPage[], pagesDir: string): void;
```

## `@flamme-graphql/nuxt/runtime/nitro-middleware`

H3 v2 / Nitro 3 server middleware registered by `@flamme-graphql/nuxt` to stream CSP nonce-aware `@defer` `<script>` patch chunks before `</body>`.

### `default (@flamme-graphql/nuxt/runtime/nitro-middleware)`

`function` · `src/runtime/nitro-middleware.ts`

```ts
async function default(event: unknown, next: () => unknown): Promise<unknown>;
```

## `@flamme-graphql/nuxt/runtime/plugin`

The Nuxt runtime plugin registered automatically by `@flamme-graphql/nuxt`: installs one Flamme client per SSR request, serializes and hydrates the cache payload, and warms links.

### `default (@flamme-graphql/nuxt/runtime/plugin)`

`default` · `src/runtime/plugin.ts`

```ts
declare const _default: ReturnType<typeof defineNuxtPlugin>;
export default _default;
```

## `@flamme-graphql/nuxt/runtime/streaming`

Nuxt 5 / Nitro 3 streaming SSR `@defer` helpers bridging per-request `SsrDeferredStream` controllers with H3 v2 streaming `Response` bodies and CSP nonces.

### `FLAMME_STREAM_CONTEXT_KEY`

`const` · `src/runtime/streaming.ts`

```ts
const FLAMME_STREAM_CONTEXT_KEY = "_flammeDeferredStream";
```

### `NuxtDeferredStreamHandle`

`interface` · `src/runtime/streaming.ts`

```ts
interface NuxtDeferredStreamHandle {
  readonly streams: Readonly<Record<string, SsrDeferredStream>>;
  readonly nonce?: string;
  readonly dispose: () => void;
}
```

### `nonceOf`

`function` · `src/runtime/streaming.ts`

```ts
function nonceOf(event: unknown): string | undefined;
```

### `requestSignalOf`

`function` · `src/runtime/streaming.ts`

```ts
function requestSignalOf(event: unknown): AbortSignal | undefined;
```

### `prepareNuxtDeferredSlot`

`function` · `src/runtime/streaming.ts`

```ts
function prepareNuxtDeferredSlot(event: unknown): void;
```

### `clearNuxtDeferredSlot`

`function` · `src/runtime/streaming.ts`

```ts
function clearNuxtDeferredSlot(event: unknown): void;
```

### `attachNuxtDeferredStream`

`function` · `src/runtime/streaming.ts`

```ts
function attachNuxtDeferredStream(event: unknown, handle: NuxtDeferredStreamHandle): void;
```

### `readNuxtDeferredStream`

`function` · `src/runtime/streaming.ts`

```ts
function readNuxtDeferredStream(event: unknown): NuxtDeferredStreamHandle | undefined;
```

### `createNuxtDeferredResponseStream`

`function` · `src/runtime/streaming.ts`

```ts
function createNuxtDeferredResponseStream(
  initialBody: string | Uint8Array | HtmlShellStream,
  handleOrResolve: NuxtDeferredStreamHandle | (() => NuxtDeferredStreamHandle | undefined),
  options?: {
    readonly signal?: AbortSignal;
  },
): ReadableStream<Uint8Array>;
```

### `wrapNuxtStreamingResponse`

`function` · `src/runtime/streaming.ts`

```ts
function wrapNuxtStreamingResponse(result: unknown, event: unknown): unknown;
```

## `@flamme-graphql/nuxt/runtime/transport`

The POST transport over Nuxt's `$fetch.raw` supporting relative Nitro endpoints and incremental `multipart/mixed` responses.

### `RawFetchResponse`

`interface` · `src/runtime/transport.ts`

```ts
interface RawFetchResponse {
  readonly status: number;
  readonly headers: Headers;
}
```

### `RawFetch`

`type` · `src/runtime/transport.ts`

```ts
type RawFetch = (
  request: string,
  options: {
    readonly method: "POST";
    readonly headers: Readonly<Record<string, string>>;
    readonly body: string;
    readonly signal: AbortSignal;
    readonly responseType: "stream";
    readonly ignoreResponseError: true;
  },
) => Promise<RawFetchResponse>;
```

### `createNuxtTransport`

`function` · `src/runtime/transport.ts`

```ts
function createNuxtTransport(
  endpoint: string,
  headers: Readonly<Record<string, string>>,
  fetch: RawFetch,
): TransportFn;
```

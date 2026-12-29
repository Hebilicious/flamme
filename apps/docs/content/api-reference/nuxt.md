---
slug: "nuxt"
package: "@flamme-graphql/nuxt"
subpaths: "@flamme-graphql/nuxt/runtime/nitro-middleware, @flamme-graphql/nuxt/runtime/plugin, @flamme-graphql/nuxt/runtime/transport"
exports: 13
summary: "**Node only.** The Nuxt module (`modules: ['@flamme-graphql/nuxt']`) and the two seams it is built from: the routing plugin that points Flamme at Nuxt's pages, and the page key it stamps on each page record."
---

## `@flamme-graphql/nuxt`

**Node only.** The Nuxt module (`modules: ['@flamme-graphql/nuxt']`) and the two seams it is built from: the routing plugin that points Flamme at Nuxt's pages, and the page key it stamps on each page record.

### `NuxtLocalRetryOptions`

`interface` · `src/module.ts`

```ts
interface NuxtLocalRetryOptions {
  readonly initialDelayMs?: number;
  readonly maxDelayMs?: number;
  readonly factor?: number;
}
```

### `NuxtLocalOptions`

`interface` · `src/module.ts`

```ts
interface NuxtLocalOptions {
  readonly key?: string;
  readonly retry?: NuxtLocalRetryOptions;
  readonly maxAttempts?: number;
  readonly user?: string | null;
  readonly maxAge?: number;
  readonly queryMaxAge?: Readonly<Record<string, number>>;
  readonly maxBytes?: number;
}
```

### `ModuleOptions`

`interface` · `src/module.ts`

```ts
interface ModuleOptions {
  readonly endpoint?: string;
  readonly endpoints?: Readonly<Record<string, string>>;
  readonly ssrEndpoint?: string;
  readonly ssrEndpoints?: Readonly<Record<string, string>>;
  readonly forwardHeaders?: readonly string[];
  readonly forwardHeadersTo?: readonly string[];
  readonly configFile?: string;
  readonly prefetchLinks?: boolean;
  readonly devtools?: boolean;
  readonly local?: boolean | NuxtLocalOptions;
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
function nuxtRoutingPlugin(pagesDir: string, layoutsDir?: string): CompilerPlugin;
```

### `stampPages`

`function` · `src/pages.ts`

```ts
function stampPages(pages: NuxtPage[], pagesDir: string): void;
```

### `FlammeClientConfigContext`

`interface` · `src/runtime/setup.ts`

```ts
interface FlammeClientConfigContext {
  readonly name: string | undefined;
  readonly server: boolean;
  endpoint: string;
  headers?: FetchHeaders;
  subscribe?: SubscribeFn;
  readonly plugins: ClientPlugin[];
  fetch?: TransportFn;
}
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

### `nuxt/app`

`module` · `src/runtime/plugin.ts`

```ts
declare module "nuxt/app" {
  interface RuntimeNuxtHooks {
    /** Customize each Flamme client's endpoint, dynamic headers, subscribe transport, plugins, or fetch transport before creation. */
    "flamme:config": (context: FlammeClientConfigContext) => void | Promise<void>;
  }
}
```

### `default (@flamme-graphql/nuxt/runtime/plugin)`

`default` · `src/runtime/plugin.ts`

```ts
declare const _default: ReturnType<typeof defineNuxtPlugin>;
export default _default;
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
    readonly body: string | FormData;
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
  extraHeaders?: FetchHeaders,
): TransportFn;
```

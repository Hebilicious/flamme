# FLM-189: Streaming SSR `@defer` prototype and architecture spike

Throwaway prototype for [FLM-189](http://quadratique.localhost/issues/FLM-189). Not production code; nothing in `packages/` imports this directory.

## Run the prototype

```sh
pnpm exec vitest run --config prototypes/flm-189-streaming-ssr-defer/vitest.config.ts
```

Runs two isolated suites:

- `flm-189-node` (`streaming-ssr.test.ts`): `renderToWebStream` and `renderToNodeStream` flushing the initial HTML shell before a parked `@defer` resolves, CSP `nonce` + `</script>` / `U+2028` / `U+2029` escaping, `AbortSignal` disconnect cancellation, Nuxt 5 `app:rendered` disposal comparison, and Strategy A vs Strategy B wire-size comparison.
- `flm-189-vapor` (`vapor-hydration.vapor.test.ts` + `VaporStreamingPage.vue`): real `<script setup vapor>` SFC hydrated with Vue 3.6 `createVaporSSRApp` under Strategy A and Strategy B.

## Strategy verdict: use Strategy A (post-hydration patch buffer)

| Metric / behavior                              | Strategy A: post-hydration patch buffer                                        | Strategy B: out-of-order HTML DOM swap                                       |
| ---------------------------------------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| Initial shell flush before slow `@defer`       | Yes (`renderToWebStream` + `renderToNodeStream`)                               | Yes                                                                          |
| Vue 3.6 Vapor `createVaporSSRApp` warnings     | **0 warnings**                                                                 | **Hydration mismatch** whenever a chunk swaps before `app.mount()`           |
| Post-mount Vapor reactivity                    | **Preserved** (cache write updates Vapor `renderEffect` in place)              | **Broken** (`replaceWith()` detaches the DOM node Vapor holds references to) |
| Duplicate client GraphQL requests              | **0 requests** (patches hydrate cache + `deferred` state directly)             | Requires sending a separate cache patch anyway, or client re-fetches         |
| Single-item chunk wire size (`EvolutionChain`) | **216 B** (JSON patch + `push(...)`)                                           | **306 B** (`<template>` HTML + swap script, excluding cache data)            |
| CSP `nonce` and `</script>` XSS safety         | Single escaping helper (`<`, `>`, `&`, `\u2028`, `\u2029`) + `nonce` attribute | Requires HTML + `<template>` escaping plus separate cache serialization      |
| Pure Vapor + VDOM parity                       | Identical protocol for both `createVaporSSRApp` and `createSSRApp`             | Divergent DOM ownership rules between Vapor and VDOM                         |

### Why Strategy B fails in Vue 3.6 Vapor

1. **Pre-mount race:** If a slow `@defer` resolves while the browser is still downloading or executing the client bundle, Strategy B's inline `<script>` replaces the fallback node before `createVaporSSRApp(...).mount()` runs. Vapor hydrates against the initial cache snapshot (which expects the fallback node) and logs `[Vue warn]: Hydration node mismatch`.
2. **Post-mount detachment:** Vue 3.6 Vapor compiles templates into direct DOM references updated by `renderEffect`. Calling `boundary.replaceWith(...)` outside Vapor detaches the element Vapor holds; subsequent cache updates still patch sibling elements (`<h1>`) while the swapped boundary stays frozen and unreactive.
3. **Double payload:** Swapping static HTML does not populate Flamme's normalized cache, so either the server must stream the cache patch anyway (paying Strategy A + Strategy B bytes) or the browser triggers duplicate GraphQL requests.

### Why Strategy A works cleanly

1. The server flushes the initial HTML shell (`renderToWebStream` or `renderToNodeStream`) immediately on the first GraphQL payload, rendering `<Deferred #fallback>` / `useDeferred` fallback markup alongside `<script nonce="...">` containing `client.serialize()` and `client.serializePendingDeferred()`.
2. While the HTTP response stays open, each arriving `@defer` patch emits `<script nonce="...">window.__FLAMME_STREAM__.push(escapedPatch)</script>`.
3. On the browser, chunks arriving before `app.mount()` sit in an in-memory `queue` without touching the DOM or cache, so `createVaporSSRApp` hydrates the exact initial shell with 0 warnings and 0 GraphQL requests.
4. Right after `app.mount()`, `attachPatchBufferAfterMount` drains `queue` and binds live `sink` delivery directly into `client.cache.write(...)`, `client.cache.subscriptions.flush()`, and the store/tracker deferred state.

## Nuxt 5 `app:rendered` disposal findings

In `packages/nuxt/src/runtime/setup.ts:276-313`, `installFlamme` currently calls `dispose()` at the end of the `app:rendered` hook:

```ts
nuxtApp.hook("app:rendered", () => {
  // serializes snapshots, route errors, and pendingDeferred into nuxtApp.payload
  dispose(); // <-- aborts every in-flight @defer transport immediately
});
input.onRequestEnd?.(dispose);
```

When streaming SSR is active, `app:rendered` fires as soon as the initial shell completes, **while `@defer` multipart patches are still streaming from the GraphQL upstream**. Calling `dispose()` inside `app:rendered` immediately aborts the per-request `Client` and tears down the upstream transport (`transportSignal.aborted === true` in `streaming-ssr.test.ts`).

### Required fix for Nuxt 5

1. Keep serializing the initial shell snapshot (`serialize()`, `serializeRouteErrors()`, `serializePendingDeferred()`) inside `app:rendered`.
2. Check `hasPendingDeferred()` (any client with `serializePendingDeferred().length > 0`).
   - If `false` (no active `@defer` streams), dispose immediately inside `app:rendered` (zero behavior change for non-streaming routes).
   - If `true`, skip disposal in `app:rendered`, keep the per-request client alive while the response streams `<script nonce="...">` patch chunks, and dispose once either (a) all pending `@defer` streams finish or (b) `onRequestEnd` / `event.node.res` `close`/`finish` / Web `Request.signal` `abort` fires.
3. Wire `onResponseEnd` in `packages/nuxt/src/runtime/setup.ts` to also listen to H3/Nitro v2+ Web `event.req?.signal` (`abort` event) for non-Node runtimes (Cloudflare Workers, Deno, Bun) where `event.node?.res` is absent.

## Recommended follow-up implementation split

Split production implementation into two focused issues rather than one combined PR:

1. **Core streaming SSR `@defer` protocol (`@flamme-graphql/runtime` + `@flamme-graphql/vue`)**
   - Add an SSR stream controller on `Client` that exposes initial-payload settlement without waiting for `hasNext: false`, plus an async iterable of committed incremental patches scoped to that request and tied to an `AbortSignal`.
   - Ship `createStreamingHtmlTransform` (Web `ReadableStream` + Node `Readable`), CSP `nonce` support, `escapeJsonForScript`, and `attachDeferredStream` client hydration helper in `@flamme-graphql/vue/ssr`.
   - Update `apps/docs/content/ssr.md` and remove the streaming SSR `@defer` row from `apps/docs/content/limitations.md`.
2. **Nuxt 5 streaming SSR `@defer` integration (`@flamme-graphql/nuxt`)**
   - Defer per-request `flamme.dispose()` past `app:rendered` when `serializePendingDeferred().length > 0`, disposing on stream end or `onRequestEnd` (`event.node.res` `close`/`finish` and Web `Request.signal` `abort`).
   - Inject CSP nonce from Nuxt's SSR context (`nuxtApp.ssrContext.event.context.nonce` / `nuxt-security`) and append streamed patch chunks to Nitro's HTML response stream.
   - Add an end-to-end Nuxt 5 streaming SSR + disconnect cancellation test in `packages/nuxt/test/`.

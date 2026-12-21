---
title: "Proofs"
group: "Operating"
order: 8
slug: "proofs"
---

# Proofs

Every actionable claim in this documentation is paired with an executable proof card. Click **Run check** on any card to execute that verification live in your browser against Flamme's real runtime, normalized cache, router, and compiled artifacts. The exact same check functions also run in CI.

Open **DevTools → Network** and filter for `/api/graphql` before you browse or run a check. Online, **the documentation website itself** and its live proofs share the same HTTP GraphQL transport (`POST /api/graphql` and `POST /api/graphql/sse`, bypassing the service worker). Clicking an unvisited doc page sends the real composed `Route_slug__zcbseo` request; revisiting it answers from Flamme's live cache with 0 network requests. Cache and hydration checks (`warm-cache-paints`, `one-request-per-navigation`, `hydration-keeps-the-cache`) inspect the website's own mounted Flamme client and embedded `globalThis.flammeHydrate` payload, so warm reads emit 0 network requests in DevTools. Checks that test deliberate client-only seams (`@defer` patch latches, thrown `TypeError` network failures, or custom `SubscribeFn` callbacks) label their trace rows as `harness` instead of faking network requests.

When you go offline, the server is unreachable, so proofs honestly switch to the bundled local executor (`local`) with zero fake HTTP traffic. CI uses the same local executor over an in-memory storage adapter.

```proof
id: every-registered-check-passes
claim: Every live verification check registered on this site passes in your browser and in CI.
check: every-registered-check-passes
expected: Every runnable check passes and reports its observed telemetry; CLI checks that require a filesystem report as skipped in the browser and pass in CI.
```

## How live verification works

Proofs are not mocked assertions. Each check constructs a real Flamme client over compiled documents, mounts real Vue components when testing reactive behavior, and counts actual transport requests. Online, the docs server handles real GraphQL queries, mutations, APQ persisted query misses/retries, and `text/event-stream` SSE responses at `/api/graphql` and `/api/graphql/sse`. Only client-specific fault or latch seams (`@defer` chunk timing, thrown `TypeError` failures, and the custom `subscribe` callback test) run in an in-memory harness, and offline runs fall back honestly to the bundled local executor.

Three rules keep the suite honest:

- **Real telemetry, not canned strings.** Every check reports the actual values, request counts, and verification steps it measured during the run.
- **No fake browser checks for CLI or compiler steps.** Compile-time type errors are verified with `@ts-expect-error` under `tsc --runExternalCode` (with `@vue/content-mapper` and `@flamme-graphql/content-mapper`), and CLI checks (`flamme check`) invoke the real binary in CI and report as skipped in the browser instead of faking a pass.
- **Strict 1-to-1 registry enforcement.** CI fails if a proof card names an unregistered check or if a registered check is not referenced by any page.

## Registered checks

| Check                                   | What it verifies                                                                                                                        |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `warm-cache-paints`                     | Cold fetch issues 1 request; a second client hydrated from `serialize()` reads the same page with 0 requests.                           |
| `fragment-sees-cache-write`             | A mounted `useFragment` component updates automatically when a later response writes to the same record.                                |
| `partial-read-reports-partial`          | Reading uncached fields on a partially cached record reports `partial: true` without fabricating missing fields.                        |
| `masked-read-hides-parent-fields`       | A child `useFragment` receives only the fields its fragment declared, never extra parent fields.                                        |
| `masked-read-is-compile-error`          | Compiled selection metadata excludes parent-only fields from child reads, enforced by `@ts-expect-error` under `tsc --runExternalCode`. |
| `direct-selection-drops-optional-field` | `@include(if: false)` omits the gated field from the result; flipping the variable to `true` fetches and includes it.                   |
| `defer-renders-fallback-first`          | `<Deferred>` renders its fallback while `@defer` is pending, then swaps to content when the patch arrives without refetching.           |
| `when-filter-mismatch-keeps-list`       | A `@when` mutation filter ignores lists whose arguments do not match and inserts only when arguments match.                             |
| `fragment-page-joins-the-read`          | `usePaginatedFragment().loadNextPage()` fetches the companion query by cursor and merges page 2 into the same masked read.              |
| `offline-write-replays-once`            | An offline mutation queues optimistically, survives client reload, and replays once to the server when back online.                     |
| `optimistic-write-visible-first`        | An optimistic mutation updates the cache immediately while the transport is in flight, then settles to the server's value.              |
| `subscription-receives-frame`           | Two frames delivered via `subscribe` update `useSubscription` to the latest payload and write it to the normalized cache.               |
| `subscription-runs-over-graphql-sse`    | `createSseTransport` sends a `POST` with `Accept: text/event-stream`, delivers frames to `useSubscription`, and writes to cache.        |
| `ssr-renders-a-route`                   | The server entry renders full route HTML and its serialized cache hydrates a client with zero network requests.                         |
| `hydration-keeps-the-cache`             | Hydrating from the SSR payload answers route reads directly from cache with a throwing transport.                                       |
| `client-plugin-sees-request`            | A `ClientPlugin` sees `start` and `end` for network reads and sees nothing for direct cache hits.                                       |
| `transport-failure-is-network-error`    | A rejecting transport becomes a `NetworkError` (`FLM3001`) preserving `cause`, and errors-only responses reject.                        |
| `flamme-check-reports-error`            | `flamme check --json` reports `FLM1xxx` error diagnostics with exact file, line, and column (runs in CI).                               |
| `flamme-check-exit-code`                | `flamme check` exits `1` on a broken project and `0` on a clean project (runs in CI).                                                   |
| `flamme-check-json-diagnostic`          | `flamme check --json` outputs a parseable JSON diagnostic array for CI and agents (runs in CI).                                         |
| `effect-program-runs-a-query`           | `@flamme-graphql/effect` runs a query through `clientLayer` and populates the shared cache for subsequent reads.                        |
| `one-request-per-navigation`            | Navigating to a route issues 1 request for its document; revisiting reads from cache with 0 extra requests.                             |
| `composition-one-request`               | Navigating to a nested layout and page issues 1 composed request while keeping `meta.pageLoaders` scoped to the page.                   |
| `component-query-owns-its-request`      | A standalone component query (`LinkedFrom`) fetches independently, shows its own loading state, and renders backlinks.                  |
| `graphql-document-is-typed`             | `.graphql` files compile identically to `.gql` files with matching artifacts, hashes, and pagination companions.                        |
| `persisted-query-sends-id-first`        | Persisted queries send only the SHA-256 hash first and retry once with the query text on `PersistedQueryNotFound`.                      |
| `every-registered-check-passes`         | Runs every registered check above and reports the aggregate pass/skip/fail summary.                                                     |

## Subscription delivery proof

The card below supplies a custom `subscribe` callback (`harness`) to verify `useSubscription`'s frame handling and cache writes independently of any transport protocol, while `subscription-runs-over-graphql-sse` on [Comparison with other clients](/parity#proof-subscription-runs-over-graphql-sse) drives `createSseTransport` against the server's real `POST /api/graphql/sse` `text/event-stream` endpoint when online (and an in-memory stream offline). Both run through the real Flamme client, cache keys, compiled subscription artifact, and `useSubscription`.

```proof
id: subscription-receives-frame
claim: A GraphQL subscription updates `useSubscription` with incoming frames and writes them into the shared normalized cache.
check: subscription-receives-frame
expected: Two frames arrive through `subscribe`, the handle exposes the second frame, the normalized cache stores it under `Frame:7`, and unmounting closes the subscription.
```

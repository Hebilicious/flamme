---
title: "Proofs"
group: "Operating"
order: 8
slug: "proofs"
---

# Proofs

Every actionable claim in this documentation is written next to the thing that proves it. A proof is
a ```proof block: a claim, the name of a check, and what you should observe. Press **Run check** and
the check runs in your browser. The same function runs in CI.

The two runs share one implementation: each proof invokes a real check function over compiled
documents, the normalized cache and a transport, differing only in whether the browser or CI supplies
the durable storage host. A claim cannot pass on the page and fail in CI.

```proof
id: every-registered-check-passes
claim: Every check this site registers passes, here and in CI.
check: every-registered-check-passes
expected: The observation names how many of the registered checks passed, and every one of them did.
```

## What a check is allowed to be

A check is not a test double. It constructs a real Flamme client over compiled documents and counts
every request through its transport. For a claim that needs a transport this page does not ship,
such as a subscription, the check supplies only that transport and says so.

What keeps this honest:

- **The observation is printed, not asserted.** A check reports what it measured, so a failure tells you
  which number moved.
- **A claim a check cannot observe is not a check.** The masked-read rule is a compile-time error, so
  it is asserted with `@ts-expect-error` under `vue-tsc`, and the proof says so instead of pretending
  to run a compiler in your browser.
- **Every registered check is backed by a proof.** CI fails when a check is registered and unused, or
  when a proof names a check that does not exist. Neither side can drift without failing the build.

## Every check on the site

| Check                                   | What it measures                                                                                                                                                                                                                       |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `warm-cache-paints`                     | A cold read costs one request; a second client hydrated from its `serialize()` output answers with the same title and **0** requests.                                                                                                  |
| `fragment-sees-cache-write`             | A mounted fragment child reports a value written into the cache, and the transport count does not move.                                                                                                                                |
| `partial-read-reports-partial`          | A read whose fields are not all in the cache reports `partial`, and the missing field is absent rather than invented.                                                                                                                  |
| `masked-read-hides-parent-fields`       | The parent document reads `title`; the child fragment reads `slug` and cannot see `title`.                                                                                                                                             |
| `masked-read-is-compile-error`          | The compiled selections show which fields the child may not read; `vue-tsc` checks the read that must fail.                                                                                                                            |
| `direct-selection-drops-optional-field` | A field gated on a false variable is absent, and the cached second read makes no request.                                                                                                                                              |
| `defer-renders-fallback-first`          | The first payload reports the label `pending` and the boundary renders its fallback; the patch fills the record without a refetch.                                                                                                     |
| `offline-write-replays-once`            | A queued write survives a reload with its optimistic note, and the server records exactly one write when the queue drains.                                                                                                             |
| `optimistic-write-visible-first`        | The optimistic note is readable while the response is still on the wire, and the server's value replaces it.                                                                                                                           |
| `subscription-receives-frame`           | Two frames are delivered through the client's own `subscribe` seam, the last one is the handle's data, and the record is in the cache.                                                                                                 |
| `subscription-runs-over-graphql-sse`    | One `POST` asks for an event stream, the streamed frame is the handle's data, and the record is in the cache.                                                                                                                          |
| `persisted-query-sends-id-first`        | A persisted read sends the artifact's own `sha256` id alone first, then retries once with the document.                                                                                                                                |
| `one-request-per-navigation`            | A navigation to a page issues one request for the route's document, and a return navigation issues none.                                                                                                                               |
| `component-query-owns-its-request`      | The route's document selects no `backlinks` field; mounting the region sends one `LinkedFrom` request with the page's slug, renders its loading line while the request is open, and renders the pages that link there when it answers. |
| `ssr-renders-a-route`                   | The built render entry produces the page's markup, and a client hydrated from its payload reads the document with no request.                                                                                                          |
| `hydration-keeps-the-cache`             | The payload the server serializes is the cache the client starts from.                                                                                                                                                                 |
| `client-plugin-sees-request`            | A client plugin sees a real request's `start` and `end`, and sees nothing for a cache hit.                                                                                                                                             |
| `transport-failure-is-network-error`    | A rejecting transport becomes a `NetworkError` with `FLM3001` and its cause kept.                                                                                                                                                      |
| `flamme-check-reports-error`            | A broken document fails the check with its code, its file, its line and its column.                                                                                                                                                    |
| `flamme-check-exit-code`                | `flamme check` exits 1 on a broken document and 0 on a clean one.                                                                                                                                                                      |
| `flamme-check-json-diagnostic`          | `flamme check --json` prints records with a code, a severity, a file, a line and a column.                                                                                                                                             |
| `effect-program-runs-a-query`           | A query as an Effect program answers with the data a direct read of the same document sees.                                                                                                                                            |
| `every-registered-check-passes`         | Every check above, in one verdict.                                                                                                                                                                                                     |

## A subscription's frames

Two checks need a transport the docs app does not ship, and each proof says so where it sits. The app
has no subscription server: one check supplies a `subscribe` function, and the other drives
`createSseTransport` over a fake `fetch`. Both use the app's own client, cache, cache keys, compiled
document and `useSubscription`. The first card is below; the second,
`subscription-runs-over-graphql-sse`, sits next to the subscription row on
[the comparison page](/parity#proof-subscription-runs-over-graphql-sse).

```proof
id: subscription-receives-frame
claim: A subscription receives a frame, and the frame reaches the cache every reader shares.
check: subscription-receives-frame
expected: Two frames are delivered through the client's own subscribe seam, the handle's data is the last one, and the record is in the cache.
```

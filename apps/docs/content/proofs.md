---
title: "Proofs"
group: "Operating"
order: 8
slug: "proofs"
---

# Proofs

Every claim in this documentation is backed by an executable proof running against Flamme's real runtime, normalized cache, router, and compiled artifacts. Online, proofs hit this site's live `POST /api/graphql` and `/api/graphql/sse` endpoints; offline (and in CI), they fall back to the bundled local executor.

```proof
id: every-registered-check-passes
claim: Every live verification check registered on this site passes in your browser and in CI.
check: every-registered-check-passes
expected: Every runnable check passes and reports its observed telemetry; CLI checks that require a filesystem report as skipped in the browser and pass in CI.
```

## Registered checks

<div class="proof-index">
<ul class="proof-index-list">
<li class="proof-index-row"><code class="proof-index-id">warm-cache-paints</code><span class="proof-index-desc">Cold fetch issues 1 request; hydrated client reads the same page with 0 requests.</span></li>
<li class="proof-index-row"><code class="proof-index-id">fragment-sees-cache-write</code><span class="proof-index-desc">Mounted <code>useFragment</code> updates automatically when a later response writes the same record.</span></li>
<li class="proof-index-row"><code class="proof-index-id">partial-read-reports-partial</code><span class="proof-index-desc">Reading uncached fields reports <code>partial: true</code> without fabricating missing data.</span></li>
<li class="proof-index-row"><code class="proof-index-id">masked-read-hides-parent-fields</code><span class="proof-index-desc">Child <code>useFragment</code> receives only its own fields, never extra parent fields.</span></li>
<li class="proof-index-row"><code class="proof-index-id">masked-read-is-compile-error</code><span class="proof-index-desc">Parent-only fields fail typechecking under <code>tsc --runExternalCode</code> with content mappers.</span></li>
<li class="proof-index-row"><code class="proof-index-id">direct-selection-drops-optional-field</code><span class="proof-index-desc"><code>@include(if: false)</code> omits the gated field; flipping to <code>true</code> fetches and includes it.</span></li>
<li class="proof-index-row"><code class="proof-index-id">defer-renders-fallback-first</code><span class="proof-index-desc"><code>&lt;Deferred&gt;</code> renders fallback while pending, then swaps when the patch merges.</span></li>
<li class="proof-index-row"><code class="proof-index-id">when-filter-mismatch-keeps-list</code><span class="proof-index-desc"><code>@when</code> mutation filters insert only into lists whose arguments match.</span></li>
<li class="proof-index-row"><code class="proof-index-id">fragment-page-joins-the-read</code><span class="proof-index-desc"><code>usePaginatedFragment().loadNextPage()</code> fetches by cursor and merges page 2 cleanly.</span></li>
<li class="proof-index-row"><code class="proof-index-id">offline-write-replays-once</code><span class="proof-index-desc">Offline mutation queues optimistically, survives reload, and replays once online.</span></li>
<li class="proof-index-row"><code class="proof-index-id">optimistic-write-visible-first</code><span class="proof-index-desc">Optimistic mutation renders immediately while in flight, then settles to server data.</span></li>
<li class="proof-index-row"><code class="proof-index-id">subscription-receives-frame</code><span class="proof-index-desc">Streamed frames update <code>useSubscription</code> and write straight to the normalized cache.</span></li>
<li class="proof-index-row"><code class="proof-index-id">subscription-runs-over-graphql-sse</code><span class="proof-index-desc"><code>createSseTransport</code> streams <code>text/event-stream</code> frames into <code>useSubscription</code> and cache.</span></li>
<li class="proof-index-row"><code class="proof-index-id">ssr-renders-a-route</code><span class="proof-index-desc">Server entry renders full HTML and serialized cache hydrates with 0 requests.</span></li>
<li class="proof-index-row"><code class="proof-index-id">hydration-keeps-the-cache</code><span class="proof-index-desc">Hydrated route reads answer from cache even against a throwing transport.</span></li>
<li class="proof-index-row"><code class="proof-index-id">client-plugin-sees-request</code><span class="proof-index-desc"><code>ClientPlugin</code> observes network requests and stays silent on pure cache hits.</span></li>
<li class="proof-index-row"><code class="proof-index-id">transport-failure-is-network-error</code><span class="proof-index-desc">Rejecting transport surfaces <code>NetworkError</code> (<code>FLM3001</code>) preserving <code>cause</code>.</span></li>
<li class="proof-index-row"><code class="proof-index-id">flamme-check-reports-error</code><span class="proof-index-desc"><code>flamme check --json</code> reports <code>FLM1xxx</code> diagnostics with file, line, and column (CI).</span></li>
<li class="proof-index-row"><code class="proof-index-id">flamme-check-exit-code</code><span class="proof-index-desc"><code>flamme check</code> exits <code>1</code> on errors and <code>0</code> on clean projects (CI).</span></li>
<li class="proof-index-row"><code class="proof-index-id">flamme-check-json-diagnostic</code><span class="proof-index-desc"><code>flamme check --json</code> outputs a parseable JSON diagnostic report (CI).</span></li>
<li class="proof-index-row"><code class="proof-index-id">effect-program-runs-a-query</code><span class="proof-index-desc"><code>@flamme-graphql/effect</code> runs a query through <code>clientLayer</code> into the shared cache.</span></li>
<li class="proof-index-row"><code class="proof-index-id">one-request-per-navigation</code><span class="proof-index-desc">Route navigation sends 1 request; revisiting answers from cache with 0 requests.</span></li>
<li class="proof-index-row"><code class="proof-index-id">composition-one-request</code><span class="proof-index-desc">Nested layout + page compose into 1 request with page-scoped <code>meta.pageLoaders</code>.</span></li>
<li class="proof-index-row"><code class="proof-index-id">component-query-owns-its-request</code><span class="proof-index-desc">Standalone component query (<code>LinkedFrom</code>) fetches and tracks loading independently.</span></li>
<li class="proof-index-row"><code class="proof-index-id">graphql-document-is-typed</code><span class="proof-index-desc"><code>.graphql</code> files compile identically to <code>.gql</code> files with matching artifacts and hashes.</span></li>
<li class="proof-index-row"><code class="proof-index-id">persisted-query-sends-id-first</code><span class="proof-index-desc">Persisted queries send SHA-256 first and retry once on <code>PersistedQueryNotFound</code>.</span></li>
<li class="proof-index-row"><code class="proof-index-id">every-registered-check-passes</code><span class="proof-index-desc">Runs the full suite and reports aggregate pass, skip, and fail counts.</span></li>
</ul>
</div>

## Subscription delivery proof

```proof
id: subscription-receives-frame
claim: A GraphQL subscription updates `useSubscription` with incoming frames and writes them into the shared normalized cache.
check: subscription-receives-frame
expected: Two frames arrive through `subscribe`, the handle exposes the second frame, the normalized cache stores it under `Frame:7`, and unmounting closes the subscription.
```

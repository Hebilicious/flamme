---
title: "Client benchmark results"
group: "Start here"
order: 5
slug: "client-benchmarks"
---

# Client benchmark results

Compare six GraphQL stacks on the same HTTP routes. Jump to [server rendering](#server-rendering-and-hydration), [reactive and optimistic edits](#reactive-updates-and-optimistic-edits), [coding-agent results](#coding-agent-results), the [feature comparison](#feature-comparison) or [Flamme’s Vue features](#what-flamme-adds-to-the-card-screen).

- **Two cards** measures opening two records, renaming one and rereading both from cache.
- **Repeated edits** loads 32 records into one client. It renames four of them twice, checks each write immediately, then rereads all 32. A stale title, a changed neighbour or a request on a cache hit fails the run.
- **Warm server** repeats the edits with 32 and 1,000 cards. The server reuses validated documents while each client builds its own cache from scratch.
- **Sustained reads** repeats the full 1,000-card sweep twelve times. Flamme reads its generated fragment directly by card ID. Fate reads the card view by reference.

## Measurements

At **1,000 cards**, Flamme completed the warm-server journey in **66.51 ms** at the median. That took 37% less time than gql.tada + urql + Graphcache (106.08 ms), the next fastest stack.

All **6 stacks** passed all five workloads. Removing the title selection caused a type error in every app. Across 4,788 journeys, the server handled 162,864 resolver calls. The apps served **555,264 cached reads** without a transport request.

Each HTTP and build timing shows the **median** and range of 6 rotated batches. The route and journey tables use the mean time per operation in each batch. Overlapping ranges make close rankings unreliable.

<div class="benchmark-table" role="region" aria-label="Complete workflows" tabindex="0">

| Stack | Two cards (ms) | Repeated edits (ms) |
| --- | --- | --- |
| Flamme | **1.30** (1.26–1.45) | **14.03** (13.50–17.22) |
| Relay Compiler + Relay Runtime | **1.49** (1.43–1.89) | **16.77** (16.07–20.85) |
| Houdini | **1.77** (1.74–1.87) | **19.92** (19.37–21.78) |
| Fate + GraphQL transport | **1.81** (1.72–2.15) | **19.71** (18.85–21.45) |
| GraphQL Code Generator + Apollo Client | **4.33** (2.87–11.38) | **35.55** (29.06–105.62) |
| gql.tada + urql + Graphcache | **1.58** (1.53–1.70) | **17.80** (16.85–18.83) |

</div>

### Route costs with 32 cards

The load and cached GET include JSON decoding. The PATCH includes the mutation response and cache update.

<div class="benchmark-table" role="region" aria-label="Costs by route" tabindex="0">

| Stack | Load (µs) | Rename (µs) | Cached GET (µs) |
| --- | --- | --- | --- |
| Flamme | **298** (287–381) | **320** (302–365) | **40** (39–46) |
| Relay Compiler + Relay Runtime | **369** (350–465) | **333** (316–383) | **50** (45–62) |
| Houdini | **445** (427–487) | **432** (416–461) | **50** (47–54) |
| Fate + GraphQL transport | **441** (419–477) | **422** (405–486) | **47** (44–48) |
| GraphQL Code Generator + Apollo Client | **801** (630–2149) | **728** (645–2185) | **94** (78–438) |
| gql.tada + urql + Graphcache | **354** (331–376) | **368** (367–375) | **79** (75–85) |

</div>

### Warm server and larger caches

The server parses and validates each query and mutation once during warmup. Every request still runs the resolvers. Each journey starts with an empty client cache, loads every card, makes 8 edits and checks the results. The document count shows distinct GraphQL sources validated during the large warmup. The cached GET column covers 1,008 reads per large journey. A separate sustained run uses 1 warmup journey and 1 timed journey per batch, with 12 full cache sweeps after eight edits. Both GET timings include the HTTP response and JSON decoding.

<div class="benchmark-table" role="region" aria-label="Warm server workloads" tabindex="0">

| Stack | 32 cards (ms) | 1,000 cards (ms) | Cached GET (µs) | Sustained GET (µs) | Documents |
| --- | --- | --- | --- | --- | --- |
| Flamme | **5.49** (5.33–6.22) | **66.51** (60.12–68.00) | **10.9** (10.1–13.0) | **10.0** (9.3–10.5) | 2 |
| Relay Compiler + Relay Runtime | **7.64** (6.78–12.89) | **209.45** (189.84–237.71) | **14.5** (12.9–16.6) | **13.6** (12.2–20.0) | 2 |
| Houdini | **9.95** (9.72–12.50) | **160.33** (156.56–169.55) | **17.2** (16.6–19.2) | **14.9** (13.4–23.0) | 2 |
| Fate + GraphQL transport | **9.11** (8.85–9.99) | **135.64** (128.49–170.86) | **13.5** (12.1–16.7) | **12.0** (11.0–24.5) | 1,008 |
| GraphQL Code Generator + Apollo Client | **18.38** (15.57–24.70) | **539.31** (513.67–576.83) | **39.3** (38.7–44.9) | **16.9** (15.7–18.4) | 2 |
| gql.tada + urql + Graphcache | **7.38** (7.29–7.98) | **106.08** (92.89–122.55) | **31.3** (28.0–43.4) | **27.3** (25.8–33.3) | 2 |

</div>

### Server rendering and hydration

After fetching 128 cards, the server reads them from cache, renders an HTML list and embeds the serialized state. Restore includes creating a fresh client from the embedded JSON and loading every card again. All six clients made zero transport requests during restore. These measurements exclude prefetch and browser DOM work.

Flamme shares repeated field names across records with `serializeJSON` and expands the rows with `hydrateJSON`. It uses `readDocument` for complete, fresh cache hits and falls back to `client.query` otherwise. This skips request plugins on hits. The other five adapters use their usual query paths. Restore times reflect these API choices as well as runtime performance.

<div class="benchmark-table" role="region" aria-label="SSR and hydration" tabindex="0">

| Stack | Render (ms) | State (bytes) | Restore (ms) |
| --- | --- | --- | --- |
| Flamme | **0.24** (0.18–1.02) | 8,291 | **0.48** (0.41–1.41) |
| Relay Compiler + Relay Runtime | **0.34** (0.31–1.70) | 12,980 | **0.89** (0.77–2.12) |
| Houdini | **0.39** (0.33–0.71) | 11,534 | **8.08** (6.33–11.48) |
| Fate + GraphQL transport | **0.80** (0.62–1.97) | 43,892 | **2.05** (1.73–4.99) |
| GraphQL Code Generator + Apollo Client | **1.85** (1.60–3.02) | 13,449 | **5.17** (3.83–8.47) |
| gql.tada + urql + Graphcache | **1.49** (1.35–2.79) | 14,633 | **3.47** (2.96–4.90) |

</div>

The state column compares the encodings each app ships. A separate control alternated the two Flamme encodings over 42 pairs with identical cache reads, markup checks and mutation assertions. Plain snapshot JSON used 11,599 bytes, **0.27** (0.25–0.41) ms to render, **0.39** (0.36–0.64) ms to restore. Compact JSON used 8,291 bytes, **0.19** (0.17–0.33) ms to render, **0.42** (0.37–0.63) ms to restore. This isolates the encoding choice within Flamme. Other stacks could also benefit from custom compression.

### Reactive updates and optimistic edits

Of 159 subscribers, 32 watch the edited card. The other 127 each watch a different card. Fan-out measures one mutation through completion. Every affected subscriber received a callback and no unrelated subscriber did. A client can emit more than once per subscriber.

<div class="benchmark-table" role="region" aria-label="Reactive and optimistic mutations" tabindex="0">

| Stack | Fan-out (µs) | Callbacks | Pending (µs) | Commit (µs) | Rollback (µs) |
| --- | --- | --- | --- | --- | --- |
| Flamme | **290** (254–1473) | 32 | **65** (48–183) | **283** (224–494) | **407** (344–595) |
| Relay Compiler + Relay Runtime | **327** (280–1010) | 32 | **100** (83–318) | **401** (327–1155) | **486** (413–2153) |
| Houdini | **580** (409–1056) | 32 | **138** (110–254) | **566** (445–1989) | **633** (531–1089) |
| Fate + GraphQL transport | **465** (367–1505) | 32 | **159** (118–380) | **426** (338–1716) | **532** (467–1731) |
| GraphQL Code Generator + Apollo Client | **1799** (1474–4401) | 32 | **790** (591–2445) | **1895** (1534–3786) | **1859** (1534–4389) |
| gql.tada + urql + Graphcache | **525** (390–831) | 64 | **132** (91–471) | **493** (351–923) | **609** (482–1148) |

</div>

Pending measures the time to observe the optimistic title on the successful edit while the transport waits. Commit and rollback include the pending read and the server response. The server returns a different title on success and a GraphQL error on rejection. Both paths must leave all 128 cards correct. Each stack ran one warmup and 42 measured passes (seven full rotations) in rotated order in one process on Intel(R) Core(TM) Ultra 9 185H with Node v22.23.2 at f1481fc.

### Clean builds

Each batch generates a new app copy and runs strict TypeScript. These wall times include pnpm and process startup. They measure the whole command on a small project.

<div class="benchmark-table" role="region" aria-label="Clean build timings" tabindex="0">

| Stack | Generate (ms) | Typecheck (ms) |
| --- | --- | --- |
| Flamme | **20** (19–38) | **630** (578–680) |
| Relay Compiler + Relay Runtime | **41** (40–44) | **612** (587–848) |
| Houdini | **430** (397–466) | **848** (743–928) |
| Fate + GraphQL transport | **234** (215–514) | **712** (649–1593) |
| GraphQL Code Generator + Apollo Client | **506** (463–954) | **852** (716–1336) |
| gql.tada + urql + Graphcache | **345** (337–358) | **704** (689–811) |

</div>

### Coding-agent results

Each agent had one attempt per stack. Input and cache reads follow each provider’s accounting. Compare stacks within a cohort. A single attempt cannot establish which stack consistently uses fewer tokens.

#### DeepSeek Harness

**6 of 6 submissions passed** clean generation, strict typechecking and the two-card replay. 0.3.0-rc.1 ran opencode-go/deepseek-v4.1-flash at max effort.

<div class="benchmark-table" role="region" aria-label="DeepSeek Harness outcomes and tokens" tabindex="0">

| Stack | Replay | Run | Calls | Seconds | Input | Cache read | Output |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Flamme | Passed | completed | 14 | 90.5 | 34,940 | 332,416 | 5,076 |
| Relay Compiler + Relay Runtime | Passed | completed | 17 | 96.9 | 30,075 | 374,656 | 5,506 |
| Houdini | Passed | completed | 19 | 149.6 | 43,263 | 515,712 | 10,940 |
| Fate + GraphQL transport | Passed | completed | 24 | 210.1 | 70,428 | 1,056,000 | 12,823 |
| GraphQL Code Generator + Apollo Client | Passed | completed | 10 | 90.9 | 25,902 | 187,904 | 5,095 |
| gql.tada + urql + Graphcache | Passed | completed | 9 | 75.1 | 25,363 | 164,864 | 4,722 |

</div>

#### Muse Code

**6 of 6 submissions passed** clean generation, strict typechecking and the two-card replay. Muse Code 1.4.28 (1.4.28-R10562.1) ran muse-spark-1.3 at high effort.

<div class="benchmark-table" role="region" aria-label="Muse Code outcomes and tokens" tabindex="0">

| Stack | Replay | Run | Calls | Seconds | Input | Cache read | Output |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Flamme | Passed | completed | 20 | 100.3 | 991,149 | 934,484 | 6,191 |
| Relay Compiler + Relay Runtime | Passed | completed | 11 | 53.4 | 414,882 | 340,729 | 2,799 |
| Houdini | Passed | completed | 16 | 81.7 | 645,193 | 542,766 | 5,090 |
| Fate + GraphQL transport | Passed | completed | 25 | 124.3 | 1,281,374 | 1,184,167 | 6,067 |
| GraphQL Code Generator + Apollo Client | Passed | completed | 16 | 65.4 | 655,525 | 569,119 | 4,675 |
| gql.tada + urql + Graphcache | Passed | completed | 11 | 54.1 | 416,385 | 343,161 | 3,155 |

</div>

#### Flamme runtime guide

In a separate attempt each agent received a link to the installed runtime README. The six-stack tables above keep the original attempts. These follow-ups used the same starter and a revised README. They ran later and could benefit from provider caches. They cannot isolate the effect of the guide.

<div class="benchmark-table" role="region" aria-label="Flamme with runtime guide" tabindex="0">

| Model | Replay | Calls | Seconds | Input | Cache read | Output |
| --- | --- | --- | --- | --- | --- | --- |
| opencode-go/deepseek-v4.1-flash | Passed | 14 | 102.9 | 34,490 | 320,256 | 5,768 |
| muse-spark-1.3 | Passed | 11 | 48.8 | 428,450 | 354,297 | 2,941 |

</div>

### Run details

Each batch warmed up on 25 two-card journeys and timed 100. For repeated edits it warmed up on 1 and timed 5. With a warm server, the 32-card workload used 5 warmups and 25 timed journeys. The 1,000-card workload used 1 warmup and 2 timed journeys. Node v22.23.2 ran on an Intel(R) Core(TM) Ultra 9 185H. The one-minute load average went from 5.08 to 6.9. In separate CPU profiles of the first two workloads, graphql-js accounted for 29–45% of samples across the shared server and clients.

The timing run used Flamme at 4b56874, Relay Compiler 21.0.1 and Runtime 21.0.1, Houdini 2.0.13, Fate 2.3.1, Codegen CLI 8.0.0 with client preset 7.0.1 and Apollo Client 4.3.9, and gql.tada 1.11.6 with urql core 6.0.4 and Graphcache 9.0.3.

## How the comparison works

Flamme uses `flamme-static` with a JSON configuration for clean generation. The compiler inlines eligible leaf fragments on the wire. This reduces GraphQL parsing and validation work while the client still reads masked fragments.

Flamme compiles a list of fixed cache keys for selections made entirely of unconditional scalar fields keyed by their own names. The runtime uses that list for reads and writes. Selections with nested fields, aliases that change a key or field arguments use the general traversal.

Each app uses Hono and an in-process GraphQL service. Each journey creates a client and awaits every request. The full time includes client creation, routing, GraphQL execution, serialization and correctness checks. Apollo and Fate use Fetch adapters. The other clients call the same GraphQL service directly. These measurements cover one user at a time and exclude browser rendering and network latency.

The coding agent starts with a configured client. It must add the title to the fragment or view, bind the URL parameter to the query and request the updated fields in the mutation. Each attempt has five minutes. The replay checks submitted code in a clean copy. The timing runs use the reference apps, so a failed edit cannot shorten a measured workflow.

## Feature comparison

The HTTP routes exercise a small part of each stack. This table describes the APIs that would matter when extending the card screen. The [capability guide](/parity) documents the individual tools, limits and versions behind the comparison. Its survey uses earlier releases of some packages. The run details above identify the exact versions executed here.

<div class="benchmark-table" role="region" aria-label="Application features by stack" tabindex="0">

| Stack | Declaring and reading card data | Paging through cards | Updating before the server replies |
| --- | --- | --- | --- |
| **Flamme** | Runtime masking, fragment arguments and multiple bindings via `@as` | Cursor or offset pages, with separate windows or a merged list | Rollback and automatic replacement of temporary IDs |
| Relay | Masked references, fragment arguments and `@alias` | Cursor pagination on a fragment | Optimistic layers, with restrictions for incremental operations |
| Houdini | Runtime masking and arguments, one binding per fragment on a record | Cursor and offset pagination | Temporary IDs and rollback. Repeat spread fields in the optimistic selection |
| Fate + GraphQL | Typed views that Fate converts into GraphQL operations | List views over Relay connections | Pending updates replay over confirmed data and roll back on failure |
| Codegen + Apollo Client | Generated documents and type-level masking. Apollo also offers opt-in runtime masking | Apollo field policies for Relay connections or offsets | Apollo's optimistic response |
| gql.tada + urql + Graphcache | Inferred types and type-level masking | Graphcache field resolvers for cursor or offset pages | Graphcache optimistic resolvers |

</div>

Codegen and gql.tada supply document types. Neither provides its own transport or normalized cache. [Apollo Client](https://www.apollographql.com/docs/react/caching/overview) and [Graphcache](https://urql.dev/docs/graphcache/) supply those parts in their respective rows. [Fate's GraphQL transport](https://fate.technology/integrations/graphql) builds operations from views and a schema mapping.

## What Flamme adds to the card screen

<div class="benchmark-table" role="region" aria-label="Flamme features" tabindex="0">

| When the app needs to… | What Flamme provides |
| --- | --- |
| Load a card and its surrounding layout | The [route compiler](/routing#what-a-navigation-issues) binds URL parameters and combines compatible page and layout documents into one request. Conflicts fall back to separate loaders. |
| Show a thumbnail and a large image on the same card | Bind the [same fragment twice](/fragments#fragment-arguments) with different arguments. Each alias keeps its own typed reference and cache subscription. |
| Insert a card while its server ID is pending | [Optimistic keys](/directives#optimistickey) let the cache replace the temporary ID in records, links and lists when the response arrives. |
| Render the title before a slow activity feed | [Incremental delivery](/directives#defer) merges deferred fields and streamed items into the cache. [Server rendering](/ssr) waits for the final patch. |
| Receive edits from another tab or user | The [subscription transports](/parity#runtime-and-data) support WebSocket and GraphQL over SSE, including reconnect and resubscription. |
| Work through a lost connection | [Local-first mode](/local-first) restores confirmed data and reapplies queued writes after a reload. A rejected write stays parked for retry or discard. |
| Review a fragment change before shipping | [CLI diagnostics](/agents-and-ci) find affected operations with `flamme refs`, explain the compiled document and check persisted queries in CI. |
| Render a Nuxt page on the server | The [Nuxt module](/nuxt) carries the request's serialized cache in the page payload for hydration. |

</div>

## Reproduce the comparison

```sh
pnpm install --frozen-lockfile
pnpm exec moon run client-benchmark:test client-benchmark:submissions
pnpm exec moon run client-benchmark:measure
pnpm exec moon run client-benchmark:lifecycle
```

The submissions task replays saved edits offline. The measure and lifecycle tasks each print the path to a fresh timing file. Run `pnpm exec moon run client-benchmark:evaluate` for DeepSeek or append `-- --muse` for Muse Code. The [benchmark README](https://github.com/Hebilicious/flamme/tree/main/benchmarks/clients) explains how to regenerate the measurements section from fresh timing and agent files.

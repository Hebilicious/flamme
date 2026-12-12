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

At **1,000 cards**, Flamme completed the warm-server journey in **67.14 ms** at the median. That took 32% less time than gql.tada + urql + Graphcache (98.67 ms), the next fastest stack.

All **6 stacks** passed all five workloads. Removing the title selection caused a type error in every app. Across 4,788 journeys, the server handled 162,864 resolver calls. The apps served **555,264 cached reads** without a transport request.

Each timing shows the **median** and range of 6 rotated batches. The route and journey tables use the mean time per operation in each batch. Overlapping ranges make close rankings unreliable.

<div class="benchmark-table" role="region" aria-label="Complete workflows" tabindex="0">

| Stack | Two cards (ms) | Repeated edits (ms) |
| --- | --- | --- |
| Flamme | **1.37** (1.31–1.77) | **14.67** (14.01–18.14) |
| Relay Compiler + Relay Runtime | **1.44** (1.40–2.06) | **17.16** (16.05–19.36) |
| Houdini | **1.71** (1.64–2.23) | **19.39** (19.13–23.81) |
| Fate + GraphQL transport | **1.90** (1.69–2.08) | **20.30** (18.76–25.45) |
| GraphQL Code Generator + Apollo Client | **3.12** (2.69–3.79) | **29.59** (27.09–44.17) |
| gql.tada + urql + Graphcache | **1.64** (1.55–1.79) | **17.59** (16.91–20.88) |

</div>

### Route costs with 32 cards

The load and cached GET include JSON decoding. The PATCH includes the mutation response and cache update.

<div class="benchmark-table" role="region" aria-label="Costs by route" tabindex="0">

| Stack | Load (µs) | Rename (µs) | Cached GET (µs) |
| --- | --- | --- | --- |
| Flamme | **312** (298–389) | **346** (330–428) | **39** (38–47) |
| Relay Compiler + Relay Runtime | **376** (347–426) | **339** (323–356) | **53** (47–62) |
| Houdini | **433** (410–509) | **413** (409–556) | **47** (47–65) |
| Fate + GraphQL transport | **454** (416–554) | **433** (402–550) | **48** (44–71) |
| GraphQL Code Generator + Apollo Client | **648** (602–902) | **680** (585–1218) | **77** (65–122) |
| gql.tada + urql + Graphcache | **350** (338–415) | **359** (344–429) | **79** (75–94) |

</div>

### Warm server and larger caches

The server parses and validates each query and mutation once during warmup. Every request still runs the resolvers. Each journey starts with an empty client cache, loads every card, makes 8 edits and checks the results. The document count shows distinct GraphQL sources validated during the large warmup. The cached GET column covers 1,008 reads per large journey. A separate sustained run uses 1 warmup journey and 1 timed journey per batch, with 12 full cache sweeps after eight edits. Both GET timings include the HTTP response and JSON decoding.

<div class="benchmark-table" role="region" aria-label="Warm server workloads" tabindex="0">

| Stack | 32 cards (ms) | 1,000 cards (ms) | Cached GET (µs) | Sustained GET (µs) | Documents |
| --- | --- | --- | --- | --- | --- |
| Flamme | **5.57** (5.08–6.30) | **67.14** (61.91–71.16) | **11.9** (11.1–12.7) | **9.8** (8.9–15.1) | 2 |
| Relay Compiler + Relay Runtime | **6.92** (6.57–8.35) | **209.93** (175.09–253.81) | **14.5** (12.6–17.6) | **12.2** (11.3–14.5) | 2 |
| Houdini | **11.06** (9.17–16.28) | **175.83** (144.91–322.27) | **17.8** (15.3–30.0) | **14.6** (14.3–18.1) | 2 |
| Fate + GraphQL transport | **9.60** (8.42–10.37) | **127.25** (121.63–161.83) | **12.7** (11.7–13.9) | **11.8** (10.3–16.3) | 1,008 |
| GraphQL Code Generator + Apollo Client | **16.57** (14.65–19.52) | **564.59** (477.77–913.00) | **44.4** (35.6–73.1) | **17.2** (14.9–29.3) | 2 |
| gql.tada + urql + Graphcache | **7.93** (6.80–8.72) | **98.67** (92.05–115.14) | **28.7** (26.9–38.8) | **25.4** (24.1–26.4) | 2 |

</div>

### Server rendering and hydration

After fetching 128 cards, the server reads them from cache, renders an HTML list and embeds the serialized state. Restore includes creating a fresh client from the embedded JSON and loading every card again. All six clients made zero transport requests during restore. These measurements exclude prefetch and browser DOM work.

<div class="benchmark-table" role="region" aria-label="SSR and hydration" tabindex="0">

| Stack | Render (ms) | State (bytes) | Restore (ms) |
| --- | --- | --- | --- |
| Flamme | **0.58** (0.44–0.94) | 11,599 | **4.57** (3.03–6.77) |
| Relay Compiler + Relay Runtime | **0.43** (0.34–0.86) | 12,980 | **1.30** (1.13–3.32) |
| Houdini | **0.51** (0.40–0.62) | 11,534 | **8.45** (7.09–13.16) |
| Fate + GraphQL transport | **1.46** (1.04–4.18) | 43,892 | **4.47** (2.29–4.75) |
| GraphQL Code Generator + Apollo Client | **2.30** (1.80–8.60) | 13,449 | **6.81** (5.52–20.76) |
| gql.tada + urql + Graphcache | **2.26** (1.59–4.66) | 14,633 | **4.38** (3.37–9.80) |

</div>

### Reactive updates and optimistic edits

Of 159 subscribers, 32 watch the edited card. The other 127 each watch a different card. Fan-out measures one mutation through completion. Every affected subscriber received a callback and no unrelated subscriber did. A client can emit more than once per subscriber.

<div class="benchmark-table" role="region" aria-label="Reactive and optimistic mutations" tabindex="0">

| Stack | Fan-out (µs) | Callbacks | Pending (µs) | Commit (µs) | Rollback (µs) |
| --- | --- | --- | --- | --- | --- |
| Flamme | **748** (400–793) | 32 | **142** (120–233) | **619** (408–788) | **730** (606–801) |
| Relay Compiler + Relay Runtime | **420** (309–1153) | 32 | **186** (99–438) | **555** (374–1215) | **613** (464–1305) |
| Houdini | **710** (434–923) | 32 | **189** (130–281) | **757** (485–1688) | **918** (528–1923) |
| Fate + GraphQL transport | **977** (470–1258) | 32 | **370** (180–603) | **960** (478–1430) | **970** (600–2197) |
| GraphQL Code Generator + Apollo Client | **2889** (1602–3950) | 32 | **1337** (794–2038) | **3763** (1804–4652) | **4022** (1669–5545) |
| gql.tada + urql + Graphcache | **659** (484–784) | 64 | **203** (134–445) | **756** (480–1861) | **836** (606–1468) |

</div>

Pending measures the time to observe the optimistic title on the successful edit while the transport waits. Commit and rollback include the pending read and the server response. The server returns a different title on success and a GraphQL error on rejection. Both paths must leave all 128 cards correct. Each stack ran one warmup and six measured passes in rotated order in one process on Intel(R) Core(TM) Ultra 9 185H with Node v22.23.2 at 734bcd5.

### Clean builds

Each batch generates a new app copy and runs strict TypeScript. These wall times include pnpm and process startup. They measure the whole command on a small project.

<div class="benchmark-table" role="region" aria-label="Clean build timings" tabindex="0">

| Stack | Generate (ms) | Typecheck (ms) |
| --- | --- | --- |
| Flamme | **104** (92–147) | **649** (597–848) |
| Relay Compiler + Relay Runtime | **53** (48–72) | **603** (597–714) |
| Houdini | **470** (447–627) | **788** (749–899) |
| Fate + GraphQL transport | **262** (241–296) | **738** (637–803) |
| GraphQL Code Generator + Apollo Client | **511** (451–588) | **792** (673–1051) |
| gql.tada + urql + Graphcache | **356** (345–453) | **746** (696–898) |

</div>

### Coding-agent results

Each agent had one attempt per stack. Input and cache reads follow each provider’s accounting. Compare stacks within a cohort. A single attempt cannot establish which stack consistently uses fewer tokens.

#### DeepSeek Harness

**6 of 6 submissions passed** clean generation, strict typechecking and the two-card replay. 0.3.0-rc.1 ran opencode-go/deepseek-v4.1-flash at max effort.

<div class="benchmark-table" role="region" aria-label="DeepSeek Harness outcomes and tokens" tabindex="0">

| Stack | Replay | Run | Calls | Seconds | Input | Cache read | Output |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Flamme | Passed | completed | 35 | 189.4 | 55,342 | 1,170,816 | 11,567 |
| Relay Compiler + Relay Runtime | Passed | completed | 17 | 143.0 | 38,015 | 430,208 | 8,734 |
| Houdini | Passed | completed | 18 | 95.9 | 31,789 | 408,320 | 6,737 |
| Fate + GraphQL transport | Passed | completed | 35 | 233.8 | 61,844 | 1,353,984 | 15,406 |
| GraphQL Code Generator + Apollo Client | Passed | completed | 12 | 104.2 | 29,273 | 251,392 | 6,157 |
| gql.tada + urql + Graphcache | Passed | completed | 21 | 105.1 | 31,731 | 481,664 | 6,823 |

</div>

#### Muse Code

**6 of 6 submissions passed** clean generation, strict typechecking and the two-card replay. Muse Code 1.4.28 (1.4.28-R10562.1) ran muse-spark-1.3 at high effort.

<div class="benchmark-table" role="region" aria-label="Muse Code outcomes and tokens" tabindex="0">

| Stack | Replay | Run | Calls | Seconds | Input | Cache read | Output |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Flamme | Passed | completed | 16 | 99.7 | 684,273 | 624,415 | 5,561 |
| Relay Compiler + Relay Runtime | Passed | completed | 15 | 82.6 | 581,827 | 506,045 | 4,171 |
| Houdini | Passed | completed | 15 | 54.0 | 578,594 | 503,101 | 3,884 |
| Fate + GraphQL transport | Passed | completed | 36 | 204.8 | 2,250,865 | 2,039,185 | 10,001 |
| GraphQL Code Generator + Apollo Client | Passed | completed | 13 | 62.8 | 486,337 | 413,659 | 3,544 |
| gql.tada + urql + Graphcache | Passed | completed | 10 | 48.6 | 371,688 | 285,192 | 2,593 |

</div>

#### Flamme runtime guide

In a separate attempt each agent received a link to the installed runtime README. The six-stack tables above keep the original attempts. These follow-ups ran later and could benefit from provider caches.

<div class="benchmark-table" role="region" aria-label="Flamme with runtime guide" tabindex="0">

| Model | Replay | Calls | Seconds | Input | Cache read | Output |
| --- | --- | --- | --- | --- | --- | --- |
| opencode-go/deepseek-v4.1-flash | Passed | 13 | 62.8 | 30,462 | 286,592 | 4,141 |
| muse-spark-1.3 | Passed | 11 | 46.9 | 408,451 | 335,737 | 2,664 |

</div>

### Run details

Each batch warmed up on 25 two-card journeys and timed 100. For repeated edits it warmed up on 1 and timed 5. With a warm server, the 32-card workload used 5 warmups and 25 timed journeys. The 1,000-card workload used 1 warmup and 2 timed journeys. Node v22.23.2 ran on an Intel(R) Core(TM) Ultra 9 185H. The one-minute load average went from 6.1 to 8.18. In separate CPU profiles of the first two workloads, graphql-js accounted for 27–40% of samples across the shared server and clients.

The timing run used Flamme at 082e9b9, Relay Compiler 21.0.1 and Runtime 21.0.1, Houdini 2.0.13, Fate 2.3.1, Codegen CLI 8.0.0 with client preset 7.0.1 and Apollo Client 4.3.9, and gql.tada 1.11.6 with urql core 6.0.4 and Graphcache 9.0.3.

## How the comparison works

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

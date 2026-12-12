---
title: "Client benchmark results"
group: "Start here"
order: 5
slug: "client-benchmarks"
---

# Client benchmark results

Compare six GraphQL stacks on the same HTTP routes. Jump to [coding-agent results](#coding-agent-results), the [feature comparison](#feature-comparison) or [Flamme’s Vue features](#what-flamme-adds-to-the-card-screen).

- **Two cards** measures opening two records, renaming one and rereading both from cache.
- **Repeated edits** loads 32 records into one client. It renames four of them twice, checks each write immediately, then rereads all 32. A stale title, a changed neighbour or a request on a cache hit fails the run.
- **Warm server** repeats the edits with 32 and 1,000 cards. The server reuses validated documents while each client builds its own cache from scratch.

## Measurements

At **1,000 cards**, Flamme completed the warm-server journey in **60.77 ms** at the median. That took 32% less time than gql.tada + urql + Graphcache (90.02 ms), the next fastest stack.

All **6 stacks** passed all five workloads. Removing the title selection caused a type error in every app. Across 4,788 journeys, the server handled 162,864 resolver calls. The apps served **555,264 cached reads** without a transport request.

Each timing shows the **median** and range of 6 rotated batches. The route and journey tables use the mean time per operation in each batch. Overlapping ranges make close rankings unreliable.

<div class="benchmark-table" role="region" aria-label="Complete workflows" tabindex="0">

| Stack | Two cards (ms) | Repeated edits (ms) |
| --- | --- | --- |
| Flamme | **1.42** (1.29–1.90) | **14.66** (13.72–15.48) |
| Relay Compiler + Relay Runtime | **1.48** (1.36–1.53) | **16.27** (15.40–17.49) |
| Houdini | **1.65** (1.62–1.86) | **18.51** (17.82–21.09) |
| Fate + GraphQL transport | **1.65** (1.57–2.08) | **17.90** (17.11–18.97) |
| GraphQL Code Generator + Apollo Client | **2.73** (2.61–3.39) | **28.22** (27.38–42.16) |
| gql.tada + urql + Graphcache | **1.51** (1.42–1.63) | **16.74** (16.10–18.93) |

</div>

### Route costs with 32 cards

The load and cached GET include JSON decoding. The PATCH includes the mutation response and cache update.

<div class="benchmark-table" role="region" aria-label="Costs by route" tabindex="0">

| Stack | Load (µs) | Rename (µs) | Cached GET (µs) |
| --- | --- | --- | --- |
| Flamme | **311** (290–321) | **347** (326–386) | **41** (38–45) |
| Relay Compiler + Relay Runtime | **357** (338–387) | **309** (297–376) | **48** (46–60) |
| Houdini | **409** (385–441) | **415** (388–498) | **45** (44–64) |
| Fate + GraphQL transport | **398** (382–430) | **381** (368–400) | **41** (39–43) |
| GraphQL Code Generator + Apollo Client | **615** (598–908) | **644** (603–1016) | **75** (71–109) |
| gql.tada + urql + Graphcache | **331** (323–385) | **339** (325–378) | **78** (71–85) |

</div>

### Warm server and larger caches

The server parses and validates each query and mutation once during warmup. Every request still runs the resolvers. Each journey starts with an empty client cache, loads every card, makes 8 edits and checks the results. The document count shows distinct GraphQL sources validated during the large warmup. The cached GET column covers 1,008 reads per large journey. A separate sustained run uses 1 warmup journey and 1 timed journey per batch, with 12 full cache sweeps after eight edits. Both GET timings include the HTTP response and JSON decoding.

<div class="benchmark-table" role="region" aria-label="Warm server workloads" tabindex="0">

| Stack | 32 cards (ms) | 1,000 cards (ms) | Cached GET (µs) | Sustained GET (µs) | Documents |
| --- | --- | --- | --- | --- | --- |
| Flamme | **5.23** (5.04–5.82) | **60.77** (58.68–63.42) | **11.8** (11.1–12.5) | **9.5** (8.8–10.3) | 2 |
| Relay Compiler + Relay Runtime | **6.48** (6.34–6.66) | **184.74** (175.91–202.67) | **13.2** (12.5–16.2) | **11.6** (10.7–12.6) | 2 |
| Houdini | **9.14** (8.77–10.04) | **144.95** (141.64–154.57) | **15.0** (14.7–18.7) | **12.4** (12.2–15.0) | 2 |
| Fate + GraphQL transport | **8.10** (7.74–8.63) | **119.20** (111.87–128.88) | **11.3** (11.1–12.3) | **10.4** (9.7–11.3) | 1,008 |
| GraphQL Code Generator + Apollo Client | **15.86** (14.63–16.47) | **476.03** (457.62–516.76) | **35.1** (32.9–37.7) | **15.6** (14.4–17.6) | 2 |
| gql.tada + urql + Graphcache | **7.46** (6.83–8.27) | **90.02** (86.02–126.87) | **27.5** (25.7–34.5) | **25.0** (23.5–33.8) | 2 |

</div>

### Clean builds

Each batch generates a new app copy and runs strict TypeScript. These wall times include pnpm and process startup. They measure the whole command on a small project.

<div class="benchmark-table" role="region" aria-label="Clean build timings" tabindex="0">

| Stack | Generate (ms) | Typecheck (ms) |
| --- | --- | --- |
| Flamme | **98** (92–156) | **673** (597–898) |
| Relay Compiler + Relay Runtime | **48** (47–52) | **562** (545–701) |
| Houdini | **439** (416–475) | **712** (702–768) |
| Fate + GraphQL transport | **246** (234–258) | **658** (632–766) |
| GraphQL Code Generator + Apollo Client | **476** (442–516) | **682** (675–715) |
| gql.tada + urql + Graphcache | **338** (333–349) | **711** (683–749) |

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

Each batch warmed up on 25 two-card journeys and timed 100. For repeated edits it warmed up on 1 and timed 5. With a warm server, the 32-card workload used 5 warmups and 25 timed journeys. The 1,000-card workload used 1 warmup and 2 timed journeys. Node v22.23.2 ran on an Intel(R) Core(TM) Ultra 9 185H. The one-minute load average went from 0.99 to 3.4. In separate CPU profiles of the first two workloads, graphql-js accounted for 30–40% of samples across the shared server and clients.

The timing run used Flamme at c12b72b, Relay Compiler 21.0.1 and Runtime 21.0.1, Houdini 2.0.13, Fate 2.3.1, Codegen CLI 8.0.0 with client preset 7.0.1 and Apollo Client 4.3.9, and gql.tada 1.11.6 with urql core 6.0.4 and Graphcache 9.0.3.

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
```

The submissions task replays saved edits offline. The measure task prints the path to a fresh timing file. Run `pnpm exec moon run client-benchmark:evaluate` for DeepSeek or append `-- --muse` for Muse Code. The [benchmark README](https://github.com/Hebilicious/flamme/tree/main/benchmarks/clients) explains how to regenerate the measurements section from fresh timing and agent files.

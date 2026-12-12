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

At **1,000 cards**, the two lowest median times came from Flamme and gql.tada + urql + Graphcache. Their measured ranges overlap.

All **6 stacks** passed all five workloads. Removing the title selection caused a type error in every app. Across 4,788 journeys, the server handled 162,864 resolver calls. The apps served **555,264 cached reads** without a transport request.

Each timing shows the **median** and range of 6 rotated batches. The route and journey tables use the mean time per operation in each batch. Overlapping ranges make close rankings unreliable.

<div class="benchmark-table" role="region" aria-label="Complete workflows" tabindex="0">

| Stack | Two cards (ms) | Repeated edits (ms) |
| --- | --- | --- |
| Flamme | **1.58** (1.30–2.06) | **15.83** (14.13–20.52) |
| Relay Compiler + Relay Runtime | **1.46** (1.42–1.68) | **17.31** (16.96–22.11) |
| Houdini | **1.84** (1.69–2.34) | **20.45** (18.86–25.01) |
| Fate + GraphQL transport | **1.79** (1.68–3.07) | **18.84** (18.09–37.51) |
| GraphQL Code Generator + Apollo Client | **2.88** (2.68–8.14) | **28.25** (27.79–88.44) |
| gql.tada + urql + Graphcache | **1.86** (1.47–2.34) | **17.07** (16.57–19.92) |

</div>

### Route costs with 32 cards

The load and cached GET include JSON decoding. The PATCH includes the mutation response and cache update.

<div class="benchmark-table" role="region" aria-label="Costs by route" tabindex="0">

| Stack | Load (µs) | Rename (µs) | Cached GET (µs) |
| --- | --- | --- | --- |
| Flamme | **340** (300–452) | **372** (337–446) | **42** (38–51) |
| Relay Compiler + Relay Runtime | **385** (367–483) | **342** (324–441) | **53** (49–68) |
| Houdini | **456** (419–575) | **437** (406–494) | **49** (46–57) |
| Fate + GraphQL transport | **419** (410–769) | **409** (381–955) | **45** (40–115) |
| GraphQL Code Generator + Apollo Client | **611** (596–1922) | **657** (622–2067) | **84** (73–231) |
| gql.tada + urql + Graphcache | **340** (329–395) | **348** (329–385) | **78** (73–96) |

</div>

### Warm server and larger caches

The server parses and validates each query and mutation once during warmup. Every request still runs the resolvers. Each journey starts with an empty client cache, loads every card, makes 8 edits and checks the results. The document count shows distinct GraphQL sources validated during the large warmup. The cached GET column covers 1,008 reads per large journey. A separate sustained run uses 1 warmup journey and 1 timed journey per batch, with 12 full cache sweeps after eight edits. Both GET timings include the HTTP response and JSON decoding.

<div class="benchmark-table" role="region" aria-label="Warm server workloads" tabindex="0">

| Stack | 32 cards (ms) | 1,000 cards (ms) | Cached GET (µs) | Sustained GET (µs) | Documents |
| --- | --- | --- | --- | --- | --- |
| Flamme | **5.57** (5.02–7.72) | **66.00** (57.64–134.08) | **11.6** (10.0–23.4) | **9.3** (9.2–13.1) | 2 |
| Relay Compiler + Relay Runtime | **6.93** (6.64–10.15) | **185.23** (176.06–197.33) | **13.7** (12.6–15.4) | **12.2** (11.2–12.5) | 2 |
| Houdini | **10.33** (9.24–10.98) | **161.72** (151.26–208.87) | **18.2** (15.9–28.2) | **14.3** (12.3–17.4) | 2 |
| Fate + GraphQL transport | **8.62** (8.06–19.97) | **119.82** (116.04–297.20) | **11.9** (11.1–25.9) | **10.9** (10.2–43.1) | 1,008 |
| GraphQL Code Generator + Apollo Client | **16.97** (14.74–31.36) | **552.21** (468.16–887.25) | **48.5** (33.4–74.1) | **16.4** (14.5–21.3) | 2 |
| gql.tada + urql + Graphcache | **7.48** (6.82–8.50) | **90.23** (86.96–117.50) | **26.7** (26.0–34.6) | **26.0** (23.5–29.3) | 2 |

</div>

### Server rendering and hydration

After fetching 128 cards, the server reads them from cache, renders an HTML list and embeds the serialized state. Restore includes creating a fresh client from the embedded JSON and loading every card again. All six clients made zero transport requests during restore. These measurements exclude prefetch and browser DOM work.

Flamme uses `readDocument` for complete, fresh cache hits and falls back to `client.query` otherwise. This skips request plugins on hits. The other five adapters use their usual query paths. Restore times reflect these API choices as well as runtime performance.

<div class="benchmark-table" role="region" aria-label="SSR and hydration" tabindex="0">

| Stack | Render (ms) | State (bytes) | Restore (ms) |
| --- | --- | --- | --- |
| Flamme | **0.38** (0.29–0.51) | 11,599 | **0.64** (0.51–0.79) |
| Relay Compiler + Relay Runtime | **0.39** (0.33–0.91) | 12,980 | **1.24** (0.98–3.27) |
| Houdini | **0.45** (0.39–0.69) | 11,534 | **8.40** (7.42–9.06) |
| Fate + GraphQL transport | **1.11** (0.89–1.60) | 43,892 | **3.29** (2.32–4.68) |
| GraphQL Code Generator + Apollo Client | **1.88** (1.56–2.51) | 13,449 | **6.50** (5.72–7.95) |
| gql.tada + urql + Graphcache | **1.60** (1.43–2.11) | 14,633 | **4.36** (3.78–5.37) |

</div>

### Reactive updates and optimistic edits

Of 159 subscribers, 32 watch the edited card. The other 127 each watch a different card. Fan-out measures one mutation through completion. Every affected subscriber received a callback and no unrelated subscriber did. A client can emit more than once per subscriber.

<div class="benchmark-table" role="region" aria-label="Reactive and optimistic mutations" tabindex="0">

| Stack | Fan-out (µs) | Callbacks | Pending (µs) | Commit (µs) | Rollback (µs) |
| --- | --- | --- | --- | --- | --- |
| Flamme | **555** (313–630) | 32 | **142** (71–224) | **490** (292–616) | **548** (420–832) |
| Relay Compiler + Relay Runtime | **394** (301–1051) | 32 | **181** (116–310) | **539** (432–702) | **571** (415–979) |
| Houdini | **547** (437–741) | 32 | **161** (133–244) | **573** (504–882) | **679** (526–932) |
| Fate + GraphQL transport | **743** (395–1003) | 32 | **242** (159–341) | **671** (405–822) | **701** (527–850) |
| GraphQL Code Generator + Apollo Client | **2004** (1543–2102) | 32 | **889** (677–1045) | **2185** (1647–2662) | **2104** (1757–2783) |
| gql.tada + urql + Graphcache | **513** (399–587) | 64 | **152** (111–211) | **539** (385–712) | **637** (481–974) |

</div>

Pending measures the time to observe the optimistic title on the successful edit while the transport waits. Commit and rollback include the pending read and the server response. The server returns a different title on success and a GraphQL error on rejection. Both paths must leave all 128 cards correct. Each stack ran one warmup and six measured passes in rotated order in one process on Intel(R) Core(TM) Ultra 9 185H with Node v22.23.2 at 2efa78f.

### Clean builds

Each batch generates a new app copy and runs strict TypeScript. These wall times include pnpm and process startup. They measure the whole command on a small project.

<div class="benchmark-table" role="region" aria-label="Clean build timings" tabindex="0">

| Stack | Generate (ms) | Typecheck (ms) |
| --- | --- | --- |
| Flamme | **104** (93–160) | **640** (585–906) |
| Relay Compiler + Relay Runtime | **57** (50–109) | **620** (566–808) |
| Houdini | **508** (427–599) | **857** (736–1418) |
| Fate + GraphQL transport | **346** (228–581) | **674** (653–1508) |
| GraphQL Code Generator + Apollo Client | **475** (468–1162) | **708** (665–1707) |
| gql.tada + urql + Graphcache | **367** (336–435) | **735** (700–895) |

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

In a separate attempt each agent received a link to the installed runtime README. The six-stack tables above keep the original attempts. These follow-ups ran later with a shorter cached route and could benefit from provider caches. They cannot isolate the effect of the guide.

<div class="benchmark-table" role="region" aria-label="Flamme with runtime guide" tabindex="0">

| Model | Replay | Calls | Seconds | Input | Cache read | Output |
| --- | --- | --- | --- | --- | --- | --- |
| opencode-go/deepseek-v4.1-flash | Passed | 9 | 56.2 | 26,512 | 164,992 | 4,022 |
| muse-spark-1.3 | Passed | 12 | 50.7 | 453,874 | 380,522 | 2,876 |

</div>

### Run details

Each batch warmed up on 25 two-card journeys and timed 100. For repeated edits it warmed up on 1 and timed 5. With a warm server, the 32-card workload used 5 warmups and 25 timed journeys. The 1,000-card workload used 1 warmup and 2 timed journeys. Node v22.23.2 ran on an Intel(R) Core(TM) Ultra 9 185H. The one-minute load average went from 5.35 to 6.55. In separate CPU profiles of the first two workloads, graphql-js accounted for 28–40% of samples across the shared server and clients.

The timing run used Flamme at 2efa78f, Relay Compiler 21.0.1 and Runtime 21.0.1, Houdini 2.0.13, Fate 2.3.1, Codegen CLI 8.0.0 with client preset 7.0.1 and Apollo Client 4.3.9, and gql.tada 1.11.6 with urql core 6.0.4 and Graphcache 9.0.3.

## How the comparison works

Flamme uses `flamme-static` with a JSON configuration for clean generation. The compiler inlines eligible leaf fragments on the wire. This reduces GraphQL parsing and validation work while the client still reads masked fragments. The recorded agent cohorts used the earlier TypeScript configuration.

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

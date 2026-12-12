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

At **1,000 cards**, Flamme completed the warm-server journey in **74.77 ms** at the median. That took 23% less time than gql.tada + urql + Graphcache (97.28 ms), the next fastest stack.

All **6 stacks** passed all five workloads. Removing the title selection caused a type error in every app. Across 4,788 journeys, the server handled 162,864 resolver calls. The apps served **555,264 cached reads** without a transport request.

Each HTTP and build timing shows the **median** and range of 6 rotated batches. The route and journey tables use the mean time per operation in each batch. Overlapping ranges make close rankings unreliable.

<div class="benchmark-table" role="region" aria-label="Complete workflows" tabindex="0">

| Stack | Two cards (ms) | Repeated edits (ms) |
| --- | --- | --- |
| Flamme | **1.38** (1.26–3.01) | **14.67** (13.34–31.52) |
| Relay Compiler + Relay Runtime | **1.61** (1.45–2.01) | **18.00** (16.22–21.16) |
| Houdini | **1.76** (1.72–2.47) | **20.02** (19.16–23.95) |
| Fate + GraphQL transport | **1.96** (1.75–2.81) | **22.36** (19.44–53.25) |
| GraphQL Code Generator + Apollo Client | **2.97** (2.86–3.11) | **30.17** (29.49–32.95) |
| gql.tada + urql + Graphcache | **1.63** (1.54–2.11) | **17.56** (17.27–20.76) |

</div>

### Route costs with 32 cards

The load and cached GET include JSON decoding. The PATCH includes the mutation response and cache update.

<div class="benchmark-table" role="region" aria-label="Costs by route" tabindex="0">

| Stack | Load (µs) | Rename (µs) | Cached GET (µs) |
| --- | --- | --- | --- |
| Flamme | **309** (281–717) | **339** (306–565) | **43** (39–87) |
| Relay Compiler + Relay Runtime | **395** (356–453) | **354** (312–427) | **53** (48–71) |
| Houdini | **449** (414–558) | **433** (406–556) | **50** (47–60) |
| Fate + GraphQL transport | **499** (433–1249) | **483** (407–1043) | **54** (47–103) |
| GraphQL Code Generator + Apollo Client | **657** (647–706) | **697** (635–771) | **81** (77–94) |
| gql.tada + urql + Graphcache | **352** (341–419) | **358** (344–409) | **79** (77–97) |

</div>

### Warm server and larger caches

The server parses and validates each query and mutation once during warmup. Every request still runs the resolvers. Each journey starts with an empty client cache, loads every card, makes 8 edits and checks the results. The document count shows distinct GraphQL sources validated during the large warmup. The cached GET column covers 1,008 reads per large journey. A separate sustained run uses 1 warmup journey and 1 timed journey per batch, with 12 full cache sweeps after eight edits. Both GET timings include the HTTP response and JSON decoding.

<div class="benchmark-table" role="region" aria-label="Warm server workloads" tabindex="0">

| Stack | 32 cards (ms) | 1,000 cards (ms) | Cached GET (µs) | Sustained GET (µs) | Documents |
| --- | --- | --- | --- | --- | --- |
| Flamme | **6.10** (5.26–8.68) | **74.77** (66.23–85.14) | **12.9** (11.3–15.9) | **10.5** (9.5–19.8) | 2 |
| Relay Compiler + Relay Runtime | **7.40** (6.68–8.85) | **199.29** (188.39–270.26) | **13.7** (13.2–17.7) | **12.7** (12.1–22.6) | 2 |
| Houdini | **10.46** (9.69–14.77) | **163.36** (153.52–209.33) | **18.3** (16.8–21.2) | **14.3** (13.9–19.1) | 2 |
| Fate + GraphQL transport | **10.09** (9.16–30.42) | **141.11** (125.00–294.14) | **13.3** (12.2–23.6) | **12.1** (11.3–19.4) | 1,008 |
| GraphQL Code Generator + Apollo Client | **15.94** (15.79–17.15) | **519.87** (514.31–551.31) | **37.8** (37.2–40.6) | **16.8** (15.9–21.9) | 2 |
| gql.tada + urql + Graphcache | **7.66** (7.18–13.27) | **97.28** (93.71–327.85) | **29.1** (28.3–88.5) | **27.8** (26.2–35.9) | 2 |

</div>

### Server rendering and hydration

After fetching 128 cards, the server reads them from cache, renders an HTML list and embeds the serialized state. Restore includes creating a fresh client from the embedded JSON and loading every card again. All six clients made zero transport requests during restore. These measurements exclude prefetch and browser DOM work.

Flamme shares repeated field names across records with `serializeJSON` and expands the rows with `hydrateJSON`. It uses `readDocument` for complete, fresh cache hits and falls back to `client.query` otherwise. This skips request plugins on hits. The other five adapters use their usual query paths. Restore times reflect these API choices as well as runtime performance.

<div class="benchmark-table" role="region" aria-label="SSR and hydration" tabindex="0">

| Stack | Render (ms) | State (bytes) | Restore (ms) |
| --- | --- | --- | --- |
| Flamme | **0.23** (0.18–0.41) | 8,291 | **0.48** (0.41–1.73) |
| Relay Compiler + Relay Runtime | **0.31** (0.27–1.33) | 12,980 | **0.88** (0.75–2.22) |
| Houdini | **0.37** (0.32–1.81) | 11,534 | **7.72** (6.38–16.92) |
| Fate + GraphQL transport | **0.75** (0.61–2.50) | 43,892 | **2.02** (1.61–4.12) |
| GraphQL Code Generator + Apollo Client | **1.82** (1.52–2.81) | 13,449 | **4.56** (3.87–8.72) |
| gql.tada + urql + Graphcache | **1.44** (1.28–2.47) | 14,633 | **3.27** (2.84–5.60) |

</div>

### Reactive updates and optimistic edits

Of 159 subscribers, 32 watch the edited card. The other 127 each watch a different card. Fan-out measures one mutation through completion. Every affected subscriber received a callback and no unrelated subscriber did. A client can emit more than once per subscriber.

<div class="benchmark-table" role="region" aria-label="Reactive and optimistic mutations" tabindex="0">

| Stack | Fan-out (µs) | Callbacks | Pending (µs) | Commit (µs) | Rollback (µs) |
| --- | --- | --- | --- | --- | --- |
| Flamme | **293** (257–1493) | 32 | **66** (47–1033) | **267** (229–1259) | **391** (344–579) |
| Relay Compiler + Relay Runtime | **315** (264–1028) | 32 | **87** (72–1559) | **342** (293–1948) | **436** (371–1514) |
| Houdini | **524** (393–1372) | 32 | **141** (118–388) | **561** (453–6705) | **598** (514–4661) |
| Fate + GraphQL transport | **451** (363–2033) | 32 | **154** (110–360) | **435** (316–2178) | **516** (417–908) |
| GraphQL Code Generator + Apollo Client | **1587** (1287–4887) | 32 | **702** (567–2182) | **1762** (1393–4520) | **1753** (1409–4007) |
| gql.tada + urql + Graphcache | **432** (318–862) | 64 | **121** (94–908) | **442** (357–1177) | **531** (463–1416) |

</div>

Pending measures the time to observe the optimistic title on the successful edit while the transport waits. Commit and rollback include the pending read and the server response. The server returns a different title on success and a GraphQL error on rejection. Both paths must leave all 128 cards correct. Each stack ran one warmup and 42 measured passes (seven full rotations) in rotated order in one process on Intel(R) Core(TM) Ultra 9 185H with Node v22.23.2 at 20fbf35.

### Clean builds

Each batch generates a new app copy and runs strict TypeScript. These wall times include pnpm and process startup. They measure the whole command on a small project.

<div class="benchmark-table" role="region" aria-label="Clean build timings" tabindex="0">

| Stack | Generate (ms) | Typecheck (ms) |
| --- | --- | --- |
| Flamme | **21** (20–28) | **694** (587–833) |
| Relay Compiler + Relay Runtime | **45** (40–79) | **687** (601–1197) |
| Houdini | **422** (411–510) | **788** (747–1116) |
| Fate + GraphQL transport | **235** (217–293) | **729** (677–884) |
| GraphQL Code Generator + Apollo Client | **491** (473–579) | **734** (711–907) |
| gql.tada + urql + Graphcache | **343** (333–560) | **769** (689–856) |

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

Each batch warmed up on 25 two-card journeys and timed 100. For repeated edits it warmed up on 1 and timed 5. With a warm server, the 32-card workload used 5 warmups and 25 timed journeys. The 1,000-card workload used 1 warmup and 2 timed journeys. Node v22.23.2 ran on an Intel(R) Core(TM) Ultra 9 185H. The one-minute load average went from 4.19 to 6.66. In separate CPU profiles of the first two workloads, graphql-js accounted for 30–41% of samples across the shared server and clients.

The timing run used Flamme at 20fbf35, Relay Compiler 21.0.1 and Runtime 21.0.1, Houdini 2.0.13, Fate 2.3.1, Codegen CLI 8.0.0 with client preset 7.0.1 and Apollo Client 4.3.9, and gql.tada 1.11.6 with urql core 6.0.4 and Graphcache 9.0.3.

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

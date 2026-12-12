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

## Measurements

All **6 stacks** passed both workloads. Removing the title selection caused a type error in every app. Across 3,780 journeys, the server handled 18,000 resolver calls. The apps served **14,400 cached reads** without a transport request.

Each timing shows the **median** and range of 6 rotated batches. The route and journey tables use the mean time per operation in each batch. Overlapping ranges make close rankings unreliable.

<div class="benchmark-table" role="region" aria-label="Complete workflows" tabindex="0">

| Stack | Two cards (ms) | Repeated edits (ms) |
| --- | --- | --- |
| Flamme | **1.49** (1.37–1.54) | **15.99** (14.99–23.85) |
| Relay Compiler + Relay Runtime | **1.46** (1.39–1.81) | **17.09** (15.78–22.33) |
| Houdini | **1.66** (1.64–2.65) | **19.11** (18.28–22.58) |
| Fate + GraphQL transport | **1.75** (1.64–2.49) | **19.68** (17.90–40.08) |
| GraphQL Code Generator + Apollo Client | **2.91** (2.75–3.65) | **30.24** (27.87–31.41) |
| gql.tada + urql + Graphcache | **1.56** (1.47–2.01) | **17.37** (16.68–19.12) |

</div>

### Route costs with 32 cards

The load and cached GET include JSON decoding. The PATCH includes the mutation response and cache update.

<div class="benchmark-table" role="region" aria-label="Costs by route" tabindex="0">

| Stack | Load (µs) | Rename (µs) | Cached GET (µs) |
| --- | --- | --- | --- |
| Flamme | **331** (308–504) | **359** (346–515) | **50** (47–78) |
| Relay Compiler + Relay Runtime | **373** (348–502) | **343** (307–416) | **50** (45–62) |
| Houdini | **426** (387–491) | **423** (393–528) | **48** (45–57) |
| Fate + GraphQL transport | **450** (404–927) | **403** (381–781) | **43** (40–86) |
| GraphQL Code Generator + Apollo Client | **658** (606–687) | **660** (622–735) | **76** (70–88) |
| gql.tada + urql + Graphcache | **343** (332–373) | **359** (331–388) | **79** (75–98) |

</div>

### Clean builds

Each batch generates a new app copy and runs strict TypeScript. These wall times include pnpm and process startup. They measure the whole command on a small project.

<div class="benchmark-table" role="region" aria-label="Clean build timings" tabindex="0">

| Stack | Generate (ms) | Typecheck (ms) |
| --- | --- | --- |
| Flamme | **212** (199–235) | **623** (603–729) |
| Relay Compiler + Relay Runtime | **52** (48–57) | **703** (650–784) |
| Houdini | **463** (434–516) | **821** (739–1045) |
| Fate + GraphQL transport | **244** (231–355) | **720** (653–958) |
| GraphQL Code Generator + Apollo Client | **520** (448–837) | **784** (675–1550) |
| gql.tada + urql + Graphcache | **362** (351–473) | **732** (694–1135) |

</div>

### Coding-agent results

**6 of 6 submissions passed** clean generation, strict typechecking and the two-card replay. DSH 0.2.2-alpha.2 ran opencode-go/deepseek-v4.1-flash at max reasoning with one attempt per stack. Token counts separate uncached input, cache reads and output.

<div class="benchmark-table" role="region" aria-label="Agent outcomes and tokens" tabindex="0">

| Stack | Replay | DSH | Seconds | Input | Cache read | Output |
| --- | --- | --- | --- | --- | --- | --- |
| Flamme | Passed | completed | 83.6 | 43,616 | 548,480 | 4,779 |
| Relay Compiler + Relay Runtime | Passed | completed | 74.8 | 23,733 | 182,272 | 5,479 |
| Houdini | Passed | completed | 117.4 | 41,189 | 515,584 | 7,572 |
| Fate + GraphQL transport | Passed | completed | 192.7 | 75,630 | 1,514,368 | 10,866 |
| GraphQL Code Generator + Apollo Client | Passed | completed | 68.7 | 24,708 | 157,696 | 4,772 |
| gql.tada + urql + Graphcache | Passed | completed | 61.3 | 23,395 | 157,696 | 4,045 |

</div>

### Run details

Each batch warmed up on 25 two-card journeys and timed 100. For the larger workload it warmed up on 1 and timed 5. Node v22.23.2 ran on an Intel(R) Core(TM) Ultra 9 185H. The one-minute load average went from 9.13 to 6.9. In separate CPU profiles, graphql-js accounted for 29–45% of samples across the shared server and clients.

The timing run used Flamme at 1f65926, Relay Compiler 21.0.1 and Runtime 21.0.1, Houdini 2.0.13, Fate 2.3.1, Codegen CLI 8.0.0 with client preset 7.0.1 and Apollo Client 4.3.9, and gql.tada 1.11.6 with urql core 6.0.4 and Graphcache 9.0.3.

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

The submissions task replays saved edits offline. The measure task prints the path to a fresh timing file. Run `pnpm exec moon run client-benchmark:evaluate` for a new DeepSeek cohort. The [benchmark README](https://github.com/Hebilicious/flamme/tree/988cd5dd0d0fae5f2b4062ae03272405578d50b8/benchmarks/clients) explains how to regenerate the measurements section from either output.

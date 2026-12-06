---
title: "Client benchmark results"
group: "Start here"
order: 5
slug: "client-benchmarks"
---

# Client benchmark results

**All six stacks reloaded a renamed card from cache without another request.** The other card kept its original title. Flamme and Relay each took about 1.6 ms for the full workflow. Codegen + Apollo took 3.45 ms. DeepSeek V4.1 Flash produced a passing edit for **6 of 6** starters.

## Feature comparison

Flamme, Relay, Houdini and Fate each supply their own data runtime. Fate uses its GraphQL transport and a typed view. The other two rows pair a document-typing tool with an execution and cache implementation. Hono handles routing for all six. This exercises each client’s ability to bind a request parameter and read the resulting cache entry. Framework-specific navigation and prefetch are outside the measured workflow.

<div class="benchmark-table" role="region" aria-label="Features by stack" tabindex="0">

| Stack and version | Typed fragment or view | How selected fields are read | What updates the cached card |
| --- | --- | --- | --- |
| Flamme (3beddbc) | Compiled GraphQL fragment | Flamme runtime reads a fragment reference | Flamme normalized cache |
| Relay Compiler + Relay Runtime 21.0.1 | Compiled GraphQL fragment | Relay store looks up a fragment selector | Relay normalized store |
| Houdini 2.0.13 | Compiled GraphQL fragment | Houdini typed cache reads a fragment artifact | Houdini cache with server-side caching enabled |
| Fate 2.3.1 + built-in GraphQL transport | TypeScript view over generated schema types | Fate reads the view from a normalized entity | Fate client merges the selected mutation result |
| Codegen CLI 8.0.0 / client preset 7.0.1 + Apollo Client 4.3.9 | Generated typed document and fragment | The preset's typed unmask helper returns the selected data | Apollo InMemoryCache |
| gql.tada 1.11.6 + urql core 6.0.4 + Graphcache 9.0.3 | TypeScript infers the document and fragment types | gql.tada's typed unmask helper returns the selected data | urql's Graphcache exchange |

</div>

Removing the title selection made strict TypeScript reject the consuming title read in every stack. Codegen and gql.tada provide type-level fragment masking. Used alone, both lack a transport and a normalized cache. Apollo and urql with Graphcache supply those features in the measured apps. The [capability guide](/parity) covers other features and framework-specific routing.

## Product performance

**Flamme and Relay were too close to rank.** Their medians differed by 0.008 ms, well inside their observed ranges. Codegen + Apollo took longer in every batch than any of the other five stacks. The table summarizes six batch means per stack. A cached GET includes routing, the cache read and decoding the JSON response.

<div class="benchmark-table" role="region" aria-label="Workflow timings" tabindex="0">

| Stack | Median journey (ms) | Range (ms) | Median cached GET (µs) | Range (µs) | Repeat journey (ms) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Flamme | 1.60 | 1.51–2.21 | 88 | 79–114 | 1.35 |
| Relay | 1.61 | 1.45–1.88 | 80 | 72–101 | 1.38 |
| Houdini | 1.93 | 1.79–2.08 | 87 | 82–95 | 1.72 |
| Fate + GraphQL | 1.99 | 1.73–2.35 | 80 | 71–91 | 1.65 |
| Codegen + Apollo | 3.45 | 3.13–4.95 | 133 | 124–208 | 2.77 |
| gql.tada + urql + Graphcache | 1.69 | 1.55–1.98 | 122 | 119–148 | 1.49 |

</div>

The first run covered **3,600 journeys**, 10,800 resolver calls and 14,400 verified card responses. Each batch warmed up on 25 journeys and timed 100 more, using a fresh client per journey. The six stacks rotated through every run position. Node v22.23.2 ran on an Intel(R) Core(TM) Ultra 9 185H. Separate CPU profiles attributed 26–49% of samples to graphql-js, which also executes the shared in-process server. One DSH attempt ran concurrently. The one-minute host load average rose from 4.37 to 6.36. Apollo and Fate used Fetch Request/Response adapters to reach the same resolver that the other four called directly. The timings include that adapter cost and describe this two-record, in-process HTTP workload.

The repeat column shows the median of another six rotated batches per stack after the DeepSeek run ended. All 3,600 repeat journeys passed. Every median fell, and the Flamme and Relay ranges still overlapped. Codegen + Apollo again took the most time. Absolute times varied with the run conditions.

## Coding-agent results

DeepSeek Harness 0.2.2-alpha.2 ran **DeepSeek V4.1 Flash at max reasoning** on one starter at a time. Each attempt had the same edit request and a five-minute limit. The starter supplied the installed client and a working transport. The task was to select the title, load the ID from the route, and select updated fields on the mutation response. Each submitted app was scored with clean generation, a strict typecheck and an independent route replay.

<div class="benchmark-table" role="region" aria-label="DeepSeek submissions" tabindex="0">

| Stack | Submitted app | Harness outcome | Seconds | Uncached input | Cache-read tokens | Output tokens |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| Flamme | Passed | completed | 83.6 | 43,616 | 548,480 | 4,779 |
| Relay | Passed | completed | 74.8 | 23,733 | 182,272 | 5,479 |
| Houdini | Passed | completed | 117.4 | 41,189 | 515,584 | 7,572 |
| Fate + GraphQL | Passed | completed | 192.7 | 75,630 | 1,514,368 | 10,866 |
| Codegen + Apollo | Passed | completed | 68.7 | 24,708 | 157,696 | 4,772 |
| gql.tada + urql + Graphcache | Passed | completed | 61.3 | 23,395 | 157,696 | 4,045 |

</div>

The token columns count provider-reported usage for agent steps and any DSH helper sessions. Cache reads are counted separately from uncached input. Elapsed time includes its commands and model waits. All six completed. In this single attempt per stack, gql.tada + urql + Graphcache took the least time (61.3 s) and Fate took the most (192.7 s). Four setup trials were excluded: two had launcher or working-directory errors, one hit provider rate limits under parallel load, and one could edit files but could not run shell checks. The product table times the independently verified reference apps.

## Reproduce the comparison

```sh
pnpm install --frozen-lockfile
pnpm exec moon run client-benchmark:test client-benchmark:submissions
pnpm exec moon run client-benchmark:measure
```

The submissions task replays the recorded edits without calling a model. To run fresh DeepSeek attempts, use `pnpm exec moon run client-benchmark:evaluate` with an authenticated DeepSeek Harness.

[Setup and methodology](https://github.com/Hebilicious/flamme/blob/9a64935e92debb5e23bc9324fc1bd439999ee72b/benchmarks/clients/README.md) · [Raw timing samples](https://github.com/Hebilicious/flamme/blob/68c7b1b013e46053a67a00ffd553f207f657a2d5/benchmarks/clients/results/performance.json) · [Repeat timing samples](https://github.com/Hebilicious/flamme/blob/9a64935e92debb5e23bc9324fc1bd439999ee72b/benchmarks/clients/results/performance-repeat.json) · [Agent submissions and usage](https://github.com/Hebilicious/flamme/blob/68c7b1b013e46053a67a00ffd553f207f657a2d5/benchmarks/clients/results/agents.json)

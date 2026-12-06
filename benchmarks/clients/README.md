# GraphQL card-route benchmark

All six apps loaded two cards through parameterized routes, renamed one, and read both from the normalized cache with no further transport calls. Removing the title from the fragment broke all six strict TypeScript builds at the field read. The six stacks took 1.56–2.05 ms per five-route journey at their medians. The run ranges and shared server cost leave the overall product ranking inconclusive.

## Product runs

Each cell reports the median of six batch means, followed by the minimum and maximum. One batch runs 25 warm-up journeys and then times 100 fresh app instances sequentially. Each round rotates which stack runs first. Every batch runs in a new production-mode Node process. Module loading, code generation, typechecking and model time are outside the timer.

| App | Five-route journey, ms | Cached GET, µs |
| --- | ---: | ---: |
| Flamme | 1.560 (1.477–2.079) | 86 (81–111) |
| Relay | 1.853 (1.479–2.291) | 99 (74–125) |
| Houdini | 2.055 (1.815–2.452) | 100 (87–113) |
| urql + Graphcache | 1.637 (1.485–1.766) | 129 (115–134) |
| Codegen + Graphcache | 1.779 (1.509–2.178) | 139 (120–170) |
| gql.tada + Graphcache | 1.580 (1.526–2.022) | 120 (115–144) |

The journey includes app and cache creation, five in-process Hono requests, graphql-js parsing, validation and execution, response decoding and assertions. The cached GET measures the route handler through consumption of its JSON body. It includes routing and serialization. Across 3,600 timed journeys the oracle observed 10,800 resolver calls, verified 14,400 card responses and saw zero failures. It also counts transport requests, so even a cached route sending an extra introspection operation fails.

The host had 22 logical CPUs (Intel Core Ultra 9 185H), with one-minute load averages of 6.22 before timing and 6.09 after. Separate V8 profiles placed 35–44% of leaf samples in the shared graphql-js package. Each journey runs at concurrency one against two small records. These measurements describe the submitted server-route implementations. Browser rendering, native framework navigation, wire latency, application-scale caches, and compiler performance need different workloads. [All batch means, counts, run order and environment](results/timings.json) · [Profile sample counts](results/profiles.json)

## Feature availability

The [parity guide](../../apps/docs/content/parity.md) names these five competitors for a team considering Flamme. They include full GraphQL clients and document-typing tools. Hono 4.13.23 supplies the same request/route-parameter boundary in every app. Each submission binds the ID and implements its own query, mutation and cache read there.

| Product tested | Fragment edit and read | Normalized cache update | Executed implementation |
| --- | --- | --- | --- |
| Flamme at `3beddbc` | Supported. Generated fragment data and runtime fragment read. | Supported by the Flamme client. | [App](solutions/flamme/app.ts) |
| Relay compiler/runtime 21.0.1 | Supported. Generated reader selector and store lookup. | Supported by the Relay environment and store. | [App](solutions/relay/app.ts) |
| Houdini 2.0.13 | Supported. Generated artifact and typed cache fragment read. | Supported by Houdini with its server-side cache enabled. | [App](solutions/houdini/app.ts) |
| urql core 6.0.4 | Partial. The submission added the client preset for generated fragment types and reading. | Partial. Graphcache 9.0.3 provides normalization. The submission also installs a mutation updater. | [App](solutions/urql/app.ts) · [Graphcache package](https://unpkg.com/@urql/exchange-graphcache@9.0.3/package.json) |
| Codegen client preset 7.0.1, CLI 8.0.0 | Partial. The preset generates typed documents. Its fragment reader returns its input at runtime. | Unsupported by the preset alone. The app uses urql and Graphcache. | [App](solutions/codegen/app.ts) · [Generated reader template](https://unpkg.com/@graphql-codegen/client-preset@7.0.1/esm/fragment-masking-plugin.js) |
| gql.tada 1.11.6 | Partial. The checker infers the fragment type. The runtime reader returns its input. | Unsupported by gql.tada alone. The app uses urql and Graphcache. | [App](solutions/tada/app.ts) · [Runtime exports](https://unpkg.com/gql.tada@1.11.6/dist/gql-tada.mjs) |

Route support differs outside the common HTTP fixture. Flamme's Vue adapter exports `queryLoader` and `createRouteLoaders`. Houdini's SvelteKit plugin supplies route integration for that framework. Relay, urql, the client preset and gql.tada leave route ownership to the application or its router. These are source-based feature observations. The executable comparison above exercises the shared HTTP route. [Flamme adapter](../../packages/router/src/index.ts) · [Router comparison and evidence versions](../../apps/docs/content/parity.md#ssr-integration-and-ecosystem)

All six **composed apps** support the HTTP route outcome. The urql and Codegen submissions independently selected the same document generator and runtime. Their timings describe two implementations of that combination. [Generated outputs rebuilt, strict typechecks and observed routes](results/verification.json) · [Missing-title diagnostics](results/fragment-control.json)

## Agent runs

One fresh Codex CLI 0.174.0 process per product ran `gpt-6.2-sol` at medium reasoning effort. Each had one attempt and a 900-second wall budget. The six processes started together. Elapsed time includes tool calls, compilation and competition for provider and machine resources. The CLI reports cached input as part of total input. Each app had one trial, so these figures describe the six observed attempts and do not estimate success probabilities or typical costs.

| Assigned product | Completed | Seconds | Input tokens | Of which cached | Output tokens |
| --- | --- | ---: | ---: | ---: | ---: |
| Flamme | Yes | 130.9 | 1,122,228 | 1,052,160 | 3,774 |
| Relay | Yes | 95.8 | 448,162 | 393,344 | 3,305 |
| Houdini | Yes | 290.6 | 3,618,285 | 3,522,560 | 6,810 |
| urql | Yes | 149.7 | 1,032,437 | 966,016 | 4,980 |
| Codegen | Yes | 120.4 | 700,779 | 647,552 | 3,893 |
| gql.tada | Yes | 118.3 | 569,870 | 522,112 | 3,770 |

Each agent received the same ID-only fragment, working ID-only route, schema, strict TypeScript settings and task. Only the product instruction, documentation and path to the smoke command varied. The fresh working directories shared installed packages. The agents could inspect the smoke check and local sources. Flamme had four local guide pages, while competitors had their installed package README and a documentation URL. Documentation access, prompt caching and concurrent execution can all affect agent time and tokens.

A Claude Code 2.1.337 pilot using `claude-opus-5-5` at medium effort returned “Credit balance is too low” for every product before consuming any tokens. Those six launches are recorded as provider failures and excluded from the completion table. [Common prompt](task.md) · [Product instructions and documentation URLs](products.json) · [Raw agent usage and pilot failures](results/agents.json)

## Reproduce

Start from a checkout containing this benchmark. The measured Flamme source was `3beddbcce34267f4bf6abb73d9c3680c330f902b`. Use the repository's pinned toolchain, Python 3, and Node's bundled npm. The comparison uses graphql-js 16.15.0 to hold every server on the same GraphQL 16 baseline and TypeScript 5.9.3 to match the repository. The npm lock pins the external stacks independently of the pnpm workspace.

From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm build:native
pnpm exec moon run runtime:build router:build vue:build cli:build
(cd benchmarks/clients && npm ci --no-audit --no-fund)
python benchmarks/clients/replay.py .tmp/card-replay
python benchmarks/clients/fragment-control.py .tmp/card-fragment-control
```

The replay rebuilds the submitted source in fresh directories. It records generation, typecheck and route outcomes in `verification.json`, measures passing apps, writes `timings.json`, and exits unsuccessfully if any app failed verification. The fragment control regenerates each app with just the title selection removed. It requires a missing-title TypeScript diagnostic. For a separate CPU profile of one verified app:

```sh
(cd benchmarks/clients && NODE_ENV=production node --import tsx measure.mjs \
  ../../.tmp/card-replay/flamme ../../.tmp/card-replay/flamme.cpuprofile)
```

To collect a new set of agent submissions, use a configured Codex CLI with access to the named model. Use fresh output directories for each invocation. The second command judges the newly submitted programs.

```sh
python benchmarks/clients/agents.py .tmp/card-attempts
python benchmarks/clients/replay.py --apps .tmp/card-attempts .tmp/card-rescore
```

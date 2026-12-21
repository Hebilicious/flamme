# GraphQL client benchmarks

The [results page](../../apps/docs/content/client-benchmarks.md) combines a hand-written feature comparison with measurements generated from [timings](results/performance.json) and [agent submissions](results/agents.json).

Each timing file records the Flamme revision and package versions for its own run. Each agent attempt records its stack version. For the archived lifecycle and agent runs, the versions were reconstructed from the unchanged lockfile at the lifecycle revision and the agent starter from `107a7d1`. The feature tables identify the stacks from the HTTP run.

## What each clock includes

[Direct operations](direct.ts) run through the same public client adapters as the lifecycle checks. One untimed journey records each stack’s requests and responses against the schema. Five fresh clients replay independent copies. The harness checks documents and variables against the recording and verifies IDs, titles and transport counts. Timings exclude client creation, cloning, assertions, routing and GraphQL server execution. They include each adapter’s transport work, including Fetch wrappers where required.

In each sample, `direct` stores batch totals in milliseconds. Divide by 160 loads, 40 renames or 160 final cache reads and multiply by 1,000 for microseconds per operation. The 360 verified reads include 160 initial checks and 40 immediate checks outside the timers. HTTP measurements separately include Hono and the GraphQL server.

Each fresh build runs generation and two separate strict TypeScript programs. The app runs first (`typecheckMs`) and includes Hono routes. The client program (`clientTypecheckMs`) checks the lifecycle adapter and its dependencies. Preflight audits the compiler file list for Hono and the app entry point. Both use `pnpm exec tsc --strict --noEmit -p` with their respective project files. Startup, filesystem caches and adapter complexity affect the results. Subtracting these times would conflate distinct workloads.

## Replay and measure

From the repository root, use the toolchains in `.prototools`. pnpm resolves external dependencies from the workspace catalog and lockfile. The Flamme packages come from this checkout.

```sh
pnpm install --frozen-lockfile
pnpm exec moon run client-benchmark:test client-benchmark:submissions
pnpm exec moon run client-benchmark:measure
pnpm exec moon run client-benchmark:lifecycle
```

The test generates each client, checks both TypeScript programs, runs direct operations and sends five HTTP requests through the app. Removing the title from a fresh fragment or Fate view must break the consuming read. The submissions task replays the saved edits offline. It applies each submission to a clean copy, checks protected inputs and runs the app in the same process as the route assertions.

The published product timings used Linux CPU affinity. On the measurement host, prefix both timing commands with `taskset -c 1,3,6,8,10`. Choose available CPUs on other hosts.

The measure task prints the absolute path of its new timing file. Each stack runs once in every position. Each batch gets a clean build and a fresh Node process. All five workloads use a fresh client per journey. The second workload updates the first, ninth, seventeenth and last of 32 cards twice. The server records the requested IDs and titles, and the client must return every expected card from cache with no further transport calls. A failed assertion stops the run. The warm server workloads keep a map of validated documents keyed by exact source for one batch. They run the same edits on 32 cards, then exercise 1,000 cards with edits at positions 1, 250, 500 and 1,000 twice each. The sustained workload repeats the final 1,000-card sweep twelve times. Flamme reads the masked fragment by normalized key on cached GETs, just as Fate looks up the card view by reference. A document first seen during measurement fails the run. CPU profiles cover the first two workloads separately.

Flamme uses `createClient` for HTTP and `createSSRClient` for the adapter, both from `@flamme-graphql/runtime/core`. The bundle includes the adapter, generated artifacts, normalized cache, masking, fragment subscriptions, optimistic updates and both snapshot encodings. It excludes the store and plugin pipeline.

Flamme uses `flamme generate --config flamme.config.json` with `inlineLeafFragments`. Each clean app has no generated directory, so the native compiler writes a fresh tree. The strict TypeScript run checks the app, contract and imported generated modules. The configuration is data and the compiler reads it during generation.

## Server rendering, subscriptions and optimistic updates

The lifecycle task generates fresh apps and typechecks the [adapters](adapters) against their generated documents. It warms up once per client and rotates all six through each position seven times in one Node process. Each pass uses a new pair of server and client caches. The HTML carries each library’s serialized state, including urql’s SSR exchange results. Flamme uses the public compact JSON transport for uniform scalar rows. The restore clock covers JSON decoding, initialization and 128 cache-backed loads. Flamme uses the same cache-or-network query path before and after restore. Snapshot size and restore time depend on each library’s chosen format.

The mutation clock includes GraphQL execution. Each pass edits a different card with 32 listeners among 159 subscriptions. The oracle checks exactly which listeners ran and counts duplicate callbacks. It holds each optimistic request at the transport, reads the pending title, then releases the request. A successful edit must adopt the server’s revised title. A rejected edit must restore that confirmed value. The oracle rereads every neighbour after each edit. After the rotations, 42 paired Flamme trials alternate which encoding runs first. Both use the same reads and full lifecycle assertions. The test task exercises both paths without saving timings.

## Evaluate the coding agents

Run each command from the repository root. Each prints a directory containing its own `agents.json`.

```sh
pnpm exec moon run client-benchmark:evaluate
pnpm exec moon run client-benchmark:evaluate -- --muse
pnpm exec moon run client-benchmark:evaluate -- --guide
pnpm exec moon run client-benchmark:evaluate -- --muse --guide
```

Use Linux with nested `bwrap` namespaces, `zstd`, DeepSeek Harness configured for OpenCode Go and an authenticated Muse Code installation. If the Muse launcher needs resources outside the sandbox, point `MUSE_BIN` to the executable. This run used `export MUSE_BIN="$(mise which muse)"`.

The [DSH profile](model.yml) selects DeepSeek V4.1 Flash at max effort. Muse runs Spark 1.3 at high effort. Each cohort runs one serial five-minute attempt per stack. The [task](task.md) includes the stack name, relevant filenames and a documentation URL. Each starter has an ID-only selection, a fixed lookup ID and a mutation that omits the updated fields.

The two cohorts ran concurrently. The separate Flamme follow-ups add a pointer to the [runtime guide](../../packages/runtime/README.md). The full cohorts and both guide runs used the same starter from `107a7d1`. The guide runs started later with a revised README, while provider caches and system load could differ. The effect of the guide alone cannot be isolated. Replay verifies the saved edits offline. DSH totals include related sessions. Muse reports its own run totals. Token accounting differs across providers.

## Regenerate the page

The report task uses checked-in results unless you pass an absolute filename for a replacement. Each agent flag takes the corresponding run's `agents.json`. Only the section between “Measurements” and “How the comparison works” is generated.

```sh
pnpm exec moon run client-benchmark:report -- --performance "$TIMING_FILE" --lifecycle "$LIFECYCLE_FILE" --agents "$DSH_FILE" --muse "$MUSE_FILE" --guide-dsh "$DSH_GUIDE_FILE" --guide-muse "$MUSE_GUIDE_FILE"
pnpm exec moon run client-benchmark:check-report
```

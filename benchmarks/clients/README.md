# Client comparison

Read the [results page](../../apps/docs/content/client-benchmarks.md) for the feature matrix, measured route timings, and DeepSeek edit results.

## Reproduce

Use the repository's pinned Node, pnpm, Moon and Rust toolchains. The benchmark is a pnpm workspace project. External packages resolve from the workspace catalog and lockfile. Flamme packages resolve from the checkout.

```sh
pnpm install --frozen-lockfile
pnpm exec moon run client-benchmark:test
pnpm exec moon run client-benchmark:submissions
pnpm exec moon run client-benchmark:measure
pnpm exec moon run client-benchmark:evaluate
```

The test builds each reference app from source, generates types, runs strict TypeScript, then makes five HTTP requests across three routes against the same in-process GraphQL service. It also removes the fragment's title selection in a fresh copy and requires the consuming code to fail typechecking. Fate's equivalent selection is a typed view.

Measurement rebuilds the verified apps, rotates their order for six rounds and prints the path of a fresh timing file under the worktree’s ignored scratch directory. The [published timing data](results/performance.json) contains the run on the results page. Publish a different run by updating the data and page together. Each process warms up with 25 journeys, then times 100. Each journey creates a new client, loads two records, renames one, reads both records from cache and checks the results. The cached-read clock includes routing, cache lookup and JSON decoding. The journey clock also includes the server, assertions and app construction. Neither clock includes code generation or model calls.

The submissions task replays the [saved DeepSeek edits](results/agents.json) offline. To collect a fresh cohort, evaluation needs Linux, `bwrap` with nested namespaces, `zstd`, and a configured `dsh` headless profile with OpenCode Go access. The recorded cohort used DeepSeek Harness 0.2.2-alpha.2 at revision `5732755d0a`. The [profile overlay](model.yml) selects DeepSeek V4.1 Flash at max effort. The six serial attempts get one five-minute budget each. Every starter has a working, product-specific client with three edits left to make: select the title, replace a fixed lookup ID with the route parameter, and select updated fields on the mutation response. Each agent receives the [same task](task.md), its stack name and documentation URL, and can read installed package sources. The launcher hides the reference sources and the other submissions, verifies the session directory, and collects token counts from DSH session records. The oracle rebuilds the submitted application files in a clean copy and checks the fixed inputs. It runs the submitted app and its assertions in the same process. The published edits were also compared with the reference source: three matched exactly, and three selected the same two mutation fields directly. The task prints the raw run directory and writes `agents.json` there. Copy that file into the results directory to replay a new cohort. It contains the submitted source, edits, timings, usage and verification evidence for each stack.

A provider rate limit, missing telemetry or expired budget is recorded separately from whether an app passes the oracle. Each agent result describes one attempt. Product timings use the verified reference apps so the agent's success or failure cannot change the workload.

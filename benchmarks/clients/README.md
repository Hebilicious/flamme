# GraphQL client benchmarks

The [results page](../../apps/docs/content/client-benchmarks.md) combines a hand-written feature comparison with measurements generated from [timings](results/performance.json) and [agent submissions](results/agents.json).

## Replay and measure

From the repository root, use the toolchains in `.prototools`. pnpm resolves external dependencies from the workspace catalog and lockfile. The Flamme packages come from this checkout.

```sh
pnpm install --frozen-lockfile
pnpm exec moon run client-benchmark:test client-benchmark:submissions
pnpm exec moon run client-benchmark:measure
```

The test generates each client, runs strict TypeScript and sends five HTTP requests through the app. Removing the title from a fresh fragment or Fate view must break the consuming read. The submissions task replays the saved edits offline. It applies each submission to a clean copy, checks protected inputs and runs the app in the same process as the route assertions.

The measure task prints the absolute path of its new timing file. Each stack runs once in every position. Each batch gets a clean build and a fresh Node process. All four workloads use a fresh client per journey. The second workload updates the first, ninth, seventeenth and last of 32 cards twice. The server records the requested IDs and titles, and the client must return every expected card from cache with no further transport calls. A failed assertion stops the run. The warm server workloads keep a map of validated documents keyed by exact source for one batch. They run the same edits on 32 cards, then exercise 1,000 cards with edits at positions 1, 250, 500 and 1,000 twice each. A document first seen during measurement fails the run. CPU profiles cover the first two workloads separately.

## Evaluate an agent

```sh
pnpm exec moon run client-benchmark:evaluate
```

Use Linux with nested `bwrap` namespaces, `zstd` and DeepSeek Harness configured for OpenCode Go. The [profile](model.yml) selects DeepSeek V4.1 Flash at max effort. Each stack gets one serial five-minute attempt with the [same prompt](task.md), stack name and documentation URL. The starter has an ID-only selection, a fixed lookup ID and a mutation that omits the updated fields.

The task prints the directory containing the new `agents.json`. Each record separates harness outcome, elapsed time, provider usage and replay outcome. Totals include helper sessions. Unavailable telemetry stays unavailable. The original cohort used DSH 0.2.2-alpha.2 at revision `5732755d0a`. Four setup trials were excluded because of launcher, rate-limit or shell-access failures.

## Regenerate the page

With no arguments, the report task reads the checked-in results. Pass either or both absolute filenames to import fresh runs and regenerate the page in one command.

```sh
pnpm exec moon run client-benchmark:report -- --performance "$TIMING_FILE" --agents "$AGENT_FILE"
pnpm exec moon run client-benchmark:check-report
```

Set `TIMING_FILE` to the file printed by measure and `AGENT_FILE` to the cohort's `agents.json`. Omit an option to retain that side of the comparison. Only the section between “Measurements” and “How the comparison works” is generated. The test task checks for drift without running a benchmark or calling a model.

---
name: blind-docs-eval
description: Run repeatable, strictly blind multi-model evaluations of Flamme's live docs and `llms.txt` to track adoption readiness and progress after issues land. Use when asked to re-run the blind docs evals, evaluate `llms.txt` or docs quality from an external perspective, or measure progress across launch blockers.
metadata:
  internal: true
---

# Blind docs eval

Measures how Flamme reads to an external engineer starting only from the live site's `llms.txt`, and diffs every run against the previous baseline in [`docs/evals/blind-docs-eval.md`](../../../docs/evals/blind-docs-eval.md).

## 1. Pin the target and load the previous baseline

1. Choose the live HTTPS target:
   - Production `main`: `https://flamme.hebilicious.workers.dev`
   - Unmerged branch: the Cloudflare Workers preview URL for the latest pushed commit (for example `https://<hash>-flamme.hebilicious.workers.dev`).
2. Confirm the deployed commit SHA and verify `<BASE_URL>/llms.txt` returns non-empty Markdown (not an HTML SPA fallback) before dispatching evaluators (`curl -fsSL <BASE_URL>/llms.txt | head -n 5` starts with `# Flamme`, not `<!DOCTYPE html>`).
3. Read the latest run in [`docs/evals/blind-docs-eval.md`](../../../docs/evals/blind-docs-eval.md) to know the prior scores, verdicts, and open blockers. Keep that baseline strictly in the parent context — never pass it to evaluators.

**Done when:** `<BASE_URL>/llms.txt` returns `200`, the target commit SHA is recorded, and the previous run's blockers are loaded.

## 2. Dispatch the blind panel in parallel

Launch 3 independent evaluators in parallel via `delegate_task` (`role: "research"`, async, fresh threads with no parent history), filling `<BASE_URL>` into [`prompt.md`](prompt.md):

| Slot | Harness (`driverKind`) | Model             | Effort option             |
| ---- | ---------------------- | ----------------- | ------------------------- |
| 1    | `codex`                | `gpt-6.3-astra`   | `reasoningEffort: "high"` |
| 2    | `claudeAgent`          | `claude-opus-5-6` | `effort: "high"`          |
| 3    | `antigravity`          | `gemini-4-neon`   | `thought_level: "high"`   |

- **Fallback:** If a primary provider fails on quota or API availability, substitute `muse` / `muse-ember-1.1` (`reasoningEffort: "high"`) first and `dsh` / `["opencode-go","deepseek-v4.1-flash"]` (`reasoning_effort: "high"`) if a second primary fails, noting every substitution in the run log. Cancel any evaluator that produces no progress for 15 minutes.
- **Staging host note:** When `<BASE_URL>` is a preview host rather than `https://flamme.hebilicious.workers.dev`, include the host-rewrite line from [`prompt.md`](prompt.md) so evaluators fetch linked pages from `<BASE_URL>`.
- **Blindness boundary:** Send evaluators only the rendered [`prompt.md`](prompt.md). Never include local paths, git history, Quadratique issue IDs, recently merged fixes, or prior scores.

**Done when:** All 3 evaluators finish (or every failure/substitution is recorded and at least 3 distinct model families completed, unless the user accepts fewer).

## 3. Verify every reported defect

Before trusting any finding, verify each concrete claim yourself against `<BASE_URL>` (and local source when triaging root causes):

- Confirm broken snippets, HTTP status codes (e.g. soft-200 vs 404), truncated types, doc contradictions, diagnostic collisions, and missing pages directly.
- Tag each finding as **confirmed**, **partially confirmed**, or **evaluator error** (with the line or HTTP response that disproves it).

**Done when:** Every P0 and P1 claim raised by at least one evaluator has been checked and classified.

## 4. Diff against the previous run

Compare this run against the latest entry in [`docs/evals/blind-docs-eval.md`](../../../docs/evals/blind-docs-eval.md):

1. **Scorecard delta:** Per-dimension 1–5 scores (each evaluator + median) and adoption verdict (`Wait` / `Pilot` / `Adopt`), showing `prev -> curr`.
2. **Resolved blockers:** Items from the previous run's open list that evaluators no longer report and that you verified as fixed on `<BASE_URL>`.
3. **Remaining blockers:** Confirmed P0/P1 items still present, mapped to open Quadratique issues via `quadratique issue list`.
4. **New findings / regressions:** Newly surfaced confirmed defects not in the previous run.

**Done when:** Every prior blocker is marked resolved or remaining, and every new confirmed finding is accounted for.

## 5. Record the run and report

1. Record every completed run in [`docs/evals/blind-docs-eval.md`](../../../docs/evals/blind-docs-eval.md) on a task branch (or the active docs PR, never directly on `main`). On a standalone eval-log PR with no dedicated Quadratique issue, omit `Refs:` trailers from commits and the PR body so squash-merge does not auto-close an open epic such as `FLM-42`:
   - Add a new top row to `## Score history` with the run number, date, commit SHA, target, panel, median score per dimension, and verdicts.
   - Add a new dated run section (newest first) recording each evaluator's per-dimension scores, median, verdict, resolved blockers, remaining blockers (with Quadratique IDs), and new findings.
2. Present a concise summary to the user:
   - Target URL, commit SHA, and completed panel (noting any failed/substituted models).
   - Score and verdict delta table.
   - Resolved since last run, remaining blockers (with clickable Quadratique links), and new findings.
   - Offer to open Quadratique issues for any unfiled confirmed blockers (only create them if asked).

# Blind docs evaluation log

Tracks repeatable, strictly blind multi-model evaluations of Flamme's live documentation and `llms.txt` (see [`.agents/skills/blind-docs-eval/SKILL.md`](../../.agents/skills/blind-docs-eval/SKILL.md)). Newest run first.

## Rubric

Each evaluator scores 5 dimensions from **1** (broken) to **5** (best-in-class) and picks one adoption verdict (`Wait`, `Pilot`, or `Adopt`):

1. **Ergonomics** — `llms.txt` & agent/dev docs usability
2. **Architecture & DX** — compiler, cache, Vue/Nuxt developer experience
3. **Accuracy & API** — `/api-reference`, code examples, cross-page consistency
4. **Credibility** — `/parity` & `/client-benchmarks` rigor and fairness
5. **0.1.0 Readiness** — overall production readiness for Vue/Nuxt teams

## Score history

| Run          | Date       | Commit    | Target         | Panel                       | Ergonomics | Arch & DX | Accuracy & API | Credibility | 0.1.0 Ready | Verdicts            |
| ------------ | ---------- | --------- | -------------- | --------------------------- | ---------- | --------- | -------------- | ----------- | ----------- | ------------------- |
| 1 (baseline) | 2026-12-20 | `e71c63a` | PR #78 preview | Opus 5.5, Astra 6.3, Neon 4 | —          | —         | —              | —           | —           | Wait / Pilot / Wait |

_(Run 1 predates the 1–5 numeric rubric; Run 2 establishes the numeric baseline, and numeric deltas start on Run 3.)_

---

## Run 1 — 2026-12-20 (Baseline)

- **Commit:** `e71c63a` (`feat/docs-solar-observatory`, PR #78)
- **Target:** `https://64c168f1-flamme.hebilicious.workers.dev/llms.txt`
- **Completed panel (3/3):**
  - Claude Opus 5.5 (`claudeAgent`, `effort: high`) — Verdict: **Wait** (offline-heavy Vite / senior early adopters only)
  - GPT 6.3 Astra (`codex`, `reasoningEffort: high`) — Verdict: **Pilot** (controlled greenfield pilot; not mission-critical prod)
  - Gemini 4 Neon (`antigravity`, `thought_level: high`) — Verdict: **Wait** (early adopters only)
- **Panel notes:** Grok 4.7 hit weekly quota limit; Muse Spark 1.3 returned `410 ModelDeprecated` (replaced by `muse-ember-1.1`); DeepSeek V4.1 Flash stalled for 15 minutes and was cancelled.

### Verified strengths (3/3 consensus)

- Local-first / offline mutation semantics (`/local-first`, `/offline`): confirmed snapshots vs durable FIFO queue, `idempotencyKey` + `replayOnly`, user-scoped `queuedFor` (HTTP 409), `401` pause vs `403` park, Web Locks multi-tab coordination, `@flamme-graphql/local/server`.
- Route-chain query composition preserving fragment masking (`/routing`).
- Fragment Arguments RFC + `@as` lowered to standard GraphQL (`/fragments`).
- Pagination-aware optimistic inserts & hydration hardening (`/cache`).
- Executable live proofs (`/proofs`) & disciplined benchmark reporting (`/client-benchmarks`).

### Verified open blockers (baseline checklist)

**P0 (blocking `0.1.0` / `FLM-52`):**

- [ ] `/api-reference` dumps 813 exports onto one 442 KB page, truncates 231 core public types with `…`, leaks private fields and constructor bodies, has `ClientConfig` name collision, and exports too wide an API to freeze at `0.1.0` — `FLM-62`
- [ ] Contradictory docs, broken code examples, stale `0.0.0`/error entries, and broken heading anchors across `apps/docs` — `FLM-63`
- [ ] Colliding `FLM` diagnostic codes (`FLM3001`, `FLM2002`, `FLM4008`, `FLM1007`, `FLM1011`) — `FLM-64`
- [ ] `llms.txt` & agent docs friction: soft-200 SPA fallback on missing paths (`/llms-full.txt`, `*.md`, `/robots.txt`), no Markdown endpoints or `llms-full.txt`, truncated colon-ending blurbs — `FLM-65`
- [ ] `/parity` & `/client-benchmarks` credibility gaps (missing Apollo/Villus/TanStack Query, unfair Relay cells, mixed Flamme commits, mismatched versions, caveats buried below numbers) — `FLM-66`
- [ ] Pre-`0.1.0` DX papercuts: untyped `@includeListID` `__id`, `persistedQueries` not directly on `createFlamme()`, missing Auth guide, unqualified "exactly-once" phrasing — `FLM-67`
- [ ] Real `0.1.0` npm packages not published yet (only `0.0.0` placeholders) — `FLM-52`

**P1 (post-`0.1.0`):**

- [ ] Document and expose cache GC/eviction (`GarbageCollector`) and harden cache/mutation edge cases — `FLM-68`
- [ ] Add `@refetchable` / `useRefetchableFragment` and non-`Node` paginated fragment resolution (`resolveQuery`) — `FLM-69`
- [ ] Build GraphQL Language Server (`flamme-lsp`) — `FLM-70`
- [ ] Build Vue DevTools plugin for normalized cache, layers, and subscriptions — `FLM-71`
- [ ] Add runtime custom scalar marshalling (`marshal` / `unmarshal`) — `FLM-72`
- [ ] Add polling, refetch-on-focus/reconnect, HTTP GET APQ, and multipart file uploads — `FLM-73`
- [ ] Add `linux-arm64-musl` native prebuilt package — `FLM-74`
- [ ] Add `wasm32-wasip1` compiler fallback for WebContainers / StackBlitz / unsupported platforms — `FLM-75`

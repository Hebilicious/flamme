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

| Run          | Date       | Commit    | Target         | Panel                       | Ergonomics | Arch & DX | Accuracy & API | Credibility | 0.1.0 Ready | Verdicts              |
| ------------ | ---------- | --------- | -------------- | --------------------------- | ---------- | --------- | -------------- | ----------- | ----------- | --------------------- |
| 2            | 2026-12-20 | `7deffe1` | Production     | Opus 5.5, Astra 6.3, Neon 4 | 4          | 4         | 2              | 3           | 2           | Pilot / Pilot / Pilot |
| 1 (baseline) | 2026-12-20 | `e71c63a` | PR #78 preview | Opus 5.5, Astra 6.3, Neon 4 | —          | —         | —              | —           | —           | Wait / Pilot / Wait   |

_(Run 1 predates the 1–5 numeric rubric; Run 2 establishes the numeric baseline, and numeric deltas start on Run 3.)_

---

## Run 2 — 2026-12-20 (Post-Waves 1–4)

- **Commit:** `7deffe1` (`main`, post-Waves 1–4)
- **Target:** `https://flamme.hebilicious.workers.dev/llms.txt`
- **Completed panel (3/3):**
  - Claude Opus 5.5 (`claudeAgent`, `effort: high`) — Ergonomics **4**, Arch & DX **4**, Accuracy & API **3**, Credibility **3**, 0.1.0 Ready **2** — Verdict: **Pilot**
  - GPT 6.3 Astra (`codex`, `reasoningEffort: high`) — Ergonomics **4**, Arch & DX **4**, Accuracy & API **2**, Credibility **3**, 0.1.0 Ready **2** — Verdict: **Pilot**
  - Gemini 4 Neon (`antigravity`, `thought_level: high`) — Ergonomics **3**, Arch & DX **4**, Accuracy & API **2**, Credibility **3**, 0.1.0 Ready **3** — Verdict: **Pilot**
- **Median scores:** Ergonomics **4**, Arch & DX **4**, Accuracy & API **2**, Credibility **3**, 0.1.0 Ready **2** — **Verdict delta:** `Wait / Pilot / Wait` -> `Pilot / Pilot / Pilot` (3/3 unanimous `Pilot`).

### Resolved since Run 1 (verified on live production)

**All 6 non-launch P0 blockers from Run 1:**

- [x] `/api-reference` split into 37 KB hub + 9 per-package pages (`/api-reference/<pkg>` & `.md`), zero `…` ellipses, zero `#private` fields, zero constructor bodies, `ClientConfig` disambiguated (`FLM-62`).
- [x] SSR `createSSRApp`, Nuxt HTTP error statuses, stale `0.0.0`/workspace notes, automated `#fragment` anchor check (110/110 resolved), per-page meta/canonical tags, and compiler-synced `/errors` catalog (`FLM-63`, `FLM-6`, `FLM-78`).
- [x] Zero colliding `FLM` diagnostic codes across all 128 indexed codes (`FLM-64`).
- [x] Real HTTP `404` on unknown routes, `/llms-full.txt`, per-page `/<slug>.md`, `Accept: text/markdown` with `Vary: Accept`, `/robots.txt`, `/sitemap.xml`, and clean `/llms.txt` summaries (`FLM-65`).
- [x] `/parity` includes Vue Apollo, Villus, and TanStack Vue Query + fair Relay ratings; `/client-benchmarks` unified onto commit `c020e317` with methodology caveats placed beside headline charts (`FLM-66`).
- [x] Typed `@includeListID` `__id`, `persistedQueries` on `createFlamme()`, dedicated `/auth` guide, and qualified local-first delivery semantics (`FLM-67`).

**All 8 P1 post-`0.1.0` items from Run 1:**

- [x] Cache GC & eviction (`FLM-68`), `@refetchable` / `useRefetchableFragment` / `resolveQuery` (`FLM-69`), `flamme-lsp` (`FLM-70`), Vue & Nuxt DevTools plugin (`FLM-71`), runtime custom scalar marshalling (`FLM-72`), polling/focus/reconnect refetch/HTTP GET APQ/multipart uploads (`FLM-73`), `linux-arm64-musl` native target (`FLM-74`), and `wasm32-wasip1` fallback (`FLM-75`).

### Remaining Run 1 blockers

- [ ] Real `0.1.0` npm packages not published yet (only `0.0.0` placeholders) — `FLM-52` (intentionally held for maintainer launch gate).

### Newly surfaced findings (verified against `https://flamme.hebilicious.workers.dev` and `7deffe1`)

**Confirmed P0 (unfiled — recommend fixing in one focused polish pass before `FLM-52`):**

1. **Duplicate `Content-Type` header on nested `.md` routes (3/3):** `apps/docs/public/_headers` declares `/*.md`, `/errors/*.md`, and `/api-reference/*.md`, causing Cloudflare Workers Assets to emit `content-type: text/markdown; charset=utf-8, text/markdown; charset=utf-8` on `/errors/<CODE>.md` and `/api-reference/<pkg>.md` (plus 0-byte bodies on unknown `.md` 404s).
2. **Wrong API names in `/parity.md` (3/3):** Lines 84–85 list `refetchOnWindowFocus`, `method: 'GET'`, `gc: { maxRecords, ttlMs }`, `cache.evict()`, and `cache.gc()`, whereas the real APIs are `refetchOnFocus`, `preferGetForQueries`, `gc: { maxRecords, onEvict }`, `cache.delete()`, and `cache.gc.collect()`.
3. **Contradictory `@listID` fallback in `/directives.md` (3/3):** Line 403 still states _"Falls back to the default list name with a dev warning if the ID is not cached"_, contradicting `/cache.md` and `FLM4003` (_"skipped"_).
4. **Overstated `usePageQuery()` inference & unguarded `data` access (3/3):** `/getting-started.md:261` promises zero-arg `usePageQuery()` _"infers the exact result type from `+page.gql`"_, while `/routing.md` and `/api-reference/router.md` type it as the app-wide `GeneratedData` union requiring narrowing in multi-page apps; `/routing.md` also accesses `data.species` without guarding `null` and omits `await flamme.ready`.
5. **Quickstart duplicate operation & missing route plugin (2/3):** `/getting-started.md` defines `query Species($id: Int!)` in both step 3 (line 111) and step 7 (line 285), triggering `FLM1004` (`Duplicate document name`), and step 2 omits `flammeRoutesPlugin()` while promising generated `routes.ts`/`auto-routes.ts`.
6. **Wrong `prefetchFragment()` call arity (1/3 — Astra):** `/routing.md:331` and `/router.md:235` pass 3 arguments with `{ parent: species, variables: {} }`, whereas `packages/router/src/loader.ts:609` requires 4 arguments `(client, fragment, reference, options)`.
7. **Local-first config & overview wording mismatches (2/3):** `FlammeLocalOptions` (`packages/vue/src/client.ts`) does not expose `scope` (`LocalFirstOptions` does), `LocalRetryOptions` (`packages/local/src/types.ts`) does not include `maxAttempts` (it sits one level higher on `FlammeLocalOptions`), and `/index.md:25` says _"replays it once when the network returns"_ instead of _"at-least-once (exactly-once with server receipts)"_.
8. **Broken snippets & minor API-reference omissions (3/3):**
   - `/agents-and-ci.md:246`: `export const label = ...` inside `<script setup>` (invalid Vue SFC syntax) plus incorrect fix prose.
   - `/fragments.md:40` vs `:234`: forbids standalone `.gql` fragments, then uses `UserPosts.gql` in `@refetchable`.
   - `/directives.md:24,121`: `/** ... */` JS block comments inside GraphQL SDL excerpts.
   - `/api-reference/{core,runtime,vue}.md`: 4 exported functions (`walkFiles`, `checkSnapshotScope`, `createDevtoolsTracker`, `buildInspectorTree`) omit parameter types for optional args (`reportFile?`, `requireScope?`, `maxOperations?`, `filter?`).

**Partially confirmed:**

- **Proof card IDs vs `/proofs.md` registry table (2/3 — Opus, Neon):** Five pages set a card anchor `id:` distinct from its registry `check:` (for example `id: vue-tsc-rejects-masked-field` with `check: masked-read-is-compile-error` in `types.md:207–209`), so CI 1-to-1 enforcement works, but Markdown output only surfaces the card `id:` and omits the `check:` mapping.
- **Large `/llms-full.txt` (732 KB) & raw HTML charts in `/client-benchmarks.md` (3/3):** Accurate observation; `/llms.txt` also omits enumerating the 9 package slugs under `## API reference`.

**Evaluator errors (disproved against `7deffe1`):**

- `DataLoaderPlugin` missing from `@flamme-graphql/router/auto` (Neon): **False** — `packages/router/src/auto.ts:67` re-exports `DataLoaderPlugin` and `/api-reference/router.md:544` lists it.
- `cacheKeys` import from `$flamme` broken (Opus, Neon): **False** — `crates/flamme-core/src/emit.rs:2454` emits `export * from './runtime/index'` in `.flamme/index.ts`.
- `cache.clearData()` does not abort in-flight operations (Neon): **False** — `packages/runtime/src/client.ts:269–276` wires `cache.onDataCleared` to `missingBatcher.reset()`, `requests.abortAll()`, and active query refetches.

**Notable P1 post-`0.1.0` themes (consensus):**

- Publish an official VS Code / Cursor extension wrapping `flamme-lsp` rather than documenting a DIY `vscode-languageclient` wrapper.
- Audit runtime tree-shaking/code-splitting (`49.6–80.5 KB` gzip) and add Vue DOM/component benchmarks alongside Node microbenchmarks.
- Add JSDoc prose descriptions to generated `/api-reference/<pkg>` entries and expose supporting referenced types (`GeneratedData`, `CodegenRun`, `FlammeConfigBase`, `Deferred` props/slots).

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

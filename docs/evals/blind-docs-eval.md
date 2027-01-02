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

| Run          | Date       | Commit    | Target         | Panel                               | Ergonomics | Arch & DX | Accuracy & API | Credibility | 0.1.0 Ready | Verdicts              |
| ------------ | ---------- | --------- | -------------- | ----------------------------------- | ---------- | --------- | -------------- | ----------- | ----------- | --------------------- |
| 4            | 2027-01-02 | `7e106f5` | Production     | Opus 5.6, Astra 6.3, Neon 4         | 4          | 4         | 3              | 3           | 3           | Pilot / Pilot / Pilot |
| 3            | 2026-12-26 | `f3cbc4b` | Production     | Neon 4, Ember 1.1\*, DeepSeek 4.1\* | 4          | 3         | 3              | 3           | 2           | Wait / Wait / Wait    |
| 2            | 2026-12-20 | `7deffe1` | Production     | Opus 5.5, Astra 6.3, Neon 4         | 4          | 4         | 2              | 3           | 2           | Pilot / Pilot / Pilot |
| 1 (baseline) | 2026-12-20 | `e71c63a` | PR #78 preview | Opus 5.5, Astra 6.3, Neon 4         | —          | —         | —              | —           | —           | Wait / Pilot / Wait   |

_(Run 1 predates the 1–5 numeric rubric; Run 2 establishes the numeric baseline, and numeric deltas start on Run 3. \*Run 3 substituted Muse Ember 1.1 for Claude Opus 5.6 due to low API credit balance and DeepSeek V4.1 Flash for Codex GPT 6.3 Astra due to `429 Too Many Requests`.)_

---

## Run 4 — 2027-01-02 (Post-OSS Evals / Compatibility / Volar `<fragment>` / Wave-5 Pruning & `cacheMode: 'document'`)

- **Commit:** `7e106f5` (`main`, live docs deployed at `7cfc7fff` / `7e106f52`, identical `apps/docs/`)
- **Target:** `https://flamme.hebilicious.workers.dev/llms.txt`
- **Completed panel (3/3 primary models, zero substitutions):**
  - Claude Opus 5.6 (`claudeAgent`, `effort: high`) — Ergonomics **4**, Arch & DX **4**, Accuracy & API **3**, Credibility **3**, 0.1.0 Ready **3** — Verdict: **Pilot**
  - Codex GPT 6.3 Astra (`codex`, `reasoningEffort: high`) — Ergonomics **4**, Arch & DX **4**, Accuracy & API **2**, Credibility **3**, 0.1.0 Ready **2** — Verdict: **Pilot**
  - Gemini 4 Neon (`antigravity`, `thought_level: high`) — Ergonomics **4** (Run 3: 4, `0`), Arch & DX **4** (4, `0`), Accuracy & API **3** (3, `0`), Credibility **3** (3, `0`), 0.1.0 Ready **3** (2, `+1`) — Verdict: **Pilot** (Run 3: `Wait`)
- **Median delta (Run 3 -> Run 4):** Ergonomics `4 -> 4`, Arch & DX `3 -> 4` (`+1`), Accuracy & API `3 -> 3`, Credibility `3 -> 3`, 0.1.0 Ready `2 -> 3` (`+1`, highest readiness score to date). **Verdict delta:** `Wait / Wait / Wait` -> **`Pilot / Pilot / Pilot`** (3/3 unanimous flip back to `Pilot` after `/compatibility`, Vue 3.5 VDOM + Volar `<fragment>`, Wave-5 capability pruning, and `cacheMode: 'document'` landed).

### Resolved since Run 3 (verified on live production)

- [x] Duplicate `Content-Type` header on `/errors/*.md` and `/api-reference/*.md`, plus 0-byte 404 bodies on unknown `.md` routes (`FLM-216` — now single `text/markdown; charset=utf-8` and `404` `"Not found\n"`).
- [x] Raw HTML leaking into `/client-benchmarks.md` and `/proofs.md`, missing 10 API package slugs in `/llms.txt`, and 5 proof card `id`/`check` mismatches (`FLM-217` — verified `0` raw HTML tags in both `.md` routes).
- [x] Four untyped optional default parameters in `/api-reference/{core,runtime,vue}.md` (`FLM-218` — all 4 now typed).
- [x] Broken 3-arg `prefetchFragment()` calls in `/routing.md` and `/router.md` (`FLM-219` — both now 4-arg).
- [x] `local.scope` mismatch in `/local-first.md` vs `FlammeLocalOptions` (`FLM-220`) and missing `FlammePlugin` in `Manual setup` (`FLM-221`).
- [x] `useSyncStatus().durable` mismatch between `/concepts.md` and `SyncStatusHandle` (`FLM-222` — `SyncStatusHandle.durable` added).
- [x] Houdini Nuxt 5 `✓`, stale `@defer` streaming claim, and stale `e0093e80` footer in `/parity.md` (`FLM-223`).
- [x] Undocumented `$flamme` alias vs `virtual:flamme/*` contradiction (`FLM-224`).
- [x] Contradictory `@cache(partial:)` and missing `@partial` row in `/directives.md` (`FLM-225`).
- [x] `createAuthTransport` shared `AbortSignal` bug and missing `keys`/`defaultKeys` in `/auth.md` (`FLM-227`).
- [x] Server-side streaming SSR snippet (`entry-server-stream.ts`) in `/ssr.md` (`FLM-228` — client snippet still incomplete; see new finding #3 below).
- [x] Unstated Vue VDOM & Vue 3.5 + TS 5/6 support (`FLM-229` + `/compatibility`, `@flamme-graphql/vue/volar`).

### Remaining blockers from Run 3 (still verified open)

- [ ] Real `0.1.0` npm packages not published yet (17/18 at `0.0.0`, `@flamme-graphql/content-mapper` missing) — `FLM-52`.
- [ ] Standalone VS Code / Open VSX Marketplace extension for `flamme-lsp` — `FLM-109`.
- [ ] Deterministic CI drift checks across guides and code snippets — `FLM-226`.

### Newly surfaced findings (verified against `https://flamme.hebilicious.workers.dev` and `7e106f5`)

**Confirmed P0 (unfiled):**

1. **Zero per-symbol prose in `/api-reference` (3/3) & unpruned 947-symbol surface (2/3 — Neon, Astra):** Confirmed `0 / 848` declarations across all 10 `/api-reference/<pkg>.md` pages have JSDoc summaries, parameter notes, or defaults; internal helpers (`base36`, `fnv1a32`, `toPosix`, `walkFiles`, `loadNativeModule`, `emitRoutesShim`) are exported as public `0.1.0` API while referenced types (`OptionalArtifactInput`, `LoaderClient`, `CodegenRun`, `FlammeConfigBase`) are undocumented.
2. **`createLocalFirst()` 0-arg calls fail its required parameter type (1/3 — Opus):** Confirmed `/local-first.md` calls `createLocalFirst()` with 0 arguments 4 times, whereas `packages/local/src/store.ts:3072` and `/api-reference/local.md` require `options: LocalFirstOptions`.
3. **Broken streaming SSR client snippet & self-looping port `3000` in `/ssr.md` (2/3 — Opus, Astra):** Confirmed `entry-client-stream.ts` (`/ssr.md:162–182`) calls `await router.isReady()` without creating/installing `router` or `DataLoaderPlugin` and leaves `App`, `transport`, `cacheKeys`, and `defaultKeys` undefined; the Complete SSR example (`/ssr.md:208`) points `createTransport('http://localhost:3000/graphql')` at the same port `3000` server that routes every request into `render(req.url)`.
4. **Guide examples contradicting Flamme's own compiler/runtime rules (2/3 — Opus, Astra):** Confirmed across 6 guides: `/fragments.md` (`FavoritesContainer.vue` imports `./FavoritePreview/FavoritePreview.gql`, violating `FLM1076`, and `## useFragment API` omits the 3rd `options` arg, `ThenableFragmentHandle`, and `refetch()`), `/router.md#prefetching` (`src/prefetch.ts` imports `SpeciesCard.gql`, violating `FLM1076`), `/cache.md` (`useMutation({ optimistic })` instead of `mutate({ optimistic })`), `/routing.md` (`DocPage` background example reads `data.species` without null guard), `/agents-and-ci.md` (claims adding `pokedexNumber` fixes `TS2339` on `SpriteInfo$key` rather than `$data`), and `/local-first.md` (bare `fetch` passed as `TransportFn`, outcome table omits `status: "failed"`, and Persistence limits / Users snippets omit `defaultKeys`).
5. **Onboarding install & ambient-type omissions (2/3 — Opus, Astra):** Confirmed `/getting-started.md` imports `virtual:flamme/runtime` without documenting `@flamme-graphql/vite/client` ambient types (and omits `vite`/`@vitejs/plugin-vue`); `/nuxt.md` imports `@flamme-graphql/{core,router,runtime,local}` without listing them in `pnpm add` and omits `@flamme-graphql/cli`.
6. **CLI command & MCP catalog drift across 4 pages (3/3):** Confirmed `/getting-started.md` omits `typecheck`, `fix`, `fixture`; `/llms.txt` and `/api-reference/cli.md` summarize only 7 CLI commands (omitting `typecheck`, `fix`, `fixture`, `usage`, `impact`, `diff`, `inspect`); `/agents-and-ci.md` lists `project_inspect` in the Command overview table but omits it from the MCP tool list below.
7. **HTML-only GraphQL directive signatures missing from `/directives.md` (1/3 — Neon):** Confirmed `/directives.md` tells readers to _"Hover any `@directive` badge below to inspect its exact GraphQL signature"_ while containing `0` `directive @...` SDL signatures in Markdown output.
8. **Cloudflare `403 Forbidden` on default Python `urllib` UA (2/3 — Opus, Neon):** Confirmed `urllib.request.urlopen("https://flamme.hebilicious.workers.dev/llms.txt")` returns `HTTP 403 Forbidden`, blocking standard Python agent fetchers while `curl` receives `200 OK`.
9. **Auth retry example can replay partially committed mutations (1/3 — Astra):** Confirmed `/auth.md:118–125` retries `base(request, signal)` on any `UNAUTHENTICATED` response without checking operation kind or partial data.
10. **`useQuery` permits omitting required GraphQL variables (1/3 — Astra):** Confirmed `packages/vue/src/query.ts:239` and `packages/vue/src/document/query.ts:101` declare `variables?: MaybeRefOrGetter<ArtifactInput<A>>` as unconditionally optional with no overloads enforcing required inputs.
11. **`/limitations.md` omits platform cutoffs & `/compatibility.md` Nuxt 4 tone (3/3):** Confirmed `/limitations.md` omits Nuxt 4, Node >= 24, Vue 3.6 RC, and TS 7.1; all 3 evaluators flagged _"Upgrading an existing Nuxt 4 app to Nuxt 5 is trivial with LLMs"_ in `/compatibility.md` as damaging credibility.
12. **Remaining `/parity.md` inaccuracies, `/proofs.md` overclaim & `/client-benchmarks.md` scope (3/3):** Confirmed `/parity.md` gives Relay `✓` for _"Vue / Nuxt DevTools inspector"_ (Relay is React-only), gives Houdini `✓` for _"AOT Rust/native compiler"_ (Houdini is Node/JS), and rates Graphcache `◐` for normalized caching in its own _"urql + Graphcache"_ column while giving Flamme `✓` for optional companion packages; `/proofs.md` claims _"Every claim in this documentation is backed by an executable proof"_ (27 checks); `/client-benchmarks.md` still measures only `@flamme-graphql/runtime/core` (18.0 kB gz, not full Vue runtime or Wave-5 pruned numbers) under load `22.35 -> 5.16` with no Vue DOM benchmarks.
13. **No stability policy / changelog / license section in docs (1/3 — Opus):** Confirmed absent from `/llms-full.txt`.

**Partially confirmed:**

- **Fragment `$key` nominal brand (`Astra`):** `packages/runtime/src/artifact.ts:491` aliases `FragmentRef = FragmentReference` with no `unique symbol` brand, so a hand-forged `{ ' $fragments': { SpriteInfo: { parent: 'Species:1', variables: {} } } }` object passes TypeScript (whereas ordinary plain data objects like `{ id: '1', name: 'Pikachu' }` are rejected).

**Confirmed P1 / polish:**

- `FLM3xxx` namespace straddles runtime transport errors (`FLM3001`–`FLM3004`) and compile-time route diagnostics (`FLM3007`–`FLM3025`); `FLM1063` mentions only connection `pageInfo` despite offset-list support; `FLM2010` tells package users to run a repo-only script; `FLM4011` names `$flamme/auto-routes` while `/routing.md` names `virtual:flamme/auto-routes`; 10 diagrams collapse to empty `_[Diagram: ...]_` placeholders in `.md`; `HEAD /llms-full.txt` returns `content-length: 0`; `useRefetchableFragment` / `useDeferred` / `NuxtLocalOptions.scope` gaps in Nuxt docs.

---

## Run 3 — 2026-12-26 (Post-Vapor / Content Mappers / Streaming SSR `@defer` / Testing Harness)

- **Commit:** `f3cbc4b` (`main`, deployed docs/code tree `b8842a13`)
- **Target:** `https://flamme.hebilicious.workers.dev/llms.txt`
- **Completed panel (3/3 distinct model families):**
  - Gemini 4 Neon (`antigravity`, `thought_level: high`) — Ergonomics **4** (Run 2: 3, `+1`), Arch & DX **4** (4, `0`), Accuracy & API **3** (2, `+1`), Credibility **3** (3, `0`), 0.1.0 Ready **2** (3, `-1`) — Verdict: **Wait** (Run 2: `Pilot`)
  - Muse Ember 1.1 (`muse`, `reasoningEffort: high`, fallback for Claude Opus 5.6: `Credit balance is too low`) — Ergonomics **4**, Arch & DX **3**, Accuracy & API **2**, Credibility **3**, 0.1.0 Ready **2** — Verdict: **Wait**
  - DeepSeek V4.1 Flash (`dsh`, `reasoning_effort: high`, fallback for Codex GPT 6.3 Astra: `429 Too Many Requests`) — Ergonomics **4**, Arch & DX **3**, Accuracy & API **3**, Credibility **3**, 0.1.0 Ready **2** — Verdict: **Wait**
- **Median delta (Run 2 -> Run 3):** Ergonomics `4 -> 4`, Arch & DX `4 -> 3` (`-1`), Accuracy & API `2 -> 3` (`+1`), Credibility `3 -> 3`, 0.1.0 Ready `2 -> 2`. **Verdict delta:** `Pilot / Pilot / Pilot` -> `Wait / Wait / Wait` (driven unanimously by lock-in to 4 simultaneous prereleases — Vue `3.6.0-rc.20` Vapor, Vue Router `^5.7.0`, Nuxt `5x`, TypeScript `7.1.2` native preview — with Vue VDOM support left unstated).

### Resolved since Run 2 (verified on live production)

- [x] Wrong API names in `/parity.md` (`refetchOnWindowFocus`, `method: 'GET'`, `ttlMs`, `cache.evict()`, `cache.gc()`).
- [x] Contradictory `@listID` fallback row and JS `/** ... */` comment banners in `/directives.md`.
- [x] Overstated zero-arg `usePageQuery()` inference and duplicate `query Species` collision in `/getting-started.md`.
- [x] `/index.md` `"replays it once"` wording and nested `retry.maxAttempts` in `/local-first.md`.
- [x] Invalid `export const label` inside `<script setup>` in `/agents-and-ci.md` and standalone `.gql` fragment contradiction in `/fragments.md`.

### Remaining blockers from Run 2 (still verified present)

- [ ] Real `0.1.0` npm packages not published yet — `FLM-52`.
- [ ] Standalone VS Code / Open VSX Marketplace extension for `flamme-lsp` — `FLM-109`.
- [ ] **Duplicate `Content-Type` header on `/errors/*.md` and `/api-reference/*.md`** (`content-type: text/markdown; charset=utf-8, text/markdown; charset=utf-8`) plus 0-byte 404 bodies on unknown `.md` paths — `FLM-216`.
- [ ] **Broken 3-arg `prefetchFragment()` calls** in `/routing.md:277` and `/router.md:211` vs 4-arg signature in `packages/router/src/loader.ts:793` — `FLM-219`.
- [ ] **`local.scope` in `/local-first.md:208`** vs `FlammeLocalOptions` in `packages/vue/src/client.ts` (top-level `FlammeOptions.scope` only) — `FLM-220`.
- [ ] **Four untyped optional params** in `/api-reference/{core,runtime,vue}.md` (`walkFiles`, `checkSnapshotScope`, `createDevtoolsTracker`, `buildInspectorTree`) — `FLM-218`.
- [ ] **Raw HTML in `/client-benchmarks.md` and `/proofs.md`** leaking into `/llms-full.txt` (`644 KB`), missing 10 package slugs in `/llms.txt`, and 5 proof card `id:` vs `/proofs.md` `check:` Markdown mismatches — `FLM-217`.

### Newly surfaced findings (verified against `https://flamme.hebilicious.workers.dev` and `f3cbc4b`)

**Confirmed P0 (filed as `FLM-221`–`FLM-229`):**

1. **Prerelease-only stack & unstated Vue VDOM support (3/3):** Every walkthrough requires Vue `3.6.0-rc.20` Vapor (`vue@rc`), Vue Router `^5.7.0`, Nuxt `5x` (`pnpm add ... nuxt@5x nitro vue@rc`), and TS `7.1.2` native preview (`tsc --runExternalCode --noEmit`), with no explicit statement on whether standard Vue 3.6 VDOM apps work (verified 22/22 VDOM tests pass in `packages/vue`) — `FLM-229`.
2. **Factual errors & stale contradictions in `/parity.md` (3/3):** Line 57 gives **Houdini** `✓` for **"First-party Nuxt 5 module"**; line 62 still claims incremental `@defer`/`@stream` SSR HTML streaming is not streamed chunk-by-chunk (contradicting `/ssr.md` and `/nuxt.md`'s `streamDeferredHtml`); footer cites `Flamme (e0093e80)` while `/client-benchmarks.md` measures `261fa28d` — `FLM-223`.
3. **Undocumented `$flamme` alias vs `virtual:flamme/*` (3/3):** `/index.md` advertises _"no generated barrels"_, yet `/testing.md` (all 7 snippets), `/clients.md`, and `/tutorial-pokedex.md` import from `$flamme` / `$flamme/routes` / `$flamme/<client>` without documenting how `$flamme` is configured or whether it works under default `virtual: true` — `FLM-224`.
4. **Contradictory `@cache(partial:)` and missing `@partial` in `/directives.md` (2/3):** Line 30 quick-reference table lists `@cache` arguments `policy, partial` and omits `@partial`, directly contradicting line 148 (_"`@cache(partial:)` was removed (`FLM1077`); use `@partial` instead"_) — `FLM-225` (plus deterministic CI drift-prevention gate in `FLM-226`).
5. **Broken `Manual setup` snippet in `/local-first.md:45–62` (1/3 — Neon):** Installs `localFirstPlugin(local)` without `FlammePlugin` (`app.use(FlammePlugin, { client })`), leaving `useQuery`/`useMutation` without an injected client — `FLM-221`.
6. **`useSyncStatus().durable` mismatch in `/concepts.md:205` (2/3):** Lists `durable` as a top-level Ref returned by `useSyncStatus()`, whereas `SyncStatusHandle` only exposes `status.value.durable` — `FLM-222`.
7. **Auth guide defects in `/auth.md:73,152` (2/3):** `createAuthTransport` passes the first caller's `AbortSignal` into shared `refreshInFlight` (cancelling request A aborts request B's token refresh), and `createRequestFlamme` omits `keys: cacheKeys, defaultKeys` — `FLM-227`.
8. **Incomplete streaming SSR snippet in `/ssr.md:116–139` (2/3):** Calls `router.push(...)` and `router.isReady()` without creating/registering `router` or `DataLoaderPlugin`, and only calls `flamme.dispose()` in `onAbort`/`onCancel` (not on normal completion) — `FLM-228`.

**Confirmed P1 / polish:**

- `/api-reference/runtime` SSR HTML is `1.58 MB` (`1,580,375` bytes vs `66 KB` `.md`); `/client-benchmarks.md` measures `18.0 kB` gzip for `@flamme-graphql/runtime/core` only (not full runtime + Vue + Router) and ran under heavy host load (`22.35 -> 5.16`) with zero Vue DOM benchmarks; `FLM2005.md` omits the `context.emit` path-escape template referenced by `/plugins.md`; `/llms.txt` auto-summaries for `/editor-setup` and `/plugins` start mid-detail.

**Evaluator error (disproved against `f3cbc4b`):**

- Muse P0-1 ("Every guide-critical subpath API page 404s"): **False** — subpaths (`@flamme-graphql/runtime/core`, `/testing`, `@flamme-graphql/vue/ssr`, `/devtools`, `/testing`, `@flamme-graphql/local/server`, `/envelop`, `@flamme-graphql/router/auto`, `/codegen`) are all documented as sections inside their parent `/api-reference/<pkg>.md` page rather than nested `/api-reference/<pkg>/<subpath>.md` routes.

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

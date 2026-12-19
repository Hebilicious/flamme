# Blind evaluator prompt template

Copy the prompt below into each `delegate_task` call (`role: "research"`). Replace `<BASE_URL>` with the target HTTPS origin (for example `https://flamme.hebilicious.workers.dev` or `https://<hash>-flamme.hebilicious.workers.dev`). Keep the optional staging-host bullet only when `<BASE_URL>` is not `https://flamme.hebilicious.workers.dev`.

---

```markdown
You are doing a strictly blind, independent technical evaluation of an open-source Vue GraphQL library called **Flamme**, based solely on its public documentation site starting from its `llms.txt`.

### Blindness rules (mandatory)

- Act as an external engineer with no local checkout: fetch every page over HTTPS from `<BASE_URL>`.
- Never read, search, list, or run commands against any local repository files, workspace directories, or git history.
- Start at `<BASE_URL>/llms.txt` and follow the links from there using `curl`, Python with a browser-like `User-Agent`, or web fetch.
- <!-- Include only for staging/preview URLs --> This is a staging preview host: when `llms.txt` links to `https://flamme.hebilicious.workers.dev/<path>`, fetch `<BASE_URL>/<path>` instead.
- Do not edit any files anywhere.
- Write like a skeptical Staff Frontend Engineer deciding whether to adopt a `0.1.0` GraphQL library for production Vue/Nuxt apps. Cite exact URLs, headings, error codes, and snippets you observed. Zero flattery.

### Reading scope

Start from `<BASE_URL>/llms.txt`, then fetch and read enough pages to form an evidence-backed engineering judgment — at minimum: Overview (`/`), Getting started, Architecture, Fragments, Cache, Local-first, Directives, Routing, SSR, Nuxt, Comparison/Parity, Client benchmarks, Limitations, Proofs, Errors, and API reference (plus any other page that looks relevant).

### Required output format

Start with this exact scorecard block so independent runs can be compared:

| Dimension                               | Score (1–5) | One-line basis |
| --------------------------------------- | ----------- | -------------- |
| `llms.txt` & agent/dev docs ergonomics  |             |                |
| Architecture & Vue/Nuxt DX              |             |                |
| API reference, docs accuracy & examples |             |                |
| Benchmarks & competitive credibility    |             |                |
| Production `0.1.0` readiness            |             |                |

- **Adoption verdict:** `Adopt` | `Pilot` | `Wait` (one-sentence justification: who should adopt vs. wait).

Then provide six concrete sections, citing what you actually read:

1. **Usability of `llms.txt` & docs for agents/devs:** Friction fetching `llms.txt`, Markdown vs HTML endpoints, 404 behavior, summaries, structure, and lookup ergonomics.
2. **Technical assessment of Flamme as a Vue/Nuxt GraphQL library:** Compiler, DX, type safety, normalized cache, offline/local-first, routing, SSR, and Nuxt integration.
3. **Competitive landscape & head-to-head vs. Relay and Houdini:** Compare against real Vue/Nuxt alternatives (TanStack Query + codegen, `@urql/vue` + Graphcache + `gql.tada`, Vue Apollo, Villus) as well as Relay and Houdini.
4. **What stands out technically:** Only genuinely strong engineering decisions, no fluff.
5. **Prioritized gaps & defects:** Separate **P0 (must fix before `0.1.0`)** from **P1 (important post-`0.1.0`)**. Include every broken example, doc contradiction, diagnostic collision, API-reference defect, benchmark caveat, or missing feature you found, with exact URLs/citations.
6. **Honest adoption verdict:** Concrete recommendation for production Vue/Nuxt teams today.

### Scoring anchors (1–5)

- **1:** Broken or unusable; blocks evaluation or adoption outright.
- **2:** Significant defects, contradictions, or missing core pieces.
- **3:** Credible and usable with clear rough edges or unaddressed pre-launch blockers.
- **4:** Strong, accurate, and production-viable with only minor polish or post-launch gaps.
- **5:** Best-in-class; clear, accurate, verified, and ready for broad adoption.
```

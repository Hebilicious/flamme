# The Flamme docs app (`apps/docs`)

The documentation itself, as a Flamme application: its routes, layouts, route groups, page documents,
fragments, cache, local-first store and service worker are the framework's own, the way `apps/pokedex`
is. Every claim a reader can act on is written next to a check they can press, and the same check runs
in CI.

The VitePress site still exists and still builds. This app owns its own pages in `content/**` and
**shadows** the `docs/**` page with the same slug, so a migrated subject has one page, not two; the
`content` task prints how many `docs/**` files are shadowed, which is the list the cutover deletes.

## Commands

```bash
pnpm --filter @flamme/docs run dev          # vite dev (content regenerated on a markdown change)
pnpm --filter @flamme/docs run build        # content + client + SSR + prerender + service worker
pnpm --filter @flamme/docs run serve        # the built app on http://127.0.0.1:4179
pnpm --filter @flamme/docs run test         # the whole check suite (96 tests)
pnpm --filter @flamme/docs run checks       # the proofs alone (test/checks.test.ts)
pnpm --filter @flamme/docs run api-reference # regenerate content/api-reference.md
pnpm --filter @flamme/docs run typecheck    # vue-tsc
pnpm --filter @flamme/docs run fixtures     # recompile the proof project into src/proofs/fixtures/
pnpm --filter @flamme/docs run offline:check # the browser evidence (needs a build)
```

The same tasks through the task runner:

```bash
moon run docs-app:lint docs-app:typecheck docs-app:test docs-app:build --force
```

`offline:check` is an app script rather than a moon task on purpose: it starts a server, drives a
browser and must be run against a build that exists, not against a task graph.

## Layout

| Path | What it is |
| --- | --- |
| `content/*.md` | The documentation, one file per page. Front matter carries `title`, `group`, `order` and `slug`. |
| `AUTHORING.md` | The brief for a page: front matter, the `proof` fence, the voice, what stays out. |
| `src/pages/+layout.vue`, `+layout.gql` | The chrome (header, search, sidebar, footer, update prompt) and its `Chrome` document. |
| `src/pages/index.vue`, `index/+page.gql` | The landing page (`/`) and its `Home` document. |
| `src/pages/[slug].vue`, `[slug]/+page.gql` | One documentation page and its `DocPage` document (title, group, prev/next). |
| `src/pages/[slug]/(body)/…` | The prose **route group**: `DocBody`, rendered by `PageArticle`, plus its own `<RouterView />`. |
| `src/pages/[slug]/(body)/(proofs)/…` | The proofs **route group** nested in the body section: `DocProofs`, one `ProofCard` per proof. |
| `src/components/**` | `SiteHeader`, `SiteSearch`, `SiteNav`, `SiteFooter`, `SyncBadge`, `UpdatePrompt`, `PageArticle`, `ProofCard`. Each declares its own fragment. |
| `src/transport.ts` | The local transport: executes a compiled selection against the content module. |
| `src/client.ts` | `createDocsClient`: `createFlamme({ fetch, subscribe, plugins, keys, local, hydrate })`. |
| `src/proofs/**` | The harness: types, host, registry, one check per claim, the probe components, the proof documents. |
| `src/proofs/fixtures/**` | Generated: the proof project compiled by the real compiler. Pinned byte for byte by the checks. |
| `src/proofs/fixtures/extensions/**` | Generated: the same documents as `.graphql`, emitted by the same compiler and compared with the `.gql` tree. |
| `fixtures/proof-project/**` | The proof project's sources: a schema and four documents that use the list and pagination surface. |
| `fixtures/extensions-project/**` | The same schema and documents under the `.graphql` extension: the subject of the extension proof. |
| `src/sw.ts` | Registration and the update path. |
| `scripts/service-worker.ts` | The worker itself, as a template the build renders. |
| `scripts/build-content.ts` | The markdown pipeline and the search index. |
| `scripts/api-rows.mjs` | Generates `content/api-reference.md` from the packages' export maps, and fails when the page is stale. |
| `scripts/proof-fixtures.ts` | Compiles `fixtures/proof-project` and `fixtures/extensions-project` with the published CLI and writes both trees. |
| `scripts/build.ts`, `scripts/prerender.ts` | The build and the prerender pass. |
| `scripts/serve.ts`, `scripts/offline-check.ts` | The static server and the browser check. |
| `.content/content.ts`, `.content/search-index.json` | Generated: the typed content module and the search index. Gitignored. |
| `.flamme/**` | Generated: artifacts, route table, cache keys. Gitignored. |

## Proofs

A claim and its check are written in the content, next to the prose that makes it:

````markdown
```proof
id: warm-cache-paints
claim: A warm cache paints a page with zero requests.
check: warm-cache-paints
expected: The second client answers with the same title as the first and its transport recorded 0 requests.
```
````

Four `key: value` lines, no nesting: `id` (unique across the site), `claim` (what the reader reads),
`check` (a name in `src/proofs/registry.ts`) and `expected` (what the reader should observe). The
pipeline lifts the block into the page's `proofs`, leaves an anchor behind, and `ProofCard` renders it
with a **Run check** button.

`test/checks.test.ts` runs every proof the content declares against a CI host and fails when the claim
does not hold, printing what the check observed. It also asserts that every proof names a registered
check and that no registered check is unnamed, so neither side can drift. 26 checks back 27 proof
blocks: `fragment-sees-cache-write` is claimed on both `cache.md` and `fragments.md`.

Two of the checks are about the list and pagination surface, whose compiler half only exists in Node:
the fixture project under `fixtures/proof-project/` is compiled by the **published CLI** into
`src/proofs/fixtures/`, and the checks import those modules. The browser drives the same compiled
artifacts. `fixtures/extensions-project/` is the same schema and documents under `.graphql`, compiled
into `src/proofs/fixtures/extensions/`, and the extension proof compares the two trees: the only line
that may differ is the `// source:` comment. CI additionally recompiles both projects and compares
every module byte for byte, so a fixture that no longer matches the compiler fails the suite rather
than proving an older compiler's behaviour.
Regenerate with `pnpm --filter @flamme/docs run fixtures` after any change to the fixture sources, the
schema or the emitter.

| Proof | What it measures |
| --- | --- |
| `warm-cache-paints` | A cold read costs one request; a second client hydrated from its `serialize()` output answers with the same title and **0** requests. |
| `fragment-sees-cache-write` | A mounted fragment child reports a value delivered by a second response, and the child's re-render adds no request. |
| `partial-read-reports-partial` | A record with some of a document's fields reports `partial` rather than pretending to be complete. |
| `masked-read-hides-parent-fields` | The parent document sees `title`; the child fragment sees `slug` and cannot see `title`. |
| `masked-read-is-compile-error` | The compiled selections show which fields the child may not read; `vue-tsc` checks the `@ts-expect-error` read in `test/types.test-d.ts`. |
| `direct-selection-drops-optional-field` | A field gated on a false variable is absent, and the gated read costs no second request. |
| `defer-renders-fallback-first` | The first payload reports the label `pending` and the boundary renders its fallback; the patch fills the record without a refetch. |
| `when-filter-mismatch-keeps-list` | A list written with `items(status: "active")` keeps its members when a mutation's `@when(status: $status)` resolves to `"archived"`, and gains the new one when it resolves to `"active"`. |
| `fragment-page-joins-the-read` | A mounted `usePaginatedFragment` holds the parent's page, sends the companion query for the next one, and the same masked read then holds both. |
| `offline-write-replays-once` | Offline: the write is queued with its optimistic note and no request is sent. After a reload: 1 pending. On reconnect: exactly 1 server write. |
| `optimistic-write-visible-first` | The optimistic note is readable from the cache while the transport is still holding the response, and the server's value replaces it. |
| `subscription-receives-frame` | Two frames go through the client's own `subscribe` seam, the handle's data is the last one, and the record is in the cache. |
| `subscription-runs-over-graphql-sse` | One `POST` asks for an event stream, the streamed frame is the handle's data, and the record is in the cache. |
| `persisted-query-sends-id-first` | A persisted read sends the artifact's own `sha256` id alone first, then retries once with the document. |
| `one-request-per-navigation` | A navigation to a page and its route group issues one request per document, and a return navigation issues none. |
| `composition-one-request` | A navigation that matches a layout, a page and two nested route groups issues **one** request, named after the deepest record's composed artifact, and no participant document is requested. |
| `graphql-document-is-typed` | The `.graphql` copy of the proof project compiles to the same modules as the `.gql` one, differing only in the `// source:` line. |
| `ssr-renders-a-route` | The render entry produces the route's markup, and a client hydrated from its payload reads the document with a transport that throws. |
| `hydration-keeps-the-cache` | The payload the server serialized is the cache the second client starts from. |
| `client-plugin-sees-request` | A client plugin sees a real request's `start` and `end`, and sees nothing for a cache hit. |
| `transport-failure-is-network-error` | A rejecting transport becomes a `NetworkError` with `FLM3001` and the original failure as its `cause`. |
| `flamme-check-reports-error` | A broken document fails the check with its code, its file, its line and its column. |
| `flamme-check-exit-code` | `flamme check` exits 1 on a project with a broken document and 0 on a clean one, run through the published binary. |
| `flamme-check-json-diagnostic` | `flamme check --json` prints one record per diagnostic with a code, a severity, a file, a line and a column. |
| `effect-program-runs-a-query` | A query as an Effect program answers with the data a direct read of the same document sees. |
| `every-registered-check-passes` | Every check above, in one verdict, for the proofs page's own button. |

## The check suite

| File | What it checks |
| --- | --- |
| `test/checks.test.ts` | Every proof, in CI, plus the registry invariants. |
| `test/api-reference.test.ts` | The API reference: the page is what the packages generate, every package and subpath entry has its own section, and no symbol carries two rows. |
| `test/content.test.ts` | The pipeline: the shipped module is coherent and `renderMarkdown` still renders callouts, figures, style switches and proofs. |
| `test/docs.test.ts` | The content-level half of the retired site checks: every page exists, every proof names a registered check, no page names internal process, the generated banner rule, the offline guarantee, the search index, and every documented API name exists in a package. |
| `test/transport.test.ts` | The local transport: arguments, fragments, the unknown-root-field error. |
| `test/service-worker.test.ts` | The worker's four promises, against the exact string `dist/sw.js` is made of. |
| `test/types.test-d.ts` | The compile-time half of the masking proof, checked by `vue-tsc`. |

## The offline mechanism

Two layers, with different jobs.

**The service worker** (`dist/sw.js`, rendered from `scripts/service-worker.ts`) owns the shell. On
install it reads `dist/precache-manifest.json`, fetches every file into `flamme-docs-<version>` and
waits; the page decides when a waiting worker activates (`src/sw.ts`), except on a first install. On
activate it deletes every other `flamme-docs-*` cache and claims the open pages. On fetch it answers a
navigation from the cache first, and any other same-origin GET from the cache first, filling it on a
miss. The version is a hash of every precached byte, so a changed byte is a new cache. The search index
is one of the precached files, so search works with the network off.

**`@flamme/local`** owns the data. The app's client is built with `local`, so `await flamme.ready`
restores the durable snapshot before the router exists, a warm load paints from the device, and a write
made offline is queued, visible optimistically and replayed once when connectivity returns.

The proof that a plain reload with the network off renders the page is
`pnpm --filter @flamme/docs run offline:check`, which starts `scripts/serve.ts` and drives
`playwright-cli`. Last run:

```
PASS online: the content is rendered: "yes"
PASS service worker: active: "activated"
PASS service worker: controls the page: "yes"
PASS online: the content is still rendered: "yes"
PASS offline: the content is rendered after a reload: "yes"
PASS offline: the sidebar is rendered: "yes"
PASS offline: the proofs page renders its proof: "yes"
PASS offline: a page that is not the entry gets its proof: "yes"
PASS offline: the warm-cache-paints proof is on the page: "yes"
PASS offline: the warm-cache-paints proof passes in the browser: "yes"
      observed: Passed cold read: 1 request(s), title "Proofs"; warm read from the serialized cache: 0 request(s), title "Proofs" 4 ms
PASS offline: the persisted-query-sends-id-first proof is on the page: "yes"
PASS offline: the persisted-query-sends-id-first proof passes in the browser: "yes"
      observed: Passed 2 attempt(s); the first sent the id da3f11c811d073bc… alone (true); the retry sent the document (true); the id is the artifact's own hash and sha256(raw) is true; the read answered with title "Proofs" 8 ms
PASS offline: the subscription-runs-over-graphql-sse proof is on the page: "yes"
PASS offline: the subscription-runs-over-graphql-sse proof passes in the browser: "yes"
      observed: Passed 1 request(s): POST accept="text/event-stream" carrying "ProofFrames"; the handle reported frame={"proofFrame":{"sequence":11,"title":"sse frame"}}; the cache holds {"sequence":11,"title":"sse frame"}; the transport is idle=true 9 ms
PASS offline: the when-filter-mismatch-keeps-list proof is on the page: "yes"
PASS offline: the when-filter-mismatch-keeps-list proof passes in the browser: "yes"
      observed: Passed the mutation artifact records @when(status: $status)={"kind":"Variable","name":"status"}; the list held ["Item:1","Item:2"] after the query, ["Item:1","Item:2"] after the mutation whose $status was "archived", and ["Item:1","Item:2","Item:3"] after the one whose $status was "active"; the transport answered 3 request(s) 3 ms
PASS offline: the fragment-page-joins-the-read proof is on the page: "yes"
PASS offline: the fragment-page-joins-the-read proof passes in the browser: "yes"
      observed: Passed the fragment module is wired to UserFriends_Pagination_Query (true); the child read ["Bo","Cy"] (endCursor "c2", hasNextPage true, partial false) after the parent document, loadingNextPage was true while the page request waited, and the same read then held ["Bo","Cy","Dev","Eve"] (endCursor "c4", hasNextPage false, partial false); the transport answered 2 request(s), of which the page request carried {"first":2,"id":"1","after":"c2","last":null,"before":null} 4 ms
PASS offline: the composition-one-request proof is on the page: "yes"
PASS offline: the composition-one-request proof passes in the browser: "yes"
      observed: Passed the navigation matched ["+layout","[slug]","[slug]/(body)","[slug]/(body)/(proofs)"] and issued 1 request(s) ["Route_slug___body___proofs__wrzg6w"]; the deepest record's composed artifact is Route_slug___body___proofs__wrzg6w over true, its own document loader is DocProofs on meta.pageLoaders, and a navigation away and back brought the total to 2 (2 after the other route) 76 ms
PASS offline: another route is served from the precache: "yes"
PASS offline: no console errors after hydration: "0"
```

Six proof runs are the harness in a real browser, with the network off: the warm-cache check, the
persisted-query check (WebCrypto on the page's own origin), the graphql-sse check (a synthetic
`text/event-stream` body read through the platform's `ReadableStream`), the two list and pagination
checks, which drive the compiled proof project the bundle carries, and the composition check, which
builds the app's own router over the generated table and counts the requests one navigation makes.

## Search

The content pipeline writes `.content/search-index.json`: one entry per page with its title, its group,
its headings and its prose, and `scripts/prerender.ts` copies it into `dist/`. The header's search box
fetches it on the first keystroke, so a reader who never searches never pays for it, and the service
worker precaches it, so a reader who is offline can still search. Scoring is title over heading over
body, and a whole word over a prefix. No service, no dependency: the index is 463 kB of JSON.

## The content pipeline

`scripts/build-content.ts` reads this app's `content/**/*.md` first and the migrated `docs/**/*.md`
after it, skipping a `docs/**` page whose slug this app owns, and writes `.content/content.ts` (a
typed `ContentModule`, `src/content-model.ts`) plus `.content/search-index.json`:

- `marked` lexes the markdown; the pipeline renders it token by token, so it can group things markdown
  alone cannot express;
- every fence is highlighted with **Shiki at build time**, both themes on every token
  (`--shiki-light` / `--shiki-dark`), so the reader's browser loads no highlighter and no CDN;
- `::: note|tip|warning|danger` callouts and `::: diagram <figure>` figures keep working;
- a ```proof block becomes a `Proof` in the page's content;
- relative `*.md` links are rewritten to the app's routes;
- headings get VitePress-compatible anchors, and every heading becomes an outline entry.

An unknown fence language, an unknown figure or a malformed proof block fails the build. The app then
reads the content **through Flamme**: `schema.graphql` describes it, `src/pages/**` declares documents
against it, and `src/transport.ts` resolves each compiled selection against the module. There is no
endpoint, no `/graphql`, and nothing to fetch.

## The cutover

Six steps remain. None of them is blocked; each is a command.

1. **Publish the build.** `pnpm --filter @flamme/docs run build`, then serve `apps/docs/dist` at the
   documentation URL. Every route the app has is a directory with an `index.html`, so any static host
   works, and the service worker needs the origin to be HTTPS (or `localhost`).
2. **Check the old URLs need no redirect.** The retired site serves 22 routes and the app carries 21 of
   them at the same paths: the syntax-switch page is dropped rather than migrated, because it
   documents the retired site's own control (`DROPPED_SLUGS` in `scripts/build-content.ts`), and the
   app adds its own `/proofs` and `/offline`. A reader's bookmark therefore already resolves. Compare
   the two lists before publishing; a route that appears on one side only is the one to redirect:
   `node -e "import('./docs/.vitepress/site.mjs').then((m) => console.log(m.PAGES.map((p) => p.file)))"`
   against `node --experimental-strip-types -e "import('./apps/docs/.content/content.ts').then((m) => console.log(m.pages.map((p) => p.slug)))"`.
3. **Delete the retired site.** `rm -rf docs/.vitepress docs/site` and move the prose that is still
   only in `docs/**` into `apps/docs/content/**` (the `content` task prints which files those are).
4. **Drop the last dependency on `docs/`.** `test/docs.test.ts` imports `PAGES` from
   `docs/.vitepress/site.mjs` to tell a page this app owns from one it has shadowed. After step 3 that
   import has to go, and the shadowing test with it: every page is the app's own, so the migrated list
   is empty and the check that the two agree has nothing left to compare.
5. **Drop the five root scripts.** `package.json` carries `docs:site`, `docs:checks`, `docs:api`,
   `docs:dev` and `docs:serve`, and every one of them names something under `docs/` that step 3
   deleted. Remove them, re-run `moon run docs-app:test docs-app:build`, and confirm nothing else in
   the workspace names one. `docs:api` is already replaced: `scripts/api-rows.mjs` and the
   `api-reference` task are this app's own, and `docs/site/api-rows.mjs` is the retired copy. There is
   no `docs` moon project to free: `.moon/workspace.yml` discovers `packages/*` and `apps/*`, so
   `docs/` was only ever a directory of scripts and prose.
6. **Per-page content chunks.** The content module is 1.3 MB of source in the main chunk, because every
   page's HTML is in the bundle the transport resolves against. A per-page dynamic import in
   `src/transport.ts`, or a static per-page JSON asset fetched through the service worker, is the next
   step, and it should land before the app carries more prose than it does today.

## Notes and limitations

- **The compiler backend is the default.** `compiler: 'rust'` is not pinned in `flamme.config.ts`: the
  Rust backend is what the CLI, the Vite plugin and this app's codegen run, and the composed route
  documents the app ships are emitted by it. `FLAMME_COMPILER=ts` selects the parity oracle, which does
  not carry fragment `@paginate`, the list-scoping directives or offset pagination, so this app's
  documents would not compile under it.
- **`vue-tsc` is checked against the packages' built types** (`tsconfig.json` maps `@flamme/*` to
  `packages/*/dist/*.d.ts`), not their sources. `moon run docs-app:typecheck` builds them through
  `docs-app:codegen`'s `^:build` first.
- **The SSR proof prefers the built entry.** It imports `dist-ssr/entry-server.js` when the build has
  run and falls back to `src/entry-server.ts`, so `moon run docs-app:test` works with or without one.
- **The CLI proofs run the published binary**, in a child process, against a project written into a
  temporary directory. In a browser they report that the claim is CI's to hold rather than failing.
- **The service worker is production-only** (`import.meta.env.PROD`): `vite dev` has no `dist/sw.js`.
  The content pipeline runs in dev through `scripts/content-plugin.ts`.

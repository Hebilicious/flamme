# The Flamme docs app (`apps/docs`)

The documentation itself, as a Flamme application: its routes, layouts, route groups, page documents,
fragments, cache, local-first store and service worker are the framework's own, the way `apps/pokedex`
is. Every claim a reader can act on is written next to a check they can press, and the same check runs
in CI.

This app is the documentation. The retired VitePress site was deleted at the cutover, and with it the
last thing outside this project that the build read: every page is authored here, in `content/**`, and
the figures and site facts moved in beside it (`scripts/figures.mjs`, `content-source/site.mjs`). The
one page the retired site carried and this app does not is `switch-demo`, which documented that site's
own syntax switch rather than Flamme.

## Commands

From the repository root:

```bash
pnpm docs:build    # content + client + SSR + prerender + service worker
pnpm docs:serve    # the built app on http://127.0.0.1:4179
pnpm docs:dev      # vite dev (content regenerated on a markdown change)
pnpm docs:checks   # the proofs alone (test/checks.test.ts)
pnpm docs:api      # regenerate content/api-reference.md
```

The same work through the app package, which is what the root scripts call:

```bash
pnpm --filter @flamme/docs run dev          # vite dev (content regenerated on a markdown change)
pnpm --filter @flamme/docs run build        # content + client + SSR + prerender + service worker
pnpm --filter @flamme/docs run serve        # the built app on http://127.0.0.1:4179
pnpm --filter @flamme/docs run test         # the whole check suite
pnpm --filter @flamme/docs run checks       # the proofs alone (test/checks.test.ts)
pnpm --filter @flamme/docs run api-reference # regenerate content/api-reference.md
pnpm --filter @flamme/docs run typecheck    # vue-tsc
pnpm --filter @flamme/docs run fixtures     # recompile the proof project into src/proofs/fixtures/
pnpm --filter @flamme/docs run offline:check # the browser evidence (needs a build)
pnpm --filter @flamme/docs run interaction:check # client navigation, the content fade, sidebar order, CLS
pnpm --filter @flamme/docs run transition:check # the chrome's pixels across a route change, and the wait
pnpm --filter @flamme/docs run update:check # a rebuild reaching an open page, with no click
```

The same tasks through the task runner:

```bash
moon run docs-app:lint docs-app:typecheck docs-app:test docs-app:build --force
```

The browser checks (`offline:check`, `interaction:check`, `transition:check`, `update:check`) are app
scripts rather than moon tasks on purpose: each starts a server, drives a browser and must run against
a build that exists, not against a task graph. They bind `4179`, `4180`, `4182` and `4183`;
`DOCS_CHECK_PORT` moves the offline check's (and the two newer ones'), for a machine already serving
the built app, and `DOCS_CHECK_ROOT` points `transition:check` at another built tree so a before/after
comparison is two runs of the same script.

## Serving the built site

`pnpm docs:build` writes `apps/docs/dist`: every route is a directory with an `index.html`, so any
static host serves it. `pnpm docs:serve` starts `scripts/serve.ts` on
`http://127.0.0.1:4179`, which resolves a directory route such as `/proofs` to its `index.html` and
sends JavaScript with the content type the service worker needs; a production host has to do both.
The service worker needs HTTPS, or `localhost` for a local check.

## Layout

| Path                                                | What it is                                                                                                                                    |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `content/*.md`                                      | The documentation, one file per page. Front matter carries `title`, `group`, `order` and `slug`.                                              |
| `content-source/site.mjs`                           | The site facts: name, version, tagline, description, repository.                                                                              |
| `AUTHORING.md`                                      | The brief for a page: front matter, the `proof` fence, the voice, what stays out.                                                             |
| `src/pages/+layout.vue`, `+layout.gql`              | The chrome (header, search, sidebar, footer) and its `Chrome` document.                                                                       |
| `src/pages/index.vue`, `index/+page.gql`            | The landing page (`/`): hero, claims, live proof and section cards, then the `index` page's prose.                                            |
| `src/landing.ts`                                    | The three claims the landing page makes, each with the page and proof id that decide it.                                                      |
| `src/navigation.ts`                                 | Client navigation: link interception, prefetch on hover and viewport entry, the content fade, scroll.                                          |
| `src/pages/[slug].vue`, `[slug]/+page.gql`          | One documentation page and its `DocPage` document (title, group, prev/next).                                                                  |
| `src/pages/[slug]/(body)/…`                         | The prose **route group**: `DocBody`, rendered by `PageArticle`, plus its own `<RouterView />`.                                               |
| `src/pages/[slug]/(body)/(proofs)/…`                | The proofs **route group** nested in the body section: `DocProofs`, one `ProofCard` per proof.                                                |
| `src/components/**`                                 | `SiteHeader`, `SiteSearch`, `SiteNav`, `SiteFooter`, `SyncBadge`, `UpdatePrompt`, `PageArticle`, `ProofCard`, `ClaimCards`, `SectionCards`, `LiveProof`. Each declares its own fragment. |
| `src/styles.css`                                    | The whole theme: the orange-on-black-and-white palette, the type scale, the layout, the view-transition rules.                                 |
| `src/transport.ts`                                  | The local transport: executes a compiled selection against the content module.                                                                |
| `src/client.ts`                                     | `createDocsClient`: `createFlamme({ fetch, subscribe, plugins, keys, local, hydrate })`.                                                      |
| `src/proofs/**`                                     | The harness: types, host, registry, one check per claim, the probe components, the proof documents.                                           |
| `src/proofs/fixtures/**`                            | Generated: the proof project compiled by the real compiler. Pinned byte for byte by the checks.                                               |
| `src/proofs/fixtures/extensions/**`                 | Generated: the same documents as `.graphql`, emitted by the same compiler and compared with the `.gql` tree.                                  |
| `fixtures/proof-project/**`                         | The proof project's sources: a schema and four documents that use the list and pagination surface.                                            |
| `fixtures/extensions-project/**`                    | The same schema and documents under the `.graphql` extension: the subject of the extension proof.                                             |
| `src/sw.ts`                                         | Registration and the update path.                                                                                                             |
| `scripts/service-worker.ts`                         | The worker itself, as a template the build renders.                                                                                           |
| `scripts/build-content.ts`                          | The markdown pipeline and the search index.                                                                                                   |
| `scripts/figures.mjs`                               | The hand-written inline SVG sources a `::: diagram` block names.                                                                              |
| `scripts/api-rows.mjs`                              | Generates `content/api-reference.md` from the packages' export maps, and fails when the page is stale.                                        |
| `scripts/proof-fixtures.ts`                         | Compiles `fixtures/proof-project` and `fixtures/extensions-project` with the published CLI and writes both trees.                             |
| `scripts/build.ts`, `scripts/prerender.ts`          | The build and the prerender pass.                                                                                                             |
| `scripts/serve.ts`, `scripts/offline-check.ts`      | The static server and the offline browser check.                                                                                              |
| `scripts/interaction-check.ts`                      | The browser check for client navigation, the view transition, the sidebar order and CLS.                                                       |
| `.content/content.ts`, `.content/search-index.json` | Generated: the typed content module and the search index. Gitignored.                                                                         |
| `.flamme/**`                                        | Generated: artifacts, route table, cache keys. Gitignored.                                                                                    |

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

| Proof                                   | What it measures                                                                                                                                                                             |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `warm-cache-paints`                     | A cold read costs one request; a second client hydrated from its `serialize()` output answers with the same title and **0** requests.                                                        |
| `fragment-sees-cache-write`             | A mounted fragment child reports a value delivered by a second response, and the child's re-render adds no request.                                                                          |
| `partial-read-reports-partial`          | A record with some of a document's fields reports `partial` rather than pretending to be complete.                                                                                           |
| `masked-read-hides-parent-fields`       | The parent document sees `title`; the child fragment sees `slug` and cannot see `title`.                                                                                                     |
| `masked-read-is-compile-error`          | The compiled selections show which fields the child may not read; `vue-tsc` checks the `@ts-expect-error` read in `test/types.test-d.ts`.                                                    |
| `direct-selection-drops-optional-field` | A field gated on a false variable is absent, and the gated read costs no second request.                                                                                                     |
| `defer-renders-fallback-first`          | The first payload reports the label `pending` and the boundary renders its fallback; the patch fills the record without a refetch.                                                           |
| `when-filter-mismatch-keeps-list`       | A list written with `items(status: "active")` keeps its members when a mutation's `@when(status: $status)` resolves to `"archived"`, and gains the new one when it resolves to `"active"`.   |
| `fragment-page-joins-the-read`          | A mounted `usePaginatedFragment` holds the parent's page, sends the companion query for the next one, and the same masked read then holds both.                                              |
| `offline-write-replays-once`            | Offline: the write is queued with its optimistic note and no request is sent. After a reload: 1 pending. On reconnect: exactly 1 server write.                                               |
| `optimistic-write-visible-first`        | The optimistic note is readable from the cache while the transport is still holding the response, and the server's value replaces it.                                                        |
| `subscription-receives-frame`           | Two frames go through the client's own `subscribe` seam, the handle's data is the last one, and the record is in the cache.                                                                  |
| `subscription-runs-over-graphql-sse`    | One `POST` asks for an event stream, the streamed frame is the handle's data, and the record is in the cache.                                                                                |
| `persisted-query-sends-id-first`        | A persisted read sends the artifact's own `sha256` id alone first, then retries once with the document.                                                                                      |
| `one-request-per-navigation`            | A navigation to a page and its route group issues one request per document, and a return navigation issues none.                                                                             |
| `composition-one-request`               | A navigation that matches a layout, a page and two nested route groups issues **one** request, named after the deepest record's composed artifact, and no participant document is requested. |
| `graphql-document-is-typed`             | The `.graphql` copy of the proof project compiles to the same modules as the `.gql` one, differing only in the `// source:` line.                                                            |
| `ssr-renders-a-route`                   | The render entry produces the route's markup, and a client hydrated from its payload reads the document with a transport that throws.                                                        |
| `hydration-keeps-the-cache`             | The payload the server serialized is the cache the second client starts from.                                                                                                                |
| `client-plugin-sees-request`            | A client plugin sees a real request's `start` and `end`, and sees nothing for a cache hit.                                                                                                   |
| `transport-failure-is-network-error`    | A rejecting transport becomes a `NetworkError` with `FLM3001` and the original failure as its `cause`.                                                                                       |
| `flamme-check-reports-error`            | A broken document fails the check with its code, its file, its line and its column.                                                                                                          |
| `flamme-check-exit-code`                | `flamme check` exits 1 on a project with a broken document and 0 on a clean one, run through the published binary.                                                                           |
| `flamme-check-json-diagnostic`          | `flamme check --json` prints one record per diagnostic with a code, a severity, a file, a line and a column.                                                                                 |
| `effect-program-runs-a-query`           | A query as an Effect program answers with the data a direct read of the same document sees.                                                                                                  |
| `every-registered-check-passes`         | Every check above, in one verdict, for the proofs page's own button.                                                                                                                         |

## The check suite

| File                          | What it checks                                                                                                                                                                                                                                                                                      |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test/checks.test.ts`         | Every proof, in CI, plus the registry invariants.                                                                                                                                                                                                                                                   |
| `test/api-reference.test.ts`  | The API reference: the page is what the packages generate, every package and subpath entry has its own section, and no symbol carries two rows.                                                                                                                                                     |
| `test/content.test.ts`        | The pipeline: the shipped module is coherent and `renderMarkdown` still renders callouts, figures, style switches and proofs.                                                                                                                                                                       |
| `test/docs.test.ts`           | The content-level rules: every page exists and every retired route but the syntax-switch one resolves, every proof names a registered check, no page names internal process, the generated banner rule, the offline guarantee, the search index, and every documented API name exists in a package. |
| `test/transport.test.ts`      | The local transport: arguments, fragments, the unknown-root-field error.                                                                                                                                                                                                                            |
| `test/sidebar-order.test.ts`  | The reading order: the content module and the sidebar `src/entry-server.ts` renders both follow the front matter's `group`, `order` and title, with the front matter parsed here as an oracle.                                                                                                      |
| `test/landing.test.ts`        | The landing page: every claim names a proof the content declares and anchors, the hero/claims/live proof/cards render, and the page has exactly one `h1`.                                                                                                                                           |
| `test/service-worker.test.ts` | The worker's promises, against the exact string `dist/sw.js` is made of: precache before activation, immediate activation, claim and announce, cache-first answers, and the version handshake.                                                                                                     |
| `test/transition.test.ts`     | The source-level guard on the transition: nothing is named for a view transition, nothing starts one, the fade animates only the content area, and every page carries the build tag.                                                                                                                |
| `test/types.test-d.ts`        | The compile-time half of the masking proof, checked by `vue-tsc`.                                                                                                                                                                                                                                   |

## Client navigation, transitions and layout shift

Every link the markdown pipeline renders is a plain `<a href>`, so `src/navigation.ts` is what makes
the app a single-page app: one delegated click listener routes a same-origin link through
`router.push` (a modified click, a new-tab target, a `download`, an external URL, a file with an
extension and a bare fragment stay the browser's), the target's lazy route components are imported on
hover and on viewport entry, and the route change fades the content area in through the Web Animations
API once the new page is in the DOM.

Nothing is snapshotted, and that is the point. The app used the View Transitions API first, with
`view-transition-name` on the top bar, the sidebar, the footer and `main.doc`, and it was wrong: a
view transition paints from bitmaps, the sidebar and the document are scroll containers, and the
bitmap of a scrolled container is taken at one offset and then cross-faded into another. The reader
saw the list's highlight painted twice and, when the offsets differed, the wrong part of the list.
`transition:check` captures the sidebar's box from the browser's own screencast, frame by frame, and
asks of every frame whether it is the sidebar as it was before the click or as it is after it: with
the names in place, ten frames of a twelve-frame route change showed a state that never existed on
the page; with them gone, none does. `prefers-reduced-motion` skips the fade.

The layout is fixed before the first paint, which is what keeps CLS at zero. `index.html` carries the
critical styles (the tokens, the type metrics and the shell's layout), `vite.config.ts` sets
`cssCodeSplit: false` so the whole stylesheet is one render-blocking file instead of one async chunk
per component, no webfont is loaded so no font can swap its metrics, `main.doc` reserves its height,
and the theme toggle renders both labels with the stylesheet choosing one, so hydration never
changes text. `interaction:check` measures it in a browser: the throttled cold load of `/` was
**1.7533 CLS** before this work (two shifts of 0.8767, from the async component stylesheets arriving
after the first paint) and **0.0000** after, for the cold load and for each of four client
navigations.

## The look

Orange on black and white, from the flame: `--accent` is the readable orange (4.9:1 on white),
`--accent-bright` is for fills and rules, and the dark theme lifts both on a near-black page. Both
themes are one token block each in `src/styles.css`; the code blocks, the tables, the sidebar, the
top bar, the cards and the proofs all read those tokens, the figure SVGs follow them, and focus rings
are `:focus-visible` on `--accent-bright`.

## The offline mechanism

Two layers, with different jobs.

**The service worker** (`dist/sw.js`, rendered from `scripts/service-worker.ts`) owns the shell. On
install it reads `dist/precache-manifest.json`, fetches every file into `flamme-docs-<version>` and
then activates at once (`skipWaiting`): `addAll` rejects on the first file it cannot fetch, a rejected
install never activates, and activation deletes the previous build's cache, so taking over early can
never hand a reader a half-cached version. On activate it deletes every other `flamme-docs-*` cache,
claims the open pages and tells them its version. On fetch it answers a navigation from the cache
first, and any other same-origin GET from the cache first, filling it on a miss. The version is a hash
of every precached byte, so a changed byte is a new cache. The search index is one of the precached
files, so search works with the network off.

Nothing waits for a click. Every page carries the version it was rendered from, in the `flamme-build`
meta tag (`scripts/prerender.ts` stamps it, computing the version with that tag normalised back to its
placeholder so it does not depend on itself), and `src/sw.ts` compares it with the version its
controller answers on a message channel. A page whose markup came from an older build than its worker
reloads itself once; a page that is already running the worker's build is left alone. The page also
asks for an update at boot, after every route change and when a hidden page becomes visible, because a
client-side route change never goes near `sw.js`. `update:check` proves the whole path against a
rebuilt tree: a changed sentence, every chunk whose bytes changed renamed with a fresh hash and every
reference following it, and the reader's reload landing on the new build in about a second and a half.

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

`scripts/build-content.ts` reads `content/**/*.md`, one page per file, and writes `.content/content.ts`
(a typed `ContentModule`, `src/content-model.ts`) plus `.content/search-index.json`:

- `marked` lexes the markdown; the pipeline renders it token by token, so it can group things markdown
  alone cannot express;
- every fence is highlighted with **Shiki at build time**, both themes on every token
  (`--shiki-light` / `--shiki-dark`), so the reader's browser loads no highlighter and no CDN;
- `::: note|tip|warning|danger` callouts and `::: diagram <figure>` figures (drawn by
  `scripts/figures.mjs`) keep working;
- a ```proof block becomes a `Proof` in the page's content;
- relative `*.md` links are rewritten to the app's routes;
- headings get anchors matching the retired site's rules, so an in-page link that resolved there still
  resolves, and every heading becomes an outline entry.

An unknown fence language, an unknown figure or a malformed proof block fails the build. The app then
reads the content **through Flamme**: `schema.graphql` describes it, `src/pages/**` declares documents
against it, and `src/transport.ts` resolves each compiled selection against the module. There is no
endpoint, no `/graphql`, and nothing to fetch.

## The cutover that produced this app

The retired VitePress site is gone, and so is every path that named it:

- the site facts and the figures moved in: `content-source/site.mjs` and `scripts/figures.mjs`, both
  this project's own, named as inputs of the `content` task. The retired page table was dropped rather
  than moved: every page's front matter already carried the title, the group, the order and the slug;
- every page was already authored under `content/**`, so the cutover added no prose; the retired
  `switch-demo` page was dropped, because it documented that site's own syntax switch;
- `DROPPED_SLUGS` and the shadowed-source report went with the second page table they existed for;
- `docs/` was deleted, and the five root `docs:*` scripts became the app's own commands
  (`docs:build`, `docs:serve`, `docs:dev`, `docs:checks`, `docs:api`).

A reader's bookmark keeps resolving: the retired site served 22 routes, this app serves 21 of them at
the same paths plus its own `/proofs` and `/offline`. `test/docs.test.ts` pins that list.

## Notes and limitations

- **There is one compiler.** `flamme.config.ts` pins nothing: the Rust compiler is what the CLI, the
  Vite plugin and this app's codegen run, and the composed route documents the app ships are emitted by
  it. A checkout without the built native module fails the run with `FLM2002` and the build command.
- **`vue-tsc` is checked against the packages' built types** (`tsconfig.json` maps `@flamme/*` to
  `packages/*/dist/*.d.ts`), not their sources. `moon run docs-app:typecheck` builds them through
  `docs-app:codegen`'s `^:build` first.
- **The SSR proof prefers the built entry.** It imports `dist-ssr/entry-server.js` when the build has
  run and falls back to `src/entry-server.ts`, so `moon run docs-app:test` works with or without one.
- **The CLI proofs run the published binary**, in a child process, against a project written into a
  temporary directory. In a browser they report that the claim is CI's to hold rather than failing.
- **The service worker is production-only** (`import.meta.env.PROD`): `vite dev` has no `dist/sw.js`.
  The content pipeline runs in dev through `scripts/content-plugin.ts`.
- **Per-page content chunks are the next step.** The content module is 1.3 MB of source in the main
  chunk, because every page's HTML is in the bundle the transport resolves against. A per-page dynamic
  import in `src/transport.ts`, or a static per-page JSON asset fetched through the service worker,
  should land before the app carries more prose than it does today.
- **The retired site's dependencies are gone.** `vitepress` was removed outright, and `marked`
  (`18.0.12`) and `shiki` (`1.29.2`) are this app's own devDependencies: the content pipeline
  (`scripts/build-content.ts`) and `test/content.test.ts` are the only importers.

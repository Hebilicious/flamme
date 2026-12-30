# The Flamme docs app (`apps/docs`)

The documentation itself, as a Flamme application: its routes, layouts, page documents,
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
moon run docs-app:dev                 # vite dev (content regenerated on a markdown change)
moon run docs-app:build               # content + client + SSR + prerender + service worker
moon run docs-app:serve               # the built app on http://127.0.0.1:4179
moon run docs-app:deploy              # deploy apps/docs/dist to https://flamme.hebilicious.workers.dev
moon run docs-app:deploy-preview      # deploy apps/docs/dist as a Cloudflare Worker Preview
moon run docs-app:test                # the whole check suite
moon run docs-app:checks              # the proofs alone (test/checks.test.ts)
moon run docs-app:api-reference-write # regenerate content/api-reference.md and content/api-reference/*.md
moon run docs-app:errors-sync         # verify content/errors/FLM*.md against compiler and runtime sources
moon run docs-app:typecheck           # vue-tsc
moon run docs-app:fixtures            # recompile the proof project into src/proofs/fixtures/
moon run docs-app:offline-check       # the browser evidence (needs a build)
moon run docs-app:update-check        # a rebuild reaching an open page, with no click
```

Run all verification tasks together:

```bash
moon run docs-app:lint docs-app:typecheck docs-app:test docs-app:build --force
```

The browser checks (`offline-check` and `update-check`) serve the existing build. Run them after
`docs-app:build`. Use `DOCS_CHECK_PORT` to override port 4179 for the offline check and
`DOCS_UPDATE_PORT` to override port 4183 for the update check.

## Serving the built site

`moon run docs-app:build` writes `apps/docs/dist`: every route is a directory with an `index.html`, so any
static host serves it. `moon run docs-app:serve` starts `scripts/serve.ts` on
`http://127.0.0.1:4179`, which resolves a directory route such as `/proofs` to its `index.html` and
sends JavaScript with the content type the service worker needs; a production host has to do both.
The service worker needs HTTPS, or `localhost` for a local check.

## Deployment

Cloudflare Workers Builds deploys `apps/docs` automatically to `https://flamme.hebilicious.workers.dev`
when commits land on `main` and publishes branch previews at
`https://<branch>-flamme.hebilicious.workers.dev` for pull requests.

- `cloudflare.config.ts` defines the `flamme` Worker (`src/worker.ts`) with an `ASSETS` binding
  (`htmlHandling: 'drop-trailing-slash'`, `notFoundHandling: 'none'`, and `runWorkerFirst`
  excluding static assets, `/llms.txt`, `/llms-full.txt`, `/robots.txt`, and `/sitemap.xml`).
  Static files are served from Cloudflare edge assets; `/api/graphql` and `/api/graphql/sse`
  invoke `handleGraphqlRequest`; documentation routes negotiate `Accept: text/markdown` via
  `src/markdown-negotiation.ts` (returning `Vary: Accept`); direct `.md` endpoints pass through
  the Worker so existing files serve UTF-8 Markdown while unknown `.md` paths return real HTTP
  404 plain-text responses instead of 0-byte edge misses; and unknown HTML paths return real HTTP
  404 responses instead of soft-200 homepage HTML.
- `scripts/build.ts` emits Cloudflare Build Output Specification v1 (`.cloudflare/output/v1/`) with
  a self-contained Worker bundle and static assets for `cf deploy --prebuilt` and
  `cf previews deploy --prebuilt`.
- `public/_headers` caches content-hashed `/assets/*` files for one year (`immutable`), marks
  `/sw.js` and `/precache-manifest.json` as `no-cache, no-store, must-revalidate`, and sets UTF-8
  `Content-Type` headers for `/*.md` (which matches root and nested `.md` routes in Cloudflare
  Assets), `/llms.txt`, `/llms-full.txt`, `/robots.txt`, and `/sitemap.xml`.
- `scripts/cloudflare-workers-builds.sh` is the Workers Builds entrypoint run from the repository root (`build` and
  `deploy` on `main`; `preview-build` and `preview` on non-main branches). It installs `proto`,
  `rustup` (for `core:native` during builds), workspace dependencies, and runs the corresponding Moon
  task (`docs-app:build`, `docs-app:deploy`, or `docs-app:deploy-preview`).
- Local deploys require `CLOUDFLARE_ACCOUNT_ID` and an authenticated `cf` session (`moon run docs-app:build docs-app:deploy-preview`
  builds and uploads a branch preview without changing production).

## Layout

| Path                                                | What it is                                                                                                                                                                                                                                                                                                       |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `content/*.md`                                      | The documentation, one file per page. Front matter carries `title`, `group`, `order` and `slug`.                                                                                                                                                                                                                 |
| `content-source/site.mjs`                           | The site facts: name, version, tagline, description, repository.                                                                                                                                                                                                                                                 |
| `AUTHORING.md`                                      | The brief for a page: front matter, the `proof` fence, the voice, what stays out.                                                                                                                                                                                                                                |
| `src/pages/+layout.vue`, `+layout.gql`              | The chrome (header, search, sidebar, footer) and its `Chrome` document.                                                                                                                                                                                                                                          |
| `src/pages/+page.vue`, `+page.gql`                  | The homepage shows the 3D Sun, six interactive studios and the Explore further links.                                                                                                                                                                                                                            |
| `src/landing.ts`                                    | The three claims the landing page makes, each with the page and proof id that decide it.                                                                                                                                                                                                                         |
| `src/navigation.ts`                                 | Client navigation: link interception, prefetch on hover and viewport entry, view transitions and scroll.                                                                                                                                                                                                         |
| `src/pages/[slug]/+page.vue`, `[slug]/+page.gql`    | One documentation page and its `DocPage` document (title, group, prev/next, `...ArticleBody`, `...ProofCard`).                                                                                                                                                                                                   |
| `src/components/LinkedFrom.vue`, `LinkedFrom.gql`   | The "Linked from" region: a **component-owned query**, read with `useQuery(LinkedFrom, { slug })` in its own request.                                                                                                                                                                                            |
| `src/components/**`                                 | `SiteHeader`, `SiteSearch`, `SiteNav`, `SiteFooter`, `SyncBadge`, `PageArticle`, `ProseBody`, `FloatingPopovers`, `ProofCard`, `ProofLab`, `ProofResult`, `ProofText`, `LinkedFrom`, `SolarScene`, `FragmentStudio`, `RouteStudio`, `CacheStudio`, `PrismConsole`, `SourceCode`.                                 |
| `cssforge.config.ts`, `src/styles/`                 | CSS Forge Solar Observatory design tokens (`virtual:cssforge.css`) and minimal global defaults/primitives (`base.css`); all prose, popover, diagram, benchmark, index, and page styles live in their owning Vue SFCs (`ProseBody.vue`, `FloatingPopovers.vue`, `PageArticle.vue`, and `src/pages/**/+page.vue`). |
| `src/transport.ts`                                  | The local transport: executes a compiled selection against the content module.                                                                                                                                                                                                                                   |
| `src/client.ts`                                     | `createDocsClient`: `createFlamme({ fetch, subscribe, plugins, keys, local, hydrate })`.                                                                                                                                                                                                                         |
| `src/proofs/**`                                     | The harness: types, host, registry, one check per claim, the probe components, the proof documents.                                                                                                                                                                                                              |
| `src/proofs/fixtures/**`                            | Generated: the proof project compiled by the real compiler. Pinned byte for byte by the checks.                                                                                                                                                                                                                  |
| `src/proofs/fixtures/extensions/**`                 | Generated: the same documents as `.graphql`, emitted by the same compiler and compared with the `.gql` tree.                                                                                                                                                                                                     |
| `fixtures/proof-project/**`                         | The proof project's sources: a schema and four documents that use the list and pagination surface.                                                                                                                                                                                                               |
| `fixtures/extensions-project/**`                    | The same schema and documents under the `.graphql` extension: the subject of the extension proof.                                                                                                                                                                                                                |
| `src/sw.ts`                                         | Registration and the update path.                                                                                                                                                                                                                                                                                |
| `scripts/service-worker.ts`                         | The worker itself, as a template the build renders.                                                                                                                                                                                                                                                              |
| `scripts/sw-policy.ts`                              | The worker's policy: the content-hash pattern and the generation constants the template interpolates.                                                                                                                                                                                                            |
| `scripts/build-content.ts`                          | The markdown pipeline, search index, `/llms.txt`, `/llms-full.txt`, `/<slug>.md`, `/errors/<CODE>.md`, `/api-reference/<pkg>.md`, `/robots.txt`, and `/sitemap.xml`.                                                                                                                                             |
| `scripts/figures.mjs`                               | The hand-written inline SVG sources a `::: diagram` block names.                                                                                                                                                                                                                                                 |
| `scripts/api-rows.ts`                               | Generates `content/api-reference.md` and `content/api-reference/*.md` from the packages' export maps, and fails when any page is stale.                                                                                                                                                                          |
| `scripts/errors-sync.ts`                            | Extracts emitted `FLMxxxx` codes, channels, and message templates from `crates/flamme-core` and `packages/**`, and fails when `content/errors/FLM*.md` drifts.                                                                                                                                                   |
| `scripts/proof-fixtures.ts`                         | Compiles `fixtures/proof-project` and `fixtures/extensions-project` with the published CLI and writes both trees.                                                                                                                                                                                                |
| `scripts/build.ts`, `scripts/prerender.ts`          | The build and the prerender pass.                                                                                                                                                                                                                                                                                |
| `scripts/serve.ts`, `scripts/offline-check.ts`      | The static server and the offline browser check.                                                                                                                                                                                                                                                                 |
| `scripts/update-check.ts`                           | The browser check for the update path: two deploys, the grace, the purge bound and offline after an update.                                                                                                                                                                                                      |
| `.content/content.ts`, `.content/search-index.json` | Generated: the typed content module and the search index. Gitignored.                                                                                                                                                                                                                                            |
| `.flamme/**`                                        | Generated: artifacts, route table, cache keys. Gitignored.                                                                                                                                                                                                                                                       |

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
check and that no registered check is unnamed, so neither side can drift. 27 checks back 27 proof
blocks, with every proof block's `id` matching its registered `check` name.

Two of the checks are about the list and pagination surface, whose compiler half only exists in Node:
the fixture project under `fixtures/proof-project/` is compiled by the **published CLI** into
`src/proofs/fixtures/`, and the checks import those modules. The browser drives the same compiled
artifacts. `fixtures/extensions-project/` is the same schema and documents under `.graphql`, compiled
into `src/proofs/fixtures/extensions/`, and the extension proof compares the two trees: the only line
that may differ is the `// source:` comment. CI additionally recompiles both projects and compares
every module byte for byte, so a fixture that no longer matches the compiler fails the suite rather
than proving an older compiler's behaviour.
Regenerate with `moon run docs-app:fixtures` after any change to the fixture sources, the
schema or the emitter.

| Proof                                   | What it measures                                                                                                                                                                           |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `warm-cache-paints`                     | A cold read costs one request; a second client hydrated from its `serialize()` output answers with the same title and **0** requests.                                                      |
| `fragment-sees-cache-write`             | A mounted fragment child reports a value delivered by a second response, and the child's re-render adds no request.                                                                        |
| `partial-read-reports-partial`          | A record with some of a document's fields reports `partial` rather than pretending to be complete.                                                                                         |
| `masked-read-hides-parent-fields`       | The parent document sees `title`; the child fragment sees `slug` and cannot see `title`.                                                                                                   |
| `masked-read-is-compile-error`          | The compiled selections show which fields the child may not read; `vue-tsc` checks the `@ts-expect-error` read in `test/types.test-d.ts`.                                                  |
| `direct-selection-drops-optional-field` | A field gated on a false variable is absent, and the gated read costs no second request.                                                                                                   |
| `defer-renders-fallback-first`          | The first payload reports the label `pending` and the boundary renders its fallback; the patch fills the record without a refetch.                                                         |
| `when-filter-mismatch-keeps-list`       | A list written with `items(status: "active")` keeps its members when a mutation's `@when(status: $status)` resolves to `"archived"`, and gains the new one when it resolves to `"active"`. |
| `fragment-page-joins-the-read`          | A mounted `usePaginatedFragment` holds the parent's page, sends the companion query for the next one, and the same masked read then holds both.                                            |
| `offline-write-replays-once`            | Offline: the write is queued with its optimistic note and no request is sent. After a reload: 1 pending. On reconnect: exactly 1 server write.                                             |
| `optimistic-write-visible-first`        | The optimistic note is readable from the cache while the transport is still holding the response, and the server's value replaces it.                                                      |
| `subscription-receives-frame`           | Two frames go through the client's own `subscribe` seam, the handle's data is the last one, and the record is in the cache.                                                                |
| `subscription-runs-over-graphql-sse`    | One `POST` asks for an event stream, the streamed frame is the handle's data, and the record is in the cache.                                                                              |
| `persisted-query-sends-id-first`        | A persisted read sends the artifact's own `sha256` id alone first, then retries once with the document.                                                                                    |
| `one-request-per-navigation`            | A navigation to a page issues one request for the route's document, and a return navigation issues none.                                                                                   |
| `composition-one-request`               | A navigation that matches a layout and a page issues **one** request, named after the deepest record's composed artifact, and no participant document is requested.                        |
| `component-query-owns-its-request`      | A region whose data no loader selected sends its own `LinkedFrom` request with the page's slug, renders its own loading state, and is absent from the route's document.                    |
| `graphql-document-is-typed`             | The `.graphql` copy of the proof project compiles to the same modules as the `.gql` one, differing only in the `// source:` line.                                                          |
| `ssr-renders-a-route`                   | The render entry produces the route's markup, and a client hydrated from its payload reads the document with a transport that throws.                                                      |
| `hydration-keeps-the-cache`             | The payload the server serialized is the cache the second client starts from.                                                                                                              |
| `client-plugin-sees-request`            | A client plugin sees a real request's `start` and `end`, and sees nothing for a cache hit.                                                                                                 |
| `transport-failure-is-network-error`    | A rejecting transport becomes a `NetworkError` with `FLM3001` and the original failure as its `cause`.                                                                                     |
| `flamme-check-reports-error`            | A broken document fails the check with its code, its file, its line and its column.                                                                                                        |
| `flamme-check-exit-code`                | `flamme check` exits 1 on a project with a broken document and 0 on a clean one, run through the published binary.                                                                         |
| `flamme-check-json-diagnostic`          | `flamme check --json` prints one record per diagnostic with a code, a severity, a file, a line and a column.                                                                               |
| `effect-program-runs-a-query`           | A query as an Effect program answers with the data a direct read of the same document sees.                                                                                                |
| `every-registered-check-passes`         | Every check above, in one verdict, for the proofs page's own button.                                                                                                                       |

## The check suite

| File                          | What it checks                                                                                                                                                                                                                                                                                      |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test/checks.test.ts`         | Every proof, in CI, plus the registry invariants.                                                                                                                                                                                                                                                   |
| `test/api-reference.test.ts`  | The API reference: the hub and per-package pages match what the packages generate, every package and subpath entry has its own section, signatures have no truncation or leaked bodies, and colliding names across packages are qualified.                                                          |
| `test/errors.test.ts`         | The error catalog: code parity, channel/severity parity, and message-template sync against `crates/flamme-core` and `packages/**`, plus synthetic drift detection.                                                                                                                                  |
| `test/content.test.ts`        | The pipeline: the shipped module is coherent and `renderMarkdown` still renders callouts, figures, style switches and proofs.                                                                                                                                                                       |
| `test/docs.test.ts`           | The content-level rules: every page exists and every retired route but the syntax-switch one resolves, every proof names a registered check, no page names internal process, the generated banner rule, the offline guarantee, the search index, and every documented API name exists in a package. |
| `test/transport.test.ts`      | The local transport: arguments, fragments, the unknown-root-field error.                                                                                                                                                                                                                            |
| `test/landing.test.ts`        | The landing page: every claim names a proof the content declares and anchors, the lab lists browser checks, the wire trace distinguishes HTTP and custom transports, and each page has the right navigation.                                                                                        |
| `test/http.test.ts`           | Markdown content negotiation (`Accept: text/markdown`), Cloudflare Worker `ASSETS` routing and 404s, and `scripts/serve.ts` HTTP status and content-type checks.                                                                                                                                    |
| `test/service-worker.test.ts` | The worker's promises, against the exact string `dist/sw.js` is made of: precache before activation, immediate activation, claim and announce, the strategy per asset class, online 404 passthrough, the grace and the purge bound.                                                                 |
| `test/sw-update.test.ts`      | The page's half: the version handshake in jsdom, the reload-once bound, the arriving-worker case, the waiting worker released, and the reload deferred to `load`.                                                                                                                                   |
| `test/types.test-d.ts`        | The compile-time half of the masking proof, checked by `vue-tsc`.                                                                                                                                                                                                                                   |

## Solar Observatory

The homepage pairs a procedural WebGPU Sun (`SolarScene.vue` and `src/sun.ts`) with six interactive
studios. The server renders a spiral of gas around a protostar. The first GPU frame fades in over
that SVG. Without either GPU backend the SVG stays visible. Reduced motion freezes the Sun and
the stars in `AmbientBackdrop.vue` on every route.

- `FragmentStudio.vue` renders a Vue profile. Hover over or select `UserHeader`, `RepoList` or
  `StarButton` to inspect its fragment. Toggle profile fields, change the `first` argument or star a repository to
  see the count update optimistically. **Load more** switches to the fixed-size `@paginate` example.
  It appends a page and shows the simulated companion request without fetching the parent again.
  The TypeScript worker (`src/mask-check.ts`) checks the selected fields and reports `TS2339` when
  `UserHeader` tries to read a login that only the parent selected.
- `RouteStudio.vue` simulates three sequential loads against one composed route load. The waterfall
  takes the operation name from the generated `$flamme/routes` record. Adjust the simulated latency,
  revisit a cached route for a zero-request paint or clear all three routes to start cold. In the
  docs app itself, the route composes `Chrome` and `DocPage`. The `LinkedFrom` component owns a
  separate query.
- `CacheStudio.vue` simulates three conversations. Each thread and its sidebar preview read the same
  records from an isolated Flamme cache. New messages appear in an optimistic layer. The send delay
  starts at 300 ms and ranges from 100 to 1,500 ms. The simulator saves messages and their channels
  in `localStorage`. One outbox replays them in send order across channels on reconnect. Rejection
  removes the message from both views and shows a rollback notice in its original channel.
  If storage is unavailable, the outbox lives in memory.

`ProofLab.vue` keeps the selected proof in view during a batch. Online, `scripts/serve.ts` mounts
the Web-Standard `handleGraphqlRequest` handler (`src/graphql-handler.ts`, bundled into
`dist-ssr/entry-server.js`) at `GET|POST /api/graphql` and `POST /api/graphql/sse`, and `sw.js`
bypasses `/api/**` completely. Both the live website (`src/main.ts`, via `src/http-transport.ts`)
and live proofs share that same HTTP transport when online, and cache/hydration proofs
(`warm-cache-paints`, `one-request-per-navigation`, `hydration-keeps-the-cache`) run directly
against the mounted website's `FLAMME_KEY` client and embedded `globalThis.flammeHydrate` payload so
warm hits emit zero requests in DevTools Network. Open **DevTools → Network** and filter for
`/api/graphql` to inspect genuine server HTTP requests and full JSON or `text/event-stream`
responses, including APQ persisted query misses (`PersistedQueryNotFound`) and retries. Client-only
seams (`@defer` latches, injected network failures, and custom `SubscribeFn` tests) run in memory
and label themselves `harness` rather than faking HTTP calls. Offline, the website and proofs fall
back to the bundled local executor (`local`). The wire trace renders GraphQL queries as formatted
multi-line GraphQL alongside pretty-printed JSON variables, extensions, and response bodies with
UTF-8 byte counts. Cache hits skip transport entirely.

`src/observatory.ts` drives the 3D sun and the HTML-in-Canvas prism glass console (`PrismConsole.vue`)
using the shared WebGPU and WebGL2 passes in `brand/hero/src/gpu`. WebGPU renders the interactive
drag-to-orbit 3D sun; when hardware WebGPU is unavailable, a static WebGL2 fallback frame is drawn
and drag controls are disabled. Browsers with HTML-in-Canvas can upload DOM surfaces directly as GPU
textures while keeping the underlying HTML accessible without a GPU. Figures pause when offscreen or
hidden, and `prefers-reduced-motion: reduce` draws a single static frame and disables transitions.

The header switches between obsidian and alabaster. `index.html` reads `flamme-docs-theme` before
paint and defaults to dark. The service worker precaches Manrope (Latin variable font from
Fontsource, SIL Open Font License in `public/manrope-LICENSE.txt`). The generated content module
imports one chunk per navigation section, so a prose edit can reuse the other sections.

Docs and Guides each have their own sidebar. Both navigation and the article outline collapse on
narrow screens. API reference keeps a sticky package outline. Live proofs and Benchmarks use a
centered 66rem column with prose limited to 48rem. Explore further links to Getting started, Live
proofs and Client benchmarks. Every page ends with the sync status and project links.

**Copy** copies the current example or the commands for the selected package manager. **Copy agent
prompt** on the homepage and in the Getting started agent-prompt banner (`::: agent-prompt`) copies
the same step-by-step setup prompt from `src/agent-prompt.ts`.

`src/navigation.ts` prefetches on hover and viewport entry. Internal links and search results use the
router. Where view transitions are available, the new page fades in over the previous page. A
fragment scrolls into view below the sticky header.

## The cache and update model

Two layers, with different jobs. **The service worker** (`dist/sw.js`, rendered from
`scripts/service-worker.ts`) owns the build's bytes: the shell, every route, the chunks, the
stylesheet, the search index and the favicon. **`@flamme-graphql/local`** owns the data: the app's client is
built with `local`, so `await flamme.ready` restores the durable snapshot before the router exists, a
warm load paints from the device, and a write made offline is queued, visible optimistically and
replayed once when connectivity returns.

### The strategy per asset class

| Class                                              | Example                                      | Strategy                                                                                                                             | Why it is safe                                                                                                                             | On a version change                                                                                                                               |
| -------------------------------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Content-hashed chunk, stylesheet, sprite or font   | `/assets/index-Bd3xY9z1.js`                  | **cache-first**: the current generation, then the grace generation, then the network                                                 | the name _is_ the content hash, so the bytes under it are the bytes the asking document named                                              | the build renames every chunk whose bytes changed; a page that has not reloaded finds the names its markup still asks for in the grace generation |
| Prerendered HTML, one file per route               | `/`, `/proofs`, `/index.html`                | **network-first**, revalidated with `fetch(request, { cache: 'no-cache' })`; this generation's copy, then the shell, as the fallback | markup changes under its own URL, so a cached copy may be a previous build's                                                               | the next navigation revalidates and gets the deployed build; offline, the page is the build the controller runs                                   |
| The search index                                   | `/search-index.json`                         | **network-first**, this generation's copy as the fallback                                                                            | it is rewritten by every content change under the same URL                                                                                 | the palette revalidates on first open; offline it searches the build the controller runs                                                          |
| Sprite or icon from `public/`                      | `/favicon.svg`                               | **network-first**, this generation's copy as the fallback                                                                            | its name carries no hash                                                                                                                   | revalidated                                                                                                                                       |
| The shell, and offline fallback for unknown routes | `/index.html`                                | as the prerendered HTML; online 404 navigations pass through unchanged, while offline navigations fall back to `/index.html`         | as the prerendered HTML                                                                                                                    | as the prerendered HTML                                                                                                                           |
| The worker's manifest                              | `/precache-manifest.json`                    | never precached; read once per install with `cache: 'no-store'`                                                                      | a manifest read from a cache could name a previous build's files                                                                           | it is read at install, and the install is what defines the generation                                                                             |
| The worker                                         | `/sw.js`                                     | registered with `updateViaCache: 'none'`, never precached                                                                            | it is what does the caching                                                                                                                | its bytes carry the version, so any changed byte changes the worker: that difference is what the browser's update check sees                      |
| Optional progressive GPU hero textures             | `/hero/data.webp`, `/hero/clean.{avif,webp}` | network-only, never precached                                                                                                        | skipped on install so reduced-motion and non-GPU readers never download GPU textures; offline falls back to the precached still hero plate | fetched directly on GPU-enabled online sessions                                                                                                   |
| Anything else the page asks for                    | a `/graphql` GET                             | answered, never cached                                                                                                               | the precache manifest names every offline-required build file, so a miss is runtime data or an optional progressive asset                  | nothing to change                                                                                                                                 |

Two rules make the table total, and both are checked:

- **cache-first only for a content-hashed URL.** `scripts/sw-policy.ts` owns the pattern
  (`isContentHashed`, `strategyFor`) and the emitted worker interpolates it, so the pattern the guard
  asserts and the pattern the worker runs cannot drift. The guard runs over the URLs `precacheUrls`
  produces, which is the function that writes the manifest, and over the last build's manifest when one
  is on disk;
- **the worker never caches a runtime response.** A miss is a URL the build did not produce, so writing
  it would put bytes no build vouches for into a generation cache.

### The update sequence

1. **A build writes the tree.** `vite build` emits the content-hashed chunks and the stylesheet;
   `scripts/prerender.ts` renders every route to `dist/<route>/index.html` and copies the search index
   in; `scripts/precache.ts` hashes every file the worker will own (with the `flamme-build` tag
   normalised back to its placeholder, so the version does not depend on itself) into
   `flamme-docs-<version>`, stamps that version into every page, and writes `precache-manifest.json` and
   `sw.js`.
2. **The browser looks for the worker.** `src/sw.ts` registers `/sw.js` with `updateViaCache: 'none'`
   and calls `registration.update()` at boot, after every client-side route change and whenever a hidden
   page becomes visible, because a client-side route change never goes near `sw.js`.
3. **The new worker installs.** It reads the manifest `no-store` and `cache.addAll`s every file into
   `flamme-docs-<version>`. `addAll` rejects on the first file it cannot fetch, a rejected install never
   activates, and `skipWaiting` runs only after that: a reader is never handed a half-cached build.
4. **It activates, purges and claims.** `activate` keeps the current generation and the one before it,
   deletes every older one, records what it kept, claims the open pages, and posts its version to each of
   them. A worker that ends up waiting anyway - the browser defers an activation that lands while a
   navigation is in flight - is released by the page that is open: `releaseWaiting` posts the same
   message the retired update button did. A waiting worker would be a reader stuck on the previous build
   with the previous build's cache.
5. **A page that is a build behind reloads itself.** The page compares the version in its own
   `flamme-build` meta tag with the one its controller answers over a message channel: at boot, on
   `controllerchange`, and on the worker's message. A mismatch reloads once, recorded in session storage,
   so a deploy whose HTML never reaches the reader cannot loop them. A _boot-time_ mismatch asks the
   workers on their way in first, and waits for one that is still installing: a navigation that raced a
   deploy is answered with the newest bytes while that build's worker is still precaching, and a page
   that is already the newest build must not reload. The reload itself waits for the document's `load`
   event, so it never interrupts the load the reader is waiting for.
6. **The reader lands on the new build.** The reloaded document carries the new version, its chunks are
   the ones the new manifest names, and the cache it came from is named after the version its controller
   runs.

### The grace rule

The purge keeps exactly two generations (`GENERATION_CACHE_LIMIT`): the current one and the one it
replaced. The list lives in a cache of its own, `flamme-docs-meta`, which the purge never deletes and the
fetch handler never reads. A worker cannot otherwise know which cache its predecessor was using, and a
lost record costs the grace and never the build being served.

The grace exists for one case: a page that has not reloaded yet still has the previous build's markup,
whose chunk names the deploy has just renamed and removed from the server. That page's own chunks are in
the previous cache, and nothing else can answer for them. The grace is bounded - a third deploy deletes
the first generation - and narrow: the previous generation is consulted **only** for content-hashed URLs,
so a page can never be handed a previous build's document or search index through it. A page left on a
purged generation keeps working until it reloads; reloading is what moves it on.

### Workbox would not be strictly safer

The parts of this model that are hard to get right are the parts Workbox does not provide. It has no
version handshake between a page and its controller, so a page running an older build would simply keep
running it; and its precache purge deletes the previous generation on activation, which is the grace a
page that has not reloaded needs, and the broken state of a chunk fetched from under an open page. What
Workbox would bring is a battle-tested implementation of revalidation, and that is the platform's own
`fetch(request, { cache: 'no-cache' })` here. Keeping the custom worker means the whole model is one
template of about two hundred lines that this repository can read, interpolate and test, with no runtime
dependency and nothing fetched beyond the app's own origin.

### The checks that hold it

| Part of the model                                                    | What enforces it                                                                                                                                                          |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cache-first only for a content-hashed URL                            | `test/service-worker.test.ts`: the classification guard over `precacheUrls` and the real manifest, plus the behavioural tests below                                       |
| A non-hashed request is revalidated; a copy answers only offline     | `test/service-worker.test.ts`, and `scripts/update-check.ts`, which poisons the current generation's document and index in a real browser and requires the network's copy |
| The worker never caches a runtime response                           | `test/service-worker.test.ts`                                                                                                                                             |
| The version is in the cache name                                     | `test/service-worker.test.ts` and `test/docs.test.ts` (source guards); the browser checks see exactly one generation in a fresh profile                                   |
| `skipWaiting` only after a complete precache, and `clients.claim`    | `test/service-worker.test.ts` (source guards, and a missing file failing the install before the takeover)                                                                 |
| A worker that is waiting is released by the page                     | `test/sw-update.test.ts`; `scripts/update-check.ts` reaches the third build through it                                                                                    |
| Two generations, the oldest deleted, the grace serving the old chunk | `test/service-worker.test.ts` (the purge boundary) and `scripts/update-check.ts` (three builds in a browser)                                                              |
| A page that has not reloaded keeps its own chunks                    | `test/service-worker.test.ts` and `scripts/update-check.ts` (a second tab that never reloads)                                                                             |
| A document whose build does not match its controller reloads once    | `test/sw-update.test.ts` (jsdom: the no-loop case, the arriving-worker case and the deferred reload) and `scripts/update-check.ts` (the reload guard, in a browser)       |
| The four asset classes read as the new build                         | `scripts/update-check.ts`: a marker in the HTML, the stylesheet, the entry chunk and the search index                                                                     |
| Offline renders the current generation and runs its proofs           | `scripts/offline-check.ts`, which also pins the page's build to the manifest on disk and fetches the search index with the network off                                    |

### The offline evidence

Run `moon run docs-app:offline-check` after building the app. It starts `scripts/serve.ts` and
drives `playwright-cli` through a reload with networking disabled. It checks the build identity,
cached search index, navigation, connectivity badge and console errors after hydration.

Seven browser proofs run offline. They cover a warm cache, a persisted-query retry, an SSE stream,
a filtered list, a deferred fragment, fragment pagination and route composition. Each must pass and
show a service worker POST in its wire trace. The deferred proof checks that the initial response
renders the fallback, then a patch replaces it without another request.

## Search

Press Ctrl+K or Command+K to toggle the search palette. It opens with quick links to all five
destinations. Type to search, move through the results with the arrow keys, press Enter to open
the selection or Escape to close.

The content pipeline writes `.content/search-index.json` with each page's title, group, headings and
prose. `scripts/prerender.ts` copies it into `dist/`. The palette loads it on first open and ranks
title matches above headings, then prose. The service worker precaches the index for offline use.

## The content pipeline

`scripts/build-content.ts` reads `content/**/*.md`, one page per file, and writes `.content/content.ts`
(a typed `ContentModule`, `src/content-model.ts`), `.content/search-index.json`, and
`.content/llms.txt` (mirrored to `public/llms.txt` and `dist/llms.txt`, excluded from the service
worker precache):

- `marked` lexes the markdown; the pipeline renders it token by token, so it can group things markdown
  alone cannot express;
- `@pierre/highlights` renders fenced code at build time with `--hls-light` and `--hls-dark` tokens.
  Interactive previews use `SourceCode.vue` and `src/pierre.ts` to load the GraphQL, TypeScript, Vue
  and JSON grammars after hydration. The service worker precaches these assets for offline use.
- `::: note|tip|warning|danger` callouts and `::: diagram <figure>` figures (drawn by
  `scripts/figures.mjs`) keep working;
- `::: files [Title]` groups fenced code blocks carrying `lang:path/to/file` captions into an
  accessible tabbed file viewer (`src/files-switch.ts`) preserving Pierre highlighting, Twoslash
  hovers, inline `// ^?` callouts, and active-tab copy; empty blocks, non-fence content, or fences
  missing a path fail the build, and plain Markdown / `llms-full.txt` export expands each file into
  a labeled code fence;
- a ```proof block becomes a `Proof` in the page's content;
- relative `*.md` links are rewritten to the app's routes;
- headings get anchors matching the retired site's rules, so an in-page link that resolved there still
  resolves, and every heading becomes an outline entry.

An unknown fence language, an unknown figure or a malformed proof block fails the build. The app then
reads the content **through Flamme**: `schema.graphql` describes it, `src/pages/**` declares documents
against it, and `src/transport.ts` resolves each compiled selection against the module. There is no
remote GraphQL endpoint. The proof requests stay on the site's origin.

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
  it. A checkout without the built native module fails the run with `FLM2010` and the build command.
- **`vue-tsc` is checked against the packages' built types** (`tsconfig.json` maps `@flamme-graphql/*` to
  `packages/*/dist/*.d.ts`), not their sources. `moon run docs-app:typecheck` builds them through
  `docs-app:codegen`'s `^:build` first.
- **The SSR proof prefers the built entry.** It imports `dist-ssr/entry-server.js` when the build has
  run and falls back to `src/entry-server.ts`, so `moon run docs-app:test` works with or without one.
- **The CLI proofs run the published binary**, in a child process, against a project written into a
  temporary directory. In a browser they report that the claim is CI's to hold rather than failing.
- **The service worker is production-only** (`import.meta.env.PROD`): `vite dev` has no `dist/sw.js`.
  The content pipeline runs in dev through `scripts/content-plugin.ts`.
- **An update can land while a page is navigating**, and the browser then defers the new worker's
  activation: it installs, and stays waiting. `src/sw.ts` releases a waiting worker from any open page
  (`releaseWaiting`), and `scripts/update-check.ts` reaches its third build exactly that way, so the
  case is a test rather than a note. A page that is waiting for that worker does not reload into it:
  the boot-time handshake waits for it to settle first.
- **Per-page content chunks are the next step.** The content module is 1.3 MB of source in the main
  chunk, because every page's HTML is in the bundle the transport resolves against. A per-page dynamic
  import in `src/transport.ts`, or a static per-page JSON asset fetched through the service worker,
  should land before the app carries more prose than it does today.
- **Markdown and highlighting.** `marked` parses the pages at build time. The build pipeline and
  interactive studios share the same Pierre light and dark themes.

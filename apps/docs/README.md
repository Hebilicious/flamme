# The Flamme docs app (`apps/docs`)

The documentation app that will replace VitePress. It is a Flamme application: its routes, layouts,
route groups, page documents, fragments, cache, local-first store and service worker are the framework's
own, the way `apps/pokedex` is. The VitePress site still exists and still builds; nothing here writes to
`docs/**`.

## Commands

```bash
pnpm --filter @flamme/docs run dev          # vite dev (content regenerated on a markdown change)
pnpm --filter @flamme/docs run build        # content + client + SSR + prerender + service worker
pnpm --filter @flamme/docs run serve        # the built app on http://127.0.0.1:4179
pnpm --filter @flamme/docs run test         # the whole check suite (39 tests)
pnpm --filter @flamme/docs run checks       # the proofs alone (test/checks.test.ts)
pnpm --filter @flamme/docs run typecheck    # vue-tsc
pnpm --filter @flamme/docs run offline:check # the browser evidence (needs a build)
```

The same tasks through the task runner:

```bash
moon run docs-app:lint docs-app:typecheck docs-app:test docs-app:build
```

`offline:check` is an app script rather than a moon task on purpose: it starts a server, drives a
browser and must be run against a build that exists, not against a task graph.

## Layout

| Path | What it is |
| --- | --- |
| `src/pages/+layout.vue`, `+layout.gql` | The chrome (header, sidebar, footer, update prompt) and its `Chrome` document. |
| `src/pages/index.vue`, `index/+page.gql` | The landing page (`/`) and its `Home` document. |
| `src/pages/[slug].vue`, `[slug]/+page.gql` | One documentation page and its `DocPage` document (title, group, prev/next). |
| `src/pages/[slug]/(body)/…` | The prose **route group**: `DocBody`, rendered by `PageArticle`, plus its own `<RouterView />`. |
| `src/pages/[slug]/(body)/(proofs)/…` | The proofs **route group** nested in the body section: `DocProofs`, one `ProofCard` per proof. |
| `src/components/**` | `SiteHeader`, `SiteNav`, `SiteFooter`, `SyncBadge`, `UpdatePrompt`, `PageArticle`, `ProofCard`. Each declares its own fragment. |
| `src/transport.ts` | The local transport: executes a compiled selection against the content module. |
| `src/client.ts` | `createDocsClient`: `createFlamme({ fetch, keys, local, hydrate })`. |
| `src/proofs/**` | The harness: types, host, registry, three checks, `MaskProbe.vue`, `run.ts`. |
| `src/sw.ts` | Registration and the update path. |
| `scripts/service-worker.ts` | The worker itself, as a template the build renders. |
| `scripts/build-content.ts` | The markdown pipeline. |
| `scripts/build.ts`, `scripts/prerender.ts` | The build and the prerender pass. |
| `scripts/serve.ts`, `scripts/offline-check.ts` | The static server and the browser check. |
| `content/*.md` | The app's own pages (the proofs and the offline page). |
| `.content/content.ts` | Generated: the typed content module the app imports. Gitignored. |
| `.flamme/**` | Generated: artifacts, route table, cache keys. Gitignored. |

## What it dogfoods

| Surface | Where |
| --- | --- |
| Filesystem routes, `index.vue`, `[slug].vue`, two nested route groups, a layout | `src/pages/**` |
| Colocated documents (`+layout.gql`, `+page.gql`) compiled to typed artifacts | `src/pages/**` |
| `createFlammeRouter()` from the generated table, `usePageQuery()` with no argument | `src/routes.ts`, the pages and groups |
| Fragments declared next to the component that reads them, masked reads, `isPending` | every component in `src/components/**`, `src/proofs/MaskProbe.vue` |
| Component-level reads (`useQuery`) for the layout, the documented alternative to `usePageQuery()` | `src/pages/+layout.vue` |
| `createFlamme({ local, hydrate })`, durable snapshot, queue and replay | `src/client.ts`, `src/proofs/checks/offline-write.ts` |
| `useSyncStatus()` | `src/components/SyncBadge.vue` |
| A mutation whose payload is optimistic and queued | `src/proofs/checks/offline-write.ts` |
| Schema-driven validation of every document, `types` cache keys | `flamme.config.ts`, `schema.graphql` |
| A transport that is not HTTP, answering `TransportRequest.artifact.selection` | `src/transport.ts` |
| Prerendered first paint with `client.serialize()` → `createFlamme({ hydrate })` | `scripts/prerender.ts`, `src/hydrate.ts` |

Two surfaces were deliberately **not** used as the layout's read: `usePageQuery()` skips records whose
`meta.flamme` is `'layout'` (`packages/router/src/auto.ts`), so a layout reads its own document with
`useQuery`. That is a real constraint of the auto API, not a workaround.

## The offline mechanism

Two layers, with different jobs.

**The service worker** (`dist/sw.js`, rendered from `scripts/service-worker.ts`) owns the shell. On
install it reads `dist/precache-manifest.json`, fetches every file into `flamme-docs-<version>` and
waits; the page decides when a waiting worker activates (`src/sw.ts`), except on a first install. On
activate it deletes every other `flamme-docs-*` cache and claims the open pages. On fetch it answers a
navigation from the cache first, and any other same-origin GET from the cache first, filling it on a
miss. The version is a hash of every precached byte, so a changed byte is a new cache.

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
PASS offline: the content is rendered after a reload: "yes"
PASS offline: the sidebar is rendered: "yes"
PASS offline: all three proofs are on the page: "3"
PASS offline: the warm-cache proof passes in the browser: "yes"
      observed: Passed cold read: 1 request(s), title "Proofs"; warm read from the serialized cache: 0 request(s), title "Proofs"
PASS offline: another route is served from the precache: "yes"
PASS offline: no console errors after hydration: "0"
```

The same steps by hand:

```bash
pnpm --filter @flamme/docs run build
pnpm --filter @flamme/docs run serve &                 # http://127.0.0.1:4179
playwright-cli -s=docs-offline open http://127.0.0.1:4179/proofs
playwright-cli -s=docs-offline --raw eval "navigator.serviceWorker.ready.then((r) => r.active.state)"
playwright-cli -s=docs-offline reload
playwright-cli -s=docs-offline network-state-set offline
playwright-cli -s=docs-offline reload
playwright-cli -s=docs-offline --raw eval "document.body.innerText.includes('Every claim on this site')"
playwright-cli -s=docs-offline click '[data-check="warm-cache-paints"]'
playwright-cli -s=docs-offline --raw eval "document.querySelector('[data-testid=proof-result]').innerText"
playwright-cli -s=docs-offline network-state-set online
playwright-cli -s=docs-offline close
```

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

Four `key: value` lines, no nesting: `id` (unique in the page), `claim` (what the reader reads), `check`
(a name in `src/proofs/registry.ts`) and `expected` (what the reader should observe). The pipeline lifts
the block into the page's `proofs`, leaves an anchor behind, and `ProofCard` renders it with a **Run
check** button.

The same function runs in CI: `test/checks.test.ts` runs every proof the content declares against a CI
host (memory storage) and fails when the claim does not hold, printing what the check observed. It also
asserts that every proof names a registered check and that no registered check is unnamed.

| Proof | What it measures |
| --- | --- |
| `warm-cache-paints` | A cold client reads `DocBody` (1 request), its `serialize()` output hydrates a second client, and the second read answers with the same title and **0** requests. |
| `offline-write-replays-once` | Offline: the mutation is queued with its optimistic note and 0 requests are sent. After a reload (new client, same adapter and transport): 1 pending, same note. On reconnect: exactly 1 server write, 1 mutation request, 0 pending. |
| `masked-read-hides-parent-fields` | The parent document sees `title`; the child fragment, read through the app's own `MaskProbe` component, sees `slug` and **not** `title`. |

## The content pipeline

`scripts/build-content.ts` reads `docs/**/*.md` (via `docs/.vitepress/site.mjs`, the page table both
sites share) and this app's `content/**/*.md`, and writes `.content/content.ts`, a typed
`ContentModule` (`src/content-model.ts`):

- `marked` lexes the markdown; the pipeline renders it token by token, so it can group things markdown
  alone cannot express;
- every fence is highlighted with **Shiki at build time**, both themes on every token
  (`--shiki-light` / `--shiki-dark`), so the reader's browser loads no highlighter and no CDN;
- `::: note|tip|warning|danger` callouts and `::: diagram <figure>` figures keep working; the figures
  come from `docs/site/figures.mjs`, the same module the VitePress build uses;
- a run of `{style=gql}` / `{style=ts}` fences becomes one panel group, switched by
  `html[data-flamme-style]` (the VitePress key, so a reader's preference carries over);
- a ```proof block becomes a `Proof` in the page's content;
- relative `*.md` links are rewritten to the app's routes;
- headings get VitePress-compatible anchors, and every heading becomes an outline entry.

An unknown fence language, an unknown figure or a malformed proof block fails the build. The app then
reads the content **through Flamme**: `schema.graphql` describes it, `src/pages/**` declares documents
against it, and `src/transport.ts` resolves each compiled selection against the module. There is no
endpoint, no `/graphql`, and nothing to fetch.

## What stands between this and replacing VitePress

1. **The content authoring model.** `docs/**` is still the source of truth and the pipeline reads it
   read-only, so every page is still VitePress-shaped: raw HTML on the landing page, `{style=…}` fences,
   `::: diagram` names that exist only in `docs/site/figures.mjs`, and the per-page `html: true` escape
   on `docs/index.md`. A later phase rewrites the prose into the app's `content/**`, with front matter,
   the `proof` blocks and first-class figures. Until then the app cannot leave the VitePress tree behind,
   and `apps/docs` depends on two files of it (`docs/.vitepress/site.mjs`, `docs/site/figures.mjs`) and
   on all of `docs/**/*.md`.
2. **The checks.** `docs/site/checks/**` is 20 modules, ~2 200 lines, 388 `has(...)` assertions over the
   built HTML plus 81 `ok(...)`. They must be re-pointed at the app: the content-level ones (a section's
   facts) become assertions over the content module or the prerendered HTML, and the site-level ones
   (no remote asset, every link resolves, one code frame per block, both Shiki themes, the local search
   index) become assertions over `dist/`. The three `proof` checks are the model: one function, run by
   the page and by CI. Nothing in that migration is blocked, but it is the bulk of the remaining work.
3. **Search.** The VitePress site ships a minisearch index built at build time. This app has no search
   at all. The content module already carries every heading of every page, so the index can be built by
   the same pipeline and loaded as a static asset (the service worker precaches it); the header's search
   box is the missing surface.
4. **Cutover.** Move the prose (1), port the checks (2), add search (3), then: publish `apps/docs/dist`
   at the documentation URL, keep `/getting-started`-style routes stable (the slugs already match), add
   a redirect for anything VitePress served that the app does not, delete `docs/.vitepress/**`,
   `docs/site/**` and the five `docs:*` scripts from the root `package.json`, and move the markdown out
   of `docs/**` into `apps/docs/content/**`. The `docs` moon project id is free for the app to take.
5. **Bundle size.** The content module is 1.7 MB of source (≈273 kB gzip) in the main chunk, because
   every page's HTML is in the bundle the transport resolves against. That is acceptable for an offline,
   local-first docs app whose first paint is prerendered, but a per-page dynamic import in
   `src/transport.ts` (or a static per-route HTML asset fetched through the service worker) is the
   obvious next step, and it must land before the app carries more prose than it does today.
6. **Smaller gaps.** No copy button on code blocks (the VitePress theme has one), no 404 page for the
   server (the client renders a not-found panel), no sitemap or `hashmap.json` equivalent, and the
   `.content` report does not yet count figures or style-switch groups per page.

## Notes and limitations

- **The TypeScript compiler backend is pinned** in `flamme.config.ts` (`compiler: 'ts'`). The Rust
  backend, which is the default, fails in the **Vite plugin's** codegen pass with
  `invalid compile request: missing field 'size'`, and a failed codegen pass leaves the plugin without
  its artifact index, so every `graphql()` tag reaches the browser uncompiled. The CLI
  (`flamme generate`) runs the Rust backend fine. Remove the pin once the native path accepts the
  plugin's request.
- **`vue-tsc` is checked against the packages' built types** (`tsconfig.json` maps `@flamme/*` to
  `packages/*/dist/*.d.ts`), not their sources. The app is bundled against `dist` too, so the check and
  the bundle agree; the cost is that a package change needs a package build before this app's typecheck
  sees it, which `moon run docs-app:typecheck` does through `docs-app:codegen`'s `^:build`.
- **The tests do not gate coverage.** The moon `test` task runs this app's `vitest.config.ts` without
  `--coverage`; the entry points (`src/main.ts`, `src/entry-server.ts`, `scripts/*`) are exercised by the
  build and the browser check rather than by unit tests, and a threshold over them would be noise.
- **The service worker is production-only** (`import.meta.env.PROD`): `vite dev` has no `dist/sw.js`.
  The content pipeline runs in dev through `scripts/content-plugin.ts`.

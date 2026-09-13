# Docs pass: the parity flips, the Effect client, the local-first mode and the compiler numbers

Branch `slice/contracts`. Scope: `docs/**` (15 files) plus this report. `packages/**`, `apps/**` and
`spec/**` were read and not written. Verification: `pnpm docs:site` exits 0 with all 829 assertions
passing, the non-caching server on http://127.0.0.1:4178/ serves all 20 pages 200, and a Playwright
pass exercises the syntax switch, the theme toggle and the sidebar highlight.

Everything committed as `c1f335c` by the integration pass while this work was in flight; the docs
changes are in that commit.

## 1. Parity rows flipped, with the evidence

| Row | New cell | Evidence |
| --- | --- | --- |
| Lists and connections | `Yes: @list(name:), @paginate, _toggle/_insert/_remove, @append/@prepend positions and @listTarget(name:)` | `packages/core/src/ir.ts:1411-1419` (`listPositionOf`: prepend -> `'first'`, append -> `'last'`), `ir.ts:504-506` (`@listTarget` overrides `list` and target). |
| Optimistic updates and rollback | `Yes: useMutation({ optimistic }) ... and @optimisticKey writes an unresolved record under a generated id that the confirmation remaps` | The emitter wiring the runtime report listed as missing has landed: `packages/core/src/emit.ts:276-278` emits `optimisticKey` on the field spec and `emit.ts:777-779` emits `optimisticKeys` on the artifact; `packages/runtime/src/optimistic.ts:25` defines `OPTIMISTIC_ID_PREFIX = '@@optimistic:'` and `packages/runtime/src/plugins/mutation.ts:191-202` raises the two unresolved-key DEV warnings. |
| Subscriptions | `Yes: ... a graphql-transport-ws WebSocket transport (createWebSocketTransport) with reconnection, resubscription and the error taxonomy` | `packages/runtime/src/network/websocket.ts` exports the transport and `WebSocketTransportOptions`; `packages/runtime/src/index.ts:158-168` exports the three values and six types; FLM3001 (`errors.ts:38`) wrapped as FLM3004 (`errors.ts:77`) in `plugins/subscription.ts:70-73`. |
| SSR | `Yes: ... useAwaitedQuery awaits a document no loader covers during the server render` | `packages/vue/src/ssr.ts:32-45`, exported at `packages/vue/src/index.ts:24`; `QueryHandle.settled?()` at `packages/vue/src/query.ts:94`. |
| `@defer` / `@stream` | `Partial: ... the route loader resolves at its own first payload, so the deferral is visible during a navigation, and SSR does not stream patches` | `packages/router/src/loader.ts:119-139,173-179,226-243` (per-request transport wrapper, `hasNext` arm, `Promise.race`); `apps/pokedex/test/deferred.test.ts:95-120` and `defer-loader.test.ts`. |
| Router integration | `Yes: ... generated records lazy-import their components, a directory may declare several documents (one loader each, read by handle or index) ...` | `packages/router/src/routes-module.ts:325-327` (`component: () => import(...)`), `packages/router/src/auto.ts:83-160` (the two registries and the three `usePageQuery` overloads), and the real generated table `apps/pokedex/.flamme/routes.ts:37-46` (two loaders for `[[id]]`, one with `handle: 'types'`). |

Ranked list: the four closed gaps (optimistic key, subscription transport, list positions, awaited
SSR) are gone, as are "several queries per page" and "lazy route components". The new number one is
the runtime residue of the first-payload path, named exactly as
`research/parity-router-report.md` names it (multipart part emission, `deferredPresent`, the store
join). No Rust port was added anywhere; the compiler's measured numbers are used instead.

**One instruction was not carried out, because the code contradicts it.** The brief listed
`MutationOptions.stream` among the rows to delete and land. The spec still declares
`readonly stream?: boolean` (`spec/spec.md:2118`) and `grep -rn "stream?: boolean" packages/*/src`
returns nothing: `MutationOptions` (`packages/runtime/src/client.ts:527-537`) has `variables`,
`optimistic` and `signal`. The row is still true, so it stayed. The rest of the "Declared but not
wired" deletions were made: `@append`, `config.defaultListTarget`, `Artifact.optimisticKeys`, and the
`FieldSpec.optimisticKey, ListSpec.includeListID` row shrank to `ListSpec.includeListID`.

## 2. Limitations: rows deleted, Landed rows added

Deleted from "Declared but not wired": `@append`, `config.defaultListTarget`,
`Artifact.optimisticKeys`, and half of the `FieldSpec.optimisticKey` row. The `MutationOptions.stream`
row stayed (above), as did `Artifact.operations`, `stripVariables`, `runtimeScalars` and the rest.

Deleted from "Declared v1 limitations": "No lazy route components", "One query per page" (replaced by
the real residual, the FLM1010 basename collision for two routes that both declare
`+page.moves.gql`), and the loader half of the `@defer` row (which is now "The `@defer` first-payload
path, and SSR streaming" and carries the three runtime items).

Added to "Landed": `@optimisticKey`; `@append` / `@prepend` / `@listTarget`; Subscription transport;
Awaited SSR read; Several documents per page; Lazy route components. The `@defer` Landed row was
corrected: the loader resolves at its own first payload, but the `#fallback` slot does not render
because `deferredPresent` counts a `@loading` frame as delivered.

Also corrected on that page: the "Incremental extraction is not forwarded" behavioural gap was
false. `generate` threads `files` and `cache.extraction` (`packages/core/src/generate.ts:248-260`),
`compileProject` forwards its options (`generate.ts:328-345`), and the Vite driver passes the HMR
batch (`packages/vite/src/hmr.ts:119-120`, `codegen.ts:95-96`). The row now states what remains
(whole-project validation) with the measured cost.

## 3. New and rewritten sections

- `docs/effect.md`: the intro no longer says the package is only for programs with no component tree.
  Install adds `@effect/atom-vue@4.0.0-rc.115` and says the `rc` tag is required because `latest` is
  an Effect 3 beta. New sections: `In a Vue app: atoms and page queries` (the client table:
  `runtime`, `registry`, `client`, `query`, `page`, `mutate`, `subscribe`, `fragment`, `refetch`,
  `dispose`; the selectors; `flammeAtomsPlugin` and what `app.onUnmount` disposes), the `main.ts`
  wiring with `createFlammeRouter({ client: atoms.client })` and `DataLoaderPlugin`, the page-query
  flow from `+page.gql` through the generated loader to `usePageAtom()` with the request-count proof,
  a full `<script setup>` using `useAtom` with `mode: 'promise'`, fragments, subscriptions, and what
  does not work yet (SSR/hydration, no pagination arrows, the hand-written `FlammePageRegistry`
  line). Verified against `packages/effect/src/vue/**`: the return keys, `QueryAtomOptions`
  (`policy`, `enabled`), `atoms.refetch` = `registry.set(atom, undefined)`, and the optional peers.
- `docs/ssr.md`: new `### An awaited document with no loader` for `useAwaitedQuery` with the
  `<Suspense>` requirement. The old `@defer` section claimed "the server waits, the client also
  waits" for a loader; it is now `the store waits, the route loader does not`, with the router's
  first-payload behaviour, the pending-state residue and the `useAwaitedQuery` escape stated.
- `docs/errors.md`: a new subsection for the wiring errors thrown as plain `Error`s: `FLM4010` and
  `FLM4013` from `usePageQuery` (`packages/router/src/auto.ts:212-240`), `FLM4013` from
  `useFlammeAtoms` (`packages/effect/src/vue/app.ts:209-212`) and `FLM4014` from `pageSourceOf`
  (`packages/effect/src/vue/page.ts:101-110`), including the fact that `FLM4013` is shared by the two
  layers. `FLM1008` gained the two new location messages and `FLM1016` the `@listTarget` trigger.
- `docs/directives.md`: `@listTarget` and `@optimisticKey` moved out of the reserved list into the
  declared definitions and the reference table, each with its own detail section and argument shape;
  the "`@append` has no distinct branch" prose is gone; the reserved list is now exactly
  `RESERVED_DIRECTIVES` (`packages/core/src/validate.ts:84-98`).
- `docs/routing.md`: named documents (`+page.<handle>.gql`, `usePageQuery({ document })`, the indexed
  spelling), lazy components, and `@defer` behind a loader. The browser-verification table's POST
  counts were updated to the page's two documents and now say the counts follow the generated loader
  list; the observations themselves are unchanged.
- `docs/tutorial-pokedex.md`: the favourite snippet is the app's real code
  (`useSyncStatus()` + `useMutation(toggleFavoriteDocument)` + `mutationErrors`), replacing the
  retired `useLocalFirst`/`useLocalMutation` shape; four documents, not three, with the named
  `+page.types.gql` section.
- `docs/architecture.md`: new `### What an edit costs` (the reuse rules and the measured table),
  the when-to-use rows for the deferral and for `useAwaitedQuery`, and the Effect row now names the
  `/vue` entry.
- `docs/getting-started.md`: the Vite behaviour list states the incremental tick and the
  byte-identical tree; the banner inventory and the four exceptions were verified unchanged and
  against `packages/core/src/emit.ts` and `packages/core/test/banner.test.ts`.
- `docs/concepts.md`, `docs/router.md`: the one-primary-plus-named-documents rule.

## 4. The rename sweep, every file touched

`local.hydrate()` -> `local.restore()`, with `createFlamme({ hydrate })` and `client.hydrate` left
alone. Files edited: `docs/parity.md`, `docs/limitations.md`, `docs/errors.md`, `docs/directives.md`,
`docs/routing.md`, `docs/router.md`, `docs/architecture.md`, `docs/getting-started.md`,
`docs/ssr.md`, `docs/concepts.md`, `docs/tutorial-pokedex.md`, `docs/effect.md`,
`docs/site/checks.mjs` and the generated `docs/api-reference.md`.

`docs/local-first.md` needed no edit: it already led with `createFlamme({ local: true })`, `await
flamme.ready`, `useSyncStatus()` and `useMutation`, kept the explicit path
(`createLocalFirst`/`local.plugin`/`localFirstPlugin`/`useLocalFirst`/`useLocalMutation`) below it,
and documented the retirement at its `restore()` paragraph. Its snippets were verified against
`apps/pokedex/src/{client,main}.ts` and `packages/local/src/**`, including the one fact it states
about the retired name: the getter at `packages/local/src/store.ts:229-235` throws synchronously. The
only page that still *used* the old shape as app code was the tutorial, which is fixed.

The whole site is swept by a new check: no code block on any page calls `local.hydrate()`, and the
tutorial may not use the explicit local composables.

## 5. api-reference

`node docs/site/api-rows.mjs --write` regenerated the page: `@flamme/runtime` 182 -> 191 exports
(`createWebSocketTransport`, the six websocket types, `isOptimisticId`, `OPTIMISTIC_ID_PREFIX`,
`OptimisticKeySite`), `@flamme/vue` 47 -> 52 (`useAwaitedQuery`, the local-mode exports),
`@flamme/router/auto` 18 -> 20, total 575 -> 591. `docs:site` runs `--check` first, so the page
cannot drift from the source again.

## 6. Checks added to `docs/site/checks.mjs`

388 lines, 829 assertions total (was 743). New facts guarded:

- The six flipped parity cells by their own claim text, the ranked-list change (the runtime
  first-payload item is number one; "Several queries per page" and "Lazy route components" are gone),
  and `@optimisticKey` no longer described as reserved.
- The limitations page: the deleted rows are absent by their old prose, the four new Landed rows are
  present, the named-document residual replaced "One query per page", and the incremental numbers.
- The rename: no code block on any page calls `local.hydrate()`; the retirement is explained in
  prose; the tutorial uses `useMutation(toggleFavoriteDocument)` and no explicit local composable.
- The local-mode wiring: `createFlamme({ fetch, keys, defaultKeys, local: true })`, `await
  flamme.ready`, `app.use(flamme.plugin)`, `useSyncStatus()`, `await local.restore()` on the explicit
  path, and `navigator`-free prose.
- The Effect atom wiring: the rc install line, `createFlammeAtoms(flammeLayer(...))`,
  `client: atoms.client`, `flammeAtomsPlugin`, `DataLoaderPlugin`, the page atom and its selectors,
  the request-count proof, `FlammePageRegistry`, and the two error codes on `errors.html`.
- Compiler performance: `145-190 ms` and `549 ms` on both pages, the residue, the byte-identical
  claim, the banner inventory's four exceptions, and a site-wide assertion that no page offers a Rust
  port (with the "Go compiler" mention allowed only as Houdini's column on `parity.html`).

## 7. Verification

- `pnpm docs:site` -> `ALL CHECKS PASSED`, exit 0.
- Server: the previous `serve.mjs` on 4178 was stopped and restarted after the final rebuild
  (`node docs/site/serve.mjs docs/site/dist 4178`). All 20 pages return 200, and a page's own JS
  chunk (`assets/chunks/metadata.c0fd9fc6.js`) returns 200, which is the check the non-caching server
  exists for.
- Playwright (session `v10`, 1440x900), on the rebuilt site:
  - syntax switch, `/fragments`: clicking `ts` sets `aria-pressed` on that tab, `html[data-flamme-style]="ts"`,
    `localStorage['flamme-doc-style']="ts"` and exactly one visible panel (`ts`); clicking `gql`
    flips all four back; the choice survives a navigation and a theme toggle;
  - theme toggle: the nav switch flips `html.dark` and writes `dark`/`auto` to
    `localStorage['vitepress-theme-appearance']`, and the reading style is unchanged across it;
  - sidebar highlight: `.VPSidebarItem.is-active` reads "Comparison with other clients" on `/parity`,
    "Fragments" on `/fragments` and "Pokedex tutorial" on `/tutorial-pokedex`;
  - console: 0 errors, 0 warnings across the pass.
- Screenshots: `/tmp/flamme-docs-v10-{getting-started-gql,fragments-gql,effect,effect-dark,parity,limitations,local-first,routing,tutorial,fragments-dark-ts}.png`.

## 8. Caveats

- The router work (`+page.<handle>.gql`, lazy components, the first-payload loader) was uncommitted
  while this pass ran. It is documented from `research/parity-router-report.md` plus the code and the
  regenerated `apps/pokedex/.flamme/routes.ts`, and the report is cited on the pages that state the
  residue. If the router API is renamed before the slice lands, `docs/routing.md` and the two parity
  cells move with it.
- The SSR consequence of the first-payload loader is stated from the code path, not from a test: no
  suite renders a deferred document through the router on the server. The page says so by describing
  the mechanism and pointing at `useAwaitedQuery` for a server render that must include the patches.
- `MutationOptions.stream` was not deleted (see §1). `FLM3004` is also a router route-generation
  warning for two primary documents, which `docs/errors.md` does not disambiguate; that predates this
  pass and is left as the router report describes it.
- `docs/directives.md`'s "Declared directive definitions" block lists the directives the compiler
  adds except `@defer`/`@stream`, which are documented elsewhere on the page's siblings. The block is
  incomplete rather than wrong, and completing it was out of this pass's scope.

# Docs claims audit

Scope: `docs/getting-started.md`, `docs/fragments.md`, `docs/cache.md`, `docs/directives.md`,
`docs/tutorial-pokedex.md`, `docs/ssr.md`, `docs/effect.md`, `docs/persisted-queries.md`,
`docs/api-reference.md`, `docs/agents-and-ci.md`. No edits were made to any audited page.

Snapshot audited (md5 / UTC 2026-09-14T05:51Z), pages in the order above:
`addce708`, `ad305874`, `d53b7595`, `d5769a60`, `4c0706b7`, `791642cd`, `0dd382de`, `6503b367`,
`bf3dbab1`, `a286b343`.

Working tree is mid-migration: `packages/router/src/auto.ts` (`1b79ca76`), `packages/core/src` and
`packages/vite/src` have uncommitted edits that remove `usePageQuery({ document })` (now `FLM4015`)
and retire the `+page.<handle>.gql` spelling (now `FLM3007`, never a loader), replacing both with
route groups (`packages/router/test/route-groups.test.ts`, `route-groups-runtime.test.ts`).
`apps/pokedex` was migrated **while this audit ran** (12:44-12:47 local): `src/pages/[[id]]/+page.types.gql`
is deleted and `src/pages/[[id]]/(types)/{+page.gql,+page.vue}` is new, with the page component at
`apps/pokedex/src/pages/[[id]].vue` rewritten to render the group through a `<RouterView />` slot.
Claims touched by that migration are marked `in-flight` when they are still true of the uncommitted
library, and `stale` when the app or the page now contradicts them.

Commands run (all read-only or writing only to `/tmp`):
`node docs/site/api-rows.mjs --check` (fails), the same script `--write` into a `/tmp` mirror of
`packages/`, `node packages/cli/dist/bin.js check` / `check --json` / `explain Info` / `refs SpriteInfo`
inside `apps/pokedex` (the pre-migration built CLI; `check` writes nothing), `curl` to the npm registry
for two version claims, and `grep`/`read` over `packages/*/src/**`, `apps/pokedex/**` and the
pre-existing generated tree `apps/pokedex/.flamme/**`. No moon or vitest command was run. The
`flamme check` / `explain` / `refs` captures describe the app as it stood before the route-group
migration; the `FLM1023` path and position are unaffected by it, the named-document ones are.

Claim counts (one table row per claim, or per group of near-identical claims such as a config table
verified in one pass): **225 rows** - 23 false, 34 stale, 1 in-flight, 6 unverifiable, 161 true.

| page | rows | false | stale | in-flight | unverifiable | true |
| --- | --- | --- | --- | --- | --- | --- |
| getting-started.md | 28 | 3 | 6 | 0 | 2 | 17 |
| fragments.md | 18 | 2 | 2 | 0 | 1 | 13 |
| cache.md | 38 | 3 | 1 | 0 | 1 | 33 |
| directives.md | 20 | 5 | 0 | 0 | 0 | 15 |
| tutorial-pokedex.md | 22 | 5 | 4 | 0 | 0 | 13 |
| ssr.md | 20 | 2 | 2 | 0 | 1 | 15 |
| effect.md | 28 | 2 | 0 | 0 | 1 | 25 |
| persisted-queries.md | 16 | 0 | 2 | 0 | 0 | 14 |
| api-reference.md | 16 | 1 | 8 | 1 | 0 | 6 |
| agents-and-ci.md | 19 | 0 | 9 | 0 | 0 | 10 |

---

## `docs/getting-started.md`

| claim | location (line) | verdict | evidence | suggested fix |
| --- | --- | --- | --- | --- |
| "`@listTarget` is reserved, so this is currently always the value used" for `defaultListTarget` | L90 | false | `RESERVED_DIRECTIVES` (`packages/core/src/validate.ts:84-98`) has no `listTarget`; it is in `SUPPORTED_DIRECTIVES` (`validate.ts:58`), declared in SDL (`packages/core/src/schema.ts:56`) and `config.ts:117` says "without `@listTarget`" | replace with: `Target of a generated list operation without `@listTarget`. `@listTarget` overrides it and forces `'single'`.` |
| The second plugin owns a `buildEnd` hook | L269 | false | `packages/vite/src/plugin.ts:44-71` registers `config`, `configResolved`, `buildStart`, `configureServer`, `resolveId`, `load`, `hotUpdate` only; `grep -rn buildEnd packages/vite/src` returns nothing | drop `buildEnd` from the list |
| `.flamme/tsconfig.json` "Written by: the Vite plugin, when absent or stale" | L408 | stale | also written by `flamme generate`: `emitTree` sets `tsconfig.json` (`packages/core/src/emit.ts:1714`) via `emitTsconfig`; the plugin writes it only when absent/stale (`packages/vite/src/actions.ts:91-114`) | `flamme generate`, and the Vite plugin's `config` hook when absent or stale |
| `flamme init` adds `"extends": "./.flamme/tsconfig.json"` (string form) | L604-610 | false | `INIT_TSCONFIG_TEMPLATE` and `insertExtendsProperty` write the array form (`packages/cli/src/commands/init.ts:41-44`, `126-141`); `addExtendsEntry` converts an existing string to an array | show `{ "extends": ["./.flamme/tsconfig.json"] }` |
| Artifact module carries `$result`, `$input`, `$unmasked` "and, for a fragment, `$data` and `$key`" | L223, L358 | stale | for a fragment `emitArtifact` emits only `$key`, `$data`, `$artifact`, the `SpriteInfo` type and the default document (`packages/core/src/emit.ts:475-485`, `514-526`); confirmed in `apps/pokedex/.flamme/artifacts/SpriteInfo.ts:87-117` (no `$unmasked`, no `$input`) | "the artifact literal, `$result`/`$input`/`$unmasked`/`$artifact` for operations; `$data`, `$key`, `$artifact` and the default document for fragments" |
| `routes.ts` "Written by: the Vite plugin (`@flamme/vite`), from `src/pages/**`" | L400 | stale | also written by the CLI when `flammeRoutesPlugin()` is in `plugins` (`packages/vite/src/plugin-config.ts:57-77`; `apps/pokedex/flamme.config.ts` does exactly that) | "the Vite plugin, or the CLI when `flammeRoutesPlugin()` is configured" |
| `useQuery` refs are "`data`, `errors`, `fetching`, `partial`, `stale`, `source`, `variables`, and the pagination surface" | L456-459 | stale | `QueryHandle` also exposes `hasNext`, `deferred`, `connection` and `refetch` (`packages/vue/src/query.ts:38-99`) | add `hasNext`, `deferred` and `refetch` to the list |
| `document` in the routing config is `'auto'` (only value named) | L92 | stale | `RoutingConfig.document?: 'auto' \| 'colocated' \| 'page-module'` (`packages/core/src/config.ts:71-76`) | name all three |
| CLI synopsis lists only `generate`, `check`, `init` | L334-338 | stale | `flamme explain <Document>`, `flamme refs <Fragment>` exist, and `check` also takes `--json`/`--persisted`, `generate` takes `--persisted` (`packages/cli/src/args.ts:96-108`) | add the two commands and flags |
| "Node 22.18 and newer strip the types, so no build step is needed" | L67-69 | unverifiable | Node's own release behaviour, not in this repo; `package.json` declares `"node": ">=22.12.0 <23"`, below 22.18, where the import would need a flag | qualify: "Node 22.18+ (or `--experimental-strip-types` on 22.12-22.17)" |
| "one edit costs 145-190 ms on a 400-document project instead of the 549 ms a full run costs (28-29 ms on the Pokedex)" | L302-304 | unverifiable | the docs check only pins the strings (`docs/site/checks/performance.mjs`); no test or bench in the tree reproduces these figures, and `packages/core/test/bench-extract.mjs` measures `scanCode`, not generate/regenerate | re-measure with a timed `flamme generate` plus a one-file touch on a 400-document fixture; record hardware |
| Config table: every other row (`schemaPath`, `schema`, `url`, `headers`, `include`, `exclude`, `projectDir`, `runtimeDir`, `scalars`, `types`, `defaultKeys`, `defaultCachePolicy`, `defaultPartial`, `defaultPaginateMode`, `defaultListPosition`, `defaultFragmentMasking`, `logLevel`, `plugins`) | L75-94 | true | `packages/core/src/config.ts:86-149`, `327-345` (defaults and types match) | none |
| Schema source precedence 1-5, `FLM2001` | L104-108 | true | `config.ts:314-325` (schemaPath then `existsSync(schema.graphql)`), `loadSchema` precedence, `ConfigError('FLM2001', ...)` | none |
| `runtimeDir` inside `include` throws `FLM2001`; async config throws `FLM2004`; enum-like options validated | L112-117 | true | `config.ts:304-309`, `516-521`, `264-292` | note the overlap check only applies to a *relative* `runtimeDir` (`config.ts:304`) |
| Plugin options table (`config`, `configFile`, `sfc`, `skipCodegen`) | L278-283 | true | `packages/vite/src/options.ts:20-34`; the table omits the fifth option `plugins` | add the `plugins` row |
| `flamme()` returns two plugins in order, transform with `enforce: 'pre'` | L264-268 | true | `packages/vite/src/plugin.ts:34-73` (returns `[transform, codegen, ...vitePluginsOf(options.plugins)]`) | none |
| `FLAMME_SKIP_GENERATE=1` or `=true`, only those strings | L287-288 | true | `packages/vite/src/actions.ts:65-68` | none |
| Vite behaviour summary (alias, tsconfig, watch ignores keeping user ignores, analyzer log, codegen in `configureServer`/`buildStart`, `$flamme` watch, two ws messages, 50 ms debounce) | L292-300 | true | `actions.ts:86-119`, `156`, `171`; `packages/vite/src/hmr.ts:84`, `106`, `126-140` | none |
| Exit codes 0/1/2/3/4 and `file:line:col  FLMxxxx  message`, `check` to stdout, `generate` to stderr | L346-349 | true | `packages/cli/src/exit-codes.ts:9-22`; `packages/cli/src/commands/report.ts:88-92` (`sink = mode === 'check' ? io.stdout : io.stderr`) | none |
| `.flamme/` inventory: artifacts, index, runtime, graphql, ambient (`.gql` only), props, routes, auto-routes, schema, manifest keys, tsconfig | L356-369 | true | `packages/core/src/emit.ts:1701-1726`, `1558-1575`, `1603-1629`, `1379-1421`; `packages/router/src/routes-shim.ts:36` | none |
| Banner line and the four files that cannot carry it | L384-391 | true | `GENERATED_BANNER` `packages/core/src/emit.ts:52`; pinned by `packages/core/test/banner.test.ts` | none |
| Atomic writes, unchanged files skipped, rollback, stale artifacts deleted | L371-372 | true | `packages/core/src/generate.ts:385-441`, `473-482`; `packages/core/test/hardening.test.ts:592` | none |
| `$flamme` and `$flamme/*` aliases; object form merges with plugin winning | L577-586 | true | `packages/vite/src/aliases.ts` (`flammeAliases`, `injectAliases`) | none |
| Generated `tsconfig.json` contents (`baseUrl`, `rootDirs`, both paths, include list, `noEmit`, strictness, trailing newline) | L599-602 | true | `emit.ts:1379-1420`; identical strict options to `tsconfig.base.json` | none |
| Inline query in a component is `FLM1027`; an unbound `graphql` tag warns `FLM1011` | L476-482 | true | `extract.ts:1331` (`FLM1027`), `extract.ts:1350-1357` (unbound tag, warning) | none |
| `createFlamme` accepts `{ client }` or a factory, builds in a detached scope, provides `FLAMME_KEY` and `$flamme`, disposes together | L505-508 | true | `packages/vue/src/client.ts` (`createFlamme`, `FLAMME_KEY = Symbol.for('flamme')`) | none |
| Route conventions (`index.vue`, `about.vue`, `[id].vue`, `[[id]].vue`, `+layout.vue`, `404.vue`) and param coercion from the document's variable types | L558-564 | true | `packages/router/src/conventions.ts` (`NOT_FOUND_FILES = ['404.vue', '[...notFound].vue']`); `packages/router/src/variables.ts` (`coerceParam`) | none |
| "there is no editor language-service plugin in v1 and no `compilerOptions.plugins` entry" | L613-616 | true | no LSP package in `packages/`; `emitTsconfig` sets no `plugins` | none |

---

## `docs/fragments.md`

| claim | location (line) | verdict | evidence | suggested fix |
| --- | --- | --- | --- | --- |
| "For a fragment `SpriteInfo`, the generated artifact module exports five things": `$key`, `$data`, `$unmasked`, `$input`, `SpriteInfo` | L490-512 | false | `emit.ts:475-485` emits no `$result`/`$input`/`$unmasked` for a fragment; the module is `$artifact`, `$key`, `$data`, the `SpriteInfo` type and `export default document` (`emit.ts:514-526`; `apps/pokedex/.flamme/artifacts/SpriteInfo.ts:87-117`) | list `$key`, `$data`, `$artifact`, `SpriteInfo` and the default document |
| "`$unmasked` is the escape hatch for tests and devtools" (for a fragment) | L518 (and `$unmasked` in the L507 excerpt) | false | no `SpriteInfo$unmasked` exists; `$unmasked` is emitted for operations only (`emit.ts:479-481`) | say the fragment's own full view is a parent operation's `$unmasked`, or drop the line |
| `FragmentHandle` table lists only `data` and `pending` | L454-457 | stale | the interface also has `partial: ComputedRef<boolean>` (`packages/vue/src/fragment.ts:37-48`) | add the `partial` row |
| "A child of such a parent takes the parent's own type (`$unmasked`), not a `$key`" | L430-434 | stale | true for an operation parent; a fragment parent has no `$unmasked` | qualify as "the parent operation's `$unmasked`" |
| `useFragment(reference, artifact)` signature, `FragmentHandle`, sync first read, watched reference, per-fragment subscription `` `${parent}::${hash}` ``, null/undefined legal, `FLM4002` once per name, detached-use warning | L443-473 | true | `packages/vue/src/fragment.ts:37-48`, `84-163`; `packages/runtime/src/client.ts:370-386` builds `` key: `${reference.parent}::${artifact.hash}` `` | none |
| The ` $fragments` marker rules (leading space, flat object, `{ parent, variables }`, no marker for inlined objects, identity reuse) | L527-549 | true | `packages/runtime/src/mask.ts:11-14` (`fragmentKey = ' $fragments'`), `isFragmentRef` | none |
| `isFragmentRef` and `fragmentKey` come from `@flamme/runtime` and are re-exported from `@flamme/vue` | L551-553 | true | `packages/vue/src/index.ts:40` | none |
| Validator table, including `@when` accepted and `@mask_disable` rejected | L420-428 | true | `packages/runtime/src/mask.ts:44-70` documents exactly these two edge cases | none |
| `hasFragment(value, name)` semantics | L416-418 | true | `mask.ts:62-70` | none |
| `props.ts` excerpt and the four-row "you want / write / what checks it" table | L390-410 | true | `packages/core/src/props.ts` (`emitPropsModule`, `fragmentPropName`); `$flamme/props` is not re-exported from `index.ts` (`emit.ts:1432-1434`) | none |
| Prop key is the fragment's root type in lower camel | L412-414 | true | `packages/core/src/props.ts: fragmentPropName` | none |
| `raw` printing rules (`__typename` first, fields in name order, spreads last), definitions appended in name order with a trailing newline, `hash = sha256(raw)` | L208-241 | true | `packages/core/src/ir.ts:1498-1523` (`transitiveSpreads(...).toSorted()`, `parts.join('\n\n') + '\n'`), `packages/core/src/hash.ts` | none |
| Compiled selection marks spread fields `visible: false` and writes one ` $fragments` entry | L243-245, L332-333 | true | `packages/core/src/emit.ts` (`renderType` masked), generated artifact excerpt shape | none |
| One document, one request; layout document is a separate artifact/loader/request; warm cache is zero requests | L304-318 | true | `packages/router` loader per document; `[routing.md](/routing#what-it-costs-the-request-counts)` | none |
| The fragment plugin in the client pipeline has no request hook | L289-291 | true | `packages/runtime/src/plugins/fragment.ts` (no `network` stage) | none |
| `FLM1001` unknown spread, `FLM1002` unreached fragment | L154-156 | true | `packages/core/src/validate.ts` (`FLM1001` at ~1110, `FLM1002` unreached-fragment check) | none |
| Edge cases table (`@include(if: false)` optional field, list fragment in a mutation payload, embedded-type spread, `@paginate` in a fragment is `FLM1008`, `FragmentSpec.arguments` always `{}`) | L577-584 | true | `emit.ts` writes `"arguments": {}` (`apps/pokedex/.flamme/artifacts/Info.ts:194`); `validate.ts:483-490` rejects `@paginate` in a fragment | none |
| "the same mechanism Houdini and Relay use", with a link to `/parity` | L320-327 | unverifiable | it is a claim about other projects' compilers; nothing in this repo proves it | cite Houdini/Relay sources or soften to "the same shape as" |

---

## `docs/cache.md`

| claim | location (line) | verdict | evidence | suggested fix |
| --- | --- | --- | --- | --- |
| `QueryResult` interface block lists 8 members | L133-146 | false | the real interface has 10: it also has `hasNext: boolean` and `deferred: DeferredState` (`packages/runtime/src/result.ts:12-40`) | add the two members to the block and the table |
| The flag table documents only the 8 members | L150-159 | stale | `hasNext`/`deferred` are documented in the interface's own comments and in `effect.md:90` | add two rows |
| "`mergeResult` compares only these eight keys with `Object.is`" | L161 | false | `RESULT_KEYS` has ten entries, `hasNext` and `deferred` included (`packages/runtime/src/lifecycle.ts:583-594`) | "ten keys" |
| "`@cache` on a mutation or subscription it is `FLM1015` as a warning" | L182-183 | false | `validate.ts:1197-1206` emits `FLM1011` warning ("`@cache` on a `<kind>` has no effect") | `FLM1011` |
| Cache facade composition (storage, lists, subscriptions, stale, GC) and one cache per client | L42-44 | true | `packages/runtime/src/cache/index.ts:68-90` | none |
| Record-id forms `_ROOT_`, `Type:keyValue` joined with `__`, `Type:parentId:fieldKey` | L55-60 | true | `packages/runtime/src/reader.ts` (`ROOT_RECORD`); `packages/runtime/src/cache/keys.ts:17`, `107-113` | none |
| `computeID` requires every key field present and non-null; `computeKey` sorts argument names and renders GraphQL literals | L62-65 | true | `keys.ts:107-134`, `26-35` | none |
| `evaluateKey` substitutes `$var`, missing becomes `null`, tracks string state | L67-69 | true | `keys.ts:37-70` | none |
| Key precedence: schema `@key`, then `types.<Type>.keys`, then `defaultKeys` (`['id']`) | L73-78 | true | `packages/core/src/schema.ts:250-260`; `packages/runtime/src/cache/keys.ts: keyFieldsForType` | none |
| `cacheKeys`/`defaultKeys` emitted into `.flamme/runtime/index.ts` and passed to `createClient` | L79-89 | true | `emit.ts:1484-1492` | none |
| "more than one `@key`, or a `@key` naming a non-scalar field, is `FLM1015`" | L96-98 | true | `packages/core/src/schema.ts:191`, `257` | none |
| An alias renaming a key field of its parent type is `FLM1021` | L100-101 | true | `validate.ts:716-723` | none |
| Embedded rules (`recordIdFor` null cases, inline storage, no marker, exempt from `FLM1005`) | L105-113 | true | `keys.ts:160-178`; `write.ts:94-150`; `validate.ts` FLM1005 | none |
| A `@paginate` or `@list` field gets the synthetic id `Type:parentId:fieldKey`; connection nodes fall back to the connection record | L116-117 | true | `keys.ts:110-113`; `write.ts:139-147` | none |
| `writeNestedRecords` extra pass | L119-121 | true | `packages/runtime/src/reader.ts:182`, `191-223` | none |
| Policy precedence `explicit ?? artifact.policy ?? client.config.cachePolicy`, default `CacheOrNetwork` | L167-169 | true | `packages/runtime/src/requests.ts: resolveCachePolicy`; `client.ts` default | none |
| Policy table (`CacheOrNetwork`, `NetworkOnly`, `CacheAndNetwork` for a non-page request, `CacheOnly` committing `partial`/`source: 'cache'`/`errors: [CACHE_MISS]`/`fetching: false`) | L171-176 | true | `packages/runtime/src/plugins/cache.ts:145-154` | none |
| `CACHE_MISS` is a frozen `{ message: 'CacheMiss' }`, tested by identity with `isCacheMiss` | L178-179 | true | `plugins/cache.ts:32-37` | none |
| Layer semantics: layer 0 base, top-down read, `clearLayer(..., {resolve})`, detached write to base, `cache.storage.layers` | L202-209 | true | `packages/runtime/src/cache/storage.ts`, `cache/index.ts:213-241` | none |
| Optimistic mutation flow (`source: 'optimistic'`, resolve to `network`, rollback sets `stale: true`) | L211-214 | true | `packages/runtime/src/plugins/mutation.ts` | none |
| `useMutation(...).mutate({ variables, optimistic })` | L216-226 | true | `packages/vue/src/mutation.ts` (`MutateOptions.optimistic: DeepPartial<TData>`) | none |
| `SubscriptionSpec` block and `FragmentKey` forms | L230-251 | true | `packages/runtime/src/cache.ts` (`SubscriptionSpec`); `packages/runtime/src/artifact.ts:321` documents `List:<name>::<hash>` | none |
| Field-precise indexing, one microtask flush, `Cache.epoch` monotonic, listener exceptions collected | L253-258 | true | `packages/runtime/src/cache/subscriptions.ts`, `cache/index.ts:145` | none |
| Invalidation table (`refresh`, `markRecordStale`, `markTypeStale`, `delete`, `QueryLifecycle.invalidate()`, no `Cache.invalidate`) | L262-268 | true | `cache/index.ts:178-208`; `packages/runtime/src/lifecycle.ts` (`invalidate`) | none |
| `CacheMessage` union; registry emits only `update` | L270-272 | true | `packages/runtime/src/cache.ts` (`CacheMessage`); subscriptions emit `{kind:'update'}` | none |
| Structural sharing via `cache.read({ selection, parent, variables, previous })` | L278-292 | true | `packages/runtime/src/cache/index.ts` read path; one last-snapshot slot per key | none |
| `@list(name:)` registers an ordered list stored as `ids` on the synthetic `List:<name>` record | L300-301 | true | `packages/runtime/src/cache/lists.ts:16-20`, `155-190` | none |
| `@list(name: X)` generates `X_insert`/`X_remove`/`X_toggle`; `FLM1016`, `FLM1012`, `FLM1007` | L326-329 | true | `packages/core/src/validate.ts` (`listFragmentAction`), `emit.ts:1525-1532` | none |
| `ListHandle` method table and layer resolution `options.layer ?? storage.topLayer()`, `UnknownListError` `FLM4003` | L331-346 | true | `lists.ts:100-190`, `270`; `packages/runtime/src/errors.ts` | none |
| Pagination: one paginated field per document (`FLM1009`), `@paginate` in a fragment is `FLM1008`, `SinglePage` field key includes cursor args with missing ones as `null`, `Infinite` merges and pages use `NetworkOnly` | L350-360 | true | `validate.ts` FLM1009/FLM1008; `packages/runtime/src/cache/pages.ts` | none |
| `useQuery` pagination surface (`pageInfo`, `hasNextPage`, `loadingNextPage`, `loadNextPage()`, `client.fetchNextPage`) | L362-369 | true | `packages/vue/src/query.ts:38-99`; `packages/runtime/src/client.ts:423-431` | none |
| A page request runs on a second store with `cacheParams: { disableSubscriptions: true, applyUpdates }` | L371-373 | true | `packages/runtime/src/client.ts:637-647`; `packages/runtime/src/store.ts:76`, `135-139` | none |
| `FLM4004` warns once for a page method with no `refetch`; `client.readConnection` and `cursorHandlers` return `{ loadNextPage, loadPreviousPage, nextCursor, previousCursor }` | L375-377 | true | `packages/runtime/src/cache/pages.ts:275-295`; `client.ts:408-410` | none |
| Page key `<document name>.<field path joined by '.'>\|<root key raw>`; serialization skips pages not in the base layer | L379-380 | true | `packages/runtime/src/cache/pages.ts:64-75` | none |
| GC `maxRecords` default 10,000, `gc: { maxRecords }`, pinned records; `staleTime` default `'infinite'` | L384-390 | true | `packages/runtime/src/cache/gc.ts:24`, `cache.ts:61-63`, `stale.ts:119-128` | none |
| `SerializedCache` block; `serialize()` base layer only; `hydrate(snapshot)` validates first; `flushNow()` | L396-418 | true | `packages/runtime/src/serialize.ts`; `cache/index.ts:320-322`; `client.ts:433-447` | none |
| `hydrate` rejection reasons and `SnapshotVersionMismatchError` (`FLM4005`); no `snapshot`/`restore`/`deserialize` on the client | L420-426 | true | `cache/index.ts` hydrate validation; `packages/runtime/src/errors.ts` | none |
| "`@flamme/local` ... `restore()` is a method of `@flamme/local`'s store" | L428-430 | unverifiable | `packages/local/src/store.ts` was not read in depth; `restore()` name not confirmed | verify `restore` spelling in `packages/local/src` |

---

## `docs/directives.md`

| claim | location (line) | verdict | evidence | suggested fix |
| --- | --- | --- | --- | --- |
| "Pass-through directives ... `@include`, `@skip`" (two only) | L12 | false | `PASS_THROUGH_DIRECTIVES = ['include', 'skip', 'defer', 'stream']` (`packages/core/src/validate.ts:66`) | add `@defer`, `@stream` |
| The "Declared directive definitions" block omits `@defer` and `@stream` | L26-45 | false | `SCHEMA_DIRECTIVE_DEFINITIONS` also carries `directive @defer(if: Boolean = true, label: String) on FRAGMENT_SPREAD \| INLINE_FRAGMENT` and `directive @stream(if: Boolean = true, label: String, initialCount: Int = 0) on FIELD` (`packages/core/src/schema.ts:63-67`) | add both declarations |
| The reference table has no `@defer`/`@stream` rows | L49-67 | false | same as above; `ssr.md:286` and `ssr.md:451` link here for "`@defer` and its labels" | add rows (locations, `if`/`label`/`initialCount`, `FLM1008` inside a fragment definition, `FLM1007` misuse) |
| `@cache` reference row: codes "`FLM1015` (warning), `FLM1008`" | L56 | false | `validate.ts:1197-1206` emits `FLM1011` warning for a mutation/subscription; `FLM1015` is only the schema `@key` code | `FLM1011` (warning), `FLM1008` |
| "`@cache` on a mutation or subscription is `FLM1015` with warning severity" | L172-173 | false | same source path | `FLM1011` |
| Compiler-directive list and reserved list | L9-11, L13-14, L526-534 | true | `SUPPORTED_DIRECTIVES` (`validate.ts:48-63`) and `RESERVED_DIRECTIVES` (`validate.ts:84-98`) match exactly, including `__runtimeScalar` | none |
| "An unknown directive that is in none of these groups is reported by `graphql.validate` as `FLM1007`" | L19 | true | `validate.ts:739-741` (`continue; // unknown directives are FLM1007 through graphql.validate`), code set at `validate.ts:675` | none |
| `@key` is a schema directive, rejected on a document/definition with `FLM1008`, `FLM1015` for duplicates/non-scalars | L16-17, L67, L519-520 | true | `validate.ts:1166-1170`; `schema.ts:191`, `257` | none |
| `@loading` reference row (`LoadingSpec.kind`, `enableLoadingState`, `cascade`, `FLM1011`, `FLM1013`) | L51 | true | `packages/core/src/ir.ts:164-172`, `242-246`, `923`; `validate.ts:795-813` | none |
| `@loading` details: operation/definition sets `'global'`, a directive in the selection sets `'local'`; `count:` on a non-list is `FLM1013`; a non-integer is `FLM1011`; frames carry `PendingValue` and a non-enumerable symbol; `isPending`/`isLoaded` semantics; `' $loadingFrame'` discriminant | L87-98 | true | `ir.ts:242-246`; `validate.ts:795-813`; `packages/runtime/src/loading.ts:87-98`; `packages/runtime/src/artifact.ts:265` | none |
| `@paginate`: `edges` or list required else `FLM1007`; `mode` default; `pageSize` from `first` default 10; method `'offset'` when the type has `offset`/`limit`; `SinglePage` produces `refetch`; injected `pageInfo`/cursor fields are `visible: false`; a fragment gets `FLM1008` naming `<FragmentName>_Pagination_Query` | L120-129 | true | `packages/core/src/ir.ts:1225`, `1245`; `packages/core/src/paginate.ts`; `validate.ts` FLM1009/FLM1008 | none |
| `@list` details (`FLM1007`, `FLM1012`, filters from arguments, `FLM1016`, `ListSpec.connection`) | L142-148 | true | `validate.ts` list checks; `emit.ts` `ListSpec` | none |
| Masking details (`defaultFragmentMasking: 'disable'`, masked spread writes an entry with `visible: false`, unmasked inlines, both on one spread is `FLM1014`) | L154-158 | true | `validate.ts:940` (`FLM1014`); `packages/runtime/src/mask.ts` | none |
| `@dedupe`: `match: 'variables'` key `<hash>::<stable variables>`, `match: 'all'` hash alone, `cancelFirst`, "On by default" | L177-189 | true | `packages/runtime/src/requests.ts:137-154` | none |
| `@prepend`/`@append` and `@listTarget` details (`position`, `defaultListPosition`, `target: 'single'`, `FLM1011`/`FLM1016`/`FLM1008`) | L193-230 | true | `validate.ts:80-81`, `742-753`; `emit.ts` list operations | none |
| `@optimisticKey` details (`Species:@@optimistic:1`, remap rules, rollback, `isOptimisticId`, `OPTIMISTIC_ID_PREFIX`, multi-field key note) | L234-259 | true | `packages/runtime/src/optimistic.ts` (`OPTIMISTIC_ID_PREFIX = '@@optimistic:'`); `client.ts` remap | none |
| `@required` section: types, `FieldSpec.required`, nullable direct parent, DEV warning text, `REQUIRED_MISSING_TYPENAME`, `partial: true`, `@cache(partial: true)` suppression, spread marks every field, misuse table | L263-354 | true | `packages/runtime/src/required.ts` (`REQUIRED_MISSING_TYPENAME = "@required field missing; don't match this"`); `validate.ts:755-766`; pinned by `docs/site/checks/directives.mjs` | none |
| `@when`/`@when_not`: string argument naming a Boolean variable, absent-not-null, read-time gate, `raw` prints `@include(if:)`/`@skip(if:)`, marker stays unconditional, excluded fields are not subscribed, misuse table | L358-486 | true | `validate.ts:1137-1206`; `packages/core/src/ir.ts` printer; `packages/runtime/src/when.ts`-backed reader; `packages/runtime/test/when.test.ts` | none |
| `@include`/`@skip` pass-through, optional `?` in generated types | L490-505 | true | `validate.ts:66`; `emit.ts` optional emission for directive-bearing fields | none |
| Reserved list provenance ("exactly `RESERVED_DIRECTIVES` in `packages/core/src/validate.ts`") | L534 | true | `validate.ts:84-98` | none |

---

## `docs/tutorial-pokedex.md`

| claim | location (line) | verdict | evidence | suggested fix |
| --- | --- | --- | --- | --- |
| "one route, **three documents, five fragments**" | L8 | false | `apps/pokedex/.flamme/manifest.json` lists 8 documents: 4 operations (`Info`, `Favorites`, `SpeciesTypes`, `ToggleFavorite`) and 4 fragments (`SpriteInfo`, `SpeciesPreview`, `MoveDisplay`, `FavoritePreview`) | "one route, four documents, four fragments" |
| "Every snippet below is the code that runs" | L9 | false | the snippets for `src/client.ts`, `src/routes.ts`, `SpeciesPanel.vue`, `MoveBrowser.vue` and `[[id]]/+page.gql` do not match those files (rows below) | "Every snippet below is the shape of the code that runs; the files under `apps/pokedex/src` are the source of truth" |
| `SpeciesTypes` is `src/pages/[[id]]/+page.types.gql` read with `usePageQuery({ document: 'types' })`, "a file named `+page.<handle>.gql` gets its own generated loader and is read by that handle", "Two **primary** documents in one directory would be a `FLM3004` warning" | L237-257 | stale | the named-document option was removed: `usePageQuery({ document })` throws `FLM4015` (`packages/router/src/auto.ts:220-240`), and `+page.<handle>.gql` is retired as `FLM3007`, never a loader (`packages/router/src/routes-plan.ts:394-410`). The app already moved to a route group while this audit ran (`apps/pokedex/src/pages/[[id]]/(types)/{+page.gql,+page.vue}`); `FLM3004` is not in the route-warning union, which is `FLM3001`-`FLM3008` (`routes-plan.ts:168-174`) | rewrite as a route group: `src/pages/[[id]]/(types)/+page.gql` plus `(types)/+page.vue` calling `usePageQuery<SpeciesTypes$result>()` with no argument, rendered by the parent through a `<RouterView />` slot |
| `src/routes.ts` "is a four-line convenience" whose body is `createFlammeRouter({ client: options.client, routes: records })` | L117-128 | false | the file is 65 lines: `AppRouterOptions` with `history` and `loaders`, `stripLoaders`, and it returns `FlammeRouter & { routes }` (`apps/pokedex/src/routes.ts:21-65`) | republish the real excerpt, or state that it forwards `history`/`loaders` and re-exports `createFlammeRouter` |
| The `Info` document as shown (no `@defer`) | L163-189 | false | the real `+page.gql` wraps `evolution_chain` in `... @defer(label: "evolutionChain") { ... }` and also selects `learned_at`, `method` and the `move` fields inside `moves.edges.node` (`apps/pokedex/src/pages/[[id]]/+page.gql`) | add the `@defer(label: "evolutionChain")` inline fragment and the extra move fields; the page's own `SpeciesPanel` reads that label |
| `MoveBrowser` example declares props `species`, `loading`, `hasNextPage`, `hasPreviousPage`, `loadingNextPage`, `loadingPreviousPage` | L355-383 | false | the component also declares `readonly id: number` (`apps/pokedex/src/components/MoveBrowser.vue:18-26`), and the page block on L387-398 passes `:id="props.id"`; the doc's two blocks cannot both typecheck | add `readonly id: number` to the doc's `defineProps` |
| `SpeciesPanel.vue` snippet declares `{ species, loading }` and renders `Sprite`/`SpeciesPreview` directly | L315-330 | stale | the component also takes `favoritePending`, `types?`, `result: DeferredSource` (`apps/pokedex/src/components/SpeciesPanel.vue:25-45`) and wraps the chain in `<Deferred>` | republish the real prop block or mark the block as an excerpt |
| `src/client.ts` snippet: `createAppClient(options: { fetch?: TransportFn })`, a bare `transport` with no multipart/`INCREMENTAL_ACCEPT` handling | L31-76 | stale | the real factory takes `AppClientOptions` (`fetch`, `hydrate`, `adapter`, `key`, `online`), exposes `createTransport(endpoint)` and requests `multipart/mixed` for a document with `@defer` (`apps/pokedex/src/client.ts:50-109`) | republish the real signatures, or reduce the block to the `local`-mode call and cite the file |
| `Src/main.ts` snippet mounts `App from './pages/+layout.vue'` | L98-115 | stale | `main.ts` mounts a bare `RouterView` root because the generated table already nests pages under the layout record (`apps/pokedex/src/main.ts:43-45`) | show `createApp({ render: () => h(RouterView) })` |
| Fragment table (5 rows, types and declaring files) | L264-270 | true | `apps/pokedex/src/components/{Sprite,SpeciesPreview,MoveDisplay,FavoritePreview}.vue`; `MoveDisplay on SpeciesMove` matches the artifact | none |
| Embedded-type boundary: `SpeciesMove` has no key field, `FLM1023`, `MoveEntry` alias instead of `useFragment` | L342-348 | true | `node packages/cli/dist/bin.js check` in `apps/pokedex` prints exactly one diagnostic: `src/pages/[[id]]/+page.gql:27:7  FLM1023 Fragment "MoveDisplay" is spread on "SpeciesMove", which has no key fields; ...`; `apps/pokedex/src/species-types.ts` documents the `MoveEntry` alias | none (line/column match this tree) |
| `speciesIdOf` snippet | L138-146 | true | `apps/pokedex/src/species-id.ts` is identical | none |
| Favorites document, `@list(name: "FavoriteSpecies")`, first response seeds membership | L204-216 | true | `apps/pokedex/src/documents/Favorites.gql`; `packages/runtime/src/cache/lists.ts:206-229` | none |
| `ToggleFavorite` inline `graphql()` in the page component, and the `...FavoriteSpecies_toggle` spread | L221-235, L413-427 | true | `apps/pokedex/src/pages/[[id]].vue:78-90`; `@list` generates the three pseudo-fragments | none |
| Favourite mutation snippet (`useMutation`, `optimistic`, `mutationErrors`), local-first queueing, `useSyncStatus()` | L433-460 | true | `apps/pokedex/src/pages/[[id]].vue:95-160` (same call shape; the doc's `pending` name is the handle's) | none |
| Loading/error computeds and the `/152` error body | L466-497 | true | `apps/pokedex/src/pages/[[id]].vue:126-135`; `apps/pokedex/server/resolvers.ts:114` throws `No Pokémon found with id ${id}`; asserted in `apps/pokedex/test/integration.test.ts:179` | none |
| `createFlammeRouter`'s `dataLoader()` already lists `QueryLoaderError`; a hand-written table passes `{ router, errors: [QueryLoaderError] }` | L499-506 | true | `packages/router/src/auto.ts:257-262` (`errors: [QueryLoaderError]`) | none |
| Pagination behaviours (second store, cached window adoption, `@loading(count: 1)` placeholder) | L400-405 | true | `packages/runtime/src/client.ts:637-647`; `apps/pokedex/test/deferred.test.ts` and `route-query.test.ts` | none |
| Running-it commands (`dev`, `generate`, `test`, `flamme check`), "151 species, 38 moves" | L531-543 | true | `apps/pokedex/package.json` scripts; `apps/pokedex/data/dataset.json` has 151 species and 38 moves | none |
| Offline walkthrough: five steps, `1 change waiting to sync`, no service worker, `apps/pokedex/test/local-first.test.ts` runs the same steps | L545-563 | true | banner template in `apps/pokedex/src/pages/[[id]].vue`; `apps/pokedex/test/local-first.test.ts` has warm-cache, offline-queue, reload, replay and banner tests | none |
| "`src/main.ts` awaits `flamme.ready` before the first render" | L14-19 | true | `apps/pokedex/src/main.ts:38` | none |
| Generated record carries `createPageLoader(client, DocInfo, [{ variable: 'id', param: 'id', coercion: 'int' }])` | L130-133 | true | `apps/pokedex/.flamme/routes.ts:39` | none |

---

## `docs/ssr.md`

| claim | location (line) | verdict | evidence | suggested fix |
| --- | --- | --- | --- | --- |
| Block labelled `src/client.ts — the Pokedex's container` imports `{ transport } from './transport.js'` | L27-49 | false | `apps/pokedex/src/transport.ts` does not exist; the app's `src/client.ts` defines and exports `createTransport(endpoint)` and `transport` itself and puts the client in local-first mode (`apps/pokedex/src/client.ts:50-144`) | relabel as an illustrative container, or import from `./client.js` |
| The payload example's root link key for `species` | L210 | false | `Info.species` has `keyRaw: "species(id: $id, delay: 500)"` (`apps/pokedex/.flamme/artifacts/Info.ts:98`) and keys are the evaluated `keyRaw` (`packages/runtime/src/cache/write.ts:78`), so the link key is `species(id: 1, delay: 500)` | show `"species(id: 1, delay: 500)": "Species:1"` or use a document with no arguments |
| `createAppClient` snippet "already takes the payload on a server and ignores it in the browser" | L41-49, L443-444 | stale | the real factory takes `hydrate` and forwards it to `createFlamme` (`apps/pokedex/src/client.ts:95-138`); it is `src/main.ts` that never passes one | say "the browser entry passes no `hydrate`, so the option is unused in the Pokedex" |
| Two `createAppClient` signatures are published for the same file | L27-49 vs `tutorial-pokedex.md:63-75` | stale | the real file's options are `{ fetch, hydrate, adapter, key, online }` | publish one version |
| `createFlamme()` per request, detached `effectScope`, raw client, sync `hydrate`, `dispose()` idempotent and LIFO | L23-25, L62-63 | true | `packages/vue/src/client.ts` (`createFlamme`, `dispose`); `packages/vue/test/create-flamme.test.ts` | none |
| `FLM4008` warning when one client is installed into a second app on the server | L76-83 | true | `packages/runtime/src/errors.ts` (`FrozenSnapshotError`, `FLM4008`), warning text in the Vue client | none |
| Vue store registry is a `WeakMap` keyed by client | L85-87 | true | `packages/vue/src/stores.ts` | none |
| `createMemoryHistory` and `DataLoaderPlugin` are re-exported from `@flamme/router/auto` | L97, L105-106, L297 | true | `packages/router/src/auto.ts:57` (`export { DataLoaderPlugin, ... }`) and `:327` (`export { createMemoryHistory, createRouter, createWebHistory }`) | none |
| Router must be awaited before `renderToString`; `app.use(flamme.plugin)`, `DataLoaderPlugin`, then router; `router.push(url)`, `router.isReady()` | L108-127 | true | `packages/router/src/auto.ts:257-262`; `packages/vue/test/ssr.test.ts` | none |
| `useAwaitedQuery(artifact, variables?, options?)` is `useQuery` plus a server wait, needs `<Suspense>`; `QueryHandle.settled?()` is the primitive and only `useQuery` handles implement it | L163-185 | true | `packages/vue/src/ssr.ts:32-47`; `packages/vue/src/query.ts:84-94`, `339` | none |
| `client.serialize()` returns `SerializedCache`; `serialize` writes the base layer only; `hydrate` validates then writes; `FLM4005` on mismatch | L189-227 | true | `packages/runtime/src/cache/index.ts:320-322`, hydrate path; `packages/runtime/src/errors.ts` | none |
| If hydration is skipped, the first client render matches only when `router.isReady()` is awaited before mount | L229-244 | true | argument matches the loaders' behaviour in `packages/router/src/auto.ts` | none |
| `@defer`/`@stream` are answered with `multipart/mixed`; the store's own request resolves after the last patch; a route loader settles at the first payload since the first-payload change | L246-265 | true | `packages/runtime/src/network/incremental.ts`; `packages/runtime/src/plugins/cache.ts` (`consumePatches`); route loader first-payload behaviour | none |
| `packages/vue/test/ssr-defer.test.ts` asserts the server HTML has the deferred data and the boundary renders the default slot | L254-256 | true | `packages/vue/test/ssr-defer.test.ts:190-205` (`expect(html).toContain('Ivysaur')`, `not.toContain('fallback')`) | none |
| `stripLoaders` excerpt and "used by tests only" | L271-278 | true | `apps/pokedex/src/routes.ts:59-65` is identical; `loaders: false` is test-only | none |
| `apps/pokedex/test/deferred.test.ts` asserts fallback placeholders, then three links, one request | L281-286 | true | `apps/pokedex/test/deferred.test.ts:128-149` (`toHaveLength(3)` placeholders, `toEqual(['/1','/2','/3'])`, `gated.requests()).toBe(1)`) | none |
| Complete server entry and host (`server.mjs`, `server-host.mjs`), client entry with `hydrate` before mount | L288-399 | true | shapes match `packages/vue/src/client.ts` and `packages/router/src/auto.ts`; blocks are labelled illustrative and are not files in this repo | none |
| Nuxt shape | L401-430 | true | explicitly labelled illustrative, not compiled | none |
| "The Pokedex is client-only ... `src/main.ts` mounts before the first navigation settles and never hydrates" | L17-19, L432-444 | true | `apps/pokedex/src/main.ts:50-54` | none |
| "See [directives.md](/directives) for `@defer` and its labels" | L286, L451 | unverifiable | the link resolves, but `directives.md` documents no `@defer`/`@stream` at all (see that table) | after fixing `directives.md`, this link becomes sound |

---

## `docs/effect.md`

| claim | location (line) | verdict | evidence | suggested fix |
| --- | --- | --- | --- | --- |
| "A mutation is the one gap: the mutation effect does not pass a signal ... the fix is to thread the thunk's signal into `client.mutate`; it has not landed in this package" | L199-203 | false | `mutateWith` already passes it: `try: (signal) => client.mutate(artifact, { variables, signal, ... })` (`packages/effect/src/operations.ts:87-95`), and `packages/effect/test/interruption.test.ts:133` is "aborts an in-flight mutation, so interrupting a fiber cancels the request too" | delete the gap, or replace with "a mutation is aborted through the same signal" |
| "@effect/atom-vue's `latest` dist-tag is an Effect 3 beta (`4.0.0-beta.107`)" | L30 | false | npm registry: `@effect/atom-vue@4.0.0-beta.107` declares `peerDependencies.effect: "^4.0.0-beta.107"`; it is an Effect 4 beta | "an older Effect 4 beta" |
| Version pins: `effect` peer `4.0.0-rc.115`; npm `latest` for `effect` is `3.22.2`; `4.0.0-rc.115` is the newest 4.x; `@effect/atom-vue` `latest` is `4.0.0-beta.107` | L19-30 | true | `packages/effect/package.json` peers; npm registry `dist-tags` (`effect`: latest `3.22.2`, rc `4.0.0-rc.115`; `@effect/atom-vue`: latest `4.0.0-beta.107`, rc `4.0.0-rc.115`) | none |
| `Flamme` is a `Context.Service`; the service holds `{ client, query, mutate, prefetch, subscribe, incremental }`; free functions are the same five | L40-58 | true | `packages/effect/src/service.ts:21-58`; `packages/effect/src/fns.ts` | none |
| `flammeLayer(config)` builds the HTTP transport from `url`/`headers`/`fetch`/`credentials` or takes `transport`; `clientLayer(client)` with `{ dispose: true }` | L60-64 | true | `packages/effect/src/layer.ts:29-73` (`FlammeEndpointConfig`, `FlammeTransportConfig`, `ClientLayerOptions`) | none |
| Config table rows (`subscribe` failing with `FlammeSubscriptionError`, `cache`/`keys`/`defaultKeys`/`scalars`/`cachePolicy`/`plugins`/`enabled` straight to `createClient`, `hydrate`) | L66-72 | true | `packages/effect/src/layer.ts:29-73` | none |
| `query` result is the runtime `QueryResult` unchanged, with `hasNext` and `deferred`; `options` carries `variables` and `policy`; `prefetch` discards the value | L89-95 | true | `packages/effect/src/service.ts:27-47`; `packages/effect/src/operations.ts` | none |
| `mutate(artifact, { variables, optimistic })`, variables required | L99-110 | true | `packages/effect/src/fns.ts:26-31`; `FlammeMutationOptions` | none |
| `subscribe` is one element per payload, ends when the transport completes, scope owns the transport, failures are `FlammeSubscriptionError` | L114-128 | true | `packages/effect/src/streams.ts`; `packages/effect/test/streams.test.ts`, `interruption.test.ts:83-92` | none |
| `incremental` yields the initial payload then one element per patch, ends on `hasNext: false`, always asks the network | L130-143 | true | `packages/effect/src/streams.ts`; `packages/effect/test/streams.test.ts` | none |
| Error tag table (tags, mapped runtime classes, codes `FLM3001`-`FLM3004`, `FLM4006`, fields) | L147-159 | true | `packages/effect/src/errors.ts`; the nine tags are all exported from `packages/effect/src/index.ts` | none |
| `Effect.catchTags` snippet | L163-177 | true | `packages/effect/src/errors.ts` (`Data.TaggedError` per class) | none |
| A data-plus-errors response is not a failure; `FlammeGraphQLError` is the error-list/no-data case | L179-181 | true | `packages/effect/src/errors.ts`, `operations.ts` | none |
| Interruption/retry/timeout block; interrupting a fiber aborts through `AbortSignal`; a stream's scope closes its subscription | L185-198 | true | `packages/effect/test/interruption.test.ts:27-133` | none |
| `decodeVariables`/`decodeResult` semantics and the "only two" rationale | L205-236 | true | `packages/effect/src/schema.ts` | none |
| `makeRuntime`/`makeClientRuntime`, one runtime per request disposed in `finally` | L238-260 | true | `packages/effect/src/runtime.ts`; `packages/effect/test/runtime.test.ts` | none |
| `effect/unstable/reactivity` is the atom core and `@effect/atom-vue` re-exports `Atom`/`AtomRegistry`/`AsyncResult` | L276-277 | true | `packages/effect/src/vue/{app,query,mutation,fragment}.ts` import `effect/unstable/reactivity/Atom` etc. and `registryKey` from `@effect/atom-vue` | none |
| Atoms `main.ts` snippet and `createFlammeAtoms(layer, options?)` member table (`runtime`, `registry`, `client`, `query`, `page`, `mutate`, `subscribe`, `fragment`, `refetch`, `dispose`) | L279-319 | true | `packages/effect/src/vue/app.ts:40-84` | none |
| Selector list (`queryData`, `queryErrors`, `queryFetching`, `queryPartial`, `queryResult`, `querySelect`) and mutation selectors | L321-323 | true | `packages/effect/src/vue/query.ts`, `mutation.ts`, `vue/index.ts` | none |
| `flammeAtomsPlugin` provides the registry under `@effect/atom-vue`'s key, exposes `useFlammeAtoms()`, registers `app.onUnmount` disposal | L325-329 | true | `packages/effect/src/vue/app.ts:182-215`; `packages/effect/test/vue/app.test.ts:97` | none |
| `usePageAtom()` resolves the route record's loader (`meta.pageLoaders` then `meta.loaders`, layouts skipped), keyed by hash and marshalled variables, seeded from `client.readQuery` | L369-379 | true | `packages/effect/src/vue/page.ts`; `packages/effect/test/vue/page.test.ts:146`, `157`, `169` | none |
| `FlammePageRegistry` augmentation snippet, `usePageAtom(loaders.info)` | L381-393 | true | `packages/effect/src/vue/page.ts:40`; `packages/effect/test/vue/page.test.ts:218` | none |
| Mutation atom snippet with `useAtom(..., { mode: 'promise' })` and `optimistic` | L397-422 | true | `packages/effect/src/vue/mutation.ts:38-56`; `packages/effect/test/vue/atoms.test.ts:286` uses the same `useAtom` mode | none |
| Fragment atom reads the ` $fragments` entry and re-renders only its readers | L424-441 | true | `packages/effect/src/vue/fragment.ts`; `packages/effect/test/vue/atoms.test.ts:327` | none |
| Subscription atom, unmount interrupts the stream | L443-456 | true | `packages/effect/src/vue/subscription.ts`; `packages/effect/test/vue/atoms.test.ts:403` | none |
| Gaps: no SSR/hydration wiring, no pagination atom, hand-written page registry line, optimistic writes untested, no `@flamme/local` integration | L458-473 | true | `grep` for `serializable`/`withServerValue`/`fetchNextPage`/`@flamme/local` in `packages/effect/src` returns nothing; `packages/effect/test/vue/atoms.test.ts:286-325` never passes `optimistic` | none |
| "What is deliberately not wrapped" list (cache, pagination, serialize/hydrate, mutations+interruption, Vue reactivity) | L475-488 | true | `packages/effect/src/service.ts:21-25` exposes `client` | none |
| "the `FLM4013`/`FLM4014` wiring errors of the atom client" | L494 | unverifiable | `FLM4013` exists (`packages/effect/src/vue/app.ts:210`) and `FLM4014` exists (`packages/effect/src/vue/page.ts:102`, `108`), but neither is in `docs/errors.md`'s table as far as this audit could tell from the effect side | confirm `errors.md` lists both |

---

## `docs/persisted-queries.md`

| claim | location (line) | verdict | evidence | suggested fix |
| --- | --- | --- | --- | --- |
| `Info` manifest entry: id `012e16f5...` and body "… 1535 bytes …" | L40 | stale | current `apps/pokedex/.flamme/artifacts/Info.ts` has `hash 97a269a62aa1c2118c59ed0009e56e1dcd686a89efe354e93194349d09842de2` and `raw` of 1634 bytes (sha256 of those bytes matches); `flamme explain Info` prints the same hash | update to `97a269a6...` and 1634 bytes |
| "The Pokedex compiles seven documents and the manifest has three operations" | L47 | stale | `.flamme/manifest.json` lists 8 documents (`FavoritePreview`, `Favorites`, `Info`, `MoveDisplay`, `SpeciesPreview`, `SpeciesTypes`, `SpriteInfo`, `ToggleFavorite`) | "eight documents" |
| Smaller-requests benefit: 64-character id | L17 | true | sha256 hex is 64 characters; `packages/core/src/hash.ts` | none |
| Manifest shape (`format`, `version`, `idRule: 'sha256(raw)'`, `compiler`, `operations[].{id,name,type,body}`) | L27-51 | true | `packages/core/src/persisted.ts` (`PERSISTED_ID_RULE`, `PERSISTED_MANIFEST_FILE`, `buildPersistedManifest`); `Favorites` id `f82cf684...` and `ToggleFavorite` id `d11777e5...` reproduce from the current artifacts | none |
| One entry per operation, never per fragment; each body carries its fragments in name order | L46-48 | true | `buildPersistedManifest` filters to non-fragments; `printRaw` appends sorted definitions | none |
| `generate --persisted` also registers a `persisted` member in `manifest.json` and never rewrites `persisted.json` from the Vite plugin | L52-58 | true | `packages/core/src/emit.ts:1618-1626`; the Vite plugin has no `persisted` option (`packages/vite/src/options.ts:20-34`) | none |
| "The id is `sha256(raw)`" and the three reasons; only top-level definitions are order-insensitive | L60-77 | true | `packages/core/src/persisted.ts`; `packages/core/src/ir.ts:1516-1522` (sorted transitive spreads); `hash.ts` | none |
| "Use `flamme check --persisted` or the `persistedIdMap` helper from `@flamme/core`" | L79-80 | true | `persistedIdMap` is exported (`packages/core/src/persisted.ts`, api-reference row) and from `@flamme/core` | none |
| `--persisted` adds the file and changes nothing else | L84-90 | true | `emitTree` only adds `persisted.json` when `options.persisted` (`emit.ts:1723-1725`) | none |
| `flamme check --persisted` reports `FLM1025` with the two messages shown, compares by id, and counts an unreadable manifest as drift | L94-111 | true | `packages/core/src/persisted.ts:183-209` messages match verbatim; `persistedIdDrift` parses rather than byte-compares | none |
| `.gitignore` negation snippet | L113-119 | true | `flamme init` adds `.flamme/` (`packages/cli/src/commands/init.ts:27`); a negation is valid git | none |
| `persistedQueries: true` is `{ mode: 'apq', retryOnNotFound: true }`; `false` keeps requests byte-identical | L123-140 | true | `packages/runtime/src/client.ts:151-158`, `ResolvedPersistedQueryConfig` | none |
| `createFlamme({ createClient })` forwarding form | L143-152 | true | `packages/vue/src/client.ts` (`FlammeOptions.createClient`) | none |
| Wire shapes: id-only request, `PersistedQueryNotFound` answer, one retry with the document and the same extension | L154-181 | true | `packages/runtime/src/plugins/persisted.ts` / `network/transport.ts` (`isPersistedQueryMiss`); `packages/runtime/test/client/persisted-queries.test.ts` | none |
| `retryOnNotFound: false` surfaces the miss; a custom transport must honour `request.persistedQuery` | L178-192 | true | `packages/runtime/src/client.ts` (`PersistedQuerySpec.sendDocument`) | none |
| Server contract steps 1-5 | L194-218 | true | it is a contract statement about a server this repo does not ship; consistent with the client implementation | none |

---

## `docs/api-reference.md`

| claim | location (line) | verdict | evidence | suggested fix |
| --- | --- | --- | --- | --- |
| Export counts: core 167, vite 68, router/auto 20, total 591 | L23 | stale | current generator output: core 186, runtime 191, vue 52, vite 72, cli 31, router 18, router/auto 17, router/codegen 37, core/sfc 7, total 611 (`node docs/site/api-rows.mjs --check` fails on this line) | regenerate the line (`pnpm docs:api`) |
| `@flamme/core` section omits 19 declarations | L29-197 | stale | missing: `PLUGIN_ERROR_CODE`, `artifactsPlugin`, `createCompilerHost`, `defaultPlugins`, `definePlugin`, `persistedPlugin`, `propsPlugin`, `runtimePlugin`, `schemaPlugin`, `tsconfigPlugin`, `CompilerHook`, `CompilerHost`, `CompilerHostOptions`, `CompilerRunOptions`, `DefaultPluginsOptions`, `EmitBag`, `PluginContext`, `RuntimePluginOptions`, `emitPropsFile` | run `node docs/site/api-rows.mjs --write` |
| `CompilerPlugin`, `DiagnosticSink`, `EmitContext` rows cite `src/config.ts` | L42-44 | stale | they are declared in `packages/core/src/plugins/host.ts` and re-exported by `config.ts:25-29`; the regenerated rows say `src/plugins/host.ts` | regenerate |
| `LoadConfigOptions` row omits `extraPlugins` | L46 | stale | `packages/core/src/config.ts:485-498` | regenerate |
| `@flamme/vite` section omits `FlammeRoutesPluginOptions`, `FlammeVitePlugin`, `compilerPluginsOf`, `vitePluginsOf`, and its `flammeRoutesPlugin` row has no arguments | L442-509 | stale | `packages/vite/src/index.ts`, `plugin-config.ts:47-57`, `plugins.ts`; count moved 68 to 72 | regenerate |
| `FlammeLoaderDefinition` row keeps `handle?: string \| undefined` | L585 | false | the field is gone (`packages/router/src/define.ts`; `grep handle` returns nothing) | regenerate |
| `FlammeGeneratedPageDocuments`, `FlammeGeneratedRouteDocuments`, `UsePageQueryOptions` rows and the `{ document }` overload of `usePageQuery` | L591-595 | in-flight | all three were removed by the uncommitted route-group migration (`packages/router/src/auto.ts` diff; `usePageQuery(options?: UseRouteQueryOptions)` now, with `FLM4015` for the old option) | regenerate after the migration lands; `docs/tutorial-pokedex.md` needs the same treatment |
| `RouteWarning.code` union stops at `FLM3004` | L614 | stale | it is now `'FLM3001' \| ... \| 'FLM3008'` (`packages/router/src/routes-plan.ts:168-174`) | regenerate |
| No section for `@flamme/effect`, `@flamme/effect/vue`, `@flamme/local` or `@flamme/local/vue` | L25-663 | stale | all four entry points exist (`packages/effect/package.json` `exports`, `packages/local/package.json` `exports`); `api-rows.mjs` `PACKAGES` lists only `core, runtime, vue, vite, cli, router`, so the omission is structural | extend `PACKAGES`/`SUBENTRIES` and regenerate, or state the exclusion explicitly |
| "The tables are generated from the source by `node docs/site/api-rows.mjs`" | L8-9 | stale | that invocation prints a debug listing; the page is written by `node docs/site/api-rows.mjs --write` (`pnpm docs:api`), and `pnpm docs:site` runs `--check` | name `--write`/`pnpm docs:api` |
| "`pnpm docs:site` fails when this page and the packages disagree" | L9-10 | true | `package.json` `docs:site` runs `node docs/site/api-rows.mjs --check && ...`, and `--check` exits 1 on any difference | none |
| Notes on type-only entries, foreign symbols counted once, subpath sections | L12-21 | true | matches `api-rows.mjs` (`FOREIGN`, `SUBENTRIES`) | none |
| `@flamme/runtime` section (rows, files) | L201-395 | true | regenerated output is identical for this section | none |
| `@flamme/vue` section and its re-export list | L397-434 | true | regenerated output identical; `packages/vue/src/index.ts` | none |
| `@flamme/cli` section | L511-547 | true | regenerated output identical | none |
| `@flamme/router` and `@flamme/core/sfc` sections | L549-572, L645-657 | true | regenerated output identical | none |

---

## `docs/agents-and-ci.md`

| claim | location (line) | verdict | evidence | suggested fix |
| --- | --- | --- | --- | --- |
| "Real output from `apps/pokedex` on this branch" is `src/pages/SpeciesPage.vue:26:7  FLM1023 ...` | L50 | stale | `node packages/cli/dist/bin.js check` in `apps/pokedex` prints `src/pages/[[id]]/+page.gql:27:7  FLM1023 ...` | replace the path, line and column |
| `flamme check --json` example `file`/`line`/`column` | L93-96 | stale | real JSON: `"file": "src/pages/[[id]]/+page.gql", "line": 27, "column": 7`; `hint` matches the real record | replace the three fields |
| `flamme explain Info` example: `source src/pages/SpeciesPage.vue`, hash `012e16f5...`, `variables ... first: Int = 1, id: Int! = 1`, three `keys` lines, `raw` stub | L115-132 | stale | real output: `source src/pages/[[id]]/+page.gql`; `hash 97a269a6...`; `variables after: String, before: String, first: Int = <default>, id: Int! = <default>, last: Int`; eight `keys` lines (species, species.evolution_chain[], ...sprites, ...moves, edges[], node, node.move, pageInfo); `loading global`, `pagination species.moves (cursor, SinglePage, pageSize 1)` | replace with a current capture |
| `flamme refs SpriteInfo` example line/column/file | L146-152 | stale | real output: `SpeciesPreview  src/components/SpeciesPreview.vue:30:3` and `Info  src/pages/[[id]]/+page.gql:8:4` (definition line 25:2 and `spreads 2` are correct) | replace the two spread rows |
| Persisted-query JSON example uses `"id": "012e16f5…"` for `Info` | L184 | stale | current id is `97a269a6...` (see persisted-queries table) | replace |
| "three operations for seven compiled documents" | L168 | stale | 8 documents in `.flamme/manifest.json`; 3 operations is correct | "eight compiled documents" |
| Exit-code table 0/1/2/3/4 | L26-32 | true | `packages/cli/src/exit-codes.ts:9-22`; `reportResult` returns 3 for `FLM2002` | none |
| "Only exit code 4 prints a stack. Everything else is one line on stderr" | L34 | stale | `check` writes diagnostics to stdout (`packages/cli/src/commands/report.ts:90-92`), which L54 also states | "one line per diagnostic, on stdout for `check` and stderr for `generate`" |
| "`flamme check` runs the whole generate pipeline ... with no writes ... exits 1 if any diagnostic has severity `error`" | L39-45 | true | `packages/cli/src/commands/check.ts:37-42`; `generate(config, { check: true, persisted })` | none |
| Diagnostic format `file:line:col  FLMxxxx  message` and "two spaces" | L58-60 | true | `packages/cli/src/diagnostics-output.ts`; verified in the captured `check` output | none |
| "The codes are listed in errors.md; `FLM1xxx` is compile time, `FLM2xxx` is configuration and schema, `FLM4xxx` is runtime" | L63-64 | stale | there is also an `FLM3xxx` range: `FLM3001`-`FLM3004` are runtime/network errors and `FLM3001`-`FLM3008` are route warnings (`packages/router/src/routes-plan.ts:168-174`) | add the `FLM3xxx` sentence |
| Planned-surface table: `check --json`, `explain`, `refs`, `generate --persisted` all shipped | L68-77 | true | `packages/cli/src/args.ts:87-107`; commands exist under `packages/cli/src/commands/` | none |
| "`severity` is `error` or `warning`" | L101 | stale | `JsonDiagnostic.severity` is `'error' \| 'warning' \| 'info'` (`packages/cli/src/commands/report.ts:36`) | "`error`, `warning` or `info`" |
| `FLM1025` behaviour, id comparison, manifest `persisted` member, `manifest.json` hash equality | L157-193 | true | `packages/core/src/persisted.ts:183-209`; `emit.ts:1618-1626` | none |
| Id-rule rationale section | L195-219 | true | see the persisted-queries rows | none |
| Recipes: `flamme check \|\| exit 1`, `FLAMME_SKIP_GENERATE=1 vite build` (only `1` and `true`), `generate --force` then `vue-tsc`, `--watch` with 50 ms debounce | L228-260 | true | `packages/vite/src/actions.ts:65-68`; `packages/cli/src/watch.ts` (`WATCH_DEBOUNCE_MS = 50`); `packages/vite/src/hmr.ts:84` | none |
| "its tasks are run by moon (`.moon/`, `moon.yml`) ... `moon run pokedex:build`" | L262-268 | true | `.moon/` exists; `apps/pokedex/moon.yml` defines `build`, `codegen`, `test`, `typecheck` | none |
| Programmatic surface `main`/`run`, `EXIT_CODES`, `exitMessage(code)`, `parseArgs(argv)` | L270-287 | true | `packages/cli/src/main.ts`, `exit-codes.ts`, `args.ts:289`; `packages/cli/src/index.ts` exports them | none |
| "`@flamme/vite` exports the same pipeline the plugin uses (`runCodegen`, `formatCompileError`, `formatDiagnosticList`)" | L289-291 | true | `packages/vite/src/index.ts:58-63` | none |

---

## Priority-ordered corrections

1. **`directives.md` L12, L26-45, L49-67: `@defer`/`@stream` are missing from all three places.**
   L12 becomes: "**Pass-through directives**, which stay in `raw` and are evaluated at read time (or by
   the server): `@include`, `@skip`, `@defer`, `@stream`." Add to the declarations block:
   `directive @defer(if: Boolean = true, label: String) on FRAGMENT_SPREAD | INLINE_FRAGMENT` and
   `directive @stream(if: Boolean = true, label: String, initialCount: Int = 0) on FIELD`. Add two
   reference rows: `@defer` (`if: Boolean = true`, `label: String`; fragment spread, inline fragment),
   `@stream` (`if`, `label`, `initialCount`; field), both listing `FLM1008` inside a fragment definition.
   Source: `packages/core/src/schema.ts:63-67`, `packages/core/src/validate.ts:66`, `470-490`, `814-830`.
   Without this, the cross-links in `ssr.md:286` and `ssr.md:451` have no target.

2. **`directives.md` L56, L172-173 and `cache.md` L182-183: `@cache` misuse is `FLM1011`, not `FLM1015`.**
   Replace `FLM1015` with `FLM1011` in all three places. Source: `packages/core/src/validate.ts:1197-1206`
   (`FLM1011`, warning, "`@cache` on a ${document.kind} has no effect"). `FLM1015` is only the schema
   `@key` code (`packages/core/src/schema.ts:191`, `257`).

3. **`cache.md` L133-146, L150-159, L161: `QueryResult` has ten members, not eight.**
   Add `readonly hasNext: boolean;` and `readonly deferred: DeferredState;` to the interface block, add
   two rows to the flag table, and change "compares only these eight keys" to "ten keys". Source:
   `packages/runtime/src/result.ts:12-40`, `packages/runtime/src/lifecycle.ts:583-594`.

4. **`fragments.md` L490-518: the fragment artifact's export list is wrong.**
   A fragment module exports `$artifact`, `$key`, `$data`, the `SpriteInfo` type and the default
   document; there is no `$unmasked` and no `$input` for a fragment. Delete the `$unmasked` line from
   the L507 excerpt and replace L518 with: "`$unmasked` exists on operations only; a fragment's own full
   view is its `$data`." Source: `packages/core/src/emit.ts:475-485`, `514-526`;
   `apps/pokedex/.flamme/artifacts/SpriteInfo.ts`.

5. **`agents-and-ci.md` L50, L93-96, L115-132, L146-152, L168, L184: four "real output" captures are
   stale.** Re-capture with `flamme check`, `flamme check --json`, `flamme explain Info` and
   `flamme refs SpriteInfo` inside a regenerated `apps/pokedex`.
   The concrete values are in this report's table; the headline replacements are
   `src/pages/[[id]]/+page.gql:27:7`, `"line": 27`, `"column": 7`, `source src/pages/[[id]]/+page.gql`,
   `hash 97a269a62aa1c2118c59ed0009e56e1dcd686a89efe354e93194349d09842de2`, `variables ... first: Int = <default>, id: Int! = <default> ...`,
   eight `keys` lines, `Info src/pages/[[id]]/+page.gql:8:4`, "eight compiled documents".

6. **`persisted-queries.md` L40, L47 and L17: `Info`'s id, body size and the document count.**
   `012e16f5...` to `97a269a6...`; `1535 bytes` to `1634 bytes` (L17 and L40); "seven documents" to
   "eight documents" (L47 and `agents-and-ci.md:168`).

7. **`tutorial-pokedex.md` L237-257: the second document is a route group.**
   `usePageQuery({ document: 'types' })` throws `FLM4015` (`packages/router/src/auto.ts:220-240`) and
   `+page.<handle>.gql` is `FLM3007`, never a loader (`packages/router/src/routes-plan.ts:394-410`).
   Rewrite the section for `src/pages/[[id]]/(types)/+page.gql` plus `(types)/+page.vue` calling
   `usePageQuery<SpeciesTypes$result>()` with no argument, rendered by the page through a
   `<RouterView />` slot; the app itself already has exactly that tree. The "`FLM3004` warning for two
   primary documents" sentence goes with it (`FLM3004` is not in the warning union,
   `routes-plan.ts:168-174`).

8. **`tutorial-pokedex.md` L163-189: the `Info` document is missing its `@defer`.**
   The real document wraps the chain: `... @defer(label: "evolutionChain") { evolution_chain @loading(count: 3) { id ...SpeciesPreview } }`,
   and selects `learned_at`, `method` and the `move` fields inside `moves.edges.node`. Source:
   `apps/pokedex/src/pages/[[id]]/+page.gql`; the defer is what `apps/pokedex/test/deferred.test.ts`
   and `ssr.md:281-286` describe.

9. **`tutorial-pokedex.md` L117-128: `src/routes.ts` is not a four-line convenience.**
   It takes `{ client, history?, loaders? }`, exposes `stripLoaders`, and returns
   `FlammeRouter & { routes }` (`apps/pokedex/src/routes.ts:21-65`). Republish that shape or say it
   forwards `history` and `loaders`.

10. **`effect.md` L199-203: the mutation-interruption gap is closed.**
    `packages/effect/src/operations.ts:87-95` already passes the thunk signal into `client.mutate`, and
    `packages/effect/test/interruption.test.ts:133` asserts it. Replace the paragraph with
    "Interrupting a mutation aborts the request through the same signal."

11. **`getting-started.md` L90: `@listTarget` is not reserved.** Replace with: "Target of a generated
    list operation without `@listTarget`; `@listTarget` overrides it and forces `'single'`."
    Source: `packages/core/src/validate.ts:58`, `84-98`.

12. **`getting-started.md` L269: drop `buildEnd`** from the plugin's hook list
    (`packages/vite/src/plugin.ts:44-71`). While there, add the `plugins` row to the L278-283 options
    table (`packages/vite/src/options.ts:30-34`).

13. **`api-reference.md`: regenerate.** `node docs/site/api-rows.mjs --check` currently exits 1. After
    the in-flight router migration lands, regenerate with `pnpm docs:api`; also extend
    `api-rows.mjs`'s `PACKAGES` to cover `@flamme/effect` and `@flamme/local`, or state on the page why
    they are excluded.

14. **`getting-started.md` L604-610: `flamme init` writes the array form.**
    Show `{ "extends": ["./.flamme/tsconfig.json"] }` (`packages/cli/src/commands/init.ts:41-44`, `126-141`).

15. **`ssr.md` L27-49 and L210: the published Pokedex container and payload.**
    Relabel the block (it imports a `./transport.js` that does not exist and omits local-first mode), and
    change the example link key to `"species(id: 1, delay: 500)"`
    (`apps/pokedex/.flamme/artifacts/Info.ts:98`, `packages/runtime/src/cache/write.ts:78`).

16. **Minor, same pass:** `getting-started.md` L223/L358 (fragment artifact exports), L400 and L408
    (who writes `routes.ts`/`tsconfig.json`), L456-459 (`useQuery` refs); `cache.md` L430 ("`@flamme/local`'s
    `restore()`" to be confirmed); `tutorial-pokedex.md` L9 ("Every snippet below is the code that runs"),
    L98-115 (mounts a bare `RouterView` root), L315-330 (`SpeciesPanel` props), L355-383 (`MoveBrowser`
    `id` prop); `agents-and-ci.md` L34 and L101; `effect.md` L30.

---

## Could not verify

- **Compiler timings** in `getting-started.md:302-304` (`145-190 ms`, `549 ms`, `28-29 ms`). The docs
  check `docs/site/checks/performance.mjs` only asserts the strings appear in the served HTML. Settling
  it needs a timed `flamme generate` plus a one-file touch on a 400-document fixture and a Pokedex
  regenerate, on named hardware; both write files, so neither was run here.
- **`Node 22.18` type stripping** (`getting-started.md:67-69`): a Node release fact, and the repo's own
  `engines` range (`>=22.12.0 <23`) starts below it.
- **`@flamme/local`'s `restore()`** (`cache.md:424-426`): the method name was not confirmed against
  `packages/local/src/store.ts`.
- **Houdini/Relay parity claim** (`fragments.md:320-327`): external projects; nothing in this repo proves it.
- **`FLM4013`/`FLM4014` in `docs/errors.md`** (`effect.md:494`): both codes exist in
  `packages/effect/src`, but `docs/errors.md` is being edited by another agent, so its table was not
  audited.
- **`docs/site` build checks**: `pnpm docs:site` was not run (it builds the site and runs
  `docs/site/checks.mjs`); only `api-rows.mjs --check` was run.
- **Whether `apps/pokedex` still matches the pre-migration CLI captures**: the app was migrated to route
  groups while this audit ran, so the `check` / `explain` / `refs` outputs above came from the
  pre-migration `packages/cli/dist` and the app as it stood before 12:44 local. The generated tree
  `apps/pokedex/.flamme/**` is likewise pre-migration until someone runs `pokedex:codegen`. The
  `FLM1023` diagnostic (file, line 27, column 7) is unaffected: it locates a spread in `+page.gql`.

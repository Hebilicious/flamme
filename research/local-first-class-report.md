# Local-first as a mode of the main APIs, and the `restore()` rename

Branch `slice/contracts`. Scope: `packages/local/**`, `packages/vue/**`, `apps/pokedex/**` (plus one
`@flamme/local` **dependency** line in `packages/vue/package.json` and one project reference in
`packages/vue/tsconfig.build.json`). Nothing in `packages/core`, `packages/router`, `packages/vite`,
`packages/cli`, `packages/effect`, `docs/**` or `spec/**` was touched.

## 1. The verb: `restore()`

```ts
const local = createLocalFirst({ client })
await local.restore()        // was: local.hydrate()
```

**Why `restore`:** it names the effect and nothing else in Flamme shares the word. The method brings
back what *this device* persisted (the confirmed cache) and re-derives the pending queue's optimistic
layers; `hydrate` already means the SSR/`SerializedCache` load in this codebase (`createFlamme({
hydrate })`, `Client.hydrate`, `Cache.hydrate`), which is the confusion the owner reported.
`resume()` reads as "continue a paused process" (a cold start restores nothing), `reopen()` implies
something was closed, and `loadSnapshot()` names the mechanism rather than the outcome. The method
still *calls* `client.hydrate(...)` internally, which is exactly the distinction the name now keeps.

Applied consistently:

| Where | Change |
| --- | --- |
| store method | `LocalFirst.restore()` / `LocalFirstStore.restore()` (`packages/local/src/{types,store}.ts`) |
| the old name | `readonly hydrate: never` + a getter that throws: *"LocalFirst.hydrate() was renamed to restore(): "hydrate" already means SSR cache hydration in Flamme (createFlamme({ hydrate }), client.hydrate, Cache.hydrate). Call local.restore() to restore the durable snapshot."* Typed `never`, so a caller still using it **does not compile**, and a JS caller gets the message instead of `undefined is not a function` |
| option name | the test fixture's `hydrateFirst` → `restoreFirst` (`packages/local/test/fixture/app.ts`, `demo.test.ts`); the app test helper's `mountApp({ hydrate })` → `restore` |
| Vue plugin install path | `app.use(localFirstPlugin(local))` is now the **explicit path only**; the documented install is `app.use(flamme.plugin)`, and the restore is `await flamme.ready` |
| the app | `src/main.ts`: `await flamme.local.restore()` → `await flamme.ready` |
| package README | `packages/local` has **no** README (and `packages/vue` neither); the README that documents this wiring is `apps/pokedex/README.md`, updated |
| tests | every `hydrate()` call site renamed; `packages/local/test/exports.test.ts` gains the retirement test; `describe('persist and restore')` |
| docstrings | `index.ts`, `types.ts`, `store.ts`, `vue.ts` + the `useLocalStore()` error now leads with `createFlamme({ local: true })` |

TDD: the two assertions in `packages/local/test/exports.test.ts` (`typeof store.restore === 'function'`
and the throwing retired name) were written first and run RED:

```text
 × the store surface > exposes the documented members
AssertionError: expected 'undefined' to be 'function'
 × the store surface > fails loudly for the retired hydrate() name
AssertionError: expected [Function] to throw an error
      Tests  2 failed | 3 passed (5)
```

GREEN: `local:test` 95 passed (was 94). The old name is asserted to throw *synchronously* (a getter,
not a rejected promise), which is why the test reads `store.hydrate` rather than calling it: calling
it is a type error by design.

## 2. `createFlamme({ local })`: the new shape

```ts
export interface FlammeLocalOptions {          // every field optional; the createLocalFirst defaults
  readonly adapter?: LocalAdapter
  readonly key?: string
  readonly online?: OnlineSource
  readonly retry?: LocalRetryOptions
  readonly maxAttempts?: number
  readonly now?: () => number
  readonly schedule?: LocalScheduler
  readonly events?: LocalEventTarget | null
}

export interface FlammeOptions {
  // …unchanged…
  readonly local?: boolean | FlammeLocalOptions      // NEW
}

export interface FlammeApp {
  readonly client: Client
  readonly plugin: { install(app: App): void }       // installs the client and, with `local`, the store
  readonly scope: EffectScope
  readonly local: LocalFirst | null                  // NEW
  readonly ready: Promise<void>                      // NEW: the restore, resolved
  dispose(): void                                    // also disposes the store
}
```

What `createFlamme` does with it, in order:

1. builds the store (**before** the client, because `Client.config.plugins` is resolved once at
   construction, so the store's `end` hook has to be in the list the factory passes);
2. appends `local.plugin` to `options.plugins` for the client it builds; with a caller-supplied
   `client` it `connect`s instead and warns once (that client's plugin list is already frozen, so
   query results persist on `pagehide`/`visibilitychange` only, as before);
3. `connect`s the store to the raw client and exposes it as `flamme.local`;
4. starts `local.restore()` and exposes the promise as `flamme.ready` (it never rejects: adapter
   failures are reported on the status);
5. `plugin.install` now `app.provide(LOCAL_KEY, local)` as well as the client, so one
   `app.use(flamme.plugin)` is the whole install.

The app's bootstrap is now:

```ts
const flamme = createFlamme({ fetch, keys: cacheKeys, defaultKeys, local: { adapter, key } })
await flamme.ready          // before the router is built and before the first render
app.use(flamme.plugin)      // client + store
```

`@flamme/vue` now depends on `@flamme/local` (`workspace:*`), and `packages/vue/tsconfig.build.json`
references `../local/tsconfig.build.json`. The runtime module graph stays acyclic
(`@flamme/vue` → `@flamme/local` → `@flamme/runtime`); pnpm reports a *manifest* cycle because
`@flamme/local`'s own tests devDepend on `@flamme/vue` and `@flamme/router`, which is pre-existing in
kind (local → router → vue) and only new in direction. Bundle cost of the dependency: the app bundle
went from 226.58 kB to 230.45 kB (+3.9 kB, +1.2 kB gzip).

## 3. `useMutation` is local-first by default

Signature, unchanged except for the added ref:

```ts
export type MutationOutcome<TData> =
  | { readonly status: 'confirmed'; readonly data: TData | null }
  | { readonly status: 'queued'; readonly id: string }
  | { readonly status: 'parked'; readonly id: string; readonly error: LocalError }

export interface MutationHandle<TData, TInput> {
  mutate(options: MutateOptions<TData, TInput>): Promise<TData | null>   // unchanged
  readonly pending: ComputedRef<boolean>      // unchanged, now the local call's lifetime too
  readonly fetching: ComputedRef<boolean>     // unchanged
  readonly errors: ShallowRef<readonly GraphQLResponseError[] | null>    // unchanged
  readonly data: ShallowRef<TData | null>     // unchanged
  readonly outcome: ShallowRef<MutationOutcome<TData> | null>            // NEW
}
```

`useMutation(artifact)` injects `LOCAL_KEY`; if a store is there the call goes to `local.mutate()`
instead of `client.mutate()`, and the mapping is:

| `local.mutate` outcome | `mutate()` resolves | `errors` | `data` | `outcome` |
| --- | --- | --- | --- | --- |
| `confirmed` | the payload | `null` | the payload | `confirmed` |
| `queued` | `null` | `null` (nothing failed) | `null` | `queued` |
| `parked` | `null` unless `throwOnError: true` | the response's errors (or the parked message) | `null` | `parked` |

`throwOnError` keeps its meaning and its `true` default **without** a store; with a store the default
is `false`, because a parked entry is a state the queue holds, not a failed call. `pending` counts
calls through **this** handle only (the same `inFlight` counter as before), so a delivery pass for
another entry never lights it up. Without a store nothing changes: same client call, same rejection
rules, and `outcome` stays `null` forever (documented).

The status half of the mode is `useSyncStatus()` from `@flamme/vue`, a thin, typed wrapper over the
store's own `useLocalFirst()` that deliberately omits `mutate` (`useMutation` is the one mutation
path): `status`, `online`, `pending`, `syncing`, `lastSyncedAt`, `error`, `queue`, `flush`, `retry`,
`discard`. It throws (`no local-first store found; enable it with createFlamme({ local: true })`)
when the mode is off, because a silent zero is worse than an error.

`usePageQuery()` and `useFragment` are untouched: not one line of `packages/router` or of
`packages/vue/src/{query,fragment}.ts` changed, and their suites (route-query, use-fragment,
fragment-props, granularity) pass unchanged.

TDD: `packages/vue/test/local-mode.test.ts` was written first and ran RED, 10 failed, e.g.

```text
 FAIL  |vue| … > says so loudly when the status is asked for without a store
AssertionError: expected [Function] to throw error matching /no local-first store found/ but got
'(0 , __vite_ssr_import_4__.useSyncStatus) is not a function'
      Tests  10 failed (10)
```

GREEN: `vue:test` 112 passed (was 102), `vue:typecheck` clean.

## 4. The app diff

`apps/pokedex/src/pages/[[id]].vue` — the component now imports nothing from `@flamme/local`:

```diff
-import { useLocalFirst, useLocalMutation } from '@flamme/local/vue';
 import { usePageQuery } from '@flamme/router/auto';
-import { isLoaded } from '@flamme/vue';
+import { isLoaded, useMutation, useSyncStatus } from '@flamme/vue';
@@
-const { online, pending } = useLocalFirst();
-const { mutate, pending: favoritePending } = useLocalMutation();
+const { online, pending } = useSyncStatus();
+const { mutate, pending: favoritePending, errors: mutationErrors } = useMutation(toggleFavoriteDocument);
@@
-  const outcome = await mutate(toggleFavoriteDocument, {
+  await mutate({
     variables: { id: current.id },
     optimistic: {
       toggleFavorite: { species: { id: current.id, favorite: !current.favorite } },
     },
   });
-  if (outcome.status === 'parked') {
-    mutationError.value = outcome.error.message;
-  }
+  mutationError.value = mutationErrors.value?.[0]?.message ?? null;
```

`src/client.ts`: `createLocalFirst(...)` + `createFlamme({ plugins: [local.plugin] })` +
`local.connect(...)` become one `createFlamme({ …, local: { adapter, key, online } })`, and
`AppClient extends FlammeApp` narrows `local` back to `LocalFirst` after one invariant check.
`src/main.ts`: `await flamme.local.restore()` + `app.use(localFirstPlugin(flamme.local))` become
`await flamme.ready` and one `app.use(flamme.plugin)`. `apps/pokedex/test/helpers/app.ts` and
`route-query.test.ts` drop their `localFirstPlugin(...)` installs the same way.

**What still leaks into a component: nothing.** No file under `apps/pokedex/src/**` other than
`src/client.ts` (the bootstrap module, not a component) names `@flamme/local`, and that one line is
the adapter/key the app chooses (`browserAdapter()`, `pokedex.local.v1`) plus the `LocalFirst` type
of `flamme.local`. `createFlamme({ local: true })` needs no import at all; the app only imports the
package to pass its own adapter and snapshot key.

## 5. The four local-first behaviours, and the tests that prove them

`apps/pokedex/test/local-first.test.ts` is unchanged in substance (8 tests, all passing) and is the
proof, now that `useMutation` is the page's call:

1. **Warm start with zero requests** — *"serves the species page from the snapshot the first load
   persisted"*: a second app on the same adapter with a network that never answers renders the page,
   the flavour text and the sprite, and `operations(warm)` is `[]`.
2. **Offline write visible immediately and durable across a reload** — *"is visible immediately,
   queued durably, and still there after a reload"*: the star fills with no server call, the queue
   holds one `ToggleFavorite`, the adapter's `pokedex.local.v1` record contains it, and after a
   reload (offline, new client and router) the star is still filled with the entry still queued.
3. **Exactly one replay on reconnect** — *"replays exactly one mutation when the connection comes
   back"*: the browser's `online` event drains the queue, `count('ToggleFavorite') === 1`,
   `delivered[0].variables` is `{ id: 1 }`, the queue is empty and `lastSyncedAt` is set.
4. **The status banner** — *"the sync banner"*: absent online with an empty queue, `Offline, changes
   are saved locally` while offline, `1 change waiting to sync` while a parked write is queued, and
   gone once the write is confirmed. The banner is rendered from `useSyncStatus()`.

Plus the two that prove the ergonomics directly: *"disables the star while its write is in flight"*
(the held-answer test for the per-call `pending`) and *"sends exactly one mutation for an online
toggle"* (no refetch, page and bar both read once).

`packages/vue/test/local-mode.test.ts` (10 tests) proves the library half: `local: true` and the
options object, the plugin installing both halves, `flamme.ready` restoring before the first render
(second container, queue back to 1, zero transport calls), `queued`/`confirmed`/`parked` outcomes,
the `throwOnError: true` rejection, the per-call `pending` on a held transport, and the no-store app
(`local === null`, `useSyncStatus()` throws, `useMutation` unchanged).

Coverage moved up or stayed above the gates: `local` 97.12 % stmts / 89.19 % branch / 96.42 % funcs /
97.27 % lines (thresholds 90/85/90/90), `pokedex` 98.46 / 89.56 / 99 / 98.42, `vue` is inside the
same gate and passed.

## 6. Documentation that must change (another agent's scope)

| Location | What |
| --- | --- |
| `docs/tutorial-pokedex.md:406-437` | **Stale.** The snippet still shows `const { online, pending } = useLocalFirst(); const { mutate, pending: favoritePending } = useLocalMutation();`, `await mutate(toggleFavoriteDocument, {…})` and `if (outcome.status === 'parked')`, and the paragraph after it still says "The call is `useLocalMutation()`'s `mutate()`". It must become `useSyncStatus()` + `useMutation(toggleFavoriteDocument)` + `await mutate({…})` + the `mutationErrors` read, matching `apps/pokedex/src/pages/[[id]].vue`. |
| `docs/local-first.md` | Already carries the new shape (`createFlamme({ local })`, `flamme.ready`, `app.use(flamme.plugin)`, `restore()` at lines 87-116, `useMutation` + `outcome`, `useSyncStatus`, `throwOnError` default). Two alignments only: its two page snippets report a parked write through `outcome.value?.status === 'parked'` where the app uses the handle's `errors` (both are real API; the tutorial must match the app), and line 116 already documents the retired `local.hydrate()` correctly. |
| `docs/api-reference.md` | Regenerated already: `FlammeLocalOptions`, `useSyncStatus`, `SyncStatusHandle`, `FlammeApp.local`/`ready`, `MutationOutcome` are present with the signatures above. `pnpm docs:site`'s `api-rows --check` must be re-run after any further source change. |
| `docs/cache.md:392-434`, `docs/ssr.md`, `docs/effect.md`, `docs/errors.md` | No change needed: every `hydrate` there means the SSR/`SerializedCache` load, which is the meaning the rename protects. `docs/cache.md:424` ("There is no `snapshot`, `restore` or `deserialize` method on the client") is about `Client`, and stays true; the *store* now has `restore()`. |
| `apps/pokedex/README.md` | Done here (it is in scope): the wiring snippet, the "went local-first" table, the file map and the tasks table. |

## 7. Gates

Run with `--concurrency 1 --force`, exit codes captured (`moon … ; echo $?`), never through a pipe.

<!--GATE-RESULTS-->

The one thing that is *not* mine: two other agents are editing `packages/runtime`,
`packages/router`, `packages/vite`, `packages/core` and `packages/effect` in this same working tree
while the gates run (`packages/runtime/src/cache/index.ts` modified plus new
`packages/runtime/src/optimistic.ts`, `packages/router/src/**` +455 lines, new runtime test files).
Their in-flight errors surface in *my* tasks because every tsconfig in the repo resolves
`@flamme/runtime` and `@flamme/router` through the root path map, and because `pokedex:test` and
`pokedex:build` declare `^:build`/`~:codegen`. Attribution evidence, each reproduced directly:

* `npx tsc -p packages/runtime/tsconfig.json` — `src/network/websocket.ts(198,11) TS2322` (later
  `src/cache/index.ts … Cannot find name 'recordMap'`, `src/plugins/mutation.ts … 'OptimisticKeySite'
  is declared but its value is never read`), none of them files I touched;
* `npx tsc -p packages/router/tsconfig.json` — `src/auto.ts(158,17) TS2394`,
  `src/define.ts(253,9) TS4104`, in a package I did not touch;
* `npx oxlint --type-aware --deny-warnings packages/vite` — errors in `test/banner.test.ts` and
  `test/hmr.test.ts`;
* `npx vue-tsc -p apps/pokedex/tsconfig.json` — **only** the router errors above;
* with the tree momentarily clean at 17:09, the same tasks passed: `local:lint` 0 warnings/0 errors,
  `local:test` 95/95, `local:build`, `vue:lint` 0/0, `vue:typecheck`, `vue:test` 112/112,
  `runtime:lint` 0/0, `runtime:typecheck`, `runtime:test` 493/493, `runtime:build`; and
  `moon run pokedex:test --concurrency 1` completed 9 tasks with **156/156** app tests and the
  coverage table below.

## 8. Unnatural things, and the decisions behind them

* **`await flamme.ready` is one line the non-local app does not need.** `createFlamme` is
  synchronous and a snapshot read is not, so the choice was a `ready` promise on the container, an
  async `createFlamme` (breaking), or an explicit `flamme.local.restore()` (a local API in
  bootstrap, which is the complaint). `ready` resolves to `undefined` (already resolved) without
  `local`, so the same bootstrap line is legal in both modes.
* **`{ client, local }` cannot install the pipeline plugin.** A client built outside the factory has
  already resolved `Client.config.plugins`, so query results persist on `pagehide`/`freeze`/a hidden
  tab only; queued mutations persist themselves either way. `createFlamme` warns once per app in dev
  and the option documents it. Closing this properly needs an additive `Client.use(plugin)` in
  `packages/runtime`, which was out of scope ("only for an additive option if genuinely needed").
* **`useSyncStatus()` is a new name on `@flamme/vue`.** The alternative was the page importing
  `useLocalFirst` from `@flamme/local/vue` for its banner, which is the parallel API the owner
  objected to. It is a status composable, not a second mutation path: it has no `mutate`.
* **`MutationHandle.outcome` rather than an alias on the explicit handle.**
  `useLocalMutation()`'s equivalent field is called `result`; it was left alone rather than renamed,
  because it is one commit old and part of `@flamme/local/vue`'s published surface. The fields are
  the same `LocalMutationOutcome` shape.
* **`LocalMutationOutcome` gained a type parameter** (`<TData = unknown>`) and `mutate<TData>` is
  generic on both handles, mirroring `Client.mutate<TData>`. That is what lets `useMutation` set
  `data` from a confirmed local payload without an assertion at the composable boundary (the single
  assertion is at the store's own untyped `#settled` map). Source-compatible: a caller who names
  neither keeps `unknown`.
* **The app reports a parked write through the handle's `errors`**, not through `outcome`, so the
  same `toggleFavorite` body works with or without a store. `docs/local-first.md`'s illustrative
  snippet uses `outcome.value?.status === 'parked'`; both are supported, but the tutorial should show
  what the app does.
* **`useLocalFirst`/`useLocalMutation`/`localFirstPlugin`/`createLocalFirst` are all still exported**
  from `@flamme/local` and `@flamme/local/vue`, unchanged except for the generic `mutate` and the
  error message. The explicit path keeps its tests (`packages/local/test/vue.test.ts`, 10 tests, and
  the whole `packages/local/test/fixture/app.ts` demo app).

# `apps/pokedex` as the local-first example

The app now runs on `@flamme/local`: a reload paints from IndexedDB, the favourite is a durable local
write, and the queue replays when the network comes back. The page kept its shape — `usePageQuery()`
with no argument, fragments untouched — and paid for local-first with the mutation call and one
banner.

Written against `slice/contracts` at `4c3b89a`. Scope: `apps/pokedex/**`, `apps/pokedex/package.json`,
`pnpm-lock.yaml` (the workspace link), plus one authorized exception in `packages/local` (below).

**Found by the app, not by the package:** the confirmation path of `@flamme/local` did not apply a
confirmed payload's `@list` operations, so the favourites bar lost its entry the moment a queued
toggle was confirmed. The package's own 90 tests missed it because the only list assertions in
`test/demo.test.ts` ran **while the entry was still queued**, where the membership comes from the
optimistic layer. The Pokédex integration test (`test/integration.test.ts`, behaviour 5, "the
confirmed bar") caught it. Fixed (authorized) in `packages/local/src/store.ts` with a regression test;
see §7.

## 1. The diff applied

| File | Change |
| --- | --- |
| `apps/pokedex/package.json` | `"@flamme/local": "workspace:*"` in `dependencies` |
| `pnpm-lock.yaml` | 3 lines: the `apps/pokedex` importer now links `../../packages/local` (`pnpm install --prefer-offline`) |
| `apps/pokedex/vitest.config.ts` | `@flamme/local/vue` and `@flamme/local` aliases to sources, the subpath first (same prefix rule as `@flamme/router`) |
| `apps/pokedex/tsconfig.json` | the same two paths, so `vue-tsc` checks against sources |
| `apps/pokedex/src/client.ts` | builds the store **before** the client, passes `plugins: [local.plugin]` to `createFlamme`, calls `local.connect(flamme.client)`, returns `AppClient` = `FlammeApp & { local }`; exports `LOCAL_SNAPSHOT_KEY = 'pokedex.local.v1'`; options gain `adapter`, `key`, `online` |
| `apps/pokedex/src/main.ts` | `await flamme.local.hydrate()` before `createAppRouter`, `app.use(localFirstPlugin(flamme.local))` next to `flamme.plugin` |
| `apps/pokedex/src/pages/[[id]].vue` | `useMutation` → `useLocalFirst().mutate` with the identical optimistic payload; one status banner; `.local-status` style |
| `apps/pokedex/test/helpers/app.ts` | `mountApp` gains `adapter` (default `memoryAdapter()`), `hydrate`, `online`; exposes `local`; installs `localFirstPlugin` |
| `apps/pokedex/test/route-query.test.ts` | `pageRoutes` now really mounts **no layout** (see §6) |
| `apps/pokedex/test/local-first.test.ts` | **new**, 7 tests (§3) |
| `apps/pokedex/README.md` | local-first section, offline walkthrough, refreshed layout/loader sections |
| `packages/local/src/store.ts` | authorized fix: `#confirm` writes the confirmed payload through `#rebuild`'s new `write` hook, so the payload's `@list` operations land on the base layer while the stack is empty (§7) |
| `packages/local/test/demo.test.ts` | the regression test for it |

The three-line wiring the reader sees:

```ts
const local = createLocalFirst({ adapter: browserAdapter(), key: LOCAL_SNAPSHOT_KEY })
const flamme = createFlamme({ fetch, keys: cacheKeys, defaultKeys, plugins: [local.plugin] })
local.connect(flamme.client)
await flamme.local.hydrate()                 // main.ts, before the router and the first render
app.use(localFirstPlugin(flamme.local))
```

## 2. The ergonomics verdict

The page kept everything that makes it readable:

| Unchanged | Still |
| --- | --- |
| the route read | `usePageQuery()` with **no argument**, no document, no client, no variables |
| fragments | the components' own `graphql()` fragments and the layout's `Favorites.gql`; no change and no new call |
| the loader | `+page.gql` → generated loader; one request per document on a cold cache |
| the optimistic payload | byte-identical `{ toggleFavorite: { species: { id, favorite: !current.favorite } } }` |
| the error surface | `errors`, `failed`, `loading` and `ErrorPanel` untouched; the banners' markup is additive |

What it had to change is exactly the plan's two things, plus one line I did not expect to need:

1. `const { mutate, pending } = useMutation(doc)` → `const { mutate, online, pending } = useLocalFirst()`,
   and `await mutate({ … })` → `await mutate(doc, { … })`.
2. one banner: `<p v-if="!online || pending > 0" data-testid="sync-status">`.
3. **`useMutation` returns a per-call `pending` ref, `useLocalFirst()` does not.** The star's disabled
   state therefore needed a local `const mutationPending = shallowRef(false)` set around the `await`.
   That is the only plumbing beyond the two intended lines, and it is one ref, not a structure.
   A `LocalMutation.pending` (or `mutate()` returning a handle with `pending`) would remove it; the
   store's `status.syncing` is a delivery-pass flag, not a per-call one, so it cannot stand in.

`local.mutate` also does not reject on a GraphQL error: it parks the entry and returns
`{ status: 'parked', error }`, which the page reports in its existing error row. The `try/catch` around
`await mutate(...)` became `if (outcome.status === 'parked')`. No other ergonomic cost.

The components were free: `FavoritesContainer` re-renders from the cache when the optimistic layer
lands, online or offline, because the local write is an ordinary cache layer with the mutation's
`...FavoriteSpecies_toggle` operation applied to it.

## 3. The new tests

`apps/pokedex/test/local-first.test.ts`, 7 tests, real client, real `$flamme/routes`, memory adapter, a
transport whose `online` flag turns every request into a retryable 503 and which records **only the
requests that reached the server** (so "zero requests" cannot be satisfied by a failed attempt).

| Test | Proof |
| --- | --- |
| `a warm cache paints with no request > serves the species page from the snapshot the first load persisted` | after the first load persists, a second app on the same adapter with the gate **shut** renders dex 1, the flavour text and the sprite, and the server saw **no** operation at all |
| `an offline favourite is local-first > is visible immediately, queued durably, and still there after a reload` | the star fills with no request while offline; `pending === 1`; `queue[0].artifact.name === 'ToggleFavorite'`; the adapter's `pokedex.local.v1` record contains `ToggleFavorite`; a rebuilt app on the same adapter still shows the filled star with zero requests |
| `… > replays exactly one mutation when the connection comes back, and drains the queue` | after the reload the browser's own `online` event drains the queue: delivered operations are exactly `['ToggleFavorite']` with `variables { id: 1 }`, `pending === 0`, `queue === []`, `lastSyncedAt` set, error `null`, star filled, banner gone |
| `the sync banner > is absent while online with an empty queue` | `[data-testid="sync-status"]` does not exist after a normal load |
| `… > says offline while the network is gone, and disappears once the write is confirmed` | `data-online="false"`, `data-pending="0"`, text contains `Offline`; after the toggle `data-pending="1"`; after the reconnect the banner is gone and the star is filled |
| `… > counts the pending writes while online when the server parks one` | a GraphQL error parks the entry: `pending === 1`, `data-online="true"`, text `1 change waiting to sync`, and the page's error row carries the server message |
| `with the network available > sends exactly one mutation for an online toggle and drains the queue` | delivered operations are `['Favorites', 'Info', 'ToggleFavorite']`, `ToggleFavorite` count 1, `Info` count 1, `Favorites` count 1 (no refetch), `pending === 0`, no banner |

(a) is the first test, (b) the second, (c) the third, (d) the three banner tests, (e) the last one plus
the whole pre-existing acceptance suite (behaviour 1-7 in `test/integration.test.ts`, unchanged).

## 4. Browser evidence (built app + `vite preview`, `playwright-cli`)

Built with `moon run pokedex:build` and served by `vite preview --port 4321/4322 --strictPort` (the
fixture API is mounted on the preview server by `vite.fixture-api.ts`). Chromium through
`playwright-cli`, network state via `playwright-cli network-state-set offline` (Playwright's
`context.setOffline`, which sets `navigator.onLine` and fires the real `offline` event) and via
`context.route('**/graphql', route => route.abort('failed'))` for the reload case.

Cold load (`playwright-cli requests`): **two** POSTs to `/graphql`.

Warm reload, requests counted from a listener attached before the reload:

```json
{"graphqlAfterReload":[],"dex":"1","banner":0,"star":"none"}
```

The scripted sequence (port 4322; `localStorage`/IndexedDB state from earlier probing, so step 1 is not
a cold load — the cold-load numbers are the two POSTs above):

```json
[
 { "step": "1 cold load (fresh origin)", "requests": "", "online": true, "dex": "1", "star": "goldenrod", "banner": null, "pending": null, "bar": 1 },
 { "step": "2 warm reload", "requests": "", "online": true, "dex": "1", "star": "goldenrod", "banner": null, "pending": null, "bar": 1 },
 { "step": "3 offline, nothing queued", "requests": "", "online": false, "dex": "1", "star": "goldenrod", "banner": "Offline, changes are saved locally", "pending": "0", "bar": 1 },
 { "step": "4 offline toggle", "requests": "", "online": false, "dex": "1", "star": "none", "banner": "Offline, changes are saved locally", "pending": "1", "bar": 0 },
 { "step": "5 plain reload while offline", "result": "Error: page.reload: net::ERR_INTERNET_DISCONNECTED" },
 { "step": "6 reload with the API unreachable", "requests": "ToggleFavorite", "online": true, "dex": "1", "star": "none", "banner": "1 change waiting to sync", "pending": "1", "bar": 0 },
 { "step": "7 API back: the queue drained", "requests": "ToggleFavorite", "online": true, "dex": "1", "star": "goldenrod", "banner": null, "pending": null, "bar": 0 }
]
```

Reading:

* **step 2** — the page, the sprite and the flavour text come back with **zero** `/graphql` requests.
* **step 3** — offline with an empty queue: the banner says so (`data-online="false"`,
  `data-pending="0"`) and the confirmed star is still filled.
* **step 4** — the offline toggle is visible with no request: the star empties, the banner keeps
  saying offline with `data-pending="1"`, and the favourites bar drops the entry in the same tick.
* **step 5** — a *plain* reload while offline is impossible for this app: the document itself is
  served over the network and the app ships no service worker, so `page.reload()` fails with
  `net::ERR_INTERNET_DISCONNECTED`. Said plainly rather than worked around.
* **step 6** — the honest reload-with-a-dead-backend: only `/graphql` is cut, the app loads, paints
  dex 1 from IndexedDB, `navigator.onLine` is true so the banner counts instead of saying offline
  (`1 change waiting to sync`, `data-pending="1"`), the queued un-favourite is re-derived (star
  unfilled, bar empty) and exactly **one** replay attempt is made.
* **step 7** — with the API back the queue drains: one successful `ToggleFavorite`, the banner
  disappears. The retry behaviour in between (from the first session, port 4321, where `/graphql` was
  cut the same way) is in the request list of that page:

```text
18. [POST] http://127.0.0.1:4321/graphql => [FAILED] net::ERR_FAILED
22. [POST] … => [FAILED] net::ERR_FAILED
23. [POST] … => [FAILED] net::ERR_FAILED
24. [POST] … => [FAILED] net::ERR_FAILED
25. [POST] … => [200] OK
```

Four attempts at 1 s/2 s/4 s backoff while the route was aborted, then one success. Steps 6 and 7 ran
on a left-over snapshot from an earlier step in the same session (the star's value in step 7 is the
server's answer to a toggle applied to a server that never saw the earlier one); the deterministic
version of the same sequence is the app test in §3, which starts from a fresh adapter.

## 5. Gates

`moon run pokedex:lint pokedex:typecheck pokedex:test pokedex:build pokedex:build-vize local:lint local:typecheck local:test local:build --concurrency 1 --force`
→ **17 tasks completed**, every one green (the pokedex tasks also pull `core:build`, `router:build`,
`runtime:build`, `vue:build`, `cli:build`, `vite:build`, `pokedex:codegen` and
`pokedex:typecheck-server` in as dependencies):

```text
        local:test |  Test Files  9 passed (9)
        local:test |       Tests  91 passed (91)
        local:test | All files    |   97.04 |    89.19 |   96.26 |    97.19 |
        local:lint | Found 0 warnings and 0 errors.
      pokedex:lint | Found 0 warnings and 0 errors.
      pokedex:test |  Test Files  15 passed (15)
      pokedex:test |       Tests  155 passed (155)
      pokedex:test | All files          |   98.72 |    89.85 |      99 |   98.68 |
pokedex:build-vize | dist-vize/assets/index-CBRPiVR9.js   232.21 kB │ gzip: 75.72 kB
     pokedex:build | dist/assets/index-Cbcq3rqh.js   226.39 kB │ gzip: 74.81 kB
Tasks: 17 completed
```

155 = the 148 existing tests (141 before my fix, 7 red for the package bug, 148 with it) + the 7 new
ones. Coverage thresholds 90/85/90/90 stay green (98.68 lines, 89.85 branches, 99 functions, 98.72
statements).

Bundle check:

```text
$ grep -c 'graphql(' apps/pokedex/dist-vize/assets/*.js
1
$ grep -o '.\{60\}graphql(.\{60\}' apps/pokedex/dist-vize/assets/*.js
ntimeScalars:{}},pluginData:{}};function Km(e){throw Error(`graphql() must be compiled away: …
```

The single occurrence is the runtime's own guard **string** (`packages/core/src/emit.ts:1446`), and it
was already there before this diff: the `dist-vize` bundle from 13:41 (built before any of my edits)
contained exactly the same one. The meaningful check is the one the build itself performs —
`assertNoSurvivingDocuments` (`packages/vite/src/actions.ts:466`) parses each rewritten module and
throws FLM2004 on a surviving `graphql()` **call**; both builds pass. `grep -o 'graphql\`'` finds four
occurrences in `dist-vize` and the same four in the non-Vize `dist/`, all of them quoted strings: three
`'graphql'` error kinds from `@flamme/local` and one `'/graphql'` endpoint. No document survives in
either bundle.

`packages/local` (authorized fix): `moon run local:lint local:typecheck local:test local:build --force`
→ 91 tests, 9 files, coverage 97.19 lines / 89.19 branches / 96.26 functions / 97.04 statements,
thresholds 90/85/90/90 green.

Repo-wide `moon run :lint :typecheck :test :build --concurrency 1 --force` aborts at the first failing
task. On this host it aborted at **`vue:test`**, not at anything in this diff:

```text
         vue:test | Error: The coverage report directory "…/coverage/vue" is already in use by
                  another Vitest process (pid 1247347). …
task_runner::run_failed
  × Task vue:test failed to run.
```

That is a concurrent sibling Vitest run holding the shared report directory, an infra collision the
app suite hit once too (`pokedex:test`, coverage lock) and passed on the immediate retry. Before the
abort the run completed `core:lint`, `effect:lint`, `vue:lint`, `runtime:lint`, `cli:lint`,
`router:lint`, `local:lint` (0 warnings/0 errors each), `cli:test` 119, `effect:test` 74 and the
dependency builds. Because one failure stops the command, the per-project gates were then run
individually with `--force --concurrency 1`:

| Project | Verdict | Tests |
| --- | --- | --- |
| `pokedex` | ✓ 14 tasks | 155 (15 files), coverage green |
| `local` | ✓ 4 tasks | 91 (9 files) |
| `core` | ✓ 5 tasks | 316 |
| `runtime` | ✓ 4 tasks (with another agent's uncommitted `client.ts` diff) | 491 |
| `vue` | ✓ 4 tasks | 102 |
| `router` | ✓ 4 tasks | 147 |
| `vite` | ✓ 4 tasks | 137 |
| `cli` | ✓ 4 tasks | 119 |
| `effect` | ✓ 4 tasks | 74 |

`docs/**` is not a moon project; the two modified docs files (`api-reference.md`, `effect.md`) belong
to another agent and were not touched.

## 6. The 7 tests that were already red before this work

`test/route-query.test.ts` failed 7/12 at `4c3b89a` **before any edit of mine** (first baseline run at
13:55, before any file was changed). Cause: `4c3b89a` (committed 13:50) also landed the runtime's
list-read fix (`packages/runtime/src/cache/read.ts`, "an unregistered list is MISSING"), so the
layout's cold `Favorites` read now misses and fetches. `mountRouteWith` mounts `PageOnly` over the
generated records, where the page is a **child of the layout record**, so the layout rendered, its
`Favorites` request landed one microtask later, and every "exactly one request" count in the file saw
it. The file's own docstring says it mounts "with no layout", which was never true; the list bug had
been masking it.

The fix is in the helper, not in the assertions: `pageRoutes` drops the layout record and re-roots the
pages (`parent: undefined`), which is what the docstring always claimed. Every assertion in those 12
tests is untouched, including the request counts, and all 12 pass. This is the only pre-existing red
test I changed, and it is reported as such because the alternative — editing the expected counts —
would have weakened the checks.

## 7. The `@flamme/local` bug, the fix, and the missing test

**Symptom (app integration):** `integration.test.ts` behaviour 5 waits for the favourites bar after
the mutation is confirmed and timed out. Probe with the mutation delayed 200 ms:

```text
BEFORE        Favorites list length 0, pending 0
OPTIMISTIC    Favorites list length 1, pending 1   (the optimistic layer carries the @list operation)
CONFIRMED     Favorites list length 0, pending 0   (star still goldenrod: the scalar survived)
```

**Cause:** `#confirm()` wrote the confirmed payload with `writeDocument` but never applied its
`@list` operations, while the runtime's mutation plugin does exactly that in `afterNetwork`
(`packages/runtime/src/plugins/mutation.ts:84`, with a comment naming this failure mode). The
entry's optimistic layer is *dropped*, not merged, so the membership vanished.

**Fix (authorized, `packages/local/src/store.ts` only):**

* `#rebuild(write?: () => void): boolean` runs `write` between its two halves: every layer has been
  dropped and no queued layer exists yet. It returns `false` when the stack refuses the rebuild.
* `#confirm` removes the entry from `#pending`, then calls
  `#rebuild(() => { writeDocument(…); applyOperations(…, baseLayer()) })`, and falls back to the old
  payload-only write when the rebuild was refused (the `stack` error is already reported).

The order matters and the obvious one does not work: applied *before* the layer is dropped,
`ListHandle.toggle` computes the next membership from the **stack-resolved** `ids()` (base + the
optimistic entry), so a confirmed toggle computes the inverse and writes `[]` into the base layer.
That was reproduced before the order was changed. Writing while the stack is empty also means the
remaining queued entries are re-derived from the confirmed base rather than from a base one answer
behind.

Sibling paths checked: there are exactly two payload writes in the file. `#writeEntry` (optimistic)
already applied the operations into its layer. `#confirm` is the only confirmed-payload write and
every confirmed delivery funnels through it: the in-call flush, the reconnect/`online` replay, the
backoff retry and the parked entry's `retry()`. `discard()` deliberately drops the intent, and
`hydrate()` re-derives from the queue. `applyOperations` was already imported from `@flamme/runtime`
(a supported entry point, `packages/runtime/src/index.ts:140`); no deep import.

**The missing test:** `packages/local/test/demo.test.ts` asserted the favourites list only while the
entry was still *queued* (membership from the optimistic layer) and asserted the `favorite` scalar
after a confirmation. It never read a `@list` document after a drain. The new test does:

```text
"keeps the confirmed list membership once the queue drains"
  → online toggle inside `mutate()`, queue drains, then
    client.readQuery(favoritesArtifact()).data.favorites  === [Species:1]
    and the bar renders the same entry, with operations ['Favorites', 'Info', 'ToggleFavorite']
```

`packages/local` is 91 tests green with it.

## 8. Docs content to publish

### `docs/local-first.md`

Already published (208 lines) and accurate against the API as implemented: the wiring, the
`mutate()` outcome table, the status fields, the queue rules, the conflict table, durability and the
limitations all match `packages/local`. Two additions are worth making; the rest needs no change.

**(a) One paragraph in "Writing locally"** (after the outcome table), because the fix in §7 is a rule
users will otherwise learn by bug report:

```markdown
A confirmed response is applied **field by field and list by list** to the confirmed cache: the
payload's records are written, its `@list` operations (the `...FavoriteSpecies_insert/_remove/_toggle`
the compiler emits for a spread) are applied to the base layer, and only then is the entry's optimistic
layer dropped. A list-backed UI therefore keeps the membership the server confirmed — the same rule
the runtime's own `useMutation` follows after a network answer.
```

**(b) One sentence in "Queue rules"**, at the end of the first bullet:

```markdown
Replaying a parked entry applies its response exactly like any other confirmation, list operations
included.
```

### `docs/tutorial-pokedex.md`

The page currently ends with "The app is being wired to `@flamme/local` …", and its mutation snippet
still shows `useMutation`. The app is wired; these are the exact edits.

**(a) Replace lines 377-403** (the `const { mutate, pending } = useMutation(...)` snippet and the
paragraph after it) with:

````markdown
The favourite is a **local** write, so the star survives a reload and replays when the network comes
back. The call is `useLocalFirst()`'s `mutate()`, with the same optimistic payload `useMutation` took:

```ts:src/pages/[[id]].vue
const { mutate, online, pending } = useLocalFirst();
const mutationError = shallowRef<string | null>(null);
const mutationPending = shallowRef(false);

async function toggleFavorite(): Promise<void> {
  const current = species.value;
  if (current === null) return;
  mutationError.value = null;
  mutationPending.value = true;
  try {
    const outcome = await mutate(toggleFavoriteDocument, {
      variables: { id: current.id },
      optimistic: {
        toggleFavorite: { species: { id: current.id, favorite: !current.favorite } },
      },
    });
    if (outcome.status === 'parked') mutationError.value = outcome.error.message;
  } finally {
    mutationPending.value = false;
  }
}
```

`optimistic` is written into a cache layer before anything is sent, so the star flips immediately and
the `...FavoriteSpecies_toggle` spread moves the bar with it. `mutate()` then queues the entry
durably: offline it stays visible and is replayed when the connection returns, and a GraphQL error
parks it and is returned as `{ status: 'parked', error }` instead of rejecting, so the page reports it
in the same error row. See [local-first.md](/local-first) for the queue rules and the conflict policy,
and [cache.md](/cache) for the layer mechanics.
````

**(b) Replace the last bullet of "Wrapping up"** (lines 463-464) with:

```markdown
- `@flamme/local` makes the whole app local-first without changing how any of that is written: the
  page still calls `usePageQuery()` and the components still declare their own fragments; only the
  mutation call and one sync banner are new. A warm reload paints with no request, and the favourite
  survives a reload and replays on reconnect. See [Local-first apps](/local-first).
```

**(c) Add a subsection at the end of "Running it"**, before "Related pages":

````markdown
### Trying it offline

The example app is the local-first example, so the browser can prove it:

1. Load a species and let it render once (that fills the durable snapshot).
2. DevTools → Network → **Offline**. The banner appears at once: `@flamme/local` follows
   `navigator.onLine` and the browser's `offline` event.
3. Click the star: it flips immediately and the banner counts `1 change waiting to sync`, with no
   request on the wire.
4. Reload: the species, its sprite and the star come back from IndexedDB with **zero** requests. (A
   plain reload with the whole network off needs the app shell served locally; this app has no
   service worker, so cut `/graphql` rather than the document — DevTools request blocking does it.)
5. Go back online: the queued toggle is sent once, the banner disappears, and the server agrees.

`apps/pokedex/test/local-first.test.ts` runs the same five steps against the real client, the real
generated routes and a memory adapter.
````

## 9. What I could not do

* **A true offline reload in the browser.** The document itself is network-served and the app ships no
  service worker, so `page.reload()` with the context offline fails with
  `net::ERR_INTERNET_DISCONNECTED`. The reload-from-the-device path was proven by cutting only
  `/graphql` (browser) and by rebuilding the app on the same `memoryAdapter()` (test).
* **Two browser runs were polluted by earlier state in the same session** (IndexedDB survives a
  `playwright-cli close`; `delete-data` did not clear it). The clean-script step 1 is therefore not a
  cold load; the cold-load numbers come from the first load of a fresh origin in the same session.
* **The repo-wide `moon run :lint :typecheck :test :build` command cannot finish on this host** while
  sibling agents run Vitest against the same shared `coverage/**` directories. Per-project runs are
  the evidence, and all nine projects are green.
* **`docs/**` was not edited** (another agent owns it); §8 is the exact content.
* **No prettier pass.** The app has pre-existing formatting drift (19 files fail `prettier --check`,
  including files I never touched); my new and edited lines match prettier, and `prettier --write`
  would have created a large unrelated diff.
* **No `docs/site/api-rows.mjs` update** — generated from `docs/**`.

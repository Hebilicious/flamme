# Runtime fixes: a cold `@list` read, and `mutate`'s missing signal

Scope: `packages/runtime/**` only. Branch `slice/contracts`.

Two defects reported by other agents, both reproduced with a failing test before the fix.

## 1. A cold `@list` field read as a complete empty list

### The defect

`ListManager.ids()` answers `[]` both for a list that was never registered and for one that is
genuinely empty (`src/cache/lists.ts:155`), and `readListField` returned that `[]` as a **present**
value (`{ missing: false, value: [] }`). `readSelection` therefore reported `partial: false`,
`hasData: true`, and `requiresNetwork('CacheOrNetwork', read)` (`src/plugins/cache.ts:59`) saw a
cache *hit*. The only precondition was that `_ROOT_` existed, so any earlier document write was
enough: a `@list` document (the favourites bar) rendered `[]` forever and never fetched.

RED, before any source change (`moon run runtime:test --concurrency 1 --force`):

```
 ❯ |runtime| packages/runtime/test/client/list-cold-read.test.ts (4 tests | 4 failed) 34ms
     × fetches under CacheOrNetwork after another document wrote _ROOT_ 24ms
     × reports a cold read as partial with no data instead of a false empty list 3ms
     × treats an empty list the server confirmed as a hit and does not refetch it 1ms
     × keeps a list present and empty once every member was removed locally 3ms
 ❯ |runtime| packages/runtime/test/cache/list-states.test.ts (3 tests | 1 failed) 25ms
     × never registered and never written reads as missing, not as an empty list 18ms
     ✓ registered by an empty payload reads as present and empty 2ms
     ✓ registered and then emptied locally reads as present and empty 1ms
```

```
 FAIL  ... > reports a cold read as partial with no data instead of a false empty list
AssertionError: expected { favorites: [] } to be null

 FAIL  ... > fetches under CacheOrNetwork after another document wrote _ROOT_
AssertionError: expected [] to have a length of 1 but got +0
```

### The fix

`ListManager.knownIds(name, layer)` (`src/cache/lists.ts:174`) returns the membership, or `null`
when the cache knows nothing about the list: neither a registration (`register` from a write, a
hydration, or a mutation operation) nor a membership array in the storage. `readListField`
(`src/cache/read.ts:332`) turns `null` into `MISSING`, and keeps pushing the
`List:<name>` / `ids` ref **before** the check, so the response that writes the membership still
dirties every key that reads it (`ListManager.#write` → `onChange` → `keysForChanges`).

## 2. The three list states, and the test that pins each

| state | cache-level test (`test/cache/list-states.test.ts`) | client-level test (`test/client/list-cold-read.test.ts`) | read |
| --- | --- | --- | --- |
| never registered, no membership array | `never registered and never written reads as missing, not as an empty list` | `fetches under CacheOrNetwork after another document wrote _ROOT_`, `reports a cold read as partial with no data instead of a false empty list` | `partial: true`, `hasData: false`, one request issued |
| registered, server answered with an empty list | `registered by an empty payload reads as present and empty` | `treats an empty list the server confirmed as a hit and does not refetch it` | hit, `favorites: []`, **no** second request |
| registered, all members removed locally | `registered and then emptied locally reads as present and empty` | `keeps a list present and empty once every member was removed locally` | hit, `favorites: []`, **no** request |
| membership array exists, registration dropped (`lists.clear()`) | `reads a membership array whose registration was dropped as present` | — | present (the array is still data) |

The fourth row exists because `knownIds`' `||` has three reachable combinations; it also pins the
real `clear()` semantics (`edges.test.ts:777` already pinned them; the docstring lied, see §6).

The inverse risk is pinned by the second row end to end: the first send fetches once, the second
send is `source: 'cache'` with `favorites: []` and `requestsFor(mock, 'Favorites')` stays at one, so
a legitimately empty list never becomes a refetch loop.

## 3. End-to-end reproduction, before and after

The reported sequence: write something to the root, then read the `@list` document under
`CacheOrNetwork`.

Before (RED, `list-cold-read.test.ts`):

```
 FAIL  ... > reports a cold read as partial with no data instead of a false empty list
AssertionError: expected { favorites: [] } to be null

 FAIL  ... > fetches under CacheOrNetwork after another document wrote _ROOT_
AssertionError: expected [] to have a length of 1 but got +0
 ❯ packages/runtime/test/client/list-cold-read.test.ts:56:44
     56|     expect(requestsFor(mock, 'Favorites')).toHaveLength(1);
```

After (`moon run runtime:test`):

```
 ✓ |runtime| packages/runtime/test/client/list-cold-read.test.ts (4 tests) 31ms
 ✓ |runtime| packages/runtime/test/cache/list-states.test.ts (4 tests) 18ms
     Test Files  40 passed (40)
         Tests  491 passed (491)
```

## 4. `Client.mutate` takes no `AbortSignal`: fixed, additively

`MutationOptions` gains one optional member, `signal?: AbortSignal` (`src/client.ts:536`), and
`Client.mutate` threads it into the lifecycle's `QueryOptions`, which bridges it into the request's
`AbortController` (`lifecycle.bridgeSignal` → `fetchNetwork` → `config.fetch(request, signal)`,
always signal-carrying). The mutation plugin already treats an aborted request as a failure
(`plugins/mutation.ts` `failed()` reads `state.aborted`), so the optimistic layer is rolled back.

The change is additive: the member is optional, existing callers pass `{ variables, optimistic }`
unchanged, and nothing observable changes for a caller that passes no signal.

One extra line was needed for the behaviour to match `Client.query`: the pipeline *records* an abort
instead of rejecting (`plugins/fetch.ts:82-84`), so `mutate` mirrors `query`'s post-fetch check and
throws `abortReasonOf(options.signal)`. Without it an interrupted mutation resolved with the
rolled-back cache state, i.e. as if it had succeeded.

Proof (`test/client/mutations.test.ts`, RED was the same test timing out with no signal threaded and
a `TypeCheckError: 'signal' does not exist in type 'MutationOptions'`):

```ts
const pending = client.mutate(toggleFavoriteArtifact(), {
  variables: { id: 3 },
  signal: controller.signal,
  optimistic: { toggleFavorite: { species: { id: 3, favorite: true } } },
});
await flush();
expect(mock.inFlight).toBe(1);
expect(client.cache.storage.get('Species:3', 'favorite')).toBe(true);

controller.abort();
await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
expect(mock.aborted).toBe(1);
expect(client.cache.storage.get('Species:3', 'favorite')).toBeUndefined();
```

**Follow-up for `@flamme/effect`** (their file, not touched): `mutateWith` in
`packages/effect/src/operations.ts:89` still calls `client.mutate` without a signal and its comment
("the runtime's mutation entry point takes no signal") is now stale. It can pass the
`Effect.tryPromise` signal exactly as `queryWith` does at line 64.

## 5. The same class of mistake, elsewhere in the cache

- **Connections and `@list(connection: true)`:** not affected. Those fields are read through
  `storage.resolve`, so a field that was never written is `MISSING` already; only the synthetic
  `@list` membership array went through `ids()`.
- **`Client.readConnection`** returns `{ ids: [], edges: [], pageInfo: NULL_PAGE_INFO, complete: false }`
  when no connection exists (`src/client.ts:401`). Absence **is** signalled (`complete: false`, and
  `cursorHandlers`/`buildConnection` return early or disable the arrows), and the return type is
  deliberately non-nullable, so changing it would be breaking. Left as is.
- **`readInlineObject`** returns `{}` for an inlined object whose every field is absent, but sets
  `state.partial = true` in the same pass, so `CacheOrNetwork` still misses. Not the same class.
- **`insertItems`** (`src/incremental.ts:328`) starts a `@stream` patch from `[]` when the target
  array is absent. That is a merge of the patch's own items; there is no stored content to preserve
  and the read of the field reports `null`, not `[]`. Left as is.
- **Fixed while in there:** `ListManager.clear()`'s docstring claimed it drops "every registration and
  every membership array". It drops registrations only; the arrays are storage records removed by
  `storage.reset()`. The docstring now says so, which is what makes the fourth test row above an
  intentional behaviour rather than an accident.
- No other instance found in the runtime read path (`readListField` was the only place a synthetic
  empty container was produced for an absent value).

## 6. Gates

`moon run runtime:lint runtime:typecheck runtime:test runtime:build --concurrency 1 --force`:

```
 runtime:lint | Found 0 warnings and 0 errors.  (87 files, 229 rules)
 runtime:test |  Test Files  40 passed (40)
 runtime:test |      Tests  491 passed (491)
 runtime:test | Type Errors  no errors
 runtime:test | All files          |   93.89 |    85.81 |   96.56 |   93.84 |
Tasks: 4 completed
```

Thresholds are 90/90/85/90 (lines/functions/branches/statements); runtime clears all four.

`moon run core:test vite:test --concurrency 1`:

```
 vite:test |  Test Files  13 passed (13)   Tests  137 passed (137)  All files 94.95 | 86.02 | 94.47 | 95.58
 core:test |  Test Files  33 passed (33)   Tests  316 passed (316)  All files  94.5 | 86.58 | 96.02 | 94.52
```

Both projects clear their thresholds: the branch-coverage gaps the brief warned about are not
present in this revision.

## 7. Repo-wide gate

`moon run :lint :typecheck :test :build --concurrency 1 --force`:

```
      effect:test |  Test Files  8 passed (8)       Tests  73 passed (73)
         vue:test |  Test Files  19 passed (19)     Tests  102 passed (102)
     runtime:test |  Test Files  40 passed (40)     Tests  491 passed (491)
         cli:test |  Test Files  17 passed (17)     Tests  119 passed (119)
      router:test |  Test Files  15 passed (15)     Tests  147 passed (147)
       local:test |  Test Files  9 passed (9)       Tests  91 passed (91)
        vite:test |  Test Files  13 passed (13)     Tests  137 passed (137)
        core:test |  Test Files  33 passed (33)     Tests  316 passed (316)
     pokedex:test |  Test Files  15 passed (15)     Tests  155 passed (155)
     (every project's lint: "Found 0 warnings and 0 errors", 9/9)

Tasks: 38 completed
 Time: 5m 4s 767ms
```

Two earlier attempts are worth recording because they were environmental, not code. Attempt 1 was
killed at `pokedex:test` with `exit code 143` (SIGTERM) while the machine was thrashing (load
average 58-71, 19 GB RAM with 7 GB swap used, other agents' dev servers and Playwright runs live);
attempt 2 died the same way at `vue:test` after 5m21s, a suite attempt 1 had completed in 27s. A
re-run of the project that attempt 1 lost produced 10 failures that were all in the concurrently
edited `apps/pokedex` (`TypeError: Cannot read properties of null (reading 'shapeFlag')` from a
throwing component setup, `injection "Symbol(flamme.local)" not found`), and I verified that by
reverting only the `read.ts` hunk and re-running:

| suite | with the fix | without the fix |
| --- | --- | --- |
| `apps/pokedex/test/integration.test.ts` | 9 passed / 1 failed (`behaviour 5 … the confirmed bar`) | 9 passed / 1 failed, same test, same 9.4 s timeout |
| `apps/pokedex/test/route-query.test.ts` | 12 passed (12) | 12 passed (12) |

Those app files have since been finished by their owner and the attempt-3 run above has every
pokedex test green. I did not touch `apps/**`.

## Files

- `packages/runtime/src/cache/lists.ts` — `knownIds`, docstring of `ids`/`clear`.
- `packages/runtime/src/cache/read.ts` — `readListField` treats an unknown list as missing.
- `packages/runtime/src/client.ts` — `MutationOptions.signal`, threading and the abort post-check.
- `packages/runtime/test/cache/list-states.test.ts` — the list states (new).
- `packages/runtime/test/client/list-cold-read.test.ts` — the end-to-end reproduction (new).
- `packages/runtime/test/client/mutations.test.ts` — the `mutate` signal test.

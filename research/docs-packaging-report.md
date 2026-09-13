# Docs packaging: `@flamme/effect` and `@flamme/local` pages

Scope: `docs/**` only. Nothing under `packages/**` or `apps/**` was edited.

Deliverables: `docs/effect.md`, `docs/local-first.md`, two rows in the `PAGES` table of
`docs/.vitepress/site.mjs`, three cross-links, and 20 new assertions in `docs/site/checks.mjs`.

## The pages

### `docs/effect.md` (Guides, order 6, nav "Effect")

1. What the package is; it is for programs without a component tree, a Vue app uses `@flamme/vue`.
2. **Install**: `pnpm add @flamme/effect effect@4.0.0-rc.115`, the peer pin, and the warning that
   `latest` on npm is still the Effect 3 API (`Context.Tag`, `Effect.Service`, `Stream.asyncPush`).
3. **The service and the layer**: `Context.Service` (`yield* Flamme`), the five operations as service
   methods and as free functions, `flammeLayer(config)` (owns and disposes the client),
   `clientLayer(client, { dispose })`, and a config table.
4. **A query**: the runtime `QueryResult` fields, `options.variables`/`options.policy`, `prefetch`.
5. **A mutation**: `mutate(artifact, { variables, optimistic })` and the optimistic layer.
6. **A subscription**: one element per payload, the stream scope owns the transport, the missing or
   failing transport path (`FlammeSubscriptionError`).
7. **Incremental delivery**: `incremental` as one element per response commit, always `NetworkOnly`.
8. **Typed errors**: the nine-row table (tag, runtime class and code, fields) and the `catchTags`
   example; data-with-errors is not a failure.
9. **Interruption, scopes and retry**: `Effect.timeoutOption`, `Effect.retry` with
   `Schedule.jittered(Schedule.exponential(...))` and `Schedule.recurs`, and the mutation gap.
10. **Schema**: `decodeVariables`/`decodeResult` and why only two bridges exist.
11. **SSR and `ManagedRuntime`**: `makeRuntime`, `makeClientRuntime`, one runtime per request
    disposed in a `finally`.
12. **What is deliberately not wrapped**: cache, pagination, `serialize()`/`hydrate()`, mutations and
    interruption, Vue reactivity.

### `docs/local-first.md` (Guides, order 3, nav "Local-first apps")

1. What local-first means here and **the one invariant**: the serialized cache is the confirmed
   state; the queue is the local intent.
2. **Install** plus the not-published warning.
3. **Wiring**: three calls in `main.ts` (build the store, put `local.plugin` in the client's plugin
   list, `connect` + `hydrate` before the first render), and the plugin-free one-liner.
4. **Writing locally**: `local.mutate()` with an optimistic payload and the three outcomes.
5. **Sync status**: `useLocalFirst()` and its five status selectors, `local.status`,
   `local.subscribe` and the six event types.
6. **Queue rules**: FIFO one at a time; GraphQL error parks; transport failure backs off
   (1 s, 2 s, 4 s, cap 30 s, `maxAttempts`); 4xx parks; attempts persisted; one failure stops the
   queue.
7. **Conflicts**: last write wins per field, local intent authoritative while pending, server
   authoritative on confirmation, plus the four-row table of what it does not cover.
8. **What is durable, and when**: `persist()` writes confirmed cache plus queue, local writes are
   re-derived on `hydrate()`, and the five persistence triggers.
9. **Limitations**: one store per client, stale queued artifacts, string adapter, no cross-tab
   coordination, no background sync, adapter failures are reported.
10. **Related pages**.

## Report vs code disagreements (code wins in every case)

| # | Report says | Code says | Page says |
| --- | --- | --- | --- |
| 1 | `Client.mutate` takes no signal, so an interrupted mutation cannot be aborted (effect report §4 and §7) | `MutationOptions.signal?: AbortSignal` exists and `Client.mutate` bridges it (uncommitted working-tree change in `packages/runtime/src/client.ts`), but `packages/effect/src/operations.ts` `mutateWith` still calls `client.mutate` without the thunk's signal | The gap is in `@flamme/effect`, not the runtime: the mutation effect does not pass a signal, and threading it in is the fix that has not landed |
| 2 | `GraphQLHttpError` (FLM3003) is "2xx, body is not a GraphQL response" | `packages/runtime/src/errors.ts`: "2xx with a body that is not JSON, or an `errors`-only body with no `data` key" | The runtime's wording |
| 3 | Install line is `pnpm add @flamme/effect effect` | `peerDependencies.effect` is pinned `4.0.0-rc.115`; `pnpm add effect` resolves the `latest` dist-tag, which is Effect 3 | `pnpm add @flamme/effect effect@4.0.0-rc.115`; the check asserts both the package line and the pin |
| 4 | "Every attempt is persisted, so a reload keeps backing off instead of starting a hot loop" | `attempts` is persisted and restored (`replay.test.ts`), but `hydrate()` calls `flush()` immediately when online, so a reload retries at once rather than waiting out the delay | The attempt count survives, the delay keeps growing and `maxAttempts` still bounds the entry; a reload retries once immediately |
| 5 | `useLocalFirst()` "returns the five fields a sync UI needs" | `packages/local/src/vue.ts` returns the five selectors plus `status`, `queue`, `mutate`, `flush`, `discard`, `retry` | The page names the five fields and the extra members |
| 6 | The draft page never states the invariant as a sentence | `packages/local/src/store.ts` opens with it | The page states it in prose, and a check asserts it |

Nothing else in either draft disagreed with the sources. The Effect 4 signatures were re-verified
against the installed `4.0.0-rc.115` type definitions: `Effect.tryPromise`'s signal thunk,
`Effect.timeoutOption('2 seconds')`, `Schedule.exponential('50 millis')`, `Schedule.jittered`,
`Schedule.recurs`, `Context.Service`, `Stream.callback`, `ManagedRuntime.make` and
`Data.TaggedError` all exist as used. `subscribe` with no transport produces
`SubscriptionTransportError` in the store's errors, which is what fails the stream
(`packages/runtime/src/plugins/subscription.ts`).

## Cross-links added

- `docs/architecture.md`: one row in the "When to use Flamme, and when not to" table for using Flamme
  from an Effect program, linking `/effect`.
- `docs/cache.md`: after "There is no `snapshot`, `restore` or `deserialize` method", one paragraph
  naming `@flamme/local` as the durable-cache story over `serialize()`/`hydrate()`, linking
  `/local-first`.
- `docs/tutorial-pokedex.md`: one bullet in "Wrapping up" saying the Pokedex is being wired to
  `@flamme/local`, linking `/local-first`.

## Checks added (`docs/site/checks.mjs`)

A new `effect.html (served)` section (13 assertions): the install line names the package and its
Effect peer; the install line pins `effect@4.0.0-rc.115`; the taxonomy table exists and has exactly
nine data rows; one assertion per tag that its row is in that table; and one that all nine names
reach the article.

A new `local-first.html (served)` section (7 assertions): the invariant sentence; the four wiring
statements (`createLocalFirst({ adapter: browserAdapter() })`, `plugins: [local.plugin]`,
`local.connect(client)`, `await local.hydrate()`); the conflict policy phrase `last write wins per
field`; and the full "local intent authoritative while pending and the server authoritative once it
answers" clause. The wiring assertions read the served code-block text, the prose assertions read
the tag-free article, and neither can be satisfied by the sidebar or the footer.

## Verification evidence

- `pnpm docs:site` exits 0: `api-reference.md matches the packages (551 rows)`, the VitePress build,
  then `679` ok checks and `ALL CHECKS PASSED`, no `FAIL` line.
  `pnpm docs:site > /tmp/site.log 2>&1; echo $?` printed `exit=0`.
- `pnpm docs:site` first failed before any of my page checks: `docs/api-reference.md` was stale
  against two package changes made by other agents (`indexProject(..., exemptBasenames)` in
  `packages/core` and `MutationOptions.signal` in `packages/runtime`). Regenerated with
  `node docs/site/api-rows.mjs --write` (2 lines changed); that is the fix the check itself names.
- Preview: `npx vitepress preview docs --port 4183 --outDir docs/site/dist` (background job
  `bash-178`), started after the final build. `/effect` 200, `/local-first` 200, `/` 200. After the
  last `pnpm docs:site` run the preview was killed and restarted (`bash-185`, because the preview
  caches its directory listing) and both pages returned 200 again.
- Playwright pass (one run, four renders) against the preview. Both pages in both themes: 2 tables
  each, both inside `.table-wrap`; 10 (effect) and 6 (local-first) code blocks, every one a
  `pre.shiki` body with a copy button; `--shiki-light` and `--shiki-dark` on the tokens; the
  computed token colours and the page background change between themes; the taxonomy table has 9
  body rows; the install line and the conflict phrase are in the rendered text; the sidebar carries
  `Effect -> /effect` and `Local-first apps -> /local-first`. The pass was run twice, the second time
  against the restarted preview of the final build, with identical results.
- Screenshots: `/tmp/flamme-docs-v8-effect-light.png`, `-effect-dark`, `-local-first-light`,
  `-local-first-dark` (full page, 1280 wide) plus `/tmp/flamme-docs-v8-taxonomy-{light,dark}.png`
  and `/tmp/flamme-docs-v8-wiring-{light,dark}.png` (element shots).

## Not documented

- The Effect mutation-signal fix. The runtime option exists in the working tree, but `@flamme/effect`
  does not use it, so the page records the gap instead of a behaviour that is not there.
- Any composition of `@flamme/effect` with `@flamme/local`. Both exist and nothing in the repository
  composes them, so nothing is claimed.
- The Pokedex's actual local-first wiring. `apps/pokedex` does not import `@flamme/local` yet, so the
  tutorial cross-link says the app is being wired to it rather than that it uses it.
- The `latest` dist-tag contents were not re-queried from npm; the page repeats the report's
  measurement and the package's own peer pin.
- `docs/api-reference.md` remains generated from packages that other agents are still editing; if
  another package signature changes, `pnpm docs:site` will need `node docs/site/api-rows.mjs --write`
  again.

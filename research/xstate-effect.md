# xstate + Effect for the query lifecycle layer

Research date: **2026-09-12**. Scope: evaluate the recommendation "consider using xstate and effect like in
[statelyai/xstate#5687](https://github.com/statelyai/xstate/pull/5687)" against the requirements in
`spec/requirements.md` (REQ-2.5, REQ-2.4, REQ-3.2, REQ-3.3, REQ-3.4, REQ-4.2).

**Verdict, stated up front: USE NEITHER as a runtime dependency of the shipped client.**
`@xstate/effect` does not exist on npm, the PR that defines it is open and unmerged, and it targets two
unreleased majors. Independently of that, the design does not fit: our query lifecycle is four *orthogonal*
flags, not one state enum, so a statechart models it wrongly, and Effect buys nothing on the parts that are
actually hard (the normalized cache, fragment granularity, deduplication, over-invalidation, SSR
serialization).

Two corrections I had to make mid-research, both recorded in full below because they cut against the easy
version of this verdict:

- **Effect's size is not the disqualifier I first thought.** Measured properly, Effect 4 RC with subpath
  imports is **19 kB gzip** for the realistic primitive set and **8.7 kB** for core. See C.2.
- **A Vue Effect binding does exist**: `@effect/atom-vue`, not `@effect/vue`. It is Beta and pinned to
  Effect v4 RCs. See C.6.

Section F records the one condition that would flip this verdict, and the adapter seam to leave open.

---

## A. PR 5687: what it does, status, key diff excerpts

| Field | Value |
| --- | --- |
| Title | `feat: add experimental @xstate/effect integration` |
| Author | `davidkpiano` (David Khourshid, MEMBER) |
| Status | **OPEN, not merged, not draft.** `state: open`, `merged: false`, `merged_at: null` |
| Created / updated | 2026-08-27T02:01:19Z / 2026-09-07T14:03:03Z |
| Base / head | base `next`, head `statelyai:feature/effect-integration` @ `04ec8b18a` |
| Mergeability | `mergeable: true`, `mergeable_state: "clean"`, `rebaseable: false` |
| Size | 18 commits, 39 files, **+6936 / −12** |
| Reviews | 0 human reviews. 2 review comments, both on `createEffectActor.ts`; the only non-bot comment thread is davidkpiano rebutting the Devin bot |
| Labels / reviewers | none / none |
| Merge commit | `merge_commit_sha: 5c2aa307...` is GitHub's *test-merge* SHA, not evidence of a merge |

Sources: `curl -s https://api.github.com/repos/statelyai/xstate/pulls/5687`,
`/commits`, `/comments`, `/reviews`, `/comments` (review comments). Full diff saved at
`/tmp/hv-research/xstate-5687.diff` (7458 lines).

### A.1 It targets XState v6 alpha and Effect 4 RC, not anything released

`packages/xstate-effect/package.json` (added by the diff):

```json
{
  "name": "@xstate/effect",
  "version": "0.1.0-alpha.1",
  "peerDependencies": {
    "effect": "^4.0.0-rc.112",
    "xstate": "workspace:^"
  },
  "devDependencies": {
    "effect": "4.0.0-rc.112",
    "xstate": "workspace:^"
  }
}
```

The base branch is `next`, whose `packages/core/package.json` is at **`6.0.0-alpha.53`**
(`https://raw.githubusercontent.com/statelyai/xstate/next/packages/core/package.json`). The README install
line confirms the intent: `npm install @xstate/effect@alpha xstate@alpha effect@rc`, and the README's own
second line is "This package is experimental and targets XState v6 alpha and Effect 4 RC."

The changeset in the PR (`.changeset/effect-bridge.md`) says the same:

> Add experimental Effect 4 integration for XState v6.
> ... This is intentionally experimental while the XState v6 and Effect 4 APIs settle.

### A.2 It is not on the `next` branch and not on npm

```
$ curl -s -o /dev/null -w "%{http_code}" https://api.github.com/repos/statelyai/xstate/contents/packages/xstate-effect?ref=next
404
$ curl -s https://registry.npmjs.org/@xstate/effect
{"error":"Not found"}
```

`packages/xstate-effect` exists only in the PR head branch. The `next` package listing contains only
`core`, `xstate-codemod`, `xstate-react`, `xstate-solid`, `xstate-store`, `xstate-store-{angular,preact,react,solid,svelte,vue}`,
`xstate-svelte`, `xstate-vue`.

### A.3 What it actually changes

**`xstate` core (`packages/core/src/*`, minor changeset):**

- `StateMachine.ts`: adds type-level carriers `_actionMap`, `_actorMap`, `_stateSchema` (declared, never assigned at runtime) so integration packages can walk a machine's declared actions/actors.
- `types.ts`: adds `export type ErrorFrom<T>`, and adds an optional `passive?: boolean` flag to `Observer`.
- `setup.ts` / `types.v6.ts`: `invoke.onError` events are now typed from the invoked actor's error type via `InvokeErrorEvent<TInvoke, TActorMap>`.
- `createActor.ts`: rejected promises returned from custom actions are routed to `_recoverOrError` instead of being dropped; `_reportUnlessObserved` defers unhandled-error reporting by one macrotask so a late subscriber with an `error` callback suppresses the global report.
- `.changeset/async-action-errors.md` documents the behaviour change: "A rejection that was previously ignored now errors the actor when no `onError` handles it."

**New `packages/xstate-effect` package (~6900 added lines, of which ~4400 are tests and 588 are README):**

- `createEffectActor(logic, options?)` — an Effect interpreter over XState's *pure* `transition(snapshot, event) => [snapshot, actions]`, driving `createDurable` from `xstate/durable` (a `next`-only entrypoint) on an Effect fiber. Mailbox is an Effect `Queue`; timers are `Effect.sleep` fibers on the Effect `Clock` (so `TestClock.adjust` drives `after` transitions); declared Effect actions are forked in the actor's `Scope`.
- `fromEffect` / `fromEffectStream` / `fromEffectEventStream` — turn Effects/Streams into actor logic with typed errors and service requirements.
- `setupEffect({ actions })` — Effect-returning actions, declared only.
- `@xstate/effect/atom` — `createActorAtoms(runtime, logic)` over `effect/unstable/reactivity` (Effect's **unstable** Atom module), consumed with `@effect/atom-react`.
- Free functions `send`, `snapshots`, `emitted`, `waitFor`, `join`, `inspect`, `deadLetters`.

Its stated return type, from the PR body:

> `createEffectActor` ... returns `Effect<EffectActor, never, R | Scope>`, where `EffectActor` implements
> XState's `ActorRef` contract.

Representative diff excerpt (the interpreter core, `packages/xstate-effect/src/createEffectActor.ts`):

```ts
return Effect.acquireRelease(
  Effect.gen(function* () {
    const parentScope = yield* Effect.scope;
    const actorScope = yield* Scope.fork(parentScope);
    const baseContext = yield* Effect.context<never>();
    const context = Context.add(baseContext, Scope.Scope, actorScope);
    const host = createEffectHost(context, actorScope);
    const runFork = Effect.runForkWith(context);
    const runPromise = Effect.runPromiseWith(context);

    const mailbox = yield* Queue.unbounded<MailboxItem<EventFromLogic<TLogic>>>();
    const timers = new Map<string, Fiber.Fiber<void>>();
    // ...
    const durable = createDurable(logic, {
      executeAction: (action, _metadata, runtime) => { /* ... */ },
      scheduleTimer: (source, id, delay) => {
        const key = timerKey(source, id);
        timers.get(key)?.interruptUnsafe();
        const fiber = Fiber.runIn(runFork(
          Effect.andThen(
            Effect.sleep(Duration.millis(delay)),
            Effect.sync(() => { /* offer timer event */ })
          )
        ), actorScope);
        timers.set(key, fiber);
      },
      // ...
```

Interruption semantics, quoted from `packages/xstate-effect/README.md`:

> - Interruption caused by the actor stopping or by the invoking state exiting: no error. The actor is stopped.
> - Interruption from inside the Effect, such as `Effect.interrupt`: status `error` with an `EffectInterruptedError`.

### A.4 The one substantive review exchange

Devin bot flagged `createEffectActor` as returning a nested `Effect<Effect<Actor>>`; davidkpiano's reply
([discussion_r3871959994](https://github.com/statelyai/xstate/pull/5687#discussion_r3871959994)):

> This is not valid against Effect 4 RC. `Effect.contextWith` is explicitly effectful: its callback returns
> `Effect<A, E, R2>`... The package integration suite exercises this exact boundary repeatedly... I reran all
> 13 `@xstate/effect` tests successfully.

There are no functional review comments from other XState maintainers. The only non-bot comment is a user
saying "this looks great, maybe i'll look again into effect".

### A.5 Related commits inside the PR

`e8741404` "feat: support Effect schemas in @xstate/effect (#5691)" is a *stacked* PR merged into the head
branch, authored by Sandro Maglione (who maintains the third-party `@typeonce/effect-machine` and
`@typeonce/effect-xstate` packages). `73d89037` "Align atoms with effect-machine and defer unhandled error
reports" refers to an unnamed `effect-machine`; **which one is UNVERIFIED**.

---

## B. xstate v5 + Effect today: packages, APIs, versions, stability

### B.1 There is no usable official integration

| Package | On npm | Version | Notes |
| --- | --- | --- | --- |
| `@xstate/effect` | **No** (`{"error":"Not found"}`) | — | PR-only, `0.1.0-alpha.1` in the branch |
| `xstate` | Yes | `latest 5.32.6`, `alpha 6.0.0-alpha.53` | v6 alpha started 2026-06-20 |
| `@xstate/vue` | Yes | `latest 5.0.1`, `alpha 6.0.0-alpha.1` | alpha 6 peer-depends on `xstate ^6.0.0-alpha.1` |
| `effect` | Yes | `latest 3.22.2`, `rc 4.0.0-rc.115` | 4.0.0 is **not** stable |
| `@xstate/store` | Yes | `latest 4.2.3` | README claims "<1kb minified/gzipped" |
| `@xstate/store-vue` | Yes | `latest 2.0.0` | `vue-demi`, peer `vue ^2.7.0 \|\| ^3.0.0` |

There is **no** official XState docs page presenting effect-ts as a recipe. The strongest official signal for
the direction is PR 5687 itself plus Khourshid's Effect Miami #2 talk "Effective State Machines with XState"
(2026-07-14, reported at https://effect.website/blog/this-week-in-effect/126).

### B.2 XState v6 will break the API the PR depends on anyway

The v5 -> v6 migration guide (https://stately.ai/docs/xstate/v6/xstate-v5-to-v6, source
`docs/xstate-v5-to-v6.md` on `next`) removes the action creators (`assign`, `raise`, `sendTo`, `emit`,
`enqueueActions`, `spawnChild`, ...) in favour of inline `(args, enq) => ...` handlers, replaces
`types: {} as {...}` with Standard Schema `schemas`, and **renames `fromPromise` to `createAsyncLogic`**.
`transition()` now returns `[snapshot, effects]`. v5 persisted snapshots are not binary-compatible.

So the PR's `xstate/durable` dependency is a `next`-only entrypoint that does not exist in any released
version. Building on it today means building on an alpha of a major that is still renaming its own
primitives.

### B.3 What the third-party ecosystem looks like (all immature)

- **`effect-machine`** 0.27.0 (`_cevr`) — "Type-safe state machines for Effect"; 0.27.0 requires
  `effect >=4.0.0-rc.112 <5`. Has `effect-machine/atom` for React/Solid.
- **`@typeonce/effect-machine`** 0.36.0 — "Schema-first state machines and statecharts for Effect",
  explicitly "inspired by XState", aiming "to become a core effect module".
- **`@typeonce/effect-xstate`** — "XState actor integrations for Effect Atom", peer `xstate ^5.19.2` +
  `effect 4.0.0-beta.64`. Its own README warns: "Stately is approaching v6, which may bring completely new
  integration requirements."

Three competing packages in the same niche, all pre-1.0, all tracking Effect 4 RC, two of them warning that
the ground is moving. That is not a foundation.

### B.4 XState v5 (stable) already gives you cancellation, which was the main claimed benefit

`packages/core/src/actors/promise.ts` on `main`:

```ts
export function fromPromise<TOutput, TInput = NonReducibleUnknown, ...>(
  promiseCreator: ({ input, system, self, signal, emit }: {
    input: TInput;
    system: AnyActorSystem;
    self: PromiseActorRef<TOutput>;
    signal: AbortSignal;
    emit: (emitted: TEmitted) => void;
  }) => PromiseLike<TOutput>
): PromiseActorLogic<TOutput, TInput, TEmitted>
```

and on stop:

```ts
case XSTATE_STOP: {
  controllerMap.get(scope.self)?.abort();
  controllerMap.delete(scope.self);
  return { ...state, status: 'stopped', input: undefined };
}
```

Docs (https://stately.ai/docs/promise-actors): "You can also **abort** a promise actor by passing the
`signal` to it." And https://stately.ai/docs/actors: "An **invoked actor** is started when its parent machine
enters the state it is invoked in, and stopped when that state is exited."

**This matters for the recommendation.** Cancellation-on-state-exit, which is the single most useful thing
a state machine would buy us, is available in stable xstate v5 without Effect. Effect's structured
concurrency is not required to get it.

---

## C. Effect runtime: relevant primitives, version, size, SSR

### C.1 Version and release status

`https://registry.npmjs.org/effect` dist-tags as of 2026-09-12:

```json
{"snapshot":"0.0.0-snapshot-...","beta":"4.0.0-beta.107","latest":"3.22.2","rc":"4.0.0-rc.115"}
```

**3.22.2 is the current stable.** 4.0.0 is at release candidate 115 and has been for months
(`4.0.0-rc.112` published 2026-08-25). PR 5687 targets the 4.x line. Adopting Effect means adopting either a
3.x API that PR 5687 does not use, or an RC.

### C.2 Size: measured, not estimated

This section was the hardest to get right and the first answer I reached was wrong. **The import style
changes the result by up to 8x**, so both are reported.

Methodology: `esbuild@0.28.2`, `--bundle --format=esm --minify`, then `gzip -9`; targets `es2020` (v3) and
`es2022` (v4). Scratch dirs `/tmp/hv-research/size-test` (v3) and `/tmp/hv-research/size-test4` (v4).
Entry files are named so the measurements can be reproduced.

**Barrel imports** (`import { Effect } from "effect"` — the form used by the Effect homepage, the Effect
docs, and PR 5687's own README):

| Entry | v3.22.2 | v4.0.0-rc.115 |
| --- | --- | --- |
| `Effect` only (`Effect.runPromise(Effect.succeed(1))`) | **66,002 B** | **29,447 B** |
| `Effect, Layer, Scope, Ref, Queue, Stream, Schema` + `Effect.gen` + `Effect.scoped` | **164,420 B** | **114,239 B** |
| `Schema` only | **98,224 B** | **72,623 B** |
| `import * as E from "effect"` (whole barrel) | **307,893 B** | **220,000 B** |

**Subpath imports** (`import * as Effect from "effect/Effect"`, `effect/Ref`, ...):

| Entry | v3.22.2 | v4.0.0-rc.115 |
| --- | --- | --- |
| `Effect` only | **43,513 B** | **8,660 B** |
| `Effect, Layer, Scope, Ref, Queue, Stream, Schema` | **68,336 B** | **27,991 B** |
| `Effect, Layer, Ref, Queue, Stream, Schedule, Fiber, Deferred, SubscriptionRef, Duration` (the realistic query-runtime set) | **63,907 B** | **19,142 B** |
| `Schema` only | **56,858 B** | **23,532 B** |
| `import * as E from "effect"` (whole barrel) | 307,893 B | 220,000 B |

Comparison, same toolchain: `xstate@5.32.6` (`setup` + machine + `fromPromise` actor + `createActor`) is
**13,083 B gzip**; `@xstate/store@4.2.3` (`createStore` + one event) is **2,818 B gzip**.

Independent cross-check: bundlephobia reports `effect@3.22.2` full-barrel at 954,912 B min / **292,676 B gzip**
and `xstate@5.32.6` at 46,664 B min / **14,517 B gzip**
(https://bundlephobia.com/api/size?package=effect@3.22.2).

**What this means, stated without spin.**

- My first reading — "Effect costs 176 kB gzip, therefore it is disqualified" — was **wrong**. That number is
  the v3 *barrel* import. On **Effect 4 RC with subpath imports**, a realistic set of the primitives this
  report discusses is **19,142 B gzip**, and Effect core alone is **8,660 B gzip**. That is a genuine
  tree-shaking improvement in the 4.x rewrite.
- The documented "~6.3 KB minimal" (`MIGRATION.md`) is **not an overstatement**, which I initially suspected.
  Effect's own Rollup+gzip CI corpus reports `basic.ts` at **6.63 KB gzip**, `queue` at 11.03 kB and `stm` at
  11.90 kB (https://github.com/Effect-TS/effect-smol/pull/2364). My 8.66 kB is esbuild 0.28.2 with
  `Effect.succeed` + `runPromise`; theirs is Rollup. Read the two together as "6.6-8.7 kB gzip for Effect
  core, bundler-dependent", and the project's figure is corroborated rather than inflated.
- **Subpath imports are documented policy, not a hack.** Effect's own docs warn: "Named imports may generate
  tree shaking issues when a bundler doesn't support deep scope analysis", listing Rolldown, Rollup and
  Webpack 5+ as the bundlers that are fine
  (https://effect.website/docs/v4/getting-started/importing-effect). So the subpath form is the recommended
  one and is defensible; my earlier framing of it as the non-idiomatic choice was too harsh. The real point
  stands but is weaker: **the barrel form is what the docs' examples, the homepage, and PR 5687's README
  actually write** (`import { Context, Effect, Schema } from 'effect'`), and on v4 that costs 3.4x more
  (29.4 kB vs 8.7 kB for core; 114 kB vs 28 kB for the layered set). That is a lint rule away from being
  fixed, not an architectural problem.
- **Effect 3 (today's stable) never gets small**: even with subpath imports it is 43.5 kB gzip for core and
  63.9 kB for the realistic set, and 176 kB with the barrel. The 4.x tree-shaking work is why the numbers
  move at all, and 4.x is not released. Effect's own v3 docs conceded "about 25k of gzipped code" as the
  minimum (https://effect.website/docs/v3/additional-resources/myths), and the v4 beta notes describe the
  Effect+Stream+Schema combination dropping "roughly 70 kB in v3 to about 20 kB in v4"
  (https://effect.website/blog/releases/effect/40-beta).
- `fast-check`, a v3 **runtime** dependency, did not leak into any bundle I measured (0 grep hits for
  `fast-check`/`Arbitrary` in the minimal, layered and realistic v3 bundles); it appears only in the full
  barrel. Effect 4 has no runtime dependencies at all (`"dependencies": null` on `4.0.0-rc.115`). **The
  commonly quoted ~300 kB figure is the barrel and overstates a tree-shaken import.**

**Net:** the correct statement is that Effect's cost is *avoidable but non-obvious* — ~8.7-28 kB gzip on an
unreleased RC with disciplined subpath imports, or 29-114 kB gzip on the same RC written the way the
ecosystem writes it, or 44-176 kB on the current stable. Size alone therefore does **not** decide the
recommendation. See E.4 for what does.

### C.3 Primitives relevant to us

| Primitive | What it is | Why it matters here |
| --- | --- | --- |
| `Effect<A, E, R>` | Lazy, interruptible, retryable description of a computation with typed error `E` and required services `R` | The `R` channel is the source of most of Effect's type complexity |
| `Fiber` / `Effect.fork` | Green thread; interrupting a fiber runs all finalizers of the interrupted region | Structured cancellation |
| `Scope` / `Effect.acquireRelease` / `Effect.scoped` | Lexical resource lifetime; finalizers run LIFO on scope close | Guarantees cleanup on unmount, if offboarding is disciplined |
| `Ref` | Mutable reference inside a fiber, atomic | Not reactive; no change notification |
| `SubscriptionRef` | `Ref` + a `Stream` of changes | The closest Effect analogue to what our cache needs; still requires a `Stream` runtime to consume |
| `Stream` | Pull-based, resource-safe, back-pressured sequences | Fragment subscription transport, if we wanted one |
| `Queue` | Bounded/unbounded concurrent queue | Mailbox for a `createEffectActor` loop |
| `Deferred` | One-shot async variable | Awaiting one response |
| `Layer` | Composable, memoized dependency graph | App wiring; memoization is per-`Runtime`, so SSR needs care (see C.4) |
| `Schema` | Runtime validation + encode/decode | 56.9 kB gzip on stable v3 (subpath), 23.5 kB on v4 RC (subpath), 98 kB via the v3 barrel; redundant with our generated types |
| `Schedule` / `Effect.retry` / `Effect.timeout` | Declarative retry/backoff/timeout | Genuinely nice. Backoff with jitter is one expression (`Schedule.jittered(Schedule.exponential("10 millis"))`); ~6-12 lines of policy code by hand |

Interruption maps onto `fetch` cleanly. `Effect.tryPromise`'s `try` thunk receives an `AbortSignal`
(`node_modules/effect/dist/dts/Effect.d.ts`: `readonly try: (signal: AbortSignal) => PromiseLike<A>`), and
the docs comment reads: "An optional `AbortSignal` can be provided to allow for interruption of the wrapped
`Promise` API." **But XState's `fromPromise` already hands you an `AbortSignal` (B.4), so this is not a
differentiator for the query path.**

### C.4 Learning curve

Effect's cost is not primarily the bundle. It is that `Effect.gen` programs are generator functions whose
types are inferred through a `Yieldable` protocol, and the `R` channel propagates: every function that runs
an Effect must either declare its service requirements or be handed a runtime. The failure mode is a wall of
`Effect<A, E, R>` types in public signatures, which collides with **REQ-1.5** ("No `any` in public API
types") in spirit even though it is not literally `any`.

Evidence, quoted rather than asserted:

- The maintainers track the DX problem as [issue #3257](https://github.com/Effect-TS/effect/issues/3257),
  acknowledging "very confusing error messages due to TypeScript inferring `unknown`" and that it is "not
  uncommon for TypeScript to report multiple errors and highlight hundreds of lines of code just because of
  one missing import/definition."
- Effect's own "Effect vs Promise" page concedes the ergonomic gap while arguing the point: "Promises lack
  built-in interruption handling", but "although the code appears similar, the two programs are not
  identical" (https://effect.website/docs/v3/additional-resources/effect-vs-promise).
- Practitioner criticism is substantial and not confined to drive-by comments. The most substantive
  write-up, from a team that evaluated and declined it: "the Node.js ecosystem is built on promises that
  `reject` and functions that `throw`… We would be working against our own language and tech stack"
  (https://runharbor.com/blog/2025-11-24-why-we-dont-use-effect-ts). A direct rebuttal argues the opposite
  (https://dev.to/datner/the-effect-tax-3gn0). Lock-in is the recurring theme: "require all-or-nothing buy in
  from your entire development team"; "Passing Effects around will similarly infect the entire codebase"
  (https://news.ycombinator.com/item?id=41800014).
- Documentation gaps are real: "a lot of Effect's APIs have zero JSDoc annotations"
  (https://github.com/Effect-TS/effect/issues/3695).

`effect/unstable/reactivity` (the Atom module the PR's `@xstate/effect/atom` builds on) is explicitly
namespaced **unstable** by Effect itself, and the PR README repeats the warning: "`effect/unstable/reactivity`
is an unstable Effect module. This entry point follows it and may change independently of the rest of the
package." Note also that `effect/unstable/reactivity` **does not exist in 3.x at all**, so the Atom path (and
therefore `@effect/atom-vue`) forces the v4 RC.

For fairness: on the strength of its primitives alone the learning curve is defensible. Retry with backoff
and jitter is one expression (`Schedule.jittered(Schedule.exponential("10 millis"))`), timeouts are
`Effect.timeout`, and stream debounce/throttle are `Stream.debounce("100 millis")` and
`Stream.throttle({...})`. The cost is adopting the whole programming model to use them.

### C.5 SSR safety

- Effect's runtime is not a global singleton. `Effect.runPromise` builds a fiber per call; `Effect.runSync`
  is per-call. **No module-level mutable state is required to use Effect**, which is a genuine point in its
  favour.
- The risks are in the wiring we would build on top, and they collide with REQ-3.4 ("no cross-request state
  leakage"):
  - **Effect 4 shares the Layer memo map across `Effect.provide` calls** (called out in the v4 migration
    notes). The official server guidance goes further and says to create one deliberately: "Create a global
    memo map that can be shared across the app. This is necessary for memoization to work correctly across
    ManagedRuntime instances", with a global `ManagedRuntime` disposed on `SIGINT`/`SIGTERM`
    (https://github.com/Effect-TS/effect/blob/main/ai-docs/src/04_integration/10_managed-runtime.ts, verified
    by fetching the file). That pattern is a cross-request singleton by design, and it is correct for the
    stateless service it demonstrates (`TodoRepo` over an in-process `Map`). A GraphQL cache is *state*, by
    definition, so the same pattern is exactly the cross-request leakage REQ-3.4 forbids. Correct per-request
    isolation therefore requires one runtime or one `Scope` per request, which is more machinery than a
    per-request cache object we construct ourselves.
  - A real-world Next.js integration publishes this warning:
    "This library requires `effect >= 3.20.0`. Older Effect releases can lose Node.js `AsyncLocalStorage`
    request context under concurrent load" (https://github.com/mcrovero/effect-nextjs). That is a
    concurrency-context hazard in exactly our deployment shape.
  - `@effect/atom-vue` / `AtomRegistry` is a process-wide registry in practice. Actor lifetime in PR 5687's
    atoms is driven by the registry ("starts when one of its atoms is first read and stops when nothing
    reads or mounts them anymore"), not by Vue's `effectScope`, which is what REQ-3.3 asks for.
  - **Hydration is explicitly unbuilt.** `@xstate/effect`'s README: "Restoring a snapshot into a new
    interpreter is not supported yet; the durable execution loop this package is built on is the intended
    path for that, and it is the next piece of work." SSR hydration needs snapshot restore.
- Also relevant: v4 removes `Runtime<R>` and moves `FiberRef` to `Context.Reference`, so SSR plumbing advice
  written for v3 does not transfer.
- Claims I could not verify from a primary source: any Effect-specific Vue SSR guide, and an explicit Effect
  statement on per-request runtimes in a component SSR framework. **UNVERIFIED.**

### C.6 Vue integration: it exists, but only on the v4 RC line

I initially got this wrong, so the correction is explicit: **`@effect/vue` does not exist (npm 404), but
`@effect/atom-vue` does.** I checked `@effect/vue`, `effect-atom-vue` and `@effect-atom/vue` and concluded
there was no Vue story, which was a bad test — the real name is scoped under `atom`.

| Package | npm | Notes |
| --- | --- | --- |
| `@effect/vue` | **404, does not exist** | |
| `@effect/atom-vue` | exists: `beta 4.0.0-beta.0`, `latest 4.0.0-beta.107`, `rc 4.0.0-rc.115` | peer `vue >=3.5.39 <4.0.0`, peer `effect ^4.0.0-beta.107`, no runtime deps |
| `@effect/atom-react` | exists: `latest 4.0.0-beta.107` | |
| `effect-atom-vue`, `@effect-atom/vue` | **404, do not exist** | |

`@effect/atom-vue` re-exports `effect/unstable/reactivity` (`Atom`, `AtomRef`, `AtomRegistry`, `AsyncResult`,
`AtomHttpApi`, `AtomRpc`) and exposes `useAtom`, `useAtomValue`, `useAtomSet`, `useAtomRef`, `registryKey`,
`defaultRegistry` (source: `https://cdn.jsdelivr.net/npm/@effect/atom-vue@4.0.0-beta.107/src/index.ts`).

Three caveats matter for us:

1. **It is pinned to Effect v4 RCs.** Its peer range is `effect ^4.0.0-beta.107`, so it cannot be used with
   the current stable 3.22.2. Choosing the Vue binding forces the RC.
2. **It is a binding over `effect/unstable/reactivity`**, a module Effect itself namespaces *unstable*.
   PR 5687's README repeats the warning: "`effect/unstable/reactivity` is an unstable Effect module. This
   entry point follows it and may change independently of the rest of the package."
3. **It is Beta.** `latest` is `4.0.0-beta.107`, not a stable release, and the Vue peer is `>=3.5.39`.

So a Vue Effect path exists and is more real than "there is none". It is also Beta, RC-pinned, and built on
an explicitly unstable module. The PR's own reactive-UI documentation covers only React
(`useAtomSuspense`, `useAtomSet` from `@effect/atom-react`) and states "The `@xstate/react` hooks do not
apply, since they create the actor themselves"; there is no `@xstate/effect/vue` entrypoint.

---

## D. Worked sketch

Three sketches: the xstate machine as specified, the Effect actor, and the Vue binding. Section D.4 gives the
hand-rolled equivalent for comparison.

### D.1 The machine, as specified

Written against **stable xstate v5** (`setup`, `fromPromise`, `assign`). In v6 `fromPromise` becomes
`createAsyncLogic` and `assign` disappears in favour of returned `{ context: patch }`; the shape below would
need rewriting.

```ts
import { assign, fromPromise, setup } from 'xstate';

export interface QueryContext<TData, TVars> {
  data: TData | undefined;
  error: unknown;
  vars: TVars | undefined;
  /** Data is present but incomplete (missing required fields for the selection). */
  partial: boolean;
  /** The cache invalidated this query; a refetch is owed. */
  stale: boolean;
  /** Monotonic; lets us discard responses from superseded requests. */
  requestId: number;
}

export type QueryEvent<TData, TVars> =
  | { type: 'FETCH'; vars?: TVars }
  | { type: 'RESOLVE'; data: TData; requestId: number }
  | { type: 'REJECT'; error: unknown; requestId: number }
  | { type: 'INVALIDATE' }
  | { type: 'REFETCH' };

interface LoadInput<TVars> {
  vars: TVars;
  requestId: number;
}

export function createQueryMachine<TData, TVars>(config: {
  fetch: (vars: TVars, signal: AbortSignal) => Promise<TData>;
  initialVars: TVars;
}) {
  return setup({
    types: {
      context: {} as QueryContext<TData, TVars>,
      events: {} as QueryEvent<TData, TVars>,
      input: {} as { vars?: TVars },
    },
    actors: {
      // xstate v5 passes an AbortSignal; it is aborted when this state is exited.
      load: fromPromise<TData, LoadInput<TVars>>(({ input, signal }) =>
        config.fetch(input.vars, signal)
      ),
    },
    actions: {
      nextRequest: assign({
        requestId: ({ context }) => context.requestId + 1,
      }),
      markStale: assign({ stale: () => true }),
      // `onDone` carries `{ output }`, so this action is for invoke completion only.
      accept: assign({
        data: ({ event }) => (event as { output: TData }).output,
        error: () => undefined,
        partial: () => false,
        stale: () => false,
      }),
      // RESOLVE / REJECT carry a payload instead of an actor output, so they get
      // their own actions rather than reusing `accept` / `fail`.
      acceptPayload: assign({
        data: ({ event }) => (event as { data: TData }).data,
        error: () => undefined,
        partial: () => false,
        stale: () => false,
      }),
      fail: assign({
        error: ({ event }) => (event as { error: unknown }).error,
      }),
    },
  }).createMachine({
    id: 'query',
    initial: 'idle',
    context: ({ input }) => ({
      data: undefined,
      error: undefined,
      vars: input.vars ?? config.initialVars,
      partial: false,
      stale: false,
      requestId: 0,
    }),
    states: {
      idle: {
        on: { FETCH: { target: 'fetching', actions: 'nextRequest' } },
      },
      fetching: {
        invoke: {
          src: 'load',
          input: ({ context }) => ({
            vars: context.vars as TVars,
            requestId: context.requestId,
          }),
          onDone: { target: 'success', actions: 'accept' },
          onError: { target: 'error', actions: 'fail' },
        },
        on: {
          // Staleness is orthogonal to fetching, so it is a context flag, not a state.
          INVALIDATE: { actions: 'markStale' },
          REFETCH: { target: 'fetching', reenter: true, actions: 'nextRequest' },
          RESOLVE: { target: 'success', actions: 'acceptPayload' },
          REJECT: { target: 'error', actions: 'fail' },
        },
      },
      success: {
        on: {
          INVALIDATE: { actions: 'markStale' },
          FETCH: { target: 'fetching', actions: 'nextRequest' },
          REFETCH: { target: 'fetching', actions: 'nextRequest' },
        },
      },
      error: {
        on: {
          INVALIDATE: { actions: 'markStale' },
          FETCH: { target: 'fetching', actions: 'nextRequest' },
          REFETCH: { target: 'fetching', actions: 'nextRequest' },
        },
      },
    },
  });
}
```

**The first honest finding is in this code.** `stale` is a context flag, not a state, because a query that is
being refetched after invalidation is *simultaneously* `fetching` and `stale`, and a query can be `stale`
while in `error`. The requested `idle | fetching | success | error` + `INVALIDATE` design implies five states
with `stale`, and `partial` (REQ-2.5) makes six. As a flat enum that is 4-6 states; as a correct statechart
with independent dimensions it needs parallel regions, and `snapshot.matches('fetching')` stops being the
question anyone actually asks.

**The reference implementation agrees.** Houdini's own `QueryResult`
(`packages/houdini/src/runtime/types.ts:352`) is not a state machine at all:

```ts
export type QueryResult<_Data = GraphQLObject, _Input = GraphQLVariables | undefined> = {
	data: _Data | null
	errors: GraphQLError[] | null
	fetching: boolean
	partial: boolean
	stale: boolean
	source: DataSources | null
	variables: _Input | null
	extensions?: Record<string, any>
}
```

and `packages/houdini/package.json` lists **neither `xstate` nor `effect`** among its dependencies.

### D.2 The Effect actor (PR 5687 API, XState v6 alpha + Effect 4 RC)

```ts
import { Effect, Schedule, Schema, Duration } from 'effect';
import { fromEffect } from '@xstate/effect';
import { setup } from 'xstate';

const LoadQuery = fromEffect({
  id: 'loadQuery',
  schemas: {
    input: Schema.Struct({
      query: Schema.String,
      variables: Schema.Record({ key: Schema.String, value: Schema.Unknown }),
      timeoutMs: Schema.Number,
    }),
    output: Schema.Unknown, // generated artifact types already describe the payload
  },
  effect: ({ input }) =>
    Effect.tryPromise({
      // `signal` is aborted if this fiber is interrupted, e.g. when the invoking
      // state exits or the actor's Scope closes.
      try: (signal) =>
        client.request({ query: input.query, variables: input.variables, signal }),
      catch: (cause) => new GraphQLRequestError({ cause }),
    }).pipe(
      Effect.timeout(Duration.millis(input.timeoutMs)),
      Effect.retry({
        schedule: Schedule.exponential(Duration.millis(100)),
        times: 3,
      })
    ),
});

const queryMachine = setup({ actors: { LoadQuery } }).createMachine({
  initial: 'idle',
  states: {
    idle: {
      on: { FETCH: 'fetching' },
    },
    fetching: {
      invoke: {
        src: 'LoadQuery',
        input: ({ context }) => ({
          query: context.query,
          variables: context.variables,
          timeoutMs: 10_000,
        }),
        onDone: { target: 'success' },
        onError: { target: 'error' }, // typed via ErrorFrom<typeof LoadQuery>
      },
      on: {
        INVALIDATE: { actions: 'markStale' },
        REFETCH: { target: 'fetching', reenter: true },
      },
    },
    success: {},
    error: {},
  },
});

const program = Effect.gen(function* () {
  const actor = yield* createEffectActor(queryMachine, {
    input: { query: doc, variables: {} },
  });
  const snapshot = yield* waitFor(actor, (s) => s.matches('success'));
  return snapshot;
});

await Effect.runPromise(
  Effect.provideService(Effect.scoped(program), Api, apiImpl)
);
```

The interruption story is genuinely good here. Leaving `fetching` interrupts the fiber, `Effect.tryPromise`'s
signal aborts the `fetch`, and the actor's `Scope` guarantees finalizers run. What it costs: an `R` channel
that must thread `Api` through the type of the machine, `fromEffect` logic that **must** be started with
`createEffectActor` (starting it with `createActor` puts the actor in `error` status), Effect actions that
must be declared in `setupEffect` because "an inline action that returns an Effect does not run it", and
`effect@rc` + `xstate@alpha` + a package that is not published.

### D.3 Driving it from Vue

`@xstate/vue`'s `useSelector` accepts any object with `getSnapshot` + `subscribe`
(`packages/xstate-vue/src/useSelector.ts`), and the PR README confirms `EffectActor` satisfies that contract.
So the binding is short:

```ts
import { onScopeDispose, shallowRef, type ShallowRef } from 'vue';
import { useSelector } from '@xstate/vue';
import { createActor, type AnyActorLogic, type SnapshotFrom } from 'xstate';

export function useQueryActor<TLogic extends AnyActorLogic>(
  logic: TLogic,
  options?: Parameters<typeof createActor<TLogic>>[1]
): { snapshot: ShallowRef<SnapshotFrom<TLogic>>; actor: ReturnType<typeof createActor<TLogic>> } {
  // createActor here is for v5. For @xstate/effect you cannot use createActor:
  // it must be the actor returned from `yield* createEffectActor(...)` inside a
  // running Effect, so this composable would have to be async or take an
  // already-running actor as an argument.
  const actor = createActor(logic, options);
  const snapshot = shallowRef(actor.getSnapshot());
  const sub = actor.subscribe((next) => {
    snapshot.value = next;
  });
  actor.start();
  onScopeDispose(() => {
    sub.unsubscribe();
    actor.stop();
  });
  return { snapshot, actor };
}

export function useQueryStatus<TLogic extends AnyActorLogic>(actor: TLogic) {
  return useSelector(actor, (s) => s.value); // or any selected slice
}
```

Note the comment: because `createEffectActor` returns an `Effect<Actor, never, R | Scope>`, ownership of the
actor's lifetime belongs to an Effect `Scope`, and a Vue composable cannot synchronously produce one without
either blocking or taking an injected runtime. The PR's own answer is Effect's **Atom** module, which is
**unstable** and whose only first-party bindings are React (`@effect/atom-react`). The Vue binding is
`@effect/atom-vue` (C.6) — it exists, but it is Beta and peers `effect ^4.0.0-beta.107`, and the actor's
lifetime there is driven by `AtomRegistry` rather than Vue's `effectScope` (REQ-3.3).

### D.4 The hand-rolled equivalent, for scale

This is what the same behaviour costs without any dependency. It is the whole lifecycle for one query:

```ts
import { shallowRef, triggerRef, type ShallowRef } from 'vue';

export interface QueryResult<TData> {
  data: TData | null;
  errors: unknown[] | null;
  fetching: boolean;
  partial: boolean;
  stale: boolean;
  variables: Record<string, unknown> | null;
}

export class QueryStore<TData> {
  readonly result: ShallowRef<QueryResult<TData>> = shallowRef({
    data: null, errors: null, fetching: false, partial: false, stale: false, variables: null,
  });

  #abort: AbortController | null = null;
  #requestId = 0;
  #subscribers = new Set<(r: QueryResult<TData>) => void>();

  constructor(private readonly fetchImpl: (vars: any, signal: AbortSignal) => Promise<TData>) {}

  subscribe(fn: (r: QueryResult<TData>) => void): () => void {
    this.#subscribers.add(fn);
    return () => this.#subscribers.delete(fn);
  }

  #commit(patch: Partial<QueryResult<TData>>): void {
    this.result.value = { ...this.result.value, ...patch };
    triggerRef(this.result);
    for (const fn of this.#subscribers) fn(this.result.value);
  }

  async fetch(variables: Record<string, unknown>): Promise<void> {
    this.#abort?.abort();
    const controller = new AbortController();
    this.#abort = controller;
    const requestId = ++this.#requestId;

    this.#commit({ fetching: true, variables, errors: null });
    try {
      const data = await this.fetchImpl(variables, controller.signal);
      if (requestId !== this.#requestId) return; // superseded; drop
      this.#commit({ data, fetching: false, partial: false, stale: false });
    } catch (errors) {
      if (requestId !== this.#requestId || controller.signal.aborted) return;
      this.#commit({ errors: [errors], fetching: false });
    }
  }

  invalidate(): void {
    if (!this.result.value.stale) this.#commit({ stale: true });
  }

  dispose(): void {
    this.#abort?.abort();
    this.#subscribers.clear();
  }
}
```

Roughly 55 lines. It covers fetching, partial, stale, error, request supersession, abort on teardown,
subscription, and Vue reactivity with no adapter layer. Pagination, optimistic updates, retries and
deduplication are additive methods on this class or on the cache it reads through; none of them need a
statechart or a fiber runtime to be correct.

---

## E. Honest critique and comparison

### E.1 What we would actually gain

Arguments for, at full strength:

1. **Cancellation and cleanup that cannot be forgotten.** `Scope` + `Effect.acquireRelease` make "abort the
   request and unsubscribe on teardown" a structural property rather than a discipline. Our REQ-3.3 asks for
   exactly this ("no leaked listeners in tests"). It is a real benefit, and by hand it is a `try/finally`
   plus a `Set` of disposers.
2. **Explicit lifecycle and model-based testing.** `xstate/graph`'s `getShortestPaths` / `createTestModel`
   generate test paths from the machine, and `TestClock` advances `after` transitions without real time.
   For pagination and mutation flows with many interleavings this is real leverage. It applies to
   *machines*, though, and our cache is not a machine.
3. **Typed error and requirement channels.** `ErrorFrom<TLogic>` and `RequirementsFrom<TLogic>` (both added
   by this PR) make "which errors can this query produce" and "which services does this machine need" type
   errors instead of runtime surprises. Genuinely nice. It is also achievable with a discriminated union
   `QueryError` type and a generic parameter.

### E.2 What it costs, tied to our requirements

| Requirement | xstate v5 | Effect | Both (`@xstate/effect`) |
| --- | --- | --- | --- |
| REQ-2.4 fragment-granular subscriptions, no over-invalidation | Neutral. The cache does this; an actor per query does not help and adds a hop | Neutral to negative. `SubscriptionRef` is per-ref; fragment granularity still ours | Negative: two indirection layers over the cache |
| REQ-2.5 lifecycle, dedupe, abort on teardown, auto-refetch | Positive on abort-on-exit (`fromPromise` signal); neutral elsewhere | Positive on structured cancellation | Positive on cancellation, at high cost |
| REQ-2.6 optimistic mutations with rollback | Positive: statechart clarity for multi-step rollback | Positive: `Scope` finalizers roll back cleanly | Over-engineered; the cache owns rollback |
| REQ-2.7 cursor pagination | Positive: `loadNextPage` while `fetching` is exactly a statechart | Neutral | Positive but expensive |
| REQ-3.2 granular Vue reactivity | Neutral. `useSelector` is per-selector, but a query actor is not a fragment | Neutral: `@effect/atom-vue` exists, but atoms are not fragments either | Negative: two indirection layers over the cache; the PR documents only React |
| REQ-3.3 `effectScope`-aware teardown | Neutral. `onScopeDispose` + `actor.stop()` | Positive in principle; `Scope` is the right abstraction | Negative: actor lifetime is owned by an Effect `Scope` or an `AtomRegistry`, not `effectScope` |
| REQ-3.4 SSR, no cross-request leakage, hydrate | Neutral | Hazardous: v4 shares the Layer memo map and official guidance is one global `ManagedRuntime`; per-request isolation is extra work | **Negative: PR README states snapshot restore is "not supported yet"**, which is what hydration needs |
| REQ-4.1 router loaders | Neutral | Neutral | Negative: loaders are synchronous-ish; an Effect `Scope` per navigation is more machinery |
| REQ-1.5 strict TS, no `any` in public API | Positive: v5 generics are readable | Negative: `Effect<A, E, R>` and generator inference leak into signatures | Negative: `Effect<Actor, never, R \| Scope>` in a composable's return type |
| REQ-1.1..1.4 toolchain gates | Positive: `moon run :build` unchanged | Negative: `effect@rc`, and `@effect/atom-vue` peers `effect ^4.0.0-beta.107` | **Blocking: the package does not exist on npm** |
| Library size | +13.1 kB gzip | +8.7 kB (v4 RC, subpath, core) to +28 kB (v4 RC, subpath, realistic set); +29-114 kB with barrel imports; +44-176 kB on stable v3 (C.2) | xstate 13.1 kB + Effect, so +28-41 kB gzip realistic |

### E.3 Comparison against a hand-rolled reactive store

| Criterion | Hand-rolled store (D.4) | xstate v5 only | Effect only | Both |
| --- | --- | --- | --- | --- |
| Added runtime size (gzip) | **0** | 13.1 kB | 8.7-28 kB (v4 RC, subpath) / 44-176 kB (stable v3, or barrel) | ~28-41 kB realistic, all on RCs |
| Lines to own | ~55 per query store + cache | ~55 + ~90 machine + binding | ~55 + runtime wiring + layers | ~55 + machine + actor + runtime + Vue-Atom bridge |
| Vue reactivity | Native refs/computed | `useSelector` (works) | `@effect/atom-vue` exists, Beta, v4-RC-pinned | Atom module, unstable, no `@xstate/effect/vue` |
| Cancellation on teardown | `AbortController` + `dispose()` | `fromPromise` signal (built in) | `Scope` finalizers | `Scope` finalizers |
| Deduplication | Ours (a `Map` keyed by document+variables) | Ours | Ours | Ours |
| Fragment-granular cache subs | Ours | Ours | Ours | Ours |
| SSR / hydration | Straightforward: plain objects | Straightforward: `createActor` per request | Needs per-request runtime discipline | **Snapshot restore not implemented** |
| Debuggability | Stack traces point at our code | Stately inspector | Effect spans/tracing | Spans, but through two abstraction layers |
| Hiring/onboarding cost | None | Moderate (statecharts, actor model) | High (`Effect.gen`, `R` channel, Layers) | Very high |
| Stability | Ours to control | Stable 5.32.6 | RC for the version the PR targets | **Unpublished, alpha, unmerged** |
| Path-based test generation | No | Yes (`xstate/graph`) | No | Yes |

### E.4 The strongest arguments against, in one place

1. **`@xstate/effect` is not a thing you can use.** Not on npm, not on `next`, open PR, no maintainer
   review, targeting `xstate@alpha` and `effect@rc`, with an explicit "intentionally experimental" label and
   a README that says snapshot restore (hydration) is future work. Adopting it means vendoring 6900 lines of
   an unmerged PR and tracking two moving majors. **This alone decides the "USE BOTH" option.**
2. **The lifecycle is not a state machine.** Houdini models it as `fetching`/`partial`/`stale` booleans on a
   result object, and that is correct, because the dimensions are independent. Forcing them into states gives
   either a wrong model or parallel states that make `matches()` useless. Meanwhile xstate v6 will rename the
   very primitives the PR uses. **This is the argument that survives every size revision.**
3. **Effect buys nothing on the parts that are actually hard.** Deduplication, fragment granularity,
   over-invalidation, optimistic rollback and SSR serialization are cache-design problems. No amount of
   structured concurrency or fiber supervision helps, and the cache is where this library will live or die.
4. **SSR cuts against Effect's recommended shape.** REQ-3.4 demands no cross-request leakage. Effect 4
   shares the Layer memo map across `Effect.provide` calls, and the official server guidance is one global
   `ManagedRuntime` disposed on process signals, with the caveat that "all layers passed to the runtime are
   stateless" — which a cache is not. Per-request isolation is achievable but is work we would have to do
   ourselves, on top of everything else (C.5).
5. **Everything usable here is pre-release.** Effect 4 is an RC (`4.0.0-rc.115`), `@effect/atom-vue` is Beta
   (`4.0.0-beta.107`) peering `effect ^4.0.0-beta.107`, xstate v6 is alpha (`6.0.0-alpha.53`), and the
   integration package is unpublished. A client library that others install should not hand its users four
   pre-release dependencies to reach a lifecycle we can write in 55 lines.

**The size argument, honestly stated, is a cost and not a knockout.** Effect 4 RC with subpath imports is
8.7 kB gzip for core and ~19-28 kB for the primitives we would actually use — comparable to xstate's 13.1 kB,
and the subpath discipline is enforceable by lint. But the same code written the way Effect's own docs and
PR 5687's README write it (barrel imports) costs 29-114 kB, and the current stable (v3) costs 44-176 kB
either way. Anyone arguing size should quote the subpath numbers and the version, and anyone arguing against
size should concede them. Size is a contributing cost, not the reason.

### E.5 What a reviewer would criticise about each option

- **USE BOTH**: "You added an unpublished package on two unreleased majors and two abstraction layers to a
  library whose selling point is being small, to solve a problem you have not demonstrated you have. The PR
  you are copying documents that the one feature you need for SSR (snapshot restore) is not implemented, and
  its only reactive-UI story is React. Meanwhile xstate v6 is renaming `fromPromise` to `createAsyncLogic`,
  so the sketch you wrote is already stale." The strongest counter an advocate could make — "it's only
  ~28 kB with subpath imports and you get structured cancellation" — is real but does not address items 1-4.
- **USE XSTATE ONLY**: "You shipped 13 kB and a second mental model to replace a 55-line class, and you put
  an actor between the cache and the component, which is exactly the indirection REQ-3.2 tells you to avoid.
  The one thing you wanted, abort-on-teardown, is 6 lines with an `AbortController`, and stable xstate's
  `fromPromise` signal gives you nothing you cannot get from `fetch(vars, { signal })` directly."
  Defensible if pagination/mutation orchestration later proves genuinely statechart-shaped, which is why F.3
  keeps an adapter seam rather than closing the door.
- **USE EFFECT ONLY**: "You cannot express the thing you actually need (`partial` + `stale` + `fetching` at
  once) any better than a plain object, your public API types now contain `R` channels, your SSR story
  conflicts with Effect's own recommended global-runtime pattern, and you are on an RC plus a Beta Vue
  binding. Subpath tree-shaking gets you to ~19 kB, which is genuinely good, and it still does not touch the
  cache."
- **USE NEITHER**: "You reinvented a state machine badly, and you will re-derive interruption, retries and
  cancellation by hand with bugs." The correct rebuttal is D.4: the hand-rolled version is 55 lines, the
  abort support is the platform's `AbortController`, retries are a `for` loop over a backoff array, and the
  risky part (the cache) was never going to be delegated anyway. The counter-risk to take seriously is
  pagination plus optimistic mutation plus refetch interleavings; F.2 item 5 addresses it with path-based
  tests.

---

## F. Recommendation and adoption plan

### F.1 Verdict

**USE NEITHER** as a runtime dependency of the shipped `houdini-vue` client. This is the negative verdict
that **REQ-4.2** explicitly allows, and it should be recorded in `spec/decisions.md` with this document as
evidence.

Reasoning, tied to requirements:

- **REQ-4.2 is conditional on a positive research verdict.** The verdict is not positive: the integration the
  recommendation points at is unpublished, unmerged, and built on `xstate@alpha` + `effect@rc`.
- **REQ-2.4 / REQ-3.2 (fragment-granular cache subscriptions)** are the core of the library and are neither
  provided nor helped by either library. They are cache design.
- **REQ-3.3 / REQ-3.4 (effectScope teardown, SSR without cross-request leakage)**: xstate is neutral, Effect
  is neutral-but-hazardous (shared runtimes/registries), and `@xstate/effect` is negative because snapshot
  restore is unimplemented.
- **REQ-1.5 (no `any` in public API)** argues against exposing Effect's `R` channel in composable signatures.
- **Size is a cost, not the reason.** Best case (Effect 4 RC, subpath imports) is ~19 kB gzip against a
  hand-rolled 0 kB; idiomatic barrel imports on the same RC are ~114 kB, and stable v3 is worse. Real, but
  survivable, and it is not what decides this.

### F.2 What we adopt from the research anyway (the ideas, not the dependencies)

These are cheap and they are the genuinely good parts:

1. **Abort on teardown via `AbortSignal`**, threaded from `dispose()`/`onScopeDispose` into `fetch`. This is
   what `fromPromise` does for xstate and what `Effect.tryPromise` does for Effect; we can do it directly.
2. **Explicit, monotonic request ids** so a superseded response is dropped rather than applied
   (`requestId !== this.#requestId` in D.4). This is the concrete mechanism behind "request deduplication"
   in REQ-2.5.
3. **A declared disposal stack** on the cache and on each query store, so `effectScope` teardown runs
   finalizers LIFO. This is `Scope`'s one idea that transfers for free.
4. **Result flags, not a state enum**: `fetching`, `partial`, `stale`, plus `errors` and `data`, mirroring
   Houdini's `QueryResult`. This is the model our public `QueryResult` type should use.
5. **Path-based testing of the pagination and mutation flows by hand.** `xstate/graph`'s idea (enumerate
   transition paths, run each against a mock transport) is worth reimplementing as a test helper for the
   pagination and optimistic-mutation state space, which is the one place with real interleaving risk.

### F.3 The seam to leave open (REQ-2.9)

Do **not** close the door. Two concrete, cheap hedges:

1. Define the lifecycle behind an interface so a state machine can be added later without touching the cache:

   ```ts
   export interface QueryLifecycle<TData> {
     readonly result: Readonly<ShallowRef<QueryResult<TData>>>;
     fetch(variables: Record<string, unknown>): Promise<void>;
     invalidate(): void;
     dispose(): void;
   }
   ```

   The default implementation is the hand-rolled store. An xstate-backed implementation can be added as a
   **separate optional package** (`@houdini-vue/xstate`, peer `xstate@^5`) if the pagination or mutation
   orchestration later proves statechart-shaped. It must not be a dependency of the core.

2. Keep `fetch` injectable as `(vars, signal) => Promise<TData>` at the transport seam. That is the only
   surface an Effect-based runtime would need, and it costs nothing to preserve.

### F.4 The condition that would flip this verdict

Re-evaluate if and only if **all four** hold:

1. `@xstate/effect` is published on npm at `>=1.0.0` against **released** `xstate@6.x` and `effect@4.x`
   (not alpha/RC), with a documented snapshot-restore path covering SSR hydration.
2. `@effect/atom-vue` (or an equivalent) reaches `1.0` against released `effect@4.x` with a documented
   per-request SSR story that does not rely on a process-global runtime or registry. Note: this bar is
   *already met on size* — 19 kB gzip for the realistic set with subpath imports is acceptable, and the flip
   condition is therefore about release maturity and SSR isolation, not bytes.
3. The Vue integration is wired to Vue's `effectScope` for teardown, not only to an `AtomRegistry`.
4. A concrete bug or shipped defect in our hand-rolled lifecycle is traced to the missing structure, not to a
   cache design error. "It would be nicer with a statechart" is not that. The specific candidate to watch is
   pagination interleaved with optimistic mutation and invalidation-driven refetch; if that produces real
   ordering bugs, revisit **USE XSTATE ONLY** first (13 kB, stable) before reaching for Effect.

Until then: hand-rolled reactive store, `AbortController`, explicit request ids, and a disposal stack.

### F.5 Adoption plan

Not applicable under a negative verdict. The corresponding action is to record the decision:

- Add an entry to `spec/decisions.md`: *Query lifecycle runtime: hand-rolled reactive store; xstate and
  Effect rejected* — with the size table (C.2), the unavailable-package evidence (A.2, B.1), the orthogonality
  argument (D.1), Houdini's own `QueryResult` as prior art, and the F.4 flip condition.
- Add the `QueryLifecycle` interface from F.3 to `spec/spec.md` as the extension seam for REQ-2.9.

---

## Appendix: evidence index

Local artifacts (all under `/tmp/hv-research/`):

- `xstate-5687.diff` — full PR diff, 7458 lines.
- `pr-5687.json` — PR metadata from the GitHub API.
- `xstate/` — `git clone --depth 50 https://github.com/statelyai/xstate` (main branch, `xstate 5.32.6`).
- `size-test/` — Effect v3 bundle measurement scratch dir; entries `a-min.ts`, `b-layer.ts`, `c-barrel.ts`,
  `d-real.ts`, `e-schema.ts`, `f-xstate.ts`, `g-store.ts`, and the subpath variants `s-min.ts`, `s-layer.ts`,
  `s-real.ts`, `s-schema.ts`.
- `size-test4/` — Effect v4 RC bundle measurement scratch dir; entries `a-min.ts`, `b-layer.ts`,
  `c-barrel.ts`, `e-schema.ts`, `m1.ts`-`m4.ts`, and the subpath variants `s-layer.ts`, `s-real.ts`,
  `s-schema.ts`.
- `houdini/` — Houdini source, used for `QueryResult` and dependency comparison.

Primary URLs:

- PR: https://github.com/statelyai/xstate/pull/5687 · diff: https://github.com/statelyai/xstate/pull/5687.diff
- PR review thread: https://github.com/statelyai/xstate/pull/5687#discussion_r3871959994
- v5 -> v6 migration guide: https://stately.ai/docs/xstate/v6/xstate-v5-to-v6
- `fromPromise` docs: https://stately.ai/docs/promise-actors · actors: https://stately.ai/docs/actors
- `@xstate/vue` docs: https://stately.ai/docs/xstate-vue
- Effect size cross-check: https://bundlephobia.com/api/size?package=effect@3.22.2
- Khourshid talk: https://effect.website/blog/this-week-in-effect/126

Other primary URLs:

- Effect v4 RC announcement (2026-08-12): https://effect.website/blog/releases/effect/40-rc — "we have no more
  broad breaking changes planned"; "We are targeting the stable release for Q3/Q4 2026"
- Effect v3 -> v4 migration notes: https://github.com/Effect-TS/effect/blob/main/MIGRATION.md (bundle-size
  claim quoted in C.2) and `migration/v3-to-v4.md`
- Official server/`ManagedRuntime` guidance: https://github.com/Effect-TS/effect/blob/main/ai-docs/src/04_integration/10_managed-runtime.ts
- Real-world SSR concurrency warning: https://github.com/mcrovero/effect-nextjs
- `@effect/atom-vue`: https://registry.npmjs.org/@effect%2Fatom-vue ·
  source: https://cdn.jsdelivr.net/npm/@effect/atom-vue@4.0.0-beta.107/src/index.ts
- Houdini `QueryResult`: `packages/houdini/src/runtime/types.ts:352` (local clone `/tmp/hv-research/houdini`)

Unverified claims are marked **UNVERIFIED** inline. The specific ones: which `effect-machine` PR 5687's
commit message refers to; the contents of the "XState v6 roadmap" discussion
(https://github.com/statelyai/xstate/discussions/5061); any Effect-specific Vue SSR guidance; whether
`@xstate/effect` would publish under `alpha` or `latest` on merge (the README's install line implies
`alpha`, the changeset says `minor`); and why Effect's documented "~6.3 KB minimal" differs from my measured
8.7 KB (a different bundler configuration could account for it — this is a measurement discrepancy I am
flagging rather than resolving).

Two claims in this report were wrong in an earlier draft and are corrected in place: Effect's bundle cost
(I first measured only the v3 barrel form) and the existence of a Vue Effect binding (I checked
`@effect/vue`, `effect-atom-vue` and `@effect-atom/vue` and missed `@effect/atom-vue`). Both corrections are
called out where they occur because both cut toward Effect, and a report that only lists the evidence
favouring its conclusion is not worth the reader's time.

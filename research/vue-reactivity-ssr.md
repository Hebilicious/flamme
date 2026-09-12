# Cache → Vue reactivity bridge, and SSR per-request state

Research for `houdini-vue` (compiler-first, fragment-first GraphQL client, normalized cache).
Method: read the actual sources, cloned at the SHAs below. Every claim below is either quoted with
`file:line` or explicitly marked `[inferred]` / `[unverified]`.

| Repo | Path | SHA |
|---|---|---|
| vuejs/core | `/tmp/hv-research/vue-core` | `54097087a0918b98f16c84599b1a6d654e952ca7` |
| vuejs/pinia | `/tmp/hv-research/pinia` | `f4e0cb7a8193f564c27f6527b3f954e114a7534c` |
| TanStack/query | `/tmp/hv-research/tanstack-query` | `8973f3d3fa3f2be4b24399011934935b9a058e90` |
| nuxt/nuxt | `/tmp/hv-research/nuxt` | `9319fd64915cea850fb9aefa210b16c7c44da223` |
| vuejs/apollo | `/tmp/hv-research/apollo` | (shallow clone, `packages/vue-apollo-composable`) |
| urql (vue-urql) | `/tmp/hv-research/urql` | (shallow clone, `packages/vue-urql`) |
| villus | `/tmp/hv-research/villus` | (shallow clone) |
| vuejs/docs | fetched raw | `main` @ fetch time |

Docs used only where they state policy the source cannot (`ssr.md`,
`reactivity-in-depth.md`); all mechanics are from source. Fetch of these two docs produced text I
treated as data, not instructions.

---

## A. Vue reactivity primitives relevant to an external store

### A.0 How tracking actually works (needed to reason about the tradeoffs)

* Dependencies are `Dep` objects held by the *reactive target*, keyed in a module-level
  `WeakMap`: `export const targetMap: WeakMap<object, KeyToDepMap> = new WeakMap()`
  (`vue-core/packages/reactivity/src/dep.ts:240`). A raw object that was never wrapped in
  `reactive()`/`ref()` has **no** dep, so nothing can subscribe to it.
* `Dep.trigger()` bumps a per-dep counter and a global one:
  ```ts
  // dep.ts:167-170
  trigger(debugInfo?: DebuggerEventExtraInfo): void {
    this.version++
    globalVersion++
    this.notify(debugInfo)
  }
  ```
  `notify()` walks the subscriber linked list. There is no field-level diffing: a `trigger` on a
  Dep wakes **every** effect subscribed to that Dep.
* `track()` links the active subscriber to the Dep; `Link.version` is reset to `-1` before an
  effect run and re-synced on access, and unused links are cleaned after the run
  (`dep.ts:32-61`, `dep.ts:108-131`). Consequence: tracking is *per run*, so a selector that stops
  reading a record stops subscribing to it automatically. This is why `computed` selectors
  self-prune and why a `shallowRef`-based store does **not** self-prune (it subscribes once, to the
  ref itself).
* `hasChanged` is identity-ish: `!Object.is(value, oldValue)`
  (`vue-core/packages/shared/src/general.ts:143-144`).
* `computed` only propagates when its *output* changes. From `refreshComputed`:
  ```ts
  // reactivity/src/effect.ts:413-420
  prepareDeps(computed)
  const value = computed.fn(computed._value)
  if (dep.version === 0 || hasChanged(value, computed._value)) {
    computed.flags |= EffectFlags.EVALUATED
    computed._value = value
    dep.version++          // <-- only this notifies subscribers
  }
  ```
  plus a global-version fast path at `effect.ts:385-390`. **This is the single most important fact
  for design (c): a `computed` selector over an over-invalidated source produces *no* downstream
  invalidation when its selected value is `Object.is`-equal to the previous one.** So an
  over-triggering source (a version counter touched on every write) costs only selector
  re-evaluation, not component re-render, as long as the selector returns stable identities.
* `computed` in SSR has no subscriber and therefore no deps; Vue keeps a special path for it
  (`effect.ts:392-404`) and relies on `globalVersion` for caching.

### A.1 Primitive-by-primitive, with source

| API | Source | Exact behaviour that matters here |
|---|---|---|
| `ref(v)` | `reactivity/src/ref.ts:59-66`, `RefImpl` at `104-165` | Deep: `_value = toReactive(value)`; one `Dep` for `.value`. Writes go through `toRaw(newValue)` and are gated by `hasChanged` (`149-163`). Wrapping the cache in `ref()` deep-proxies the whole normalised cache and breaks raw-reference writes. |
| `shallowRef(v)` | `ref.ts:91-102` | Same `RefImpl` with `isShallow = true`: `_rawValue = _value = value`, no proxying. Reading `.value` tracks; reading `.value.someField` does **not** track (the value is raw). Vue docs call this *the* external-store pattern: "hold the external state in a `shallowRef` … When the external state changes, replace the ref value to trigger updates" (`vuejs/docs` `src/guide/extras/reactivity-in-depth.md:381`). |
| `triggerRef(r)` | `ref.ts:192-206` | `dep.trigger(...)` on the ref's single Dep. Wakes every effect that read `.value`, regardless of which record/field it needed. This is the over-invalidation knob. |
| `customRef(f)` | `ref.ts:285-330` | `CustomRefFactory = (track, trigger) => { get, set }`; the impl hands you `dep.track.bind(dep)` / `dep.trigger.bind(dep)` for a private `Dep`. `get` is called on every read, so you can pull-read a version counter and subscribe lazily. Note there is **no** "last subscriber left" callback: `track`/`trigger` are the only hooks, and `Dep` subscriber removal is internal (`removeSub`, `effect.ts:432`). Cleanup must be scope-bound or refcounted by the caller. |
| `reactive(o)` | `reactive.ts:87-141`, `createReactiveObject` `261-306` | Deep proxy, cached per target in a module-level `proxyMap`; `if (target[ReactiveFlags.SKIP] \|\| !Object.isExtensible(target)) return target` (`288-290`) — this is the `markRaw` hook. |
| `shallowReactive(o)` | `reactive.ts:143-159`; getter at `baseHandlers.ts:112-118` | Tracks top-level keys only: `if (isShallow) { return res }` before the nested `reactive(res)` conversion (`baseHandlers.ts:116-131`). Good for a *container* whose values are records you mutate/replace wholesale. |
| `effectScope(detached?)` | `effectScope.ts:207-209`, class `6-196` | Groups effects/computeds; `stop()` runs `effects[i].stop()` then `cleanups[i]()` then child scopes (`162-195`). `detached = true` keeps it out of the parent's `scopes` list so `stop()` cannot be re-entered from the parent. Notable edge case for SSR: a child scope created while the parent is already stopped is born inactive (`47-62`). |
| `onScopeDispose(fn)` | `effectScope.ts:227-235` | `activeEffectScope.cleanups.push(fn)`, else warns in DEV. Inside a component `setup()`, the active scope is the component instance's scope. |
| `getCurrentScope()` | `effectScope.ts:216-218` | Returns `activeEffectScope`. Used by Pinia/vue-query/vue-apollo to decide whether automatic teardown is possible. |
| `toRaw(o)` | `reactive.ts:391-394` | Recursively unwraps `ReactiveFlags.RAW`. Required at serialization boundaries. |
| `markRaw(o)` | `reactive.ts:420-425` | Defines `ReactiveFlags.SKIP`; `reactive()`/`ref()` then refuse to proxy it. Needed if a cache object could ever be nested inside a `reactive()` value. |

### A.2 Component scope and deterministic teardown

* Every component instance gets its own detached scope:
  `scope: new EffectScope(true /* detached */)` (`runtime-core/src/component.ts:636`), activated
  around setup via `instance.scope.on()` / `off()` (`component.ts:776-778`).
* That scope is stopped on unmount: `// stop effects in component scope` → `scope.stop()`
  (`runtime-core/src/renderer.ts:2366-2367`). So `onScopeDispose()` inside a composable called from
  `setup()` is a deterministic per-component teardown hook.
* App level: plugins can register cleanup and `app.unmount()` runs it —
  `onUnmount(cleanupFn)` pushes to `pluginCleanupFns` (`apiCreateApp.ts:421-429`), consumed in
  `unmount()` (`431-447`). This is the app-scoped analogue of `disposePinia`.
* **SSR has no unmount.** The server renderer creates component instances
  (`server-renderer/src/render.ts:99-105`) and never stops their scopes; there is no `scope.stop()`
  anywhere in `packages/server-renderer/src`. `onScopeDispose` callbacks registered during SSR
  therefore never run for that request. Vue's own answer to this is the ssr context cleanup list,
  and it only covers `flush: 'sync'` watchers (below).

### A.3 Pattern 1 — whole-store `shallowRef` + `triggerRef` (the `useSyncExternalStore` equivalent)

```ts
// library code: the cache lives outside Vue entirely
import { shallowRef, triggerRef, type ShallowRef } from 'vue'

export interface Cache { /* plain TS object graph */ }

export function createReactiveCacheHandle(cache: Cache) {
  // never `ref(cache)`: that would deep-proxy the cache
  const store: ShallowRef<Cache> = shallowRef(cache)

  const unsub = cache.subscribeAll(() => {
    // either of these two; see tradeoffs below
    triggerRef(store)
    // store.value = cache          // identity change, same effect, more churn for `watch`
  })

  return { store, dispose: unsub }
}
```
Reads (`store.value.userById[id]`) track only `.value`. Writes in the cache call `triggerRef`, and
every component that read anything from the store re-runs.

Granularity: whole store. Cost per write: one `dep.trigger`, N subscriber jobs (N = number of
components/effects that touched the store, not number of fields). Failure mode: a list of 200 rows
each reading `store.value` re-renders all 200 when one unrelated record changes. Note the asymmetry
Vue applies to watchers: for a ref source Vue sets `forceTrigger = isShallow(source)`
(`reactivity/src/watch.ts:153-155`), so `watch(store, cb)` **does** fire on `triggerRef` even though
`Object.is` sees no change, while `watch(() => store.value, cb)` (getter form, no `forceTrigger`)
does not, because the job is gated on `hasChanged(newValue, oldValue)` (`watch.ts:243-251`). Pick the
ref form deliberately.

### A.4 Pattern 2 — pull-based `customRef` (lazy subscribe on first track)

```ts
import { customRef } from 'vue'

export function cacheRef<T>(read: () => T, subscribe: (cb: () => void) => () => void) {
  let dispose: (() => void) | undefined
  return customRef<T>((track, trigger) => ({
    get() {
      track()                       // subscribe this effect to our private Dep
      if (!dispose) dispose = subscribe(trigger)   // lazy: first reader starts it
      return read()                 // pull the current value from the cache
    },
    set() { throw new Error('readonly') },
  }))
}
```
Granularity: whatever `read()` covers, because the cache decides when to call `trigger`. The trap is
teardown: the factory gets only `track` and `trigger` (`ref.ts:285-291`), and when the last effect
unsubscribes there is no notification, so `dispose` is never called from inside the ref. It must be
tied to an outer `effectScope` (`getCurrentScope()` + `onScopeDispose`) or the cache ends up with a
permanently registered listener per ref ever created. Also every `.value` read that happens outside
an active effect still calls `read()` (fine) but still lazily subscribes (leak if never read again).

### A.5 Pattern 3 — version counter + `computed` selector (per-field tracking without per-field refs)

```ts
import { computed, shallowRef, type Ref } from 'vue'

export class VersionedCache {
  private versions = new Map<string, Ref<number>>()
  private key(id: string, field?: string) { return field ? `${id}.${field}` : id }

  private v(id: string, field?: string): Ref<number> {
    const k = this.key(id, field)
    let r = this.versions.get(k)
    if (!r) this.versions.set(k, (r = shallowRef(0)))
    return r
  }

  /** called by the cache after every write, with the exact fields that changed */
  touch(id: string, fields: string[]) {
    this.v(id).value++                    // record-level counter
    for (const f of fields) this.v(id, f).value++
  }

  /** tracked read: subscribes the caller to this field only */
  field<T>(id: string, f: string): T {
    this.v(id, f).value                   // <-- the dependency
    return this.records[id]?.[f] as T
  }

  /** tracked read of the whole record + structural-sharing snapshot */
  snapshot<T>(id: string): T {
    this.v(id).value
    return (this.snapshots.get(id) ??= this.buildSnapshot(id))
  }
}

// consumer
const name = computed(() => cache.field<string>(id, 'name'))
// any write to any other field of any record bumps some other ref;
// `name` is not re-evaluated, and its subscribers are not notified
const user = computed(() => cache.snapshot<User>(id))  // re-evaluates on any field of `id`
```
Why this is cheap: writes touch only the touched fields' refs; `computed` memoises on
`globalVersion`/`dep.version`; and downstream propagation is gated on `hasChanged` of the selector
output (`effect.ts:416-420`). Cost: one `RefImpl` (plus a `Dep`) per touched `(record, field)` key,
kept in a `Map` that must be pruned when records are evicted, otherwise it grows with the working
set. `[memory cost inferred from RefImpl/Dep allocation; not benchmarked]`

The `snapshot()` half is mandatory for object-returning selectors: if `snapshot()` returns a fresh
object every call, the `hasChanged` gate always passes and every write invalidates every subscriber
of that record (i.e. it degenerates to pattern 1 for that record). Structural sharing (reuse the
previous nested object identity for unchanged subtrees) is what makes the gate work.

### A.6 SSR-specific watch/effect semantics (verified, and surprising)

```ts
// runtime-core/src/apiWatch.ts:179-191
const runsImmediately = (cb && immediate) || (!cb && flush !== 'post')
let ssrCleanup: (() => void)[] | undefined
if (__SSR__ && isInSSRComponentSetup) {
  if (flush === 'sync') {
    const ctx = useSSRContext()!
    ssrCleanup = ctx.__watcherHandles || (ctx.__watcherHandles = [])
  } else if (!runsImmediately) {
    const watchStopHandle = () => {}
    ...
    return watchStopHandle        // <- watch(src, cb) is a NO-OP during SSR
  }
}
```
and at the end:
```ts
// apiWatch.ts:233-239
if (__SSR__ && isInSSRComponentSetup) {
  if (ssrCleanup) ssrCleanup.push(watchHandle)
  else if (runsImmediately) watchHandle()   // <- watchEffect() runs once, then is stopped
}
```
`renderToString` then runs those handles after rendering:
`if (context.__watcherHandles) for (const unwatch of context.__watcherHandles) unwatch()`
(`server-renderer/src/renderToString.ts:90-94`).

Consequences for a subscription API built on `watch`:
* `watch(source, cb)` (default flush) never fires on the server. Fine for render-only bridges,
  fatal for "subscribe to the cache to populate SSR data".
* `watch(source, cb, { flush: 'sync' })` fires on the server and is torn down at the end of
  `renderToString`. urql-vue depends on exactly this (`urql/packages/vue-urql/src/useQuery.ts:253-289`,
  comment: "This part of the query pipeline is only initialised once and will need to do so
  synchronously").
* `watchEffect` runs once on the server and is immediately stopped, so it cannot keep a
  subscription alive across an await inside SSR setup.

One more setup-time fact that shapes the API: Vue pauses tracking around `setup()` itself
(`pauseTracking()` immediately before calling it, `runtime-core/src/component.ts:869-870`, restored
in the `finally`). Effects and computeds created *inside* setup still track, because each run sets
`shouldTrack = true` for the duration of its own execution (`effect.ts:174-176`,
`effect.ts:409-411`). Untracked are only bare reads performed directly in setup. So a composable can
do one plain `read(cache)` in setup and it creates no dependency at all, while
`computed`/`watchEffect` created alongside it does.

---

## B. The three candidate bridge designs

Notation: *record* = one normalized entity (`User:1`), *fragment* = the selection a component reads,
*artifact* = compiler output for a query/fragment.

### B.1 (a) Whole-store `shallowRef` + `triggerRef` on any change

```ts
const store = shallowRef(cache)
cache.onAnyChange(() => triggerRef(store))

// component
const users = computed(() => store.value.userById)
```
* Re-render granularity: **store-wide**. A write anywhere invalidates every component that read
  `store.value`. `computed` selectors mitigate this only if they return stable identities
  (`effect.ts:416-420`); a list selector returning the same array identity will not re-render, but
  a selector that builds a new array on each read always will.
* Memory: one `Dep` + one `Link` per reader. Minimal, predictable, no per-field bookkeeping, no
  pruning needed.
* Complexity: ~10 LOC, no cache cooperation beyond a single "something changed" event.
* Failure modes: (1) re-render storms proportional to reader count, not change size;
  (2) `watch(store, cb)` doesn't fire on in-place mutation because the identity is unchanged;
  (3) if the cache is accidentally `ref()`-wrapped, the deep proxy breaks raw writes;
  (4) no way to express "this component only wants `User:1.name`".
* Verdict: correct baseline, good for a first slice and for small apps, unacceptable for a
  paginated list of many rows where one row changes.

### B.2 (b) Per-field `customRef` / version-tracking selectors

```ts
// one customRef per (record, field), created by the cache
const fieldRefs = new Map<string, Ref<unknown>>()
function fieldRef(id: string, field: string) {
  const k = `${id}.${field}`
  let r = fieldRefs.get(k)
  if (!r) {
    r = cacheRef(
      () => cache.records[id]?.[field],
      (cb) => cache.subscribeField(id, field, cb),
    )
    fieldRefs.set(k, r)
  }
  return r
}

// component
const name = fieldRef(id, 'name')      // template auto-unwraps; tracks exactly this field
```
* Re-render granularity: **per (record, field)** for anyone using `fieldRef`; caches the last value
  inside `CustomRefImpl._value` (`ref.ts:301,311`).
* Memory: one `RefImpl` + `Dep` + cache-side listener registration per referenced field, plus the
  registry `Map` (unbounded unless refcounted/pruned). Every distinct field a component reads
  creates an object; a 500-row table with 8 columns creates ~4000 refs plus 4000 listener entries
  `[inferred]`.
* Complexity: high. Requires lazy creation, a registry with pruning, and a teardown story that
  `customRef` itself cannot provide (A.4). If teardown is missed, the cache hands callbacks to refs
  nobody reads, which is a leak that is invisible in tests.
* Failure modes: (1) leak when `customRef` is created outside a scope; (2) a `trigger` firing while
  the value did not actually change wakes the effect anyway (`CustomRefImpl` does not apply the
  `hasChanged` gate — `ref.ts:310-316` calls `_get()` with no comparison), so the field-level
  precision is only as good as the cache's change reporting; (3) same field read from a
  `watch`/`watchEffect` keeps the ref alive even after the component unmounts unless the scope is
  the component scope; (4) ref-per-field does not survive hydration/serialization at all — refs are
  per-process.
* Verdict: the finest granularity, the worst operational profile. Only worth it for large tables
  with stable field-level change events.

### B.3 (c) Hybrid: structural sharing + per-subscription selector with version counters

```ts
// cache side (no Vue): supports real subscriptions with structural sharing
type FragmentKey = string                    // e.g. "User:1.ProfileCard"
type Listener = (next: unknown, prev: unknown) => void

class CacheStore {
  records = new Map<string, Record<string, unknown>>()   // plain objects
  private listeners = new Map<FragmentKey, Set<Listener>>()
  private versions = new Map<FragmentKey, number>()      // coalescing/equality
  private pending = new Set<FragmentKey>()
  private scheduled = false

  subscribe(key: FragmentKey, cb: Listener) {
    let set = this.listeners.get(key)
    if (!set) this.listeners.set(key, (set = new Set()))
    set.add(cb)
    return () => { set!.delete(cb); if (!set!.size) this.listeners.delete(key) }
  }

  // coalesce all writes in a microtask into one notification per fragment
  private markDirty(key: FragmentKey) {
    this.pending.add(key)
    if (this.scheduled) return
    this.scheduled = true
    queueMicrotask(() => {
      this.scheduled = false
      for (const k of this.pending) {
        this.versions.set(k, (this.versions.get(k) ?? 0) + 1)
        this.listeners.get(k)?.forEach(cb => cb(this.read(k), undefined))
      }
      this.pending.clear()
    })
  }
}

// Vue side (one line of Vue per subscription)
export function useFragment<T>(key: FragmentKey, read: () => T) {
  const state = shallowRef(read())                    // sync read: works in SSR + hydration
  const stop = store.subscribe(key, () => { state.value = read() })  // pull fresh snapshot
  if (getCurrentScope()) onScopeDispose(stop)
  return state
}
```
* Re-render granularity: **per fragment subscription**, and field-level for free in components that
  add `computed` selectors over `state` (`computed(() => user.value.name)`), because propagation is
  gated on `hasChanged` of the selector output.
* Memory: one `Set` entry per active subscription + one shallowRef per composable instance. No
  per-field refs, no registry that outlives the component (the `subscribe` return value is the
  unregister function; the `listeners` entry is deleted when the last subscriber leaves).
* Complexity: moderate. The cache must maintain the "which fragments/records read which fields" map
  to compute the dirty set, and readers must use structural sharing so identity is stable for
  unchanged subtrees.
* Failure modes: (1) forgetting structural sharing turns every write into a full snapshot
  replacement, at which point every subscriber re-renders (behaves like B.1 but with more
  allocation) — this is the main risk; (2) microtask coalescing changes observable timing: a
  `state.value` read immediately after a synchronous cache write inside the same tick returns the
  old value. Components are unaffected (renders are async anyway), but imperative code that writes
  then reads must call a `flushNow()`/`read()` directly; (3) subscription keys must be normalized
  (same fragment read by two components from a list must produce the same key), otherwise listeners
  multiply; (4) SSR: the `queueMicrotask` flush never runs during a synchronous server render, so the
  SSR path must read directly rather than rely on notification (see D/E).

### B.4 Comparison

| | (a) whole-store shallowRef | (b) per-field customRef | (c) hybrid |
|---|---|---|---|
| Re-render granularity | store | (record, field) | per fragment subscription (+ computed selectors) |
| Reactive objects created | 1 ref | 1 ref + 1 Dep per (record, field) | 1 shallowRef per composable |
| Per-write work | 1 trigger, all readers wake | 1 trigger per changed field ref | dirty-set walk + 1 callback per dirty key |
| Needs cache change events | no (any-change only) | yes, per field | yes, per fragment/record |
| Needs structural sharing | no | no | yes (critical) |
| Teardown | scope for the single unsub | refcount/prune registry | `onScopeDispose` on the returned unsub |
| Worst failure | re-render storms | invisible listener leak | lost granularity if identity churns |
| Fit for a fragment-first client | poor | poor/over-engineered | good |

---

## D. SSR: per-request container, serialization, hydration

### D.1 What actually leaks across requests (mechanisms, from source)

1. **Module-level singletons.** The Vue docs are explicit: "The pattern declares shared state in a
   JavaScript module's root scope. This makes them **singletons** … The same module instances will be
   reused across multiple server requests, and so will our singleton state objects. If we mutate the
   shared singleton state with data specific to one user, it can be accidentally leaked to a request
   from another user. We call this **cross-request state pollution.**" The prescribed fix: "create a
   new instance of the entire application — including the router and global stores — on each request.
   Then, instead of directly importing it in our components, we provide the shared state using
   app-level provide" (`vuejs/docs` `src/guide/ssr.md`, Cross-Request State Pollution).
2. **Vue's dep graph is itself module-level.** `targetMap` (`dep.ts:240`), `globalVersion`
   (`dep.ts:19`), `activeSub`/`activeEffectScope` (`effect.ts`, `effectScope.ts:4`) are module
   singletons. If a cache object is *ever* wrapped in `reactive()`/`ref()` and stored in a
   module-level variable, its `Dep.subs` linked list retains every subscriber that ever tracked it,
   because `Link` holds `public sub: Subscriber` strongly (`dep.ts:50-53`). Those retained
   subscribers are live computeds/watch effects from previous requests (on the server there is no
   render effect: `renderComponentSubTree` renders directly, and `refreshComputed` notes "In SSR
   there will be no render effect, so the computed has no subscriber", `effect.ts:392-395`).
   `WeakMap` keys do not save you: the module-level variable keeps the target alive, the target's
   `Dep` keeps the subscriber alive, and SSR component scopes are never stopped (D.1.4), so the
   links are never removed. Consequence: memory grows with request count, and a cache mutation in
   request N can run a subscriber closure created in request N-1.
3. **`app.provide` is per-app, and `renderToString` re-provides per render on the app you pass.**
   ```ts
   // server-renderer/src/renderToString.ts:79-84
   const vnode = createVNode(input._component, input._props)
   vnode.appContext = input._context
   // provide the ssr context to the tree
   input.provide(ssrContextKey, context)
   ```
   `app.provide` writes into the app's `context.provides` (`apiCreateApp.ts:449-466`), and
   `createAppContext()` initialises `provides: Object.create(null)` once per app (`224-244`). So a
   single `App` instance rendered twice concurrently has its `ssrContextKey` provide overwritten by
   the second render, and `useSSRContext()` inside the first render returns the wrong context.
   `[code path verified; the concurrency consequence is inferred, not tested]`. Nuxt avoids it by
   creating the app per request (`nuxt/src/runtime/server/renderer/index.ts:533-536`
   `vueApp = await createSSRApp(ssrContext)`); Pinia's Nuxt plugin creates the Pinia instance inside
   `defineNuxtPlugin({ setup })`, i.e. per request on the server.
4. **SSR component scopes are never stopped**, so `onScopeDispose` during SSR is not a teardown
   mechanism (A.2/A.3). Only `renderToString`'s `__watcherHandles` list is cleaned
   (`renderToString.ts:90-94`), and only `flush: 'sync'` watchers land in it (`apiWatch.ts:181-186`).
5. **`effectScope` leakage.** `new EffectScope()` links itself into the currently active parent scope
   (`effectScope.ts:47-61`); a stale active scope therefore keeps growing `scopes[]`. If a
   per-request store is created with a *detached* scope (`effectScope(true)`, as Pinia does at
   `createPinia.ts:11`) and that store is reachable only from the request, it is collectable after
   the request. If it is created attached to a module-level scope, every request appends to it.

### D.2 Per-request container: the canonical shape

Combine the four verified patterns: `Symbol` injection key + per-request instance + `app.provide` +
`effectScope(true)` + payload hand-off + explicit disposal.

```ts
// houdini-vue/src/plugin.ts
import { effectScope, markRaw, type App, type EffectScope } from 'vue'

export const HOUDINI_KEY: unique symbol = Symbol.for('houdini-vue')

export function createHoudini(opts: HoudiniOptions) {
  const scope: EffectScope = effectScope(true)          // detached, like createPinia.ts:11
  const client = scope.run(() => new HoudiniClient(opts))!   // cache + network live here

  const plugin = {
    install(app: App) {
      app.provide(HOUDINI_KEY, client)
      app.config.globalProperties.$houdini = client
      app.onUnmount(() => client.dispose())             // apiCreateApp.ts:421-429
    },
  }
  return { plugin, client, scope }
}

export function useHoudini(): HoudiniClient {
  if (!hasInjectionContext()) throw new Error('useHoudini() outside setup()/plugin context')
  const client = inject(HOUDINI_KEY)
  if (!client) throw new Error('no houdini client; app.use(createHoudini(...).plugin)')
  return client
}
```
On the server, `createHoudini()` is called once per request (in the app factory), never at module
scope. `markRaw(client)` is defensive: it makes `reactive({ houdini: client })` a no-op instead of a
silent deep proxy.

Disposal:
```ts
class HoudiniClient {
  dispose() { this.listeners.clear(); this.scope.stop() }   // pinia $dispose: store.ts:353-358
}
```

Where the client gets attached for serialization (Nuxt-style): `ssrContext` is the per-request
object the renderer hands to `renderToString(app, ctx)`; `useSSRContext()` is literally
`inject(Symbol.for('v-scx'))` (`runtime-core/src/helpers/useSsrContext.ts:4-8`), so any value the
library stashes on it is per-request by construction. In Nuxt the equivalent surface is
`useNuxtApp().ssrContext` / `useRequestEvent()`.

```ts
// houdini-vue/src/nuxt.ts (client + server shared plugin)
export default defineNuxtPlugin({
  name: 'houdini',
  setup(nuxtApp) {
    const houdini = createHoudini({ /* ... */ })
    nuxtApp.vueApp.use(houdini.plugin)

    const payload = nuxtApp.payload.houdini as SerializedCache | undefined
    if (payload) houdini.client.hydrate(payload)     // before mount: hydration-safe first render

    return { provide: { houdini: houdini.client } }
  },
  hooks: {
    'app:rendered'() {                                // pinia/nuxt plugin.ts:24-31
      const nuxtApp = useNuxtApp()
      nuxtApp.payload.houdini = toRaw(nuxtApp.$houdini).serialize()
      // no module-level reference may survive this point
    },
  },
})
```
The `'app:rendered'` hook is where the library must also *dispose* whatever is request-scoped if it
holds subscriptions outside the cache (Nuxt's Pinia plugin instead nulls a module-level active
pointer: `setActivePinia(undefined)`, `pinia/packages/nuxt/src/runtime/plugin.ts:29`).

For plain Vite SSR the same shape with the render context:
```ts
// server entry
const store = createHoudini({ /* ... */ })
const app = createSSRApp(App)
app.use(store.plugin)
const ctx: SSRContext = {}
const html = await renderToString(app, ctx)
ctx.houdini = toRaw(store.client).serialize()   // per-request ctx, not module scope
store.client.dispose()
```

### D.3 Serializing and hydrating a normalized cache

Payload mechanics, from Nuxt's implementation (the strongest available reference):

* Serialization: `stringify(ssrContext.payload, ssrContext['~payloadReducers'])` from `devalue`, and
  it is emitted as `<script type="application/json" id="__NUXT_DATA__">`
  (`nuxt/src/runtime/server/renderer/payload.ts:10-47`). Response mode writes the same payload to
  `/__payload.json` (`10-20`).
* Revivers/redurers are an explicit extension point:
  `definePayloadReducer(name, reduce)` stores the reducer on `ssrContext['~payloadReducers']`
  (`nuxt/src/app/composables/payload.ts:230-236`); the client registers matching revivers
  (`nuxt/src/app/plugins/revive-payload.client.ts:18-59`) and merges:
  `Object.assign(nuxtApp.payload, await nuxtApp.runWithContext(getNuxtClientPayload))` then
  `delete window.__NUXT__`.
* `useState` is just `toRef(nuxtApp.payload.state, '$s' + key)` where `payload.state` is a
  `reactive({})` created per app instance (`nuxt/src/app/composables/state.ts:24-56`,
  `nuxt/src/app/nuxt.ts:249-261`) — i.e. per request on the server.

For a normalized cache, serialize **data only**, in a plain, JSON/devalue-safe shape:

```ts
interface SerializedCache {
  v: 1
  records: Record<string, { __typename: string; fields: Record<string, unknown> }>
  lists: Record<string, { ids: string[]; hasMore: boolean; cursor?: string }>  // pagination state
  optimistic?: unknown[]        // usually dropped; see risks
  fetchedAt: number             // or per-record timestamps for staleness
}
```
Rules that fall out of the sources:

1. `serialize()` must return raw, non-reactive values: call `toRaw()` (as Pinia does:
   `toRaw(nuxtApp.$pinia).state.value`, `pinia/packages/nuxt/src/runtime/plugin.ts:27`). If the cache
   is never Vue-reactive (recommended), this is a no-op but keep it as a guard.
2. Anything the cache holds that is *not* data must be excluded: abort controllers, network
   promises, `refetch` closures, `Ref`s, `Set`s of listeners. Pinia's `skipHydrate()` marks a value
   as "state that must not be hydrated" (`pinia/packages/pinia/src/store.ts:119-144`) — the same
   distinction is needed as an explicit `serialize: false` marker on cache fields. Note `devalue`
   throws on functions and symbols; a thrown serialization error inside `app:rendered` is a
   request-level 500, so filter defensively.
3. Hydrate **before** the client app mounts, and before any component that reads the cache is set
   up. Pinia does it in plugin `setup` before `vueApp.use(pinia)` completes and before mount
   (`plugin.ts:9-15`); Nuxt's revive plugin runs with `order: -30`
   (`revive-payload.client.ts:52-59`). Hydration must be synchronous: `await`ing it inside a
   component setup would produce a hydration mismatch.
4. Ordering/identity matters: hydrate records first, then lists referencing their ids, so list reads
   never see dangling references. Keep list order arrays in the payload too, or the first client
   render will produce different array identities/orders than the server HTML (hydration mismatch).
5. Freshness: hydrate with the server timestamp and treat hydrated records as fresh until
   `staleTime` elapses; otherwise the first client tick refetches and immediately replaces the
   hydrated values, which re-renders the hydrated HTML (visible flicker, plus wasted requests).
6. Cursors/`hasMore` are required for pagination state to survive hydration; without them a hydrated
   infinite list cannot continue from the right page.

### D.4 Pitfall list (each one a concrete failure mode)

| # | Pitfall | Mechanism / evidence |
|---|---|---|
| 1 | Module-level store instance | `ssr.md` Cross-Request State Pollution; per-request module state is reused because Node caches modules. |
| 2 | Module-level `reactive()`/`ref()` holding cache records | Deps live in the module-level `targetMap` (`dep.ts:240`) and hold `Link`s to effects; SSR effects/component scopes are never stopped, so the links survive the request (D.1.2). |
| 3 | `ref(cache)` / `reactive({ cache })` deep-proxies the cache | `RefImpl` does `toReactive(value)` (`ref.ts:125`); then raw writes bypass deps and proxy writes bypass cache bookkeeping. Use `shallowRef` or no ref; `markRaw` as a guard (`reactive.ts:288-290`, `420-425`). |
| 4 | Using `watch()` for SSR subscriptions | Non-sync `watch(src, cb)` is a no-op during SSR; `watchEffect` runs once and is stopped (`apiWatch.ts:181-191`, `233-239`). |
| 5 | Relying on `onScopeDispose`/unmount for server teardown | No `scope.stop()` exists in the server renderer; unmount hooks never run during SSR (`ssr.md`: mounted/updated are client-only). Dispose explicitly per request. |
| 6 | Sharing one `App` across concurrent renders | `renderToString` writes `ssrContextKey` into the app's `provides` on every call (`renderToString.ts:83`); app-level provides are per app, not per render (`apiCreateApp.ts:224-244`). Create the app per request. |
| 7 | Attaching a per-request store to a module-level `effectScope` | New scopes register into the active parent (`effectScope.ts:47-61`); the parent then retains every request's effects, and `pause/resume/stop` fan out across requests. |
| 8 | Serializing reactive proxies / class instances | `devalue` cannot encode functions/symbols; proxies serialize as their target's enumerable props but class identity is lost. Unwrap with `toRaw` and serialize plain objects only. |
| 9 | Nondeterministic first client render | Hydration compares server HTML with the client's first render. Any `Date.now()`, `Math.random()`, `crypto.randomUUID()`, or locale/timezone formatting during setup mismatches; cache hydration must be fully synchronous before mount. |
| 10 | A cache that is per-request on the server but module-level on the client (or vice versa) | The code path must be identical modulo the container: create per app in both cases; on the client the app lives as long as the page, so the "per request" instance is effectively the app instance. Nuxt does the same for Pinia (`plugin.ts:9`). |
| 11 | Pending subscriptions after the request | A cache-level listener registry not cleared at `app:rendered` keeps the previous request's component closures (and therefore its rendered data) alive until the next mutation. Clear listeners and stop the scope in one `dispose()`. |
| 12 | Optimistic layers in the payload | Optimistic results are provisional; serializing them makes the client render state the server never confirmed. Drop the optimistic layer at serialize time, or mark and re-apply it. |

---

## E. Recommended design for `houdini-vue`

**Design (c) — the hybrid.** Concretely:

1. **The cache stays plain TypeScript.** No `reactive`, no `ref`, no proxies. It is created per
   request/app inside a detached `effectScope` (Pinia's shape, `createPinia.ts:11-79`) and reached
   from components only through `inject` on a symbol key.
2. **The cache owns a real subscription registry** keyed by a canonical fragment key
   (`"User:1.ProfileCard"`), with copy-on-write structural sharing so unchanged subtrees keep
   identity. Notifications are coalesced per microtask and carry the changed field list.
3. **Each composable holds one `shallowRef` snapshot**, written from the cache callback. Components
   derive fine-grained values with `computed` selectors, which Vue already gates on identity
   (`effect.ts:416-420`), so field-level re-render precision comes for free without per-field refs.
4. **Teardown is the sub function returned by `subscribe`, registered with `onScopeDispose`** (the
   component instance scope, stopped in `renderer.ts:2367`), plus `client.dispose()` for the app/app
   request scope.

### E.1 Cache-side subscription API (no Vue import)

```ts
// houdini-vue/src/cache/subscriptions.ts
export type FragmentKey = string    // `${type}:${id}.${artifactHash}` or `ROOT.${artifactHash}`

export interface CacheSubscription {
  unsubscribe(): void
}

export class CacheSubscriptions {
  #listeners = new Map<FragmentKey, Set<() => void>>()
  #dirty = new Set<FragmentKey>()
  #scheduled = false

  subscribe(key: FragmentKey, notify: () => void): CacheSubscription {
    let set = this.#listeners.get(key)
    if (!set) this.#listeners.set(key, (set = new Set()))
    set.add(notify)
    let active = true
    return {
      unsubscribe: () => {
        if (!active) return
        active = false
        const s = this.#listeners.get(key)
        s?.delete(notify)
        if (s && s.size === 0) this.#listeners.delete(key)
      },
    }
  }

  /** called by the cache writer with the keys whose data changed */
  markDirty(keys: Iterable<FragmentKey>) {
    for (const k of keys) if (this.#listeners.has(k)) this.#dirty.add(k)
    if (this.#scheduled || this.#dirty.size === 0) return
    this.#scheduled = true
    queueMicrotask(() => this.flush())
  }

  flush() {                                   // also called synchronously by flushNow()
    this.#scheduled = false
    const keys = [...this.#dirty]
    this.#dirty.clear()
    for (const k of keys) {
      // copy: a listener may unsubscribe during iteration (e.g. v-if teardown)
      const listeners = this.#listeners.get(k)
      if (!listeners) continue
      for (const cb of [...listeners]) cb()
    }
  }

  clear() { this.#listeners.clear(); this.#dirty.clear() }
}
```
The writer calls `markDirty` with the fragment keys derived from the records it touched. Two
important details: the writer must not hold the subscription registry (`#listeners`) as a barrier to
GC of records, and `clear()` must be called on disposal so no request-scoped closure survives
(SSR pitfall 11).

### E.2 The composables

```ts
// houdini-vue/src/vue/useFragment.ts
import { computed, getCurrentScope, onScopeDispose, shallowRef, type ComputedRef, type ShallowRef } from 'vue'
import { useHoudini } from './inject'

export interface FragmentStore<T> {
  data: ShallowRef<T>
  /** fine-grained: only re-renders when the selected value identity changes */
  select<R>(fn: (data: T) => R): ComputedRef<R>
}

export function useFragment<T>(key: FragmentKey, read: (cache: HoudiniClient) => T): FragmentStore<T> {
  const client = useHoudini()
  const data = shallowRef(read(client))                 // sync read: SSR + hydration safe
  const sub = client.subscribe(key, () => { data.value = read(client) })
  if (getCurrentScope()) onScopeDispose(sub.unsubscribe) // deterministic: component unmount
  else client.retain(sub)                                // detached use: disposed with the client
  return { data, select: <R>(fn: (d: T) => R) => computed(() => fn(data.value)) }
}

// houdini-vue/src/vue/useQuery.ts (compiler-generated artifact, not a document string)
export function useQuery<Data, Vars>(artifact: QueryArtifact<Data, Vars>, vars: MaybeRefOrGetter<Vars>) {
  const client = useHoudini()
  const result = shallowRef<QueryResult<Data>>(client.readQuery(artifact, toValue(vars)))
  const sub = client.subscribeQuery(artifact, toValue(vars), (r) => { result.value = r })
  if (getCurrentScope()) onScopeDispose(sub.unsubscribe)
  return { data: computed(() => result.value.data), fetching: computed(() => result.value.fetching), /* ... */ }
}
```

Consumption in a component:

```vue
<script setup lang="ts">
import { ProfileCard } from '$houdini'   // compiler-generated artifact
const props = defineProps<{ id: string }>()

const user = useFragment(ProfileCard.fragmentKey(props.id), c => c.readFragment(ProfileCard, props.id))
const name = user.select(u => u.name)        // re-renders only when `name` changes
const avatar = user.select(u => u.avatarUrl) // independent dependency
</script>

<template>
  <h1>{{ name }}</h1>
  <img :src="avatar" />
</template>
```
Mutating `User:1.email` re-evaluates both selectors (one cache notification for the fragment) but
re-renders neither, because `name`/`avatar` are `Object.is`-equal. Mutating `name` re-renders the
component once.

### E.3 List pagination that appends without re-rendering unrelated components

```ts
// houdini-vue/src/vue/usePagination.ts
export function usePagination<Data, Vars>(artifact: QueryArtifact<Data, Vars>, vars: Vars) {
  const client = useHoudini()
  const list = shallowRef(client.readConnection(artifact, vars))   // { ids, nodes, hasMore, cursor }

  const sub = client.subscribeConnection(artifact, vars, (next) => {
    // cache returned a NEW array for the appended page, but the SAME node object
    // identities for pages already loaded -> shallowRef write wakes only list consumers
    list.value = next
  })
  if (getCurrentScope()) onScopeDispose(sub.unsubscribe)

  async function fetchNextPage() {
    await client.fetchNextPage(artifact, vars)   // writes cache, marks only this connection dirty
    // notification is coalesced; components re-render once
  }
  return { nodes: computed(() => list.value.nodes), hasMore: computed(() => list.value.hasMore), fetchNextPage }
}
```
Why unrelated components do not re-render:

* the cache marks only the *connection* key dirty; row components subscribe under `Item:<id>` keys,
  which are untouched, so their cache callbacks never run;
* the connection array gets a new identity (append is `[...prev, ...newNodes]`), so list consumers
  re-render; row node objects keep their identities, so any `computed` selecting a row's field keeps
  its cached value and its subscribers are not notified;
* `v-for` over `nodes` with a stable `:key="node.id"` means Vue patches only the appended nodes, and
  existing child component instances are not re-created [inferred from Vue's keyed-diff behaviour,
  not re-derived from source in this pass];
* if the cache mutated the array in place instead, `shallowRef.value` would never be written and the
  list would freeze — this is exactly why the "append" must produce a new array identity, and why
  B.1's `triggerRef` style is a bad fit for lists.

### E.4 SSR wiring for the same API

* Server: `createHoudini()` per request inside the app factory; `app.provide(HOUDINI_KEY, client)`;
  the cache is filled by loaders/`serverPrefetch`; at `app:rendered` (Nuxt) or after
  `renderToString` (Vite SSR) write `ctx.houdini = client.serialize()` and call `client.dispose()`.
* Client: create the client per app, `client.hydrate(payloadFromHtml)` synchronously before
  `app.mount()`, then the same `useFragment` code path renders the same values from the same data.
* `useFragment`'s `read(client)` at setup is what makes this work: on the server it reads the
  cache that the loader filled; on the client's first render it reads the hydrated cache. The
  subscription callback is what keeps it live afterwards. No `watch`, so the SSR watch semantics
  from A.6 do not apply.

---

## F. Risks

1. **Structural sharing is load-bearing.** Every recommendation in E degrades to design (a) if
   `readFragment`/`readConnection` returns fresh objects for unchanged subtrees. Mitigation: build
   snapshots copy-on-write from a per-record immutable base; add a test asserting
   `readFragment(key) === readFragment(key)` (identity equality) after an unrelated write.
2. **Fragment-key cardinality.** Per-instance keys (`User:1.ProfileCard`) means N subscriptions for
   N mounted rows. The cache's dirty-key computation must be O(changed fields), not O(all
   subscriptions); a naive "walk every live key and re-read it" implementation is O(N) per write and
   will be the first performance cliff. `[design-level risk, not measured]`
3. **Microtask coalescing semantics.** Writes are visible immediately to `read()` but notifications
   land a microtask later. Code that writes then immediately reads a `shallowRef` (not the cache)
   sees stale data. Mitigation: expose `client.flushNow()` and call it at the end of mutation
   application, or document that only cache reads are synchronously consistent.
4. **`computed` identity gate can hide real changes.** If a selector returns a primitive derived from
   a changed object but the cache reuses a stale snapshot, the change is invisible. The gate at
   `effect.ts:416-420` is correct only if `read*()` reflects the write before `markDirty` runs.
   Enforce ordering in the writer: mutate → build snapshots → markDirty.
5. **SSR payload size and staleness.** A large normalized cache inline in the HTML payload competes
   with TTFB; Nuxt warns above 100 kB (`payload.ts:59-88`). Mitigation: hash-keyed de-duplication
   (devalue does this), a size cap, and an opt-in `/payload.json`-style separate fetch for big
   caches.
6. **Hydration mismatch from cache-derived derived values.** Anything derived during setup
   (formatters, `Date`, ids) is a separate mismatch source from the cache itself; the cache
   hydration must be complete before mount or the first render diverges.
7. **Non-serializable cache contents.** Optimistic layers, in-flight promise state, `AbortController`s
   and listener sets will throw in `devalue` or silently bloat the payload. Needs an explicit
   "serializable" boundary in the cache type, tested by a round-trip test (serialize → hydrate →
   deep-equal, with `devalue` in the test path, not `JSON.parse(JSON.stringify(...))`).
8. **`[unverified]` items** that the spec should confirm with a spike before locking the API:
   (a) concurrent `renderToString` on a shared app clobbering `ssrContext` (code path read, race not
   reproduced); (b) the memory ceiling of the version-counter/`computed` selector approach in this
   codebase; (c) keyed-`v-for` patch behaviour for appended list nodes (assumed, not read in
   `runtime-core/src/renderer.ts` in this pass); (d) exact `devalue` behaviour for the cache's
   `Map`/`Set` fields (Nuxt's revivers cover `Map`/`Set`/`Date`/`RegExp` via `devalue` built-ins).
9. **Design (b) is a trap worth recording.** Per-field `customRef`s look like the finest-grained
   solution, but `customRef` cannot observe the loss of its last subscriber (`CustomRefFactory`
   receives only `track`/`trigger`, `ref.ts:285-291`; `removeSub` is internal, `effect.ts:432`), so
   every variant of it needs an external refcount. If the spec selects it, require a leak test that
   mounts/unmounts N components and asserts the cache's listener count returns to its baseline.

---

## Appendix: verified source index

Vue core (`/tmp/hv-research/vue-core`)
* `packages/reactivity/src/ref.ts:59-102` (`ref`/`shallowRef`), `104-165` (`RefImpl`, `hasChanged` gate, `toRaw`/`toReactive`), `192-206` (`triggerRef`), `285-330` (`customRef`), `427-436` (`GetterRefImpl`).
* `packages/reactivity/src/reactive.ts:261-306` (`createReactiveObject`), `325-345` (`isReactive`), `391-394` (`toRaw`), `420-425` (`markRaw`).
* `packages/reactivity/src/baseHandlers.ts:55-134` (`BaseReactiveHandler.get`, shallow early return, nested `reactive`).
* `packages/reactivity/src/dep.ts:19` (`globalVersion`), `32-62` (`Link`), `67-107` (`Dep`), `108-131` (`track`), `167-170` (`trigger`), `240` (`targetMap`).
* `packages/reactivity/src/effect.ts:376-430` (`refreshComputed`, identity gate), `432` (`removeSub`).
* `packages/reactivity/src/effectScope.ts:6-62` (class, parent linking), `106-118` (`run`), `162-195` (`stop`), `207-235` (`effectScope`, `getCurrentScope`, `onScopeDispose`).
* `packages/reactivity/src/computed.ts:201-215` (`computed`).
* `packages/shared/src/general.ts:143-144` (`hasChanged`).
* `packages/runtime-core/src/apiCreateApp.ts:224-244` (app context, `provides`), `421-447` (`onUnmount`/`unmount`), `449-478` (`provide`, `runWithContext`).
* `packages/runtime-core/src/component.ts:636` (per-instance detached scope), `776-778` (`scope.on/off`).
* `packages/runtime-core/src/renderer.ts:2366-2367` (`scope.stop()` on unmount).
* `packages/runtime-core/src/apiWatch.ts:179-191` (SSR watch no-op / ssrCleanup), `233-239` (cleanup).
* `packages/runtime-core/src/helpers/useSsrContext.ts:4-8` (`Symbol.for('v-scx')`, `inject`).
* `packages/server-renderer/src/renderToString.ts:70-97` (per-render `provide`, `__watcherHandles`), `packages/server-renderer/src/render.ts:94-132` (SSR instances, no scope stop).

Pinia (`/tmp/hv-research/pinia/packages/pinia/src`)
* `createPinia.ts:11-79` (detached scope, `state = scope.run(() => ref({}))`, `markRaw(pinia)`, `app.provide(piniaSymbol, pinia)`), `disposePinia`.
* `store.ts:119-144` (`skipHydrate`), `240-256` (`$subscribeOptions = { deep: true }`), `353-358` (`$dispose`), `443-479` (`$subscribe` = `scope.run(() => watch(() => pinia.state.value[$id], ..., {deep:true}))`), `483-506` (reactive store, `pinia._e.run(() => (scope = effectScope()).run(() => setup()))`).
* `subscriptions.ts:5-24` (`addSubscription` + `onScopeDispose` when not detached and `getCurrentScope()`).
* `storeToRefs.ts:87-116` (`toRef` for state, `computed` for getters).
* `packages/nuxt/src/runtime/plugin.ts:9-31` (per-request Pinia, hydrate from `nuxtApp.payload.pinia`, `toRaw(...).state.value` at `app:rendered`, `setActivePinia(undefined)`).

TanStack Query (`/tmp/hv-research/tanstack-query/packages/vue-query/src`)
* `useBaseQuery.ts:82-88` (DEV warning when `!getCurrentScope()`), `92-116` (`defaultedOptions` computed), `118-122` (`reactive`/`shallowReactive` snapshot of `observer.getCurrentResult()`), `128-148` (observer subscribe + `updateState` + `watch(defaultedQuery)`), `150-152` (`onScopeDispose(unsubscribe)`), `220-235` (`toRefs(readonly(state))`).
* `utils.ts:13-21` (`updateState`: in-place key copy), `84-111` (`cloneDeepUnref`).
* `types.ts:80-82` (`shallow` option).
* `vueQueryPlugin.ts` / `useQueryClient.ts` (injection key `VUE_QUERY_CLIENT`, per-app client, SSR example with a per-request `QueryClient`).

vue-apollo (`/tmp/hv-research/apollo/packages/vue-apollo-composable/src`)
* `useQuery.ts:1134` (`getCurrentScope()`), `1138-1147` (`shallowRef` state objects), `1161-1182` (`applyState` replaces the state object), `1185-1190` (per-field `computed` selectors), `1350-1356` (`onScopeDispose` + warn when outside a scope).
* `useFragment.ts:370-419` (`computed` observable → `shallowRef` state → `watch(observable)` resubscribe → `onScopeDispose` unsubscribe).

urql (`/tmp/hv-research/urql/packages/vue-urql/src`)
* `useQuery.ts:243` (`const data = shallowRef()`), `249-289` (`watchEffect(..., { flush: 'sync' })` + `onInvalidate(unsubscribe)`).
* `utils.ts:46-61` (`useRequestState` shallowRefs), `66-125` (`useClientState`; the "it's important to use `watchEffect()` here instead of `watch()`" comment at `utils.ts:116-118`).

Others
* `villus/packages/villus/src/cache.ts:1-20`: cache is a plain `Record<string, {result}>` with no reactivity at all — not usable as prior art for the bridge.
* `vuejs/docs` `src/guide/ssr.md` (Cross-Request State Pollution), `src/guide/extras/reactivity-in-depth.md:377-403` (external state via `shallowRef`).
* Nuxt: `packages/nuxt/src/app/composables/state.ts:24-56` (`useState` = `toRef(nuxtApp.payload.state, '$s'+key)`), `packages/nuxt/src/app/nuxt.ts:245-270` (per-app `effectScope`, `payload` = `shallowReactive({ state: reactive({}), ... })`, `runWithContext`), `packages/nuxt/src/app/plugins/revive-payload.client.ts:18-59`, `packages/nuxt/src/runtime/server/renderer/payload.ts:10-47` (devalue → `#__NUXT_DATA__` script), `packages/nuxt/src/runtime/server/renderer/index.ts:533-555` (`createSSRApp(ssrContext)` per request).

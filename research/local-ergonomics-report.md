# Local mutation ergonomics: the per-call `pending`, and the docs it unblocked

Closes the two loose ends `research/pokedex-local-report.md` left behind (§2.3 and §8), on
`slice/contracts` at `caa0b48` plus the parent's `packages/local` confirmation fix. Scope:
`packages/local/**`, `apps/pokedex/src/pages/[[id]].vue`, one app test, `docs/**`,
`docs/.vitepress/config.ts`.

## 1. The pending shape

**Decision: a second entry point.** `useLocalMutation()` in `@flamme/local/vue` returns a
setup-level handle, `{ mutate, pending, result }`, and the local mutation path now has the shape
`useMutation` already has (`packages/vue/src/mutation.ts`: `mutate` plus
`pending: ComputedRef<boolean>` over an in-flight counter):

```ts
export interface LocalMutationHandle {
  mutate(
    artifact: Artifact<'mutation'>,
    options: LocalMutateOptions,
  ): Promise<LocalMutationOutcome>;
  /** A call made through this handle has not returned its outcome yet. */
  readonly pending: ComputedRef<boolean>;
  /** The outcome of the last call made through this handle, or `null`. */
  readonly result: ShallowRef<LocalMutationOutcome | null>;
}
```

Why this one and not "the promise carries a `pending`":

* **The call site.** The handle is created once in `<script setup>`, so its refs are top-level
  bindings and the template unwraps them: `const { mutate, pending: favoritePending } =
  useLocalMutation()` and `:favorite-pending="favoritePending"`. A promise that carried a ref could
  only be obtained *inside* the click handler, so a component would have to keep the in-flight
  promise in its own `shallowRef` and write `favorite?.pending.value ?? false` in the template:
  strictly more state than the `mutationPending` ref it is supposed to delete.
* **Precedent.** `useMutation` has returned exactly this handle shape all along; the local one now
  reads the same at a call site, which is what a reader of the tutorial will expect.
* **Nothing breaks.** `local.mutate()` on the store still returns a plain
  `Promise<LocalMutationOutcome>`, and `useLocalFirst().mutate` is untouched, so the 91 tests that
  existed before this change and every non-component caller stay as they were.

The semantics are what the report asked for: `pending` is `true` between a call through **this**
handle and that call's outcome. `confirmed` and `parked` end it, and so does `queued` — an entry
that settled as `queued` belongs to the queue from then on, which is where `status.pending` counts
it. It counts only calls made through this handle, so a delivery pass of another entry (a reconnect
replay, a backoff retry, an entry queued ahead of this one) never lights it up. The two queue-wide
signals are deliberately not reused: `status.syncing` is a whole delivery pass and
`status.pending` is the queue's count.

`useLocalMutation` is a new public export, so `packages/local/test/exports.test.ts` (the file whose
stated job is to make a new export a deliberate act) moves from three `@flamme/local/vue` names to
four.

## 2. The test that proves it

`packages/local/test/vue.test.ts`, new `describe('the local mutation handle')`, 3 tests. The
transport is held open by a scripted `ToggleFavorite` answer, so "in flight" is a real, observable
state and not a timing race:

```ts
const first = mounted.app.runWithContext(() => useLocalMutation());
const second = mounted.app.runWithContext(() => useLocalMutation());

// the first call's entry is the queue head, so this call's delivery is the one on the wire
const delivery = first.mutate(toggleFavoriteArtifact(), { variables: { id: 1 }, optimistic: togglePayload(true) });
await flushQueue();
expect(gate.arrived()).toBe(true);
expect(first.pending.value).toBe(true);

// the second call queues behind it: its own call is over while the first is still delivering
const queued = await second.mutate(toggleFavoriteArtifact(), { variables: { id: 2 }, optimistic: togglePayload(true) });
expect(queued.status).toBe('queued');
expect(second.pending.value).toBe(false);
expect(harness.local.status.pending).toBe(2);
expect(harness.local.status.syncing).toBe(true);
expect(harness.local.queue).toHaveLength(2);
```

Two queued mutations on the same document, and while a delivery pass is running:
`status.pending === 2` and `status.syncing === true`, yet `pending` is `true` only on the handle
whose call has not settled. The second call's `pending` is `false` while its entry is still in the
queue — that is the "does not fire for delivery passes of other entries" property. Then the gate is
released, the delivery confirms, `first.pending` goes `false`, the queue drains the second entry, and
`second.pending` is still `false`: the replay of an entry nobody is awaiting never lights a handle.

The second test is the parked case: a GraphQL error resolves the call, so `handle.pending` is
`false`, `handle.result` is that outcome, and the entry is where the app reads it instead —
`status.pending === 1`, `queue[0].artifact.name === 'ToggleFavorite'`, `status.error.message === 'the
species does not exist'`; `retry()` confirms it and the handle still reports `false`. The third test
is the same "no store found" error `useLocalFirst` throws.

```text
 ✓ |local| packages/local/test/vue.test.ts > the local mutation handle > throws without the plugin 1ms
 ✓ |local| packages/local/test/vue.test.ts > the local mutation handle > reports pending only for the call whose own delivery is in flight 9ms
 ✓ |local| packages/local/test/vue.test.ts > the local mutation handle > reports a parked call as settled, with its entry left in the queue 3ms
      Tests  10 passed (10)
```

## 3. The app diff

`apps/pokedex/src/pages/[[id]].vue`: the local `mutationPending` ref and the `try`/`finally` are
gone; the star binds the handle's own `pending`.

```diff
-import { useLocalFirst } from '@flamme/local/vue';
+import { useLocalFirst, useLocalMutation } from '@flamme/local/vue';
@@
-const { mutate, online, pending } = useLocalFirst();
+const { online, pending } = useLocalFirst();
+const { mutate, pending: favoritePending } = useLocalMutation();
 const mutationError = shallowRef<string | null>(null);
-const mutationPending = shallowRef(false);
@@
-  mutationPending.value = true;
-  try {
-    const outcome = await mutate(toggleFavoriteDocument, {
-      variables: { id: current.id },
-      optimistic: {
-        toggleFavorite: { species: { id: current.id, favorite: !current.favorite } },
-      },
-    });
-    if (outcome.status === 'parked') {
-      mutationError.value = outcome.error.message;
-    }
-  } finally {
-    mutationPending.value = false;
+  const outcome = await mutate(toggleFavoriteDocument, {
+    variables: { id: current.id },
+    optimistic: {
+      toggleFavorite: { species: { id: current.id, favorite: !current.favorite } },
+    },
+  });
+  if (outcome.status === 'parked') {
+    mutationError.value = outcome.error.message;
   }
@@
-      :favorite-pending="mutationPending"
+      :favorite-pending="favoritePending"
```

Net: one ref and one `try`/`finally` deleted from the page, and the star's disabled state now comes
from the library. The report's "only new plumbing" line is gone from the app entirely.

`apps/pokedex/README.md` had one stale row in its "what it cost" table (`const { mutate, online,
pending } = useLocalFirst()`); it now names both handles and the star's `favoritePending`.

One test was added, because "the star's disabled behaviour must not regress" was not covered by any
app test: `apps/pokedex/test/local-first.test.ts` gains `the star's own call > disables the star
while its write is in flight, and re-enables it when it is confirmed`. It holds the toggle's answer
open, asserts `#favorite` is disabled and that the request has not reached the server, then releases
it and asserts the star is enabled and filled again. The file is now 8 tests, the app 156 (155 + 1).

```text
 ✓ |pokedex-app| test/local-first.test.ts > the star's own call > disables the star while its write is in flight, and re-enables it when it is confirmed 53ms
      Tests  8 passed (8)
```

## 4. The docs edits

### `docs/local-first.md`

* **"Writing locally", after the outcome table**: the confirmed-payload paragraph. The parent's draft
  had the order of operations backwards ("...and only then is the entry's optimistic layer dropped");
  the code drops first. `#confirm` calls `#rebuild(write)`, which drops every local layer, *then* runs
  `write` (`writeDocument` + `applyOperations(…, baseLayer())`), *then* re-derives the still-queued
  entries on top (`packages/local/src/store.ts`). The published text states that order and why it is
  the rule: `ListHandle.toggle` computes the next membership from the stack-resolved ids, so applying
  the operation under a live optimistic layer computes the inverse of the confirmed state and empties
  the list.
* **"Queue rules", first bullet**: the one sentence — a parked entry's replay applies its response
  exactly like any other confirmation, list operations included (`retry()` → `flush()` → `#drain()` →
  `#confirm`).
* **New "The pending of a component's own call"** in "Writing locally", since the API section now has
  a second mutation entry point: the snippet, what `pending`/`result` mean, and the explicit contrast
  with `status.pending`/`status.syncing`. "Sync status" gains a cross-reference to it.

### `docs/tutorial-pokedex.md`

* **The mutation snippet and the paragraph after it.** Before:

```ts:src/pages/[[id]].vue
const { mutate, pending } = useMutation(toggleFavoriteDocument);
const mutationError = shallowRef<string | null>(null);

async function toggleFavorite(): Promise<void> {
  const current = species.value;
  if (current === null) return;
  mutationError.value = null;
  try {
    await mutate({
      variables: { id: current.id },
      optimistic: {
        toggleFavorite: { species: { id: current.id, favorite: !current.favorite } },
      },
    });
  } catch (error) {
    mutationError.value = error instanceof Error ? error.message : 'the favourite could not be saved';
  }
}
```

  After (the page's real code, written after step 1, so it shows the handle and not a local ref):

```ts:src/pages/[[id]].vue
const { online, pending } = useLocalFirst();
const { mutate, pending: favoritePending } = useLocalMutation();
const mutationError = shallowRef<string | null>(null);

async function toggleFavorite(): Promise<void> {
  const current = species.value;
  if (current === null) return;
  mutationError.value = null;
  const outcome = await mutate(toggleFavoriteDocument, {
    variables: { id: current.id },
    optimistic: {
      toggleFavorite: { species: { id: current.id, favorite: !current.favorite } },
    },
  });
  if (outcome.status === 'parked') mutationError.value = outcome.error.message;
}
```

  The paragraph after it now describes the local behaviour (queue, replay, `{ status: 'parked',
  error }` instead of a rejection) and what `favoritePending` is. The old paragraph's claims about
  `useMutation` (layer resolved, `stale` on failure, rejection) described a call the page no longer
  makes and are documented on the cache page instead.
* **Last "Wrapping up" bullet**: "The app is being wired to `@flamme/local` …" replaced with the
  local-first summary the report supplied (the page still calls `usePageQuery()`, the components
  still declare their fragments, only the mutation call and one banner are new).
* **"Trying it offline"**, a new `###` at the end of "Running it", with the report's five steps and
  the honest caveat about a service-worker-less app.

### `docs/README.md` — deleted

It was the pre-VitePress landing page: an unrendered duplicate (`srcExclude`d) with the old hero
copy and old examples. `docs/index.md` is the landing page (`hero: true` in
`docs/.vitepress/site.mjs`), so the file is gone and `docs/.vitepress/config.ts` no longer appends
`'README.md'` to `srcExclude` (the comment there was corrected too). Verified: `/README` is a 404 on
the built site.

Two legacy files still name `docs/README.md` and neither is run by any script:
`docs/site/build.mjs` (the pre-VitePress generator, superseded by `vitepress build docs`) and
`docs/site/port-content.mjs` (the one-shot migration that created `index.md`). They were not edited;
`git grep build.mjs` finds no invocation outside the research reports.

## 5. Gates

`moon run local:lint local:typecheck local:test local:build pokedex:lint pokedex:typecheck
pokedex:test pokedex:build pokedex:build-vize --concurrency 1 --force` → **exit 0, 17 tasks
completed**:

```text
local:test |  Test Files  9 passed (9)
local:test |       Tests  94 passed (94)
local:test | All files    |   97.11 |    89.19 |   96.39 |   97.26 |
local:lint | Found 0 warnings and 0 errors.
pokedex:lint | Found 0 warnings and 0 errors.
pokedex:test |  Test Files  15 passed (15)
pokedex:test |       Tests  156 passed (156)
pokedex:test | All files          |   98.72 |    89.85 |      99 |   98.68 |
pokedex:build-vize | dist-vize/assets/index-CFOwXj-s.js   232.42 kB │ gzip: 75.80 kB
pokedex:build | dist/assets/index-DTcdsFjW.js   226.58 kB │ gzip: 74.89 kB
Tasks: 17 completed
```

`moon run :lint :typecheck :test :build --concurrency 1 --force` → **exit 0, 38 tasks completed**
(no coverage-lock collision this run). Totals: core 316, runtime 491, vue 102, router 147, vite 137,
cli 119, effect 74, local 94, pokedex 156 → **1636 tests** (the 1632 baseline + 3 new package tests +
1 new app test).

`pnpm docs:site` (api-rows `--check`, `vitepress build docs`, `checks.mjs`) → **exit 0**:

```text
api-reference.md matches the packages (551 rows)
build complete in 5.87s.
ALL CHECKS PASSED        (679 ok lines)
```

Served with `npx vitepress preview docs --port 4185 --outDir docs/site/dist` (managed background
job, restarted after the rebuild):

```text
200 /
200 /tutorial-pokedex
200 /local-first
200 /index.html
404 /README
```

and the changed pages carry the new content: `tutorial-pokedex.html` has `useLocalMutation` (3),
`favoritePending` (3), "Trying it offline" (2) and "only the mutation call and one sync banner are
new" (1) with the old `useMutation(toggleFavoriteDocument)` snippet gone; `local-first.html` has
"The pending of a component's own call", the anchor `#the-pending-of-a-components-own-call`, the
confirmed-payload paragraph and the queue sentence.

## 6. Unresolved

* An agent committed this change set as `1d041a0` while the gates were running; the only file left
  uncommitted is this report, and its last edits are wording.
* `docs/site/build.mjs` / `port-content.mjs` still name the deleted `docs/README.md` (dead code, no
  invocation anywhere; deleting them is a separate cleanup).
* The legacy generator's `PAGES` hero entry is another reason nothing should resurrect it: the
  VitePress site is the one `pnpm docs:site` builds.
* Formatting: the two `packages/local` files were run through `prettier --write`, because the only
  violations in them were this change's lines (the two long `mutate` signatures and the widened
  import) plus their pre-existing twins; both are clean now and nothing added there is a new
  violation. `apps/pokedex/src/pages/[[id]].vue` (the tab-indented `graphql()` template) and
  `packages/local/test/exports.test.ts` (an untouched `expect`) still fail `prettier --check` on
  lines that already failed at `caa0b48`, and were left alone rather than mixing a formatting pass
  into this diff.

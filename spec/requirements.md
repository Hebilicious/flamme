# Requirements and acceptance criteria

Derived from the user's brief. Every requirement has an ID so slice reviewers can trace
implementation and tests back to it. `spec/spec.md` defines the design; this file defines
what "done" means.

## R1 Toolchain and repository

- **REQ-1.1** A monorepo managed by **proto** (toolchain), **moon** (task runner), **pnpm** (workspace).
- **REQ-1.2** TypeScript only. No hand-written `.js`/`.mjs`/`.cjs` source files in packages we own.
- **REQ-1.3** TDD red-green: each behavioral slice lands with a failing test first (visible in the slice
  branch history as a `test:` commit preceding the `feat:` commit), tests fail for the right reason,
  then pass.
- **REQ-1.4** `moon run :lint`, `moon run :typecheck`, `moon run :test`, `moon run :build` all pass at
  every merge into `integration`.
- **REQ-1.5** Strict TypeScript: `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`,
  `verbatimModuleSyntax`. No `any` in public API types (enforced by rule or review).

## R2 Library capability (the Houdini-equivalent core)

- **REQ-2.1** Compiler-first: GraphQL documents written in application code are extracted at build
  time and compiled into artifact modules, exactly as Houdini does for Svelte.
- **REQ-2.2** Fragments are first-class: a fragment is a unit of data dependency declared next to the
  component that consumes it, it is colocated, reusable across parents, and can carry its own
  arguments, cache directives, and nested fragments.
  - *v1 limitation (orchestrator decision):* pagination **on a fragment** (`@paginate` inside a
    fragment body) is rejected at compile time with a documented diagnostic, and the
    `<Name>_Pagination_Query` artifact naming is reserved for it. Pagination on query fields is fully
    supported (REQ-2.7). The example paginates in the query in both of its branches, so PoC fidelity
    is unaffected. Recorded in `spec/spec.md` §14.
- **REQ-2.3** Fragment masking is enforced at **runtime**, not only in the type system: a parent
  cannot read fields it did not select, even if the field is present in the cache payload.
- **REQ-2.4** Normalized cache keyed by type + id, with a `@key` escape hatch, fragment-granular
  subscriptions, and no over-invalidation.
- **REQ-2.5** Query lifecycle: fetching/partial/stale/error states, request deduplication, abort on
  teardown, automatic refetch on cache invalidation.
- **REQ-2.6** Mutations with optimistic responses and cache mutations (`insert`, `remove`, `delete`,
  `toggle`, `modify`) that roll back on error.
- **REQ-2.7** Cursor pagination (`@paginate`-equivalent) with `loadNextPage`, list appending without
  refetching the whole list, and `pageInfo`.
- **REQ-2.8** End-to-end type safety: generated `$result`/`$input` types derived from the schema and
  the document, with correctly typed variables, inputs, and union/interface narrowing.
- **REQ-2.9** Plugin/extension seam: the compiler and runtime must be extensible (adapters for
  different frameworks, transports, and schema sources) without forking.

## R3 Vue integration

- **REQ-3.1** Idiomatic Vue 3 composables for queries, fragments, mutations, and pagination that work
  in `<script setup>` and in plain setup functions.
- **REQ-3.2** Reactivity must be granular: a change to one fragment instance must not re-render
  unrelated components.
- **REQ-3.3** Correct teardown: unmounting a component unsubscribes from the cache; `effectScope`
  aware; no leaked listeners in tests.
- **REQ-3.4** SSR-safe: no cross-request state leakage; the cache can be serialized into the payload
  and hydrated on the client.
- **REQ-3.5** Integrates naturally with **Vize** (design must state the exact seam; if Vize exposes no
  seam, the spec must say so and define the fallback).

## R4 Ecosystem integration

- **REQ-4.1** Vue Router data loaders: a loader integration so a route can declare its query and get
  data during navigation, with the loader's reactive data kept in sync with the cache.
- **REQ-4.2** The query lifecycle layer uses **xstate** and/or **effect** if, and only if, the research
  verdict is positive; the decision and its evidence must be recorded in `spec/decisions.md`.
- **REQ-4.3** The evaluation of **rstore** as the reactive cache must be recorded with a definitive
  use/wrap/reimplement verdict and evidence.
- **REQ-4.4** Fragment-first ideas from gql.tada and graphql-codegen's client preset must be evaluated
  and the adopted/rejected ideas recorded.

## R5 Deliverables

- **REQ-5.1** `spec/spec.md`: the cohesive design, with the architecture, the IR, the artifact format,
  the cache model, the runtime lifecycle, the Vue API surface, and the compiler pipeline.
- **REQ-5.2** `spec/decisions.md`: every non-trivial decision with alternatives, evidence, and the
  chosen option.
- **REQ-5.3** Documentation: getting started, a fragment/colocation guide, the cache and directives
  reference, the loader/SSR guide, and an API reference. Runnable examples that are executed by tests.
- **REQ-5.4** A working PoC at `apps/pokedex` that replicates Houdini's Pokedex example in Vue:
  the same features, the same fragment structure, the same schema.
- **REQ-5.5** The PoC must actually run and be verified end to end (dev server + build + a browser
  smoke test or a headless equivalent), not merely typecheck.

## R6 Process

- **REQ-6.1** The orchestrator does not author implementation code; subagents do.
- **REQ-6.2** Each slice is reviewed by at least two independent reviewers (one correctness/spec,
  one adversarial) until no BLOCKER/MAJOR/MINOR findings remain.
- **REQ-6.3** Reviewers must be able to run the gates themselves; a slice is not "done" on the
  author's word.

## PoC acceptance test (the real Houdini example)

Verified from source: the example is **`HoudiniGraphql/intro`**, branches `svelte-final` (`146d8ea`) and
`react-final` (`ae3d20c`), not a directory in the Houdini repo. It is a **single-route app** (`/[[id]]`,
optional param defaulting to `1`) served by a **bundled toy GraphQL API** (`/graphql`) with a hand-written
schema and a committed 151-species dataset. The public PokéAPI GraphQL endpoint is not compatible. Details,
verbatim documents, and the SDL are in `research/pokedex-example-spec.md`.

The Vue port must let a user:

1. Open `/` (id 1) and see species name, dex number, flavour text, and front sprite; ids outside 1..151
   produce an error view (`No Pokémon found with id 152`).
2. Navigate prev/next species; the prev control is disabled at id 1.
3. See the evolution chain (up to 3 forms) with placeholders for missing forms.
4. Browse moves one per page with up/down arrows, seeing name, accuracy, power, PP, type, and learn method;
   already-fetched pages are not refetched and the arrows disable at the ends.
5. Toggle favourite with a mutation; the star updates optimistically and the favourites bar updates live
   **without refetching** via the mutation payload's list fragment.
6. See loading shimmers (not layout jumps) while any of the above is pending.
7. Navigate away and back with no duplicate network requests (dedupe + cache hit).

Fragment structure must match the original: `Info` selects `...SpriteInfo`, `...SpeciesPreview`,
`...MoveDisplay`; `SpeciesPreview` selects `...SpriteInfo`; `ToggleFavorite` carries the
`FavoriteSpecies_toggle` list fragment generated by `favorites @list(name: "FavoriteSpecies")`.
The directives used by the original (`@loading`, `@loading(count:)`, `@paginate(mode: SinglePage)`,
`@list(name:)`) must be supported, and cache keys must be configurable (`SpeciesMove: { keys: ["name"] }`).

Each behavior is covered by an automated test running against a mock network layer, plus one end-to-end
smoke test against the bundled API, and the app must build for production.

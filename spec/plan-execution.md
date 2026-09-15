# Execution plan (orchestrator-owned)

Goal: a Vue, compiler-first, fragment-first GraphQL client library in a proto + moon + pnpm
TypeScript monorepo, with a spec, documentation, and a working PoC that replicates Houdini's
Pokedex example. All implementation and review work is delegated to subagents.

## Phases

| #   | Phase                        | Deliverable                                    | Gate                                        |
| --- | ---------------------------- | ---------------------------------------------- | ------------------------------------------- |
| 0   | Recon                        | toolchain inventory                            | done                                        |
| 1   | Research (6 parallel agents) | `research/*.md`                                | each report reviewed for evidence quality   |
| 2   | Synthesis                    | `spec/spec.md`, `spec/decisions.md`            | reviewed by 1 adversarial reviewer          |
| 3   | Slices (1 branch each)       | code + tests per slice                         | lint + typecheck + test + 2 reviewers clean |
| 4   | PoC app                      | `apps/pokedex` replicating the Houdini example | runs, builds, e2e smoke test                |
| 5   | Documentation                | `apps/docs` (a Flamme app)                     | `docs-app:*` gates clean                    |
| 6   | Final audit                  | whole-repo adversarial review                  | no open findings                            |

## Branch strategy

- `main` holds the scaffold.
- `integration` is the assembly branch; slices merge into it.
- One branch per vertical slice: `slice/<name>`, branched from `integration`.
- Every slice: TDD (red test committed before green implementation), then `moon run :lint :typecheck :test`,
  then review, then merge into `integration`.

## Slice order (dependencies first)

1. `slice/compiler-ir` - GraphQL document IR, artifact generation, TS type emission.
2. `slice/runtime-client` - network layer, request dedupe, abort, subscriptions transport.
3. `slice/cache` - normalized cache, key maker, fragment subscriptions, optimistic layers.
4. `slice/vue-bindings` - composables: query/fragment/mutation/pagination, reactivity.
5. `slice/vite-plugin` - extraction of documents from `.vue`/`.ts` at build time, artifact emit, HMR.
6. `slice/router-loaders` - loader integration, plus the state-machine layer for query lifecycle.
7. `slice/pokedex` - the PoC app.

## Review protocol

Every slice is reviewed by at least two independent subagents that do not write the code:

- **Reviewer A (correctness/spec conformance)**: checks the code against `spec/spec.md` and the
  slice's stated contract, runs the tests, mutates code to confirm tests actually fail (mutation
  spot-check), reports findings.
- **Reviewer B (adversarial)**: assumes the slice is broken. Hunts for unhandled edge cases,
  race conditions, memory leaks (unsubscribed listeners), type-safety holes (`any`, unchecked
  casts), SSR hazards, and test theater (assertions that cannot fail).

Findings are reported as `[BLOCKER] | [MAJOR] | [MINOR] | [NIT]` with file:line and a concrete
reproduction. A slice is done only when both reviewers return zero BLOCKER/MAJOR/MINOR findings.
NITs are fixed or explicitly waived in `spec/decisions.md`.

## Quality gates (must pass on every slice)

```
moon run :lint
moon run :typecheck
moon run :test
moon run :build
```

## Delegation rules

- The orchestrator (me) writes only: this plan, `spec/*`, `apps/docs/*`, review dispatches, and
  integration/merge actions. All code, tests, research and review text come from subagents.
- No subagent may review its own work.
- Every subagent must run the gates it can run and paste real output.

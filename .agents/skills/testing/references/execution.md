# Execution

Moon runs the repository gate through `moon run root:check`. For focused development, use the affected project's existing Moon task or runner. Inspect its configuration to identify inputs, dependencies, generated files and outputs. A cached result counts only when those inputs match.

## Moon ownership

Declare producer tasks for consumed artifacts. Verify that the affected selection includes the proof when its inputs change. Use a focused Vitest project, a Rust integration test or the fixture's browser check for the behavior its runner observes.

## Test topology standard

- Seam boundaries are structural. Headless tests use a configuration without user-interface framework plugins or UI scanning; component evidence uses a dedicated configuration; generic headless targets select no component, browser or visual evidence, and a generated proof too slow for the focused loop has a target of its own.
- Component evidence runs a real browser and depends on no application server, port lease, or built bundle. Headless targets exclude its selection explicitly.
- A whole-browser suite takes a `mutex` only for a named exclusive runtime resource it shares with another suite; suites that share nothing run side by side.
- An input closure's entries are what its runner selects: the configuration's include list narrowed by the task's path filters, less its exclusions. The closure follows runtime imports only, so a type-only import selects nothing.
- A test depends on a build, generator, type check, or other task only when it consumes that task's output or requires a real ordering constraint. Fingerprint consumed artifacts through producer outputs instead of the producer's complete source closure.
- Independent test targets remain parallel. Reserve a mutex for a named exclusive runtime resource; a common mutex or dependency chain across unrelated headless targets is global serialization.

## Lifecycle

- **Development Verification:** the checks `$implement`'s Working state budgets:
  the focused selection and type check of what changed while authoring, and
  the format, lint and type-check runs it names once before Review. It is fast
  feedback, not proof the candidate is mergeable. For a rendered or interactive
  surface it includes one real-browser pass, which is also the review handoff.
  For task-input, dependency, and cache-metadata changes, use graph/hash
  inspection and the smallest existing probe. Full Release during authoring runs
  only on an explicit owner request, or on a `Release-fix` branch, which runs it
  on a reviewed head until green before integrating.
- **Candidate Verification:** run the repository gate in AGENTS.md on the reconciled head.
- **Documentation:** run doc-review and verify the referenced commands and links.
- **Release Verification:** verify the landing commit and any release workflows.

A red run is the verdict. Correct the cause and rerun `$integrate`. A failure that the candidate does not control is a defect in that proof: fix it under [the Waiting rule](../SKILL.md#waiting), as [problems a task finds](../../implement/SKILL.md#problems-a-task-finds) describes.

Finalize scoped edits, formatting, reconciliation, and commit structure before Candidate Verification; `$integrate` publishes exactly the tree it verified. Correct required Candidate or Release failures within the authorized scope, including necessary dependency repairs. Existing focused evidence remains valid when its inputs are unchanged.

A selection query establishes task reachability; inspect hashes and restored outputs separately to establish cache validity. Diagnose unexpected execution through that evidence while preserving every required Release gate.

## Artifact boundary

Put disposable output under `.tmp/`.

## Performance

Every test and hook deadline is a hang guard under [the Waiting rule](../SKILL.md#waiting), never a pace; timing is diagnostic. Fix lifecycle or ownership problems instead of masking them with sleeps, in-test retries, or disabled caching. Release acquired resources deterministically.

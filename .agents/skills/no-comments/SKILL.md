---
name: no-comments
description: "Spawn Comment Sicko to delete disallowed comments against AGENTS.md's strict comment rule (keeping only JSDoc/Rust doc blocks and tool directives), audit comment-only sweeps, and fix what deleted comments excused. Use before Review, when asked to remove or audit comments, or for a comment-only sweep."
metadata:
  internal: true
---

# No comments

Adapted from poteto's pstack `no-comments` skill. Spawn Comment Sicko, then act on
what it reports. Defer to its fresh perspective: it has not read the code with
the comments' author, so it is not persuaded by them.

[AGENTS.md](../../../AGENTS.md#comments) owns Flamme's strict comment rule: only
two kinds of comment are allowed, and nothing else:

- a JSDoc block (`/** ... */`) documenting a declaration or a file (and in Rust,
  `///` and `//!` doc blocks);
- a directive a tool reads (such as `// oxlint-disable-next-line`,
  `/* oxlint-disable ... */`, `// eslint-disable-next-line`,
  `/* eslint-disable ... */`, `// @ts-expect-error`, `// @vitest-environment`,
  `/* c8 ignore next */`, `/* @vite-ignore */`, `/* @__PURE__ */`,
  `/// <reference types="..." />`, or a shebang).

Every other comment (`//` explanations, `/* ... */` notes, commented-out code,
section banners, change history, trailing inline comments) is deleted, never
reworded. Code, names, types, and structure carry the meaning; a rule that needs
prose belongs in `spec/spec.md` or `apps/docs/content/`, while declaration or
module documentation belongs in a JSDoc or Rust doc block.

## Scope

Use the caller's files or diff. Otherwise use the task's change set:
`git diff $(git merge-base HEAD main)` plus
`git ls-files --others --exclude-standard`.

Never touch:

- generated compiler and fixture trees (`*.golden`,
  `apps/docs/src/proofs/fixtures/**`, `.flamme/**`);
- captured external reference material (`research/**`);
- lock files, build artifacts, and output directories (`pnpm-lock.yaml`,
  `Cargo.lock`, `node_modules`, `target/`, `dist/`, `dist-vize/`, `coverage/`);
- Markdown files (prose, not comments; [`$doc-review`](../doc-review/SKILL.md)
  and [`$unslop`](../unslop/SKILL.md) govern them).

A file whose comments are emitted content is never in scope either, because its
comments end up in generated output: a template, scaffold, or example copied
verbatim into user projects, any file a skill or doc tells an agent to copy
(search `.agents/skills/` and the docs for "copy"), and any file whose comment
text a tool copies into its output or renders. Reading a file to parse, analyze,
or hash its code does not count; a single tool directive in regular source code
is protected by the keep-list rather than skipping its whole file.

## Steps

1. Before spawning, record the exact state of the worktree, untracked files
   included, so step 3 can verify only comments changed:
   `git add -A && base=$(git write-tree)`.
   Then spawn one subagent on the task's branch and worktree, named as such in
   its prompt. Its prompt is
   [`references/comment-sicko.md`](references/comment-sicko.md) verbatim, then
   the scope. For a scope over a few hundred comment lines, split it by
   directory into disjoint file sets and spawn one subagent per set in parallel,
   each with the same prompt and its own set.
2. Inspect each report and `git diff`. Reject:
   - edits to anything but comments,
   - files outside the scope or inside skipped trees,
   - a deleted comment the keep-list in
     [`references/comment-sicko.md`](references/comment-sicko.md) protects,
   - a `MUST KILL` flag whose reason misstates the code,
   - a flag that treats deliberate code as guilty.
     A reshape flag on a surprise in Flamme's code stays actionable, and its
     disallowed comment stays deleted. A keep survives only when it meets a
     keep-list clause in
     [`references/comment-sicko.md`](references/comment-sicko.md); a kept tool
     suppression (`oxlint-disable*`, `eslint-disable*`, `@ts-expect-error`,
     `@ts-ignore`, `@ts-nocheck`, `c8 ignore`) must name the deliberate negative
     test or documented tool constraint it satisfies (otherwise it stays intact
     only until step 4 removes it alongside its underlying fix). Before
     accepting a thin `IMPORTANT` or `do not remove` kill or suppression keep,
     read the symbol's callers and its history (`git log -S '<symbol>'`). An
     ambiguous kill stays deleted; a refuted or still-ambiguous non-suppression
     keep is deleted. Revert and rerun a rejected report once with the failure
     named. A second rejection is reported open and fails this skill.
3. Prove that the comment pass changed only comments: read `git diff $base`,
   format touched files (`pnpm exec oxfmt <files>` or `moon run root:format`,
   and `cargo fmt` for touched Rust crates), then run the affected checks
   (`moon run <project>:lint`, `moon run <project>:typecheck`,
   `moon run root:format-check`, and `cargo clippy` / `cargo fmt --check` when Rust files
   changed). A whitespace-only reflow from a formatter is expected; any other
   code change in `git diff $base` is a rejected report.
4. Act on accepted flags and sweeps:
   - **Comment-only sweep** (a scope of whole directories or the repository, or
     one asked for as a sweep): delete disallowed comments and nothing else. It
     ships alone, and its accepted `MUST KILL` flags — including removing any
     active suppression that hides a live lint, type, or coverage failure — go
     into a branch stacked above it ([`$gh-stack`](../gh-stack/SKILL.md))
     alongside their underlying fixes, one concern per layer, never into the
     sweep's own pull request.
     [Problems a task finds](../implement/SKILL.md#problems-a-task-finds) names
     this exception. After the sweep, audit every deleted comment with
     [`references/audit.md`](references/audit.md), one subagent per file set:
     its `Restore` findings go into the sweep; its `Document`, `Encode`, and
     `Design` findings go where the flags go.
   - **Task change set**: fix each trivial accepted `MUST KILL` directly —
     delete a dead path, drop an unused parameter, use the real API, remove an
     unjustified suppression together with fixing the underlying bug, type
     error, or coverage gap, or rename the symbol so the deleted comment is
     unnecessary. Move any public rule that needs prose to `spec/spec.md` or
     `apps/docs/content/`, and put declaration or module documentation in a
     JSDoc or Rust doc block. When a fix needs a new shape, sketch it once for
     the accepted set with [`$codebase-design`](../codebase-design/SKILL.md),
     then implement the smallest root-cause fix in scope and remove every
     workaround it names. When the root cause is outside the scope, land the
     in-scope part and fix the rest in a branch of its own, as
     [problems a task finds](../implement/SKILL.md#problems-a-task-finds) says.
     A fix to code is Implementation work and takes
     [`$code-review`](../code-review/SKILL.md), even when the task started as
     Documentation.
5. A constraint comment (`do not remove`, `keep this wording`,
   `must stay in sync`) is always deleted. If code does not already enforce the
   constraint, encode it with the cheapest in-scope type, runtime check, test,
   or lint rule that holds on every run (in a sweep, put the encoding where step
   4 sends the flags). Offer the encoding and wait for approval when a human is
   present; unattended, encode only what the caller pre-approved. Without an
   encoding, keep the comment deleted and report the constraint open.
6. Report touched files, deletion count, restored comments, suppressions
   removed, reruns, any design sketch, fixes, encodings, doc moves, unenforced
   constraints, and other open work.

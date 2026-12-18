---
name: no-comments
description: "Audit and remove disallowed comments in a Flamme change against AGENTS.md's strict comment rule, keeping only JSDoc/Rust doc blocks and tool directives, and fixing any code clarity issues that deleted comments excused. Use before Review, when asked to remove or audit comments, or for a comment-only sweep."
---

# No comments

Enforce [AGENTS.md](../../../AGENTS.md#comments): only two kinds of comment are
allowed in Flamme, and nothing else:

- a JSDoc block (`/** ... */`) documenting a declaration or a file (and in Rust,
  `///` and `//!` doc comments);
- a directive a tool reads (`// oxlint-disable-next-line`,
  `// eslint-disable-next-line`, `// @ts-expect-error`,
  `// @vitest-environment`, `/* c8 ignore next */`, `/* @vite-ignore */`,
  `/* @__PURE__ */`, `/// <reference types="..." />`, or a shebang).

Every other comment (`//` explanations, `/* ... */` notes, commented-out code,
section banners, change history, trailing comments) is deleted, never reworded.
A rule that needs prose belongs in `spec/spec.md` or `apps/docs/content/`, not
in a code comment.

## Scope

Use the caller's files or diff. Otherwise use the task's change set:
`git diff $(git merge-base HEAD main)` plus
`git ls-files --others --exclude-standard`.

Never touch:

- generated compiler and fixture trees (`*.golden`,
  `apps/docs/src/proofs/fixtures/**`, `.flamme/**`);
- captured external reference material (`research/**`);
- build artifacts and vendored directories (`node_modules`, `target/`, `dist/`,
  `coverage/`);
- Markdown files (prose, governed by `$doc-review` and `$unslop`);
- files whose comments are emitted content (templates or scaffolds copied verbatim
  into generated user output).

## Steps

1. Inspect every added or modified code file in scope (including new files) for
   comments outside the two allowed forms. Delete every disallowed comment and
   collapse any extra blank line it leaves behind.
2. Audit tool suppressions (`oxlint-disable`, `eslint-disable`,
   `@ts-expect-error`): if a suppression hides a real bug or type error instead
   of a deliberate negative test or documented tool constraint, remove the
   suppression and fix the underlying code.
3. For a task's change set, fix any unclear name, dead path, or workaround that
   a deleted comment excused so the code speaks for itself without prose. Move
   any public rule that needs prose to `spec/spec.md` or `apps/docs/content/`.
4. For a comment-only sweep (a whole directory or repository), delete comments
   and nothing else in that PR:
   - before editing, record `git add -A && base=$(git write-tree)`;
   - after editing and formatting (`moon run root:format`, `cargo fmt`), inspect
     `git diff $base` to verify executable code and allowed directives are
     preserved (whitespace-only formatter reflows are expected);
   - put any code refactors or behavior fixes exposed by deleted comments in a
     stacked follow-up branch, never inside the sweep PR.
5. Run the affected lint and format checks (`moon run <project>:lint`,
   `moon run root:format-check`, and `cargo clippy` / `cargo fmt --check` when Rust files
   changed).
6. Report touched files, deleted comment count, any suppressions removed, and
   any follow-up code clarity fixes.

# Branch and handoff

- Do all work in a fresh branch or a fresh worktree. Create it before the first write: never work on the default branch, and never on a branch that already carries someone else's work. The handoff names the branch, and the worktree path when one is used.
- Create worktrees under `.worktrees/<branch>` (git ignores it). When the pull request merges or closes, remove its worktree (`git worktree remove .worktrees/<branch>`) and every other worktree you made for the task (a baseline, a comparison). Keep the branches.
- Every handoff MUST ALWAYS include a link to a pull request. Push the branch, open the PR (or reuse the branch's existing one) before handing off, and give its URL. A branch name, a commit hash, or a diff summary does not satisfy this rule; a handoff without a PR link is incomplete.

# Comments

Two kinds of comment are allowed, and nothing else:

- a JSDoc block (`/** ... */`) that documents a declaration or a file: a function, a type, an interface, a field, or the file's leading block, which is the module documentation. In Rust the doc forms are `///` and `//!`.
- a directive a tool reads: `// oxlint-disable-next-line`, `// eslint-disable-next-line`, `// @ts-expect-error`, `// @vitest-environment`, `/* c8 ignore next */`, `/* @vite-ignore */`, `/* @__PURE__ */`, `/// <reference types="..." />`, a shebang.

Every other comment is deleted, never reworded: `//` explanations, `/* ... */` notes, commented-out code, section banners, and change history (`used to`, `no longer`, `the fix`, what a review found). Code, names, types and structure carry the meaning; a rule that needs prose belongs in `spec/spec.md` or `apps/docs/content/`, where it is documentation instead of a comment. `eslint/no-inline-comments` fails the lint gate on a trailing comment.

Generated trees are compiler output and are never hand-edited: `*.golden`, `apps/docs/src/proofs/fixtures/**` (byte-compared against a fresh compile) and `.flamme/**`. `research/**` is captured external material and is left as it was written.

# Development workflow

Read the [specification](spec/spec.md) for the behavior you change. The [documentation](apps/docs/content/) describes the public API. Use the tools pinned by proto and the repository's pnpm and Moon tasks.

- Track every task in Quadratique. Use the [Quadratique skill](.agents/skills/quadratique/SKILL.md) to find or create the issue, claim it in its worktree, and record verification evidence.
- Use [implement](.agents/skills/implement/SKILL.md) for a change. Give each independently reviewable issue its own branch and PR. Use [gh-stack](.agents/skills/gh-stack/SKILL.md) for dependent PRs, with each layer based on the branch below.
- Use [testing](.agents/skills/testing/SKILL.md) to verify behavior and the [benchmark checklist](.agents/skills/benchmark-checklist/SKILL.md) for performance claims.
- Use [pr](.agents/skills/pr/SKILL.md) for the handoff and [integrate](.agents/skills/integrate/SKILL.md) after the maintainer accepts the change or asks for a merge.

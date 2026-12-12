# Branches and pull requests

- Do all work in a fresh branch or a fresh worktree. Create it before the first write: never work on the default branch, and never on a branch that already carries someone else's work. The handoff names the branch, and the worktree path when one is used.
- Create worktrees under `.worktrees/<branch>` (git ignores it). When the pull request merges or closes, remove its worktree (`git worktree remove .worktrees/<branch>`) and every other worktree you made for the task (a baseline, a comparison). Keep the branches.
- Every handoff MUST ALWAYS include a link to a pull request. Push the branch, open the PR (or reuse the branch's existing one) before handing off, and give its URL. A branch name, a commit hash, or a diff summary does not satisfy this rule; a handoff without a PR link is incomplete.

# Comments

Two kinds of comment are allowed, and nothing else:

- a JSDoc block (`/** ... */`) that documents a declaration or a file: a function, a type, an interface, a field, or the file's leading block, which is the module documentation. In Rust the doc forms are `///` and `//!`.
- a directive a tool reads: `// oxlint-disable-next-line`, `// eslint-disable-next-line`, `// @ts-expect-error`, `// @vitest-environment`, `/* c8 ignore next */`, `/* @vite-ignore */`, `/* @__PURE__ */`, `/// <reference types="..." />`, a shebang.

Every other comment is deleted, never reworded: `//` explanations, `/* ... */` notes, commented-out code, section banners, and change history (`used to`, `no longer`, `the fix`, what a review found). Code, names, types and structure carry the meaning; a rule that needs prose belongs in `spec/spec.md` or `apps/docs/content/`, where it is documentation instead of a comment. `eslint/no-inline-comments` fails the lint gate on a trailing comment.

Generated trees are compiler output and are never hand-edited: `*.golden`, `apps/docs/src/proofs/fixtures/**` (byte-compared against a fresh compile) and `.flamme/**`. `research/**` is captured external material and is left as it was written.

# Source of truth

Read [the specification](spec/spec.md), [the glossary](spec/glossary.md), and the [design decisions](spec/decisions.md) for the area you change. Update the [public documentation](apps/docs/content/) when behavior changes.

# Toolchain

Use the versions in `.prototools`. Use the repository’s pnpm scripts and Moon tasks. Check repository visibility before full verification. For this private repository, run `pnpm check` locally on the candidate and the landing commit. For a public repository, verify the workflow and runners, then use CI for full checks.

# Skills

Start with [Quadratique](.agents/skills/quadratique/SKILL.md) to find or claim the issue. Give each independently reviewable change one issue, branch and PR. Base dependent layers on the branch below and use [gh-stack](.agents/skills/gh-stack/SKILL.md). Link the issue in the PR and include its `Refs:` trailer.

Follow [implement](.agents/skills/implement/SKILL.md) from the first change through review and maintainer acceptance. It selects the playbook, code or documentation review, and QA handoff. Use [pr](.agents/skills/pr/SKILL.md) for the PR body and [integrate](.agents/skills/integrate/SKILL.md) for an authorized merge.

Use [testing](.agents/skills/testing/SKILL.md) for evidence, [model-with-state-machines](.agents/skills/model-with-state-machines/SKILL.md) for state and event behavior, and [statechart](.agents/skills/statechart/SKILL.md) to check safety invariants. Use [grill-with-docs](.agents/skills/grill-with-docs/SKILL.md) for a design interview, [writing-for-agents](.agents/skills/writing-for-agents/SKILL.md) for agent instructions, and [unslop](.agents/skills/unslop/SKILL.md) for human-facing prose.

Keep temporary work under the worktree’s ignored `.tmp/` directory. Remove the paths you create when finished.

We use Quadratique for issues: every task is an issue there. Use the `quadratique` skill (`.agents/skills/quadratique/SKILL.md`) for anything about tasks.

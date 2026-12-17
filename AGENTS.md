# Branches and pull requests

- The repository is `Hebilicious/flamme`, **PRIVATE** until the owner explicitly approves public launch. Never work directly on `main`: every change reaches `main` through a squash-merged pull request, with the pull request title as the commit on `main`.
- Do all work in a fresh branch or a fresh worktree created from an up-to-date `main`. Create worktrees under `.worktrees/<branch>` (git ignores it) and keep the main checkout clean. Remove the worktree (`git worktree remove .worktrees/<branch>`) and any temporary worktrees once the pull request merges or closes; keep the branches.
- **One issue = one branch and one pull request** (aligned with [`quadratique`](.agents/skills/quadratique/SKILL.md)). When working on multiple issues in one session, create a branch per issue — stacked with `gh-stack` if dependent, or from `main` if independent. When starting a subagent, tell it which branch and worktree it uses.
- **Semantic commit and pull request titles:** `type(scope): subject`, for example `fix(core): reject conflicting fragment arguments`. Allowed types are `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, and `revert`. The scope is required; add `!` after the scope for a breaking change. Commits carry no AI attribution.
- **Stack large or layered work with `gh stack`** ([`.agents/skills/gh-stack/SKILL.md`](.agents/skills/gh-stack/SKILL.md)): split dependent layers into one branch and one pull request per layer in one worktree. A branch starting from another unmerged branch is a layer of a stack: never open a pull request to `main` that holds the commits of another open pull request. Keep layers up to date by merging up, never rebasing. Link stacked pull requests on GitHub with `gh stack link` and merge with `gh stack merge <top pull request> --yes --squash`.
- Every handoff MUST ALWAYS include a clickable pull request URL. Push the branch, open the PR (or reuse the branch's existing one) before handing off, and give its URL along with the branch and worktree path. A branch name, commit hash, or diff summary does not satisfy this rule.
- Merge only after the owner accepts the work, or when the owner's current message says to merge without review (`implement`, `integrate`).
- **"Merge" is atomic:** the work is on `main` both locally and on `origin`. Merge the pull request and fast-forward the main checkout (`git -C <main-worktree> pull --ff-only origin main`) in one step — never stop halfway, and verify `main` and `origin/main` point to the same commit before reporting a merge as done. When the pull refuses, stop and tell the owner.
- Commit each finished change on its own; do not leave work uncommitted at the end of a task.

# Comments

Two kinds of comment are allowed, and nothing else:

- a JSDoc block (`/** ... */`) that documents a declaration or a file: a function, a type, an interface, a field, or the file's leading block, which is the module documentation. In Rust the doc forms are `///` and `//!`.
- a directive a tool reads: `// oxlint-disable-next-line`, `// eslint-disable-next-line`, `// @ts-expect-error`, `// @vitest-environment`, `/* c8 ignore next */`, `/* @vite-ignore */`, `/* @__PURE__ */`, `/// <reference types="..." />`, a shebang.

Every other comment is deleted, never reworded: `//` explanations, `/* ... */` notes, commented-out code, section banners, and change history (`used to`, `no longer`, `the fix`, what a review found). Code, names, types and structure carry the meaning; a rule that needs prose belongs in `spec/spec.md` or `apps/docs/content/`, where it is documentation instead of a comment. `eslint/no-inline-comments` fails the lint gate on a trailing comment.

Generated trees are compiler output and are never hand-edited: `*.golden`, `apps/docs/src/proofs/fixtures/**` (byte-compared against a fresh compile) and `.flamme/**`. `research/**` is captured external material and is left as it was written.

# Source of truth

- Read [the specification](spec/spec.md), [the glossary](spec/glossary.md), and the [design decisions](spec/decisions.md) for the area you change.
- **Keep docs and skills in sync:** Any change that adds, removes, or alters syntax, packages, CLI commands/flags, diagnostics, schemas, or documented behavior updates its owning docs (`README.md`, touched package `README.md`, `spec/spec.md`, `spec/glossary.md`, `apps/docs/content/`, and `apps/docs/src/` when homepage or surface summaries change) and matching skill under `.agents/skills/` in the same pull request (or a dedicated PR in the same stack), enforced by [`$implement`](.agents/skills/implement/SKILL.md#working) and [`$code-review`](.agents/skills/code-review/references/review.md#2-dispatch-one-reviewer).
- **Anti-ADR-slop rules (`spec/decisions.md`):**
  - Code, `spec/spec.md`, `spec/glossary.md`, `AGENTS.md`, and package READMEs own what Flamme does; never duplicate them in a design decision.
  - Never add a design decision to `spec/decisions.md` unasked. You may offer one in chat when a decision is hard to reverse, surprising without context, and resolves a real trade-off, but write nothing until the owner explicitly says yes.
  - Record only **why** the owner made the decision and which real alternatives were rejected — never session diaries, commit logs, benchmark scoreboards, WIP branch notes, or incident post-mortems.
- **Docs site verification (`apps/docs`):**
  - Before review of a docs site change (`apps/docs/`), open the built site (`pnpm docs:build && pnpm docs:serve`) at desktop and phone widths. Verify affected tabs and controls fit, and follow affected heading anchor links to verify the first click leaves the heading below any fixed header.
  - Cloudflare Workers Builds deployment to `hebilicious.workers.dev` and automatic PR deploy previews are wired in `FLM-50`. Once active, never hand off a docs site change without verifying the deploy preview of the latest commit and including its URL in the handoff, and verify the change on the deployed site after merge.

# Packages and releases

The release pipeline below is the target setup, becoming active once `FLM-45` (package rename to `@flamme-graphql/*`, manifests, tarball smoke check), `FLM-47` (root `LICENSE`, CI workflows), and `FLM-48` (`kazix.pkl`, `kazix` in `.prototools`, `.github/workflows/release.yml`) land. Until then, workspace packages remain private under `@flamme/*`.

- The target primary npm scope is `@flamme-graphql/*` (transitioning from `@flamme/*` in `FLM-45`).
- Once `FLM-45` and `FLM-47` land, each published package includes the repository `LICENSE` and is verified by a tarball pack-and-install smoke check so packages are tested in the exact form npm receives.
- Once `FLM-48` lands, releases use **Kazix** (`kazix.pkl`, `.kazix/notes/*.json`, `Hebilicious/kazix@v1` with `kazix-app` OIDC) and **npm Trusted Publishing** (OIDC + SLSA provenance, never an npm token in CI). Never edit published versions or `CHANGELOG.md` by hand; release by merging the Kazix release pull request. See [`npm-release`](.agents/skills/npm-release/SKILL.md).

# Toolchain

- Use the versions pinned in `.prototools` and `rust-toolchain.toml` (managed by `proto`). Never set `CARGO_TARGET_DIR` or `--target-dir`.
- Use the repository's Moon tasks (`moon run <project>:<task>`) and pnpm scripts (`pnpm check`, `pnpm docs:build`, `pnpm build:native`).
- Check repository visibility (`gh repo view --json visibility`) before full verification. While `Hebilicious/flamme` is **PRIVATE**, run `pnpm check` locally on the candidate and the landing commit. Once public, verify the GitHub Actions workflows and runners, then use CI for full checks and run focused tests locally.
- Never trick, weaken, or bypass a linter, type checker, or test check, and never raise a performance or size budget to make a change pass. Fix the underlying cause, or ask the owner before changing a budget. Disclose any verification failure encountered during implementation, even if a later run passed.
- Any pull request that deletes a test assertion includes a `## Deletion record` table in the pull request body as [`$pr`](.agents/skills/pr/SKILL.md#deletion-record) specifies.

# Skills

The skills live in [`.agents/skills`](.agents/skills); `.claude/skills` symlinks to `../.agents/skills` and `CLAUDE.md` symlinks to `AGENTS.md`.

- Start with [`quadratique`](.agents/skills/quadratique/SKILL.md) to find or claim the issue. Give each independently reviewable change one issue, branch, and PR; link the issue in the PR and end commits and the PR body with `Refs: FLM-<n>`.
- Follow [`implement`](.agents/skills/implement/SKILL.md) from the first change through [`no-comments`](.agents/skills/no-comments/SKILL.md) (Comment Sicko), review, [`razor`](.agents/skills/razor/SKILL.md) (Occam), and maintainer acceptance: every code PR runs both the Comment Sicko (`$no-comments`) and Occam (`$razor`) subagent passes before QA handoff. Use [`pr`](.agents/skills/pr/SKILL.md) for the PR title and body, [`gh-stack`](.agents/skills/gh-stack/SKILL.md) for stacked PRs, and [`integrate`](.agents/skills/integrate/SKILL.md) for an authorized merge.
- Use [`code-review`](.agents/skills/code-review/SKILL.md) for implementation review, [`doc-review`](.agents/skills/doc-review/SKILL.md) for documentation review, and [`no-comments`](.agents/skills/no-comments/SKILL.md) for Comment Sicko comment audits.
- Use [`testing`](.agents/skills/testing/SKILL.md) for tests and evidence, [`model-with-state-machines`](.agents/skills/model-with-state-machines/SKILL.md) for state and event behavior, and [`statechart`](.agents/skills/statechart/SKILL.md) to check safety invariants.
- Use [`npm-release`](.agents/skills/npm-release/SKILL.md) for Kazix release automation, npm Trusted Publishing, adding packages, or fixing failed publishes.
- Use [`grill-with-docs`](.agents/skills/grill-with-docs/SKILL.md) for a design interview, [`domain-modeling`](.agents/skills/domain-modeling/SKILL.md) for glossary and domain terms, [`prototype`](.agents/skills/prototype/SKILL.md) for throwaway prototypes, [`writing-for-agents`](.agents/skills/writing-for-agents/SKILL.md) for agent instructions, and [`unslop`](.agents/skills/unslop/SKILL.md) for human-facing prose.
- `principle-never-block-on-the-human` covers reversible work inside a task; it never covers a merge, which waits for the owner's acceptance.

Keep temporary work under the worktree's ignored `.tmp/` directory. Remove only the paths you create when finished.

We use Quadratique for issues: every task is an issue there. Use the `quadratique` skill (`.agents/skills/quadratique/SKILL.md`) for anything about tasks.

# Documentation

**You own the reader's understanding.** Prose that nothing runs: skills,
`AGENTS.md`, `CLAUDE.md`, `spec/`, ADRs in `spec/decisions.md`, comments.
Configuration, data files, and fixture text that something reads or executes are
Implementation work.

1. Name the kind of document the change is and where it lives, from [AGENTS.md](../../../../AGENTS.md)'s Source of truth and the layout in [README.md](../../../../README.md): user guides and live behavior in `apps/docs/content/`, vocabulary in `spec/glossary.md`, an owner-approved, owner-reviewed design decision in `spec/decisions.md` (never add a decision unasked; `spec/spec.md` is a frozen v1/alpha archive and captured material in `research/` is immutable), and agent instructions in `AGENTS.md` or `.agents/skills/`. Plans and session logs are never committed: they go under the task worktree's `.tmp/`, and what a reviewer needs goes in the pull request body.
2. Find the one file that owns the rule. Change it there, and replace any copy elsewhere with a pointer.
3. Write agent-facing prose with `$writing-for-agents` and human-facing prose with `$unslop`. A rule a check could enforce gets the check, not prose.
4. Every link, anchor and path the change names resolves, and every skill it names exists in `.agents/skills/`. The repository has no instructions check yet, so check them with a throwaway script under `.tmp/`; once a formatter exists, the format gate passes too.
5. `$no-comments` when the change touches comments.
6. Doc-review, then hand off for QA with the pull request; integrate with `$integrate` after acceptance.

**Reply:** what changed for the reader, the files that now own each rule, and the checks run.

---
name: implement
description: Implement a Flamme issue from acceptance criteria through a reviewed pull request.
---

Read the Quadratique issue, its linked PRs, and the affected specification and code. Check existing branches before starting a second implementation. State how a user can observe success and which command verifies it.

Work in the issue's worktree. Reproduce a reported bug on the base, fix its cause, and run the same check on the changed branch. For a public API change, update the affected specification, docs and fixture. Regenerate any derived files from their sources.

Review the diff against the acceptance criteria. Check that each changed execution path has evidence and that the solution preserves existing callers. Record the commands, results, and any unresolved decisions on the issue. Push the branch and hand off its linked PR.

For code changes, use [no-comments](../no-comments/SKILL.md) and [code-review](../code-review/SKILL.md). For instructions and documentation, use [doc-review](../doc-review/SKILL.md). The [eval playbook](playbooks/eval.md) describes a blinded comparison when a behavioral evaluation of instructions is requested.

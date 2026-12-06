---
name: code-review
description: Verify a Flamme implementation against its specification and issue before human review.
---

Give an independent reviewer the issue, acceptance checks, branch, base revision, worktree, and commands needed to run the change. For dependent PRs, identify each base. Ask the reviewer to run the public entry point, compare base and head, and check each criterion. Include duplicated logic and lost test coverage in the review.

Report findings with the file, observed result and expected behavior. Verify each finding and record its disposition. Recheck the changed behavior after a fix. Hand off the PR with the evidence and remaining decisions.

---
name: integrate
description: Verify and merge an accepted Flamme PR, update the local main branch, and close its Quadratique issue.
---

Confirm the PR head, base, issue and authorization. Fetch the default branch and reconcile changes. Regenerate compiler output and API documentation through their generators. Verify the merged result using the repository's full gate. For a stack, verify its top and merge the accepted layers in dependency order.

Preserve the issue trailer in the landing commit. Update the clean main checkout with a fast-forward pull. Verify the published tree and its checks, including any release workflows it starts. Record the evidence in Quadratique and confirm its final status. Remove task worktrees after their PRs land and retain the branches. Give the maintainer the PR link and verified default-branch revision.

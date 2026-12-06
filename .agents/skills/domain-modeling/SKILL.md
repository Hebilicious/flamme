---
name: domain-modeling
description: Clarify Flamme concepts, terminology and design decisions.
---

# Domain Modeling

Actively build and sharpen the project's domain model as you design. This is the *active* discipline: challenging terms, inventing edge-case scenarios, and writing the vocabulary and decisions down the moment they crystallise. (Merely *reading* the vocabulary is not this skill: that's a one-line habit any skill can do. This skill is for when you're changing the model, not just consuming it.)

## File structure

Use `spec/glossary.md` for terms, `spec/spec.md` for behavior, and `spec/decisions.md` for reviewed design decisions.

## During the session

### Challenge against the vocabulary

When the user uses a term that conflicts with the existing language, call it out immediately: for example, clarify whether “key” refers to a record ID or a field key.

### Sharpen fuzzy language

When the user uses vague or overloaded terms, propose a precise canonical term. "You're saying 'task': do you mean the Quadratique issue or the claim on it? Those are different things."

### Discuss concrete scenarios

When domain relationships are being discussed, stress-test them with specific scenarios. Invent scenarios that probe edge cases and force the user to be precise about the boundaries between concepts.

### Cross-reference with code

When the user states how something works, check whether the code agrees. If you find a contradiction, surface it: "Your code releases a claim when its worktree is removed, but you just said a claim only ends when the issue closes. Which is right?"

### Update the vocabulary inline

When a term is resolved, write it down right there, in the same change, where it lives. Don't batch these up: capture them as they happen.

Use the existing glossary table.

A glossary section should be totally devoid of implementation details. Do not treat it as a spec, a scratch pad, or a repository for implementation decisions. It is a glossary and nothing else.

### Offer decisions sparingly

Only offer to record a decision when all three are true:

1. **Hard to reverse**: the cost of changing your mind later is meaningful
2. **Surprising without context**: a future reader will wonder "why did they do it this way?"
3. **The result of a real trade-off**: there were genuine alternatives and you picked one for specific reasons

If any of the three is missing, skip it. Only the owner decides; record the owner's decision as a reviewed entry in `spec/decisions.md` following its existing format. Record **why** the decision was made and what alternatives were rejected; never duplicate what the code or spec already states, and never use an ADR as a commit log, benchmark scoreboard, WIP branch status diary, or incident post-mortem.

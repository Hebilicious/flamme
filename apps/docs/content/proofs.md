---
title: "Proofs"
group: "Operating"
order: 8
slug: "proofs"
---

# Proofs

Every claim on this site that a reader can act on is written next to a check. A check is an ordinary
function in `apps/docs/src/proofs/checks/`; the page runs it in your browser when you press **Run
check**, and the same function runs in CI:

```bash
moon run docs-app:test          # every registered check, in jsdom
pnpm --filter @flamme/docs run checks   # the same, one file, no coverage
```

A check is not a test double. It builds a client the way the app builds its own, with the app's own
transport and the app's own local-first store, and it reports what it observed next to what the claim
says it should observe. If the observation and the claim disagree, the check fails on the page and in
CI, from the same source line.

The three proofs below cover the three surfaces a reader is most likely to doubt: the cache, the
offline queue, and fragment masking.

```proof
id: warm-cache-paints
claim: A warm cache paints a page with zero requests.
check: warm-cache-paints
expected: The second client answers with the same title as the first and its transport recorded 0 requests.
```

```proof
id: offline-write-replays-once
claim: An offline write survives a reload and replays exactly once.
check: offline-write-replays-once
expected: The write is queued with its optimistic note while offline, the queue still holds it after the reload, and the server records exactly one write after it drains.
```

```proof
id: masked-read-hides-parent-fields
claim: A masked read cannot see the fields its fragment does not name.
check: masked-read-hides-parent-fields
expected: The child fragment reads `slug`, and `title` - which the parent document selected - is absent from the masked object.
```

## What the button does

Pressing **Run check** calls the named function with a *host*: the app's own client when it has one,
plus a factory that builds isolated clients the way `src/client.ts` builds them. What the host does
not expose is the cache, the queue or the request log of the client a check wants to isolate, which
is why a check is honest about the number of requests it measured: the transport it counts is the
transport the app ships.

## Why the checks live in the app

The claims on this page are about this app: its documents, its transport, its schema, its store. A
check that lived beside the prose would drift the moment a document changed. These live in the app
that is being described, so a rename breaks the build, not the reader's trust.

---
title: "Overview"
group: "Start here"
order: 1
slug: "index"
---

This site runs on Flamme. Follow a request from the router into the cache, then run the linked
checks against the same client.

## No request waterfall

For a route like this one, the compiler combines the layout and page queries into one operation.
The deepest matched route loads both selections. A child that reads a fragment gets its data from
the cache without another request.

[Run the navigation check](/routing#proof-one-composed-request-per-navigation) to see which
operation the router sent and what happens when you visit the same page again.

::: note When queries cannot merge
If two documents need different arguments for the same response key, the compiler warns and
keeps a loader for each document. [Routing and route loaders](/routing#what-a-navigation-issues)
covers the other cases.
:::

## Local first

The cache is what the app reads, and in local-first mode it is durable. `createFlamme({ local })`
builds a store beside the client, and `await flamme.ready` restores the snapshot before the router
exists, so a warm load paints from the device and sends nothing. A write made offline is applied to a
cache layer immediately, queued in the same call, and replayed exactly once when connectivity
returns. `useMutation` is local-first once the store is installed; the call itself does not change.

[Local-first](/local-first) is the wiring and [Cache](/cache) is the layer stack.
[A warm cache paints with zero requests](/cache#proof-warm-cache-paints) and
[an offline write replays once](/local-first#proof-offline-write-replays-once) run on those pages.

## End-to-end type safety

- A URL segment becomes a GraphQL variable by name and type. The generated record carries
  `{ variable: 'id', param: 'id', coercion: 'int' }`, so `/pokemon/1` reaches the document as the
  number `1`, not the string `"1"`.
- Each document compiles to an artifact with generated types: `$result` for what a read returns,
  `$input` for its variables, `$key` for a fragment reference.
- A fragment reference is a prop type, not a copy of the data. The child declares the fields it
  reads, and a field the fragment does not name stops the build instead of arriving as `undefined`.
- The cache read is the rendered value. A later write updates the same component with no refetch and
  no cast.

[Types](/types) is the generated surface, [Fragments](/fragments) is masking, and
[the masked-read check](/types#proof-vue-tsc-rejects-masked-field) is the compile error the build
stops on.

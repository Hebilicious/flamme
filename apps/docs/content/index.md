---
title: "Overview"
group: "Start here"
order: 1
slug: "index"
---

Three properties carry the design. The landing page links each one to the check that decides it.

## No request waterfall

A route declares its documents, and a navigation runs every matched record's loader in one pass: the
layout's document, the page's document and a route group's document are in flight together. A
fragment child reads the cache rather than the network, so a page with five fragment children is
still one request per document. A second visit to the same route sends nothing.

[Routing and route loaders](/routing) is the convention and the generated table.
[The navigation check](/tutorial-pokedex#proof-one-request-per-navigation) is the count a browser
observes: one request per document in the route's chain, and zero on the way back.

::: note Landing
One composed request per navigation. Today a navigation issues one request per document, together
rather than chained; composing them into a single HTTP request is in progress.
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

---
title: "Overview"
group: "Start here"
order: 1
slug: "index"
---

# Flamme

Flamme is a compiler-first GraphQL client for Vue. The compiler turns every document into a typed
artifact before the app runs, a navigation fetches the documents its route declares, and components
read the result from a normalized cache. No document is parsed in the browser.

Three properties carry the design. Each one has a check on this site that you can press.

## No request waterfall

A route declares its documents, and the navigation runs every matched record's loader in one pass. The
layout's document, the page's document and a route group's document are in flight together rather
than one after the other, and a fragment child reads the cache rather than the network, so a page with
five fragment children is still one request per document. A second visit to the same route sends
nothing.

[Routing and route loaders](/routing) is the convention and the generated table;
[the navigation check](/tutorial-pokedex#proof-one-request-per-navigation) is the count a browser
observes: one request per document in the route's chain, and zero on the way back.

::: note Landing
One composed request per navigation. Today a navigation issues one request per document, together
rather than chained; composing them into a single HTTP request is in progress.
:::

## Local first

The cache is the state the app reads, and in local-first mode it is also durable. `createFlamme({ local })`
builds a store beside the client, and `await flamme.ready` restores the snapshot before the router
exists, so a warm load paints from the device and sends nothing. A write made offline is applied to a
cache layer immediately, queued in the same call, and replayed exactly once when connectivity
returns. The mutation call does not change: `useMutation` is local-first when the store is installed.

[Local-first](/local-first) is the wiring, [Cache](/cache) is the layer stack, and two checks run on
the pages: [a warm cache paints with zero requests](/cache#proof-warm-cache-paints) and
[an offline write survives a reload and replays once](/local-first#proof-offline-write-replays-once).

## End-to-end type safety

One chain, typed at both ends:

- A URL segment becomes a GraphQL variable by name and type. The generated record carries
  `{ variable: 'id', param: 'id', coercion: 'int' }`, so `/pokemon/1` reaches the document as a
  number, not as the string `"1"`.
- Each document compiles to an artifact with generated types: `$result` for what a read returns,
  `$input` for its variables, `$key` for a fragment reference.
- A fragment reference is a prop type rather than a copy of the data. The parent holds a reference,
  the child declares the fields it reads, and a field the fragment does not name is a type error
  rather than `undefined` at runtime.
- The cache read is the rendered value. A later write updates the same component with no refetch and
  no cast.

[Types](/types) is the generated surface, [Fragments](/fragments) is masking, and
[the masked-read check](/types#proof-vue-tsc-rejects-masked-field) is the compile error the build
stops on.

## Where to start

| If you want to | Read |
| --- | --- |
| Install it and see the generated tree | [Getting started](/getting-started) |
| Learn the vocabulary | [Core concepts](/concepts) |
| Build the worked example end to end | [Pokedex tutorial](/tutorial-pokedex) |
| Know how a request becomes a rendered page | [Architecture](/architecture) |
| Compare it with the clients you know | [Comparison with other clients](/parity) |
| See every claim and the check behind it | [Proofs](/proofs) |
| Know what is missing | [Limitations](/limitations) |

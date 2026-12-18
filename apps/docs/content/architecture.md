---
title: "Architecture"
group: "Start here"
order: 3
slug: "architecture"
---

# Architecture

This page is the map. It explains what the pieces of Flamme are, how a document becomes a typed
artifact, how an artifact becomes a rendered component, and where the boundary between the Rust
compiler and its TypeScript orchestration sits. The other pages are the detail for one piece each.

## The problems this design answers

A Vue app with GraphQL grows the same five problems: in each one the query lives somewhere other than
the component that needs the data. The symptoms look unrelated. They are not.

| Problem           | What it looks like                                                                                                               | What Flamme does                                                                                                                                                 |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Over-fetching     | A card grows a field, so the list query above it grows too, because the list owns the selection.                                 | The card declares a fragment next to itself. The compiler merges that selection into the parent document, so the list query grows without the list being edited. |
| Prop drilling     | A field selected for a grandchild is threaded through every component in between, and each of them has a prop it only passes on. | The child receives a masked reference. The fields it did not declare are not readable on it, so the parent cannot grow a dependency on them.                     |
| Stale data        | A mutation returns the new value and the cache has it, but the leaf holds a snapshot taken when it fetched.                      | The cache is the source of truth. A component reads through a subscription, so a write re-reads it, and no copy is kept in a `ref`.                              |
| Waterfalls        | Each component fetches when it mounts, so a page waits for a header, then a body, then a sidebar.                                | A route loader fetches before the page renders. A child with only a fragment issues no request at all: its data arrives with the parent's.                       |
| Untyped documents | The query is a string in one file, the code that reads the response is in another, and nothing checks that they agree.           | The compiler emits a typed artifact, the component imports it, and `vue-tsc` checks the fields it reads against the selection.                                   |

## The model

Four sentences carry the whole design.

1. **A document lives next to the component that needs the data.** It is a `.gql` file, a
   `graphql()` template in a `.ts` module, or a block or tag inside the `.vue` file itself.
2. **The compiler turns each document into an artifact.** An artifact is plain data: the selection
   tree, the printed document, a `sha256` hash, the variables type, the result type and whatever
   metadata the directives produced.
3. **The cache is normalized and the artifact is the read/write plan.** A response is written into
   records keyed by `Type:key`; a read walks the artifact's selection over those records.
4. **A fragment is a data dependency.** Nobody fetches a fragment: an operation spreads it, and the
   child reads it through a reference the parent's read produced.

::: diagram The compile pipeline
compile-pipeline
:::

## The boundary: Rust compiles, TypeScript orchestrates

The compiler is a Rust crate (`crates/flamme-core`) reached through a napi binding
(`crates/flamme-napi`); `@flamme-graphql/core` loads it, resolves the config, runs the plugin host and writes
the tree it returns. There is one compiler, and no backend to select.

| Concern                            | Owner      | Where it lives                                                                                                                                                                        |
| ---------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Config loading and `resolveConfig` | TypeScript | `flamme.config.ts` is a TypeScript module loaded by Node; the resolved config crosses the boundary as JSON.                                                                           |
| Schema sourcing                    | TypeScript | An SDL file, an introspection JSON file, a URL. An introspection result is printed to SDL before it is handed over.                                                                   |
| Schema indexing                    | Rust       | `crates/flamme-core/src/schema.rs` builds the index from the SDL text: types, fields, arguments, key fields, directive declarations, `@list` registrations.                           |
| Discovery                          | Rust       | `compileProject` walks `projectDir` by the resolved include and exclude globs, depth-first, sorted, skipping `node_modules` and dot-directories.                                      |
| Reading                            | Rust       | Stale files are read on as many threads as the machine has; invalid UTF-8 is replaced rather than fatal.                                                                              |
| Extraction                         | Rust       | `.vue`, `.ts`, `.tsx`, `.gql` and the `+page`/`+layout` module conventions.                                                                                                           |
| Validation                         | Rust       | The GraphQL rules plus Flamme's own, `FLM1001` to `FLM1037`.                                                                                                                          |
| IR                                 | Rust       | The normalized selection tree with the metadata directives carry.                                                                                                                     |
| Emit                               | Rust       | The whole generated tree, returned as an in-memory file map.                                                                                                                          |
| The incremental cache              | Rust       | `SessionCache`: the schema hash, the `@list` fingerprint, the fragment texts, one record per discovered file and the IR of every document.                                            |
| The plugin host                    | TypeScript | The resolved config's `plugins` run over the tree the native call returned.                                                                                                           |
| The emit bag and the atomic writer | TypeScript | The bag is filled and written by `emitProject`, `emitSet` and `landTree`, with rollback and tombstones.                                                                               |
| Route planning                     | TypeScript | `flammeRoutesPlugin()` reads the tree and writes the route table, byte for byte the one the Vite driver writes (`packages/vite/test/driver-tree-parity.test.ts`).                     |
| The change-set walk                | TypeScript | A watcher's change set is the caller's own knowledge, so the TypeScript side walks the project and reads the files it names; the native side re-uses every other file from the cache. |

Rust reads files and stats them; it never writes one. The one look it takes at the generated tree is a
`stat` of an artifact module a re-used document owns, so a module a failed run removed is still in the
response the writer lands. The writer commits the cache state only after the tree is on disk, because a
run that failed to write may not tell the next run its documents are current.

## The incremental session

A full run reads the project but re-uses the IR of every document whose text, fragments, schema hash
and `@list` fingerprint are unchanged. A change-set run re-uses every file the change set does not
name, directly or through a `<script src>`, while its size and modification time are unchanged. The
re-use rule is the retired TypeScript compiler's, ported: a re-used residue replaces work, never a
decision, so an incremental tree is byte-identical to a cold one. A one-edit run on the 400-document
corpus compiles 1 of 400 documents and hands the writer 1 file.

### The numbers

Method: `node packages/core/bench/native-bench.mjs --runs 5`, each run in its own child process
(`process.resourceUsage().maxRSS`, Node runtime included), median of the runs. Host: Linux, 22 cores,
Node 25.9.0, rustc 1.94.1, a shared machine (load average around 3.6), so treat single-digit
differences as noise.
The synthetic corpus is 400 operation documents, each spreading one shared fragment. "One edit" passes
the watcher's own change set with the previous run's cache; the `--edit` row rewrites the changed
source first, so there is one document to rebuild rather than none.

| Corpus                                    | Scenario                   | TypeScript | Rust     | TypeScript RSS | Rust RSS |
| ----------------------------------------- | -------------------------- | ---------- | -------- | -------------- | -------- |
| the Pokedex (8 documents)                 | full run                   | 113.8 ms   | 29.7 ms  | 115.8 MB       | 102.3 MB |
| the Pokedex                               | one edit                   | 21.5 ms    | 18.1 ms  | 117.4 MB       | 102.9 MB |
| the Pokedex                               | one edit, source rewritten | 21.9 ms    | 18.8 ms  | 117.7 MB       | 102.7 MB |
| 400 documents (about 410 generated files) | full run                   | 415.0 ms   | 272.8 ms | 130.0 MB       | 129.0 MB |
| 400 documents                             | one edit                   | 147.1 ms   | 122.6 ms | 168.0 MB       | 166.5 MB |
| 400 documents                             | one edit, source rewritten | 153.4 ms   | 130.8 ms | 169.9 MB       | 167.0 MB |

On the 400-document corpus a full Rust run reads the project in 0.5 ms and compiles it in about
138 ms, and the TypeScript writer lands 410 files in about 111 ms: the native call is the compiler,
and the write is still Node's. A one-edit run spends about 27 ms in the TypeScript walk, about 84 ms
in the native call (roughly 50 ms of compiler and the rest JSON at the boundary) and 3 ms writing.
The one-edit numbers are close because validation of unchanged documents is still whole-project work:
the retired TypeScript compiler's own one-edit run spent about 98 ms re-validating all 400 documents;
the port removed the discovery, reading, extraction and IR work, and validation of unchanged documents
is a cost the compiler still pays. Making validation incremental is the next item of compiler work.

### One compiler

There is no backend to select: the Rust crate is the compiler, and a checkout without the built module
fails the run with `FLM2002` and the build command (`pnpm build:native`) instead of compiling with
something else. Plugins that observe (`config`, `configResolved`, `beforeExtract`) or contribute files
(`beforeEmit`, `afterEmit`, `routeDocuments`) run unchanged, and a hook that reads `context.documents`
makes the request ask for the full IR. `transformDocument`, `validate` and `afterExtract` change what
the compiler produces, and it produces it inside Rust, so a project with one of those hooks fails with
`FLM2005` naming the plugin and the hook.

`cargo test -p flamme-core` covers the compiler against fixtures; the integration suites compare byte
for byte against frozen snapshots of the retired TypeScript compiler's output, committed under
`crates/flamme-core/tests/fixtures/`, so a run needs no Node. `moon run core:test` is the TypeScript
side of the same corpus.

## Three plugin hosts

Flamme's built-in client and Vite features are plugins over their hosts. A host is a small interface
plus a runner that composes its built-ins with the plugins the caller registered; the compiler host has
no built-ins, because the compiler owns the generated tree. [Plugins](/plugins) is the guide to writing
one; this is the map of where they attach.

| Host     | Where it runs                                                        | Plugins it runs                                                          | Built-ins                                                                                                           |
| -------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| Compiler | Node, at build time (`@flamme-graphql/core`, over the Rust compiler) | `CompilerPlugin`, from `flamme.config.ts` and from `flamme({ plugins })` | none: the compiler owns the generated tree, and `flammeRoutesPlugin()` is the one compiler plugin the apps register |
| Client   | In the app (`@flamme-graphql/runtime`)                               | `ClientPlugin`, from `createFlamme()` and `createClient()`               | `cachePlugin`, `fetchPlugin`, the artifact kind's plugin and `throwOnError`                                         |
| Vite     | The dev server and the build (`@flamme-graphql/vite`)                | `FlammeVitePlugin`, from `flamme({ plugins })`                           | the document transform and the codegen and HMR plugin                                                               |

The three share a shape: a plugin is an object with a `name` and optional hooks, and the order is
fixed and documented. A throwing plugin fails its own host: the compiler writes nothing and reports
`FLM2005` naming the plugin and the hook, a client hook rejects the request, and a contributed Vite
plugin's failure surfaces through Vite. What differs is the unit of work. A compiler plugin runs once
per project or once per document, a client plugin runs once per request, and a Vite plugin runs per
module.

## The compiler host: document to artifact

The pipeline has four stages, and each one is a call into the plugin host. The stages run in Rust and
the plugin host sees the tree they returned.

| Stage    | What it does                                                                                                                                                                                                                                                                                                                                             |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| extract  | Finds every document in the discovered files: `.gql` and `.graphql` files, the page and layout documents (`+page.gql`, `+page.ts`, `+layout.gql`, `+layout.ts`), and `graphql()` tags in script blocks, which is how a component declares its fragment. A malformed surface is a diagnostic, not a silent drop. The `beforeExtract` hook runs before it. |
| validate | Runs `graphql.validate` against the schema and adds the compiler's own rules: a fragment no operation can reach is `FLM1002`, an unknown fragment is `FLM1001`, a reserved directive is `FLM1008`, an unusable pagination argument is `FLM1036`, and so on.                                                                                              |
| IR       | Builds the selection tree plus the metadata the directives carry: lists, pagination cursors and offsets, loading states, `@defer`/`@stream` targets, fragment spreads and their masking state.                                                                                                                                                           |
| emit     | Fills one emit bag with every file of the generated tree and writes it: one artifact module per document, the barrel, the runtime re-exports, the route table when `src/pages/` exists, the schema copy, the manifests and the `tsconfig.json` that makes `$flamme` resolve. The `beforeEmit` hook fills the bag, `afterEmit` observes what was written. |

### Where each generated file comes from

| File                                                                                                                                                                                                                     | Comes from                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| `artifacts/<Name>.ts`, `index.ts`, `ambient.d.ts`, `props.ts`, `schema.graphql`, `graphql/enums.ts`, `graphql/inputs.ts`, `tsconfig.json`, `runtime/index.ts`, `manifest.json`, and `persisted.json` under `--persisted` | the compiler's own tree (`crates/flamme-core/src/emit.rs`) |
| `routes.ts`, `auto-routes.ts`, `records/*`                                                                                                                                                                               | `flammeRoutesPlugin()`                                     |

`generate()` runs the config's own `plugins` over the tree the compiler returned, so every plugin sees
the whole tree before `beforeEmit` writes it. A `pre` plugin runs before the unordered plugins and a
`post` plugin after them; a file written in sorted path order is the same bytes whatever position its
plugin took.

- **Nothing parses GraphQL in the browser.** The document is a TypeScript module by the time the app
  imports it, which is also why an artifact can be a dedupe key, an HMR key and a persisted-query id
  at the same time: all three are the artifact's hash.
- **The build fails before the app does.** A field that is not in the schema, a fragment nothing
  spreads, an operation declared inline in a component: each is a diagnostic with a file, a line and a
  code. `flamme check` runs the same pipeline without writing and exits non-zero.

## The client host: artifact to component

::: diagram The runtime data flow
runtime-flow
:::

| Piece            | Package                                         | What it is                                                                                                                                                |
| ---------------- | ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| document         | your source                                     | The selection and its variables.                                                                                                                          |
| artifact         | generated, typed by `@flamme-graphql/runtime`   | The compiled document: selection, `raw`, `hash`, `policy`, `partial`, deferred targets.                                                                   |
| client           | `@flamme-graphql/runtime`                       | Owns the cache, the plugin pipeline, the in-flight request table and the document stores.                                                                 |
| normalized cache | `@flamme-graphql/runtime`                       | Records keyed by `Type:key`, plus one subscription per read. A write marks the fields it wrote dirty and notifies the readers that selected them.         |
| composable       | `@flamme-graphql/vue`, `@flamme-graphql/router` | `useQuery`, `useFragment`, `useMutation`, `useSubscription`, `usePageQuery`. Each one acquires a store, subscribes, and exposes refs a template can read. |
| component        | your code                                       | Reads refs. It never sees a query string, a client or a `fetch`.                                                                                          |

A read is a live subscription. A mutation that writes a record notifies every reader that selected a
field of it, including a child that read it through a fragment reference, so nothing has to propagate
and nothing is invalidated by hand. [Cache](/cache) is the layer stack and the four result flags a
read reports.

Every request runs five stages over one plugin list (`start`, `beforeNetwork`, `network`,
`afterNetwork`, `end`), with `cleanup` when the last subscriber leaves. The list is `cachePlugin`,
`fetchPlugin`, the artifact kind's plugin, your plugins, and `throwOnError` last, so a plugin of yours
sees the request the defaults built and the result they committed before the error policy runs.
[Plugins](/plugins) has the table and a worked example.

Three transports carry the network stage: `createFetchTransport` for HTTP, and two subscription
transports, `createWebSocketTransport` for `graphql-transport-ws` and `createSseTransport` for
graphql-sse. A subscription's frames are written into the same normalized cache as a query's response,
so a component reads them the same way.

## Fragments: a dependency, not a request

A fragment is the unit of colocation. The child declares the fields it needs; the parent spreads the
fragment without gaining access to those fields; the compiler merges the selection into the parent's
document; the runtime hands the child a reference that only resolves the child's own fields.

Masking is a read-time projection: the record still holds every field the parent's request fetched,
and the parent's read does not project the masked ones. A spread does two things: it **inlines** the
fragment's fields into the operation's `selection` and **appends** the fragment's definition to the
operation's printed `raw`, so the page query and every fragment it spreads are one GraphQL document in
one HTTP request. A page with five fragment children is still one request, and the response is written
once into the cache. The full treatment is on [Fragments](/fragments) and [Core concepts](/concepts).

## Pages, routes, layouts and loaders

`src/pages/**` is the route table. A page's document is its own query; the generator turns it into a
loader and attaches that loader to the generated route record; the navigation guard runs it before the
page mounts. The page then reads it with `usePageQuery()`.

::: diagram The route-loading sequence
route-loading
:::

| Piece            | Where it comes from                                   | What it decides                                                                                                                                |
| ---------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| page             | `src/pages/**/*.vue`                                  | Which component renders for a path, and which document is that path's query.                                                                   |
| route            | generated from the page tree into `.flamme/routes.ts` | The path, the params, the nesting, and the loaders the guard runs.                                                                             |
| layout           | `src/pages/**/+layout.vue`                            | Wraps the pages of its directory through a nested `<router-view>`, so it is not unmounted when the path changes inside it.                     |
| layout directory | `src/pages/(name)/+layout.vue`                        | Adds no URL segment: it wraps the routes declared inside it through a nested `<router-view>`, so the layout is shared without a second record. |
| loader           | generated from the page's document                    | Fetches that one document with the route's params as variables, before render, and cancels when the navigation is aborted.                     |

A layout may own a query too, as a `+layout.gql` beside it. It then gets its own loader on the layout
record, which runs during the same navigation. [Routing and route loaders](/routing) has the
conventions and the request counts; [Core concepts](/concepts) explains `usePageQuery()` against the
explicit API.

Every record also gets a **composed** document: the merge of its own query with every ancestor
record's, emitted as one more artifact and run by the navigation guard, so a navigation issues one
request instead of one per document. That is a real cost, measured at 402 records with the Rust
compiler: 660 ms and 2.6 MB of artifact modules against 288 ms and 1.0 MB with
`routing.compose: 'document'`, roughly one extra artifact per record and twice the compile. The
composed module is what the navigation requests; the participant artifacts stay, and they are what
components read, so masking is unchanged. `routing.compose: 'document'` restores the pre-composition
tree exactly, for a project that would rather keep the smaller tree or a frozen operation allowlist
([What composition costs](/routing#what-composition-costs)).

## The Vite host

`flamme()` covers three jobs: rewriting the document surfaces in your source, running codegen in dev
and in build, and serving the virtual modules the generated tree exposes. It returns its own plugins
and then any Vite plugin a registered host plugin contributed. The same registration can carry a
compiler plugin, which joins the resolved config's `plugins`, so a feature that needs both halves is
one entry:

```ts
flamme({
  plugins: [{ name: "flamme:routes", compiler: flammeRoutesPlugin() }],
});
```

List `flamme()` before the Vue compiler plugin. The transform has to see the SFC source rather than the
JavaScript the Vue plugin produced from it, and Vite warns when the order is the other way round. The
compiler half of a host plugin is not tied to Vite: it runs in `flamme generate` too, because it is
registered on the resolved config like any other compiler plugin.

## Where the dependency edges are

- `@flamme-graphql/runtime` imports nothing from the workspace. It is the client and the cache, and it runs in
  a browser, in Node and in a test with no DOM.
- `@flamme-graphql/core` is Node only, and it needs the built native module: a checkout without it fails the
  run with `FLM2002` and the build command.
- `@flamme-graphql/vue` and `@flamme-graphql/router` are the adapters: they bind the client to Vue's reactivity and to
  vue-router's navigation.
- A plugin is a value from the package that owns its host: a `CompilerPlugin` comes from
  `@flamme-graphql/core`, a `ClientPlugin` from `@flamme-graphql/runtime`. `@flamme-graphql/vite` accepts both without either
  side importing the other, and `@flamme-graphql/local`'s persistence hook is a `ClientPlugin` an app passes
  to `createFlamme({ plugins })`, so a feature package extends a host rather than reaching inside it.
- The generated tree imports the runtime directly and is imported by your components through the
  `$flamme` alias. Nothing in your source imports the compiler.

## Related pages

- [Core concepts](/concepts) for the vocabulary: document, fragment, page query, route query, cache,
  store, loader, layout.
- [Plugins](/plugins) for the three hosts, their hooks, the ordering and the error contract.
- [Getting started](/getting-started) for the five files of a minimal app.
- [Fragments](/fragments) for masking, props and nested handoffs.
- [Cache](/cache) for record keys, layers and the four result flags.
- [Routing and route loaders](/routing) for the conventions and the generated route table.
- [Comparison with other clients](/parity) for how the design compares, and the measured bundle size.
- [Limitations](/limitations) for the current, itemised list of what is missing.

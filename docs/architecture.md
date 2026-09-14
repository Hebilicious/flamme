---
title: "Architecture"
---

# Architecture

This page is the map. It explains what the pieces of Flamme are, why each one exists and how they
fit together, in enough detail to make the rest of the documentation readable. The other pages are
the detail for one piece each.

## The problems this design answers

A Vue app with GraphQL tends to grow the same five problems. They look unrelated and they are not:
in every one of them the query lives somewhere other than the component that needs the data.

| Problem | What it looks like | What Flamme does |
| --- | --- | --- |
| Over-fetching | A card grows a field, so the list query above it grows too, because the list owns the selection. | The card declares a fragment next to itself. The compiler merges that selection into the parent document, so the list query grows without the list being edited. |
| Prop drilling | A field selected for a grandchild is threaded through every component in between, and each of them has a prop it only passes on. | The child receives a masked reference. The fields it did not declare are not readable on it, so the parent cannot grow a dependency on them. |
| Stale data | A mutation returns the new value and the cache has it, but the leaf holds a snapshot taken when it fetched. | The cache is the source of truth. A component reads through a subscription, so a write re-reads it, and no copy is kept in a `ref`. |
| Waterfalls | Each component fetches when it mounts, so a page waits for a header, then a body, then a sidebar. | A route loader fetches before the page renders. A child with only a fragment issues no request at all: its data arrives with the parent's. |
| Untyped documents | The query is a string in one file, the code that reads the response is in another, and nothing checks that they agree. | The compiler emits a typed artifact, the component imports it, and `vue-tsc` checks the fields it reads against the selection. |

## The model

Four sentences carry the whole design.

1. **A document lives next to the component that needs the data.** It is a `.gql` file, a
   `graphql()` template in a `.ts` module, or a block or tag inside the `.vue` file itself.
2. **The compiler turns each document into an artifact.** An artifact is plain data: the selection
   tree, the printed document, a `sha256` hash, the variables type, the result type and whatever
   metadata the directives produced.
3. **The cache is normalized and the artifact is the read/write plan.** A response is written into
   records keyed by `Type:key`; a read walks the artifact's selection over those records.
4. **A fragment is a data dependency, not a query.** Nobody fetches a fragment. It is spread by an
   operation, and the child reads it through a reference the parent's read produced.

::: diagram The compile pipeline
compile-pipeline
:::

## Three hosts

Every built-in feature is a plugin over one of three hosts, and each host is a small interface plus a
runner that composes its built-ins with the plugins the caller registered. [Plugins](/plugins) is
the guide to writing one; this is the map of where they attach.

| Host | Where it runs | Plugins it runs | Built-ins |
| --- | --- | --- | --- |
| Compiler | Node, at build time (`@flamme/core`) | `CompilerPlugin`, from `flamme.config.ts` and from `flamme({ plugins })` | the artifact writer, `props.ts`, the schema copy, the generated `tsconfig.json`, the runtime index and `manifest.json`, and the persisted manifest under `--persisted` |
| Client | In the app (`@flamme/runtime`) | `ClientPlugin`, from `createFlamme()` and `createClient()` | `cachePlugin`, `fetchPlugin`, the artifact kind's plugin and `throwOnError` |
| Vite | The dev server and the build (`@flamme/vite`) | `FlammeVitePlugin`, from `flamme({ plugins })` | the document transform and the codegen/HMR plugin |

The three share a shape: a plugin is an object with a `name` and optional hooks, and the order is
fixed and documented. A throwing plugin fails its own host: the compiler writes nothing and reports
`FLM2005` naming the plugin and the hook, a client hook rejects the request, and a contributed Vite
plugin's failure surfaces through Vite. What differs is the unit of work. A compiler plugin runs once
per project or once per document, a client plugin runs once per request, and a Vite plugin runs per
module.

## The compiler host: document to artifact

The compiler runs in Node, at build time, driven either by the Vite plugin or by `flamme generate`
on the command line. The pipeline has four stages, and each one is a call into the plugin host:

| Stage | What it does |
| --- | --- |
| extract | Finds every document in the discovered files: `.gql`/`.graphql` files, the page and layout documents (`+page.gql`, `+page.ts`, `+layout.gql`, `+layout.ts`), and `graphql()` tags in script blocks, which is how a component declares its fragment. A malformed surface is a diagnostic, not a silent drop. The `beforeExtract` and `afterExtract` hooks bracket this stage. |
| validate | Runs `graphql.validate` against the schema and adds the compiler's own rules: a fragment no operation can reach is `FLM1002`, an unknown fragment is `FLM1001`, a reserved directive is `FLM1008`, and so on. The per-document `validate` hook adds a plugin's own rules to the same list. |
| IR | Builds the selection tree plus the metadata the directives carry: lists, pagination cursors, loading states, `@defer`/`@stream` targets, fragment spreads and their masking state. `transformDocument` runs on every document this stage produces, rebuilt or reused. |
| emit | Fills one emit bag with every file of the generated tree and writes it: one artifact module per document, the barrel, the runtime re-exports, the route table when `src/pages/` exists, the schema copy, the manifests and the `tsconfig.json` that makes `$flamme` resolve. The `beforeEmit` hook fills the bag, `afterEmit` observes what was written. |

### Where each generated file comes from

| File | Plugin |
| --- | --- |
| `artifacts/<Name>.ts`, `index.ts`, `ambient.d.ts` | `flamme:artifacts` |
| `props.ts` | `flamme:props` |
| `schema.graphql`, `graphql/enums.ts`, `graphql/inputs.ts` | `flamme:schema` |
| `tsconfig.json` | `flamme:tsconfig` |
| `runtime/index.ts`, `manifest.json` | `flamme:runtime` |
| `persisted.json` | `flamme:persisted`, registered only under `--persisted` |

`generate()` composes that list with the config's own `plugins` and runs both through one host, so
the fixed pipeline decides *when* work happens and the plugins decide *what* it produces. A `pre`
plugin runs before the built-ins and a `post` plugin after everything else; a file written in sorted
path order is the same bytes whatever position its plugin took. A plugin that throws is reported as
`FLM2005`, naming the plugin and the hook, and the run writes nothing.

Two consequences explain most of the rest of the documentation:

- **Nothing parses GraphQL in the browser.** The document is a TypeScript module by the time the app
  imports it, which is also why an artifact can be a dedupe key, an HMR key and a persisted-query id
  at the same time: all three are the artifact's hash.
- **The build fails before the app does.** A field that is not in the schema, a fragment nothing
  spreads, an operation declared inline in a component: each is a diagnostic with a file, a line and
  a code. `flamme check` runs the same pipeline without writing and exits non-zero.

### What an edit costs

A run reuses what did not change. Extraction keeps one record per source file, so with a change set
only the named files are read and parsed and everything else is carried over; compilation keeps the
previous IR and rebuilds a document only when its own text changed, or when a fragment it inlines has
different bytes, or when the schema hash or the project's `@list` registrations changed; and emission
writes only the files whose bytes changed, while the aggregate members (`index.ts`, `manifest.json`,
`props.ts`, `ambient.d.ts`) still describe the whole project. A run without a change set still emits
the complete tree, and the cold and incremental trees are byte-identical.

The numbers are measured on an Intel Core Ultra 9 185H (22 hardware threads) running Node 25.9.0,
in a warm process against a warm tree, with the load average between 5.6 and 6.5 from unrelated
work on the machine. Each cell is the minimum and the median over seven repetitions (five for every
Pokedex row), one scenario per process. The 400-document corpus is 200 SFC components, each
declaring one inline fragment on `Species`, plus 200 operation documents, each spreading its own
component's fragment and the next one's: 409 generated files from 69,894 bytes of source. The
Pokedex figures are its eight documents under `apps/pokedex`'s own config.

| Corpus | Full run, warm tree | One operation edit | One fragment edit |
| --- | --- | --- | --- |
| the Pokedex (8 documents) | 36 ms min / 37 ms median | 18 ms min / 19 ms median | 24 ms min / 29 ms median |
| 200 components + 200 operations (400 documents, 409 generated files) | 271 ms min / 336 ms median | 118 ms min / 140 ms median | 112 ms min / 147 ms median |

So on the larger corpus an edit costs roughly two fifths of a full run. The route pass reads the
extraction the run already performed instead of walking the project a second time. The residue of an
operation edit is validation, which is still whole-project (51% of the tick), the directory walk and
its mtime check (25%), and the write of the changed files (4%). For scale, the compiler's share of a
developer loop on the Pokedex is 18-29 ms against an 8.4-11.8 s `vue-tsc` run and a 4.1-4.2 s
production build. [Limitations](/limitations) records what remains.

## The client host: artifact to component

::: diagram The runtime data flow
runtime-flow
:::

| Piece | Package | What it is |
| --- | --- | --- |
| document | your source | The selection and its variables. |
| artifact | generated, typed by `@flamme/runtime` | The compiled document: selection, `raw`, `hash`, `policy`, `partial`, deferred targets. |
| client | `@flamme/runtime` | Owns the cache, the plugin pipeline, the in-flight request table and the document stores. |
| normalized cache | `@flamme/runtime` | Records keyed by `Type:key`, plus one subscription per read. A write marks the fields it wrote dirty and notifies the readers that selected them. |
| composable | `@flamme/vue`, `@flamme/router` | `useQuery`, `useFragment`, `useMutation`, `useSubscription`, `usePageQuery`, `useRouteQuery`. Each one acquires a store, subscribes, and exposes refs a template can read. |
| component | your code | Reads refs. It never sees a query string, a client or a `fetch`. |

The important property of this leg is that a read is a subscription, not a snapshot. A mutation that
writes a record notifies every reader that selected a field of that record, including a child that
read it through a fragment reference, so there is no propagation step and nothing to invalidate by
hand.

Every request runs five stages over one plugin list (`start`, `beforeNetwork`, `network`,
`afterNetwork`, `end`), with `cleanup` when the last subscriber leaves. The list is `cachePlugin`,
`fetchPlugin`, the artifact kind's plugin, your plugins, and `throwOnError` last, so a plugin of
yours sees the request the defaults built and the result they committed before the error policy
runs. [Plugins](/plugins) has the table and a worked example.

## Fragments: a dependency, not a request

A fragment is the unit of colocation. The child declares the fields it needs; the parent spreads the
fragment without gaining access to those fields; the compiler merges the selection into the parent's
document; the runtime hands the child a reference that only resolves the child's own fields.

::: diagram The fragment masking boundary
fragment-masking
:::

Masking is a read-time projection, not a type-level trick: the record still holds every field the
parent's request fetched, and the parent's read simply does not project the masked ones.

::: diagram Nested fragments hand off one level at a time
nested-fragments
:::

Because a fragment has no request of its own, it also has no variables of its own. A reference
carries the parent's variables (`{ parent, variables }`), which is what lets one masked object
satisfy several fragment keys for the same record. The full treatment is on
[Fragments](/fragments) and [Core concepts](/concepts).

What the compiler does with a spread is the part worth stating plainly: it **inlines** the fragment's
fields into the operation's `selection` and **appends** the fragment's definition to the operation's
printed `raw`, so the page query and every fragment it spreads are one GraphQL document in one HTTP
request. A page with five fragment children is still one request, and the response is written once
into the cache. [Fragments](/fragments#composition-one-operation-one-request) has the before and
after.

## Pages, routes, layouts and loaders

`src/pages/**` is the route table. A page's document is its own query; the generator turns it into a
loader and attaches that loader to the generated route record; the navigation guard runs it before
the page mounts. The page then reads it with `usePageQuery()`.

::: diagram The route-loading sequence
route-loading
:::

| Piece | Where it comes from | What it decides |
| --- | --- | --- |
| page | `src/pages/**/*.vue` | Which component renders for a path, and which document is that path's query. |
| route | generated from the page tree into `.flamme/routes.ts` | The path, the params, the nesting, and the `meta.loaders` the guard runs. |
| layout | `src/pages/**/+layout.vue` | Wraps the pages of its directory through a nested `<router-view>`, so it is not unmounted when the path changes inside it. |
| loader | generated from the page's document | Fetches that one document with the route's params as variables, before render, and cancels when the navigation is aborted. |

A layout may own a query too, as a `+layout.gql` beside it. It then gets its own loader on the
layout record, which runs during the same navigation. [Core concepts](/concepts) explains
`usePageQuery()` against `useRouteQuery(loader)` and when to reach for the explicit API;
[Routing](/routing) has the conventions and the request counts.

## The Vite host

`flamme()` covers three jobs: rewriting the document surfaces in your source, running codegen in dev
and in build, and serving the virtual modules the generated tree exposes. It returns those two
plugins and then any Vite plugin a registered host plugin contributed. The same registration can
carry a compiler plugin, which joins the resolved config's `plugins`, so a feature that needs both
halves is one entry:

```ts
flamme({
  plugins: [{ name: 'flamme:routes', compiler: flammeRoutesPlugin() }],
});
```

List `flamme()` before the Vue compiler plugin. The transform has to see the SFC source rather than
the JavaScript the Vue plugin produced from it, and Vite warns when the order is the other way
round. The compiler half of a host plugin is not tied to Vite: it runs in `flamme generate` too,
because it is registered on the resolved config like any other compiler plugin.

## Where the dependency edges are

- `@flamme/runtime` imports nothing from the workspace. It is the client and the cache, and it runs
  in a browser, in Node and in a test with no DOM.
- `@flamme/core` is Node only. It imports the runtime's artifact types with `import type`, so no
  compiler code can reach the bundle.
- `@flamme/vue` and `@flamme/router` are the adapters: they bind the client to Vue's reactivity and
  to vue-router's navigation.
- A plugin is a value from the package that owns its host: a `CompilerPlugin` comes from
  `@flamme/core`, a `ClientPlugin` from `@flamme/runtime`. `@flamme/vite` accepts both without either
  side importing the other, and `@flamme/local`'s persistence hook is a `ClientPlugin` an app passes
  to `createFlamme({ plugins })`, so a feature package extends a host rather than reaching inside it.
- The generated tree imports the runtime directly and is imported by your components through the
  `$flamme` alias. Nothing in your source imports the compiler.

## When to use Flamme, and when not to

| Situation | Verdict |
| --- | --- |
| A Vue 3 single-page app with a build step, and a GraphQL schema you can read at build time | The design target. You get typed documents, a normalized cache and one request per route. |
| You want a query to be colocated with the component that reads it | This is the point of the library. |
| You need streamed HTML patches for `@defer` over SSR | Not shipped. The server waits for the last patch and then renders, so a deferred fragment is complete in the SSR HTML. |
| You need the deferral to be visible during a route navigation | Shipped in `@flamme/router`: the loader resolves at its own first payload while the request keeps streaming, so the pending state paints during the navigation. The `<Deferred>` `#fallback` slot needs one runtime fix; [limitations.md](/limitations) names it. |
| You need a document with no route loader to render on the server | Shipped: `useAwaitedQuery` awaits the request during `setup` on the server. See [Server rendering](/ssr). |
| You need a second cache backend (IndexedDB, SQLite) | Not available. `InMemoryStorage` is the only backend; the storage interface is internal. |
| You need an editor language service | Not shipped, and not on the roadmap. `vue-tsc` and `vize check` are the type authorities. |
| You want a package from a registry today | Not possible on this branch. Every package is `"private": true` at `0.0.0`; use `link:`/`file:` dependencies in your own app. |
| You are not using Vue | The runtime is framework-agnostic, but every composable documented here is Vue. There is no React or Svelte binding. |
| You want to use Flamme from an Effect program | `@flamme/effect` provides the same client through a `Layer`, with queries, mutations and subscriptions as `Effect`s and `Stream`s, and its `/vue` entry drives the same client from atoms. See [Effect](/effect). |
| You need server-side persisted-query registration | The manifest and the client half are shipped. The server half (register the ids, refuse unknown documents) is a contract you implement; see [Persisted queries](/persisted-queries). |
| You cannot run a build step | Out of scope. A document is compiled before it runs. |

That table is the short version of one judgement per situation. [Comparison with other
clients](/parity) is the full matrix against Houdini, urql, graphql-codegen's client preset and
gql.tada, with every partial row linked to the limitation that explains it.

## Related pages

- [Core concepts](/concepts) for the vocabulary: document, fragment, page query, route query, cache,
  store, loader, layout.
- [Plugins](/plugins) for the three hosts, their hooks, the ordering and the error contract.
- [Getting started](/getting-started) for the five files of a minimal app.
- [Fragments](/fragments) for masking, props and nested handoffs.
- [Cache](/cache) for record keys, layers and the four result flags.
- [Routing and route loaders](/routing) for the conventions and the generated route table.
- [Persisted queries](/persisted-queries) for the manifest, the id rule and the server contract.
- [Limitations](/limitations) for the current, itemised list of what is missing.

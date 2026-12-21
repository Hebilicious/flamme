---
title: "Architecture"
group: "Start here"
order: 3
slug: "architecture"
---

# Architecture

Flamme splits GraphQL work cleanly across build time and runtime: a native Rust compiler validates and compiles your documents into typed TypeScript modules, while a zero-parser TypeScript runtime (49.6 KB gzip for runtime; 57.3 KB with Vue; 66.0 KB with Vue and router) manages a normalized cache, reactive Vue subscriptions, and route loaders.

## Why Flamme works this way

Most GraphQL pain in Vue apps comes from the same root cause: queries live far away from the components that render their fields.

| Common problem                  | Why it happens                                                                                     | How Flamme solves it                                                                                                                                  |
| ------------------------------- | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Over-fetching                   | Parent queries accumulate fields for every child component and rarely shrink when a child changes. | Each component declares its own fragment. The compiler merges spread fragments into the parent operation automatically.                               |
| Prop drilling                   | Intermediate components forward fields they never use just to reach a deeply nested child.         | Parents receive an opaque fragment reference (`$key`) and pass it down. Parents cannot read a child's masked fields.                                  |
| Stale UI after mutations        | Components hold local copies of query responses that drift out of sync after a mutation.           | Every query and fragment subscribes directly to a single normalized cache. Writes update every affected reader automatically.                         |
| Request waterfalls              | Components fetch on mount, so pages wait for a layout, then a view, then a sidebar in sequence.    | Route loaders fetch composed page and layout queries before mount. Fragment children never issue network requests.                                    |
| Drift between queries and types | Query strings live separately from TypeScript types or rely on unchecked casts.                    | `@flamme-graphql/content-mapper` maps every `.gql` file directly to TypeScript inside `tsc --runExternalCode` and your editor with zero codegen step. |

## How the pieces fit together

Four core ideas connect the whole stack:

1. **Documents live where they are used.** Page queries live beside their pages (`+page.gql` or `+page.ts`), and each component's fragment lives beside its `.vue` file in its component subfolder (`Sprite/Sprite.vue` + `SpriteInfo.gql`), enforced 1:1 by the compiler (`FLM1075`/`FLM1076`).
2. **In-memory TypeScript 7.1 content mappers + virtual Vite modules.** `@flamme-graphql/content-mapper` projects `.gql` and `.graphql` files directly into TypeScript types inside `tsc` and your editor, while `@flamme-graphql/vite` serves compiled runtime artifact modules (printed GraphQL text, SHA-256 hash, selection tree, directive metadata) straight from memory.
3. **The cache is normalized and artifact-driven.** Network responses are split into records keyed by `Type:key`. Reads walk the artifact's selection tree over those records.
4. **Fragments are data dependencies, not requests.** Parents spread fragments by name; the compiler bundles them into one wire operation, and children read their slice from the cache through a masked reference (`fragmentProp` + `useFragment`).

::: diagram The compile pipeline
compile-pipeline
:::

## Rust compiler, TypeScript orchestration

`@flamme-graphql/core` loads a prebuilt native Rust binding via its platform optional dependency (`@flamme-graphql/core-*`). There is only one compiler engine and no JS fallback. If the native addon cannot load, Flamme fails loudly with `FLM2010` naming the missing platform package, supported targets, or `FLAMME_NATIVE_PATH` error.

TypeScript handles Node-side orchestration (config loading, schema fetching, plugin hooks, and atomic disk writes), while Rust handles the heavy lifting:

| Responsibility                         | Runs in    | Details                                                                                                                                                                   |
| -------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Config loading and `resolveConfig`     | TypeScript | Imports `flamme.config.ts` in Node and passes resolved JSON across the native boundary.                                                                                   |
| Schema sourcing                        | TypeScript | Reads local SDL, loads introspection JSON, or introspects a URL, converting introspection to SDL.                                                                         |
| Schema indexing                        | Rust       | Indexes types, fields, arguments, `@key` directives, and `@list` registrations from SDL.                                                                                  |
| File discovery and reading             | Rust       | Walks `projectDir` deterministically using include/exclude globs and reads changed files in parallel across CPU threads.                                                  |
| Extraction and validation              | Rust       | Extracts `.gql`, `.graphql`, `.vue`, `.ts`, `.tsx`, and `+page`/`+layout` modules, then runs GraphQL validation plus Flamme diagnostics (`FLM1001` through `FLM1061`).    |
| IR and code generation                 | Rust       | Builds normalized selection trees with directive metadata and returns the full `.flamme/` file map in memory.                                                             |
| Incremental cache (`SessionCache`)     | Rust       | Tracks schema hash, `@list` fingerprint, fragment texts, file stats, and per-document IR across runs.                                                                     |
| Compiler plugin host and atomic writer | TypeScript | Runs `CompilerPlugin` hooks (`beforeEmit`, `afterEmit`, `routeDocuments`), plans routes via `flammeRoutesPlugin()`, and writes files atomically with rollback on failure. |

Rust only reads and stats source files; it never writes directly to disk. The TypeScript writer commits incremental cache state only after `.flamme/` lands cleanly on disk, so an interrupted write never corrupts future builds.

### Incremental rebuilds

On every rebuild, Flamme reuses the compiled IR of any document whose source text, transitively spread fragments, schema hash, and `@list` fingerprint have not changed. During watch mode, files outside the watcher's change set are skipped whenever their size and modification time match. Incremental output is always byte-identical to a cold build: on a 400-document project where every query spreads a shared fragment, editing one query rebuilds 1 document and writes 1 file.

::: note Plugin hooks inside the Rust boundary
Observer hooks (`config`, `configResolved`, `beforeExtract`) and emit hooks (`beforeEmit`, `afterEmit`, `routeDocuments`) work out of the box. Hooks that mutate ASTs mid-compile (`transformDocument`, `validate`, `afterExtract`) cannot run inside the Rust pipeline and fail fast with `FLM2005` naming the plugin and hook.
:::

## The four compile stages

Running `generate()` (through the CLI or Vite plugin) executes four stages in sequence:

1. **Extract:** Discovers documents from `.gql`/`.graphql` files and `+page`/`+layout` modules. Syntax errors, misplaced fragments (`FLM1075`), or invalid surfaces emit diagnostics rather than silently dropping documents.
2. **Validate:** Runs GraphQL schema validation alongside Flamme's rules, catching unreachable fragments (`FLM1002`), unknown spreads (`FLM1001`), reserved directives (`FLM1008`), and invalid pagination arguments (`FLM1036`).
3. **Build IR:** Resolves spreads, computes field visibility for masking, and attaches metadata for `@list`, `@paginate`, `@loading`, `@defer`, and `@stream`.
4. **Emit:** Generates the `.flamme/` tree in sorted path order so output is deterministic across machines:
   - Core emitter writes `artifacts/<Name>.ts`, `index.ts`, `ambient.d.ts`, `props.ts`, `schema.graphql`, `graphql/enums.ts`, `graphql/inputs.ts`, `tsconfig.json`, `runtime/index.ts`, `manifest.json`, and (with `--persisted`) `persisted.json`.
   - `flammeRoutesPlugin()` adds `routes.ts`, `auto-routes.ts`, and `records/*` when `src/pages/` exists.

Because nothing parses GraphQL in the browser, the build catches schema and masking errors up front, and each artifact's SHA-256 hash acts as its request dedupe key, HMR key, and persisted query ID all at once.

## Runtime data flow

At runtime, components never touch raw GraphQL strings or `fetch`. They read reactive refs exposed by Vue composables backed by the normalized cache.

::: diagram The runtime data flow
runtime-flow
:::

| Layer            | Package                                         | Role                                                                                                                          |
| ---------------- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Document         | Your app                                        | The GraphQL query, mutation, subscription, or fragment you write.                                                             |
| Artifact         | Generated (typed by `@flamme-graphql/runtime`)  | Compiled selection tree, printed `raw` query, SHA-256 `hash`, cache policy, and directive specs.                              |
| Client           | `@flamme-graphql/runtime`                       | Coordinates the cache, request plugin pipeline, in-flight deduplication, and document stores.                                 |
| Normalized cache | `@flamme-graphql/runtime`                       | Stores records by `Type:key` and tracks field-level subscriptions. Writes mark dirty fields and notify only affected readers. |
| Composables      | `@flamme-graphql/vue`, `@flamme-graphql/router` | `useQuery`, `useFragment`, `useMutation`, `useSubscription`, and `usePageQuery` acquire stores and expose Vue refs.           |

Every network request flows through a five-stage client plugin pipeline (`start`, `beforeNetwork`, `network`, `afterNetwork`, `end`, plus `cleanup` when the last subscriber leaves). Built-in plugins run in a fixed order: `cachePlugin`, `fetchPlugin`, the operation-kind plugin, your custom plugins, and `throwOnError` last. That lets your plugins inspect requests and committed responses before errors throw.

Three built-in transports handle the network stage:

- `createFetchTransport` for HTTP queries, mutations, and incremental `@defer`/`@stream` responses
- `createWebSocketTransport` for `graphql-transport-ws` subscriptions
- `createSseTransport` for `graphql-sse` subscriptions

Subscription payloads write into the exact same normalized cache as queries and mutations, so every mounted view updates automatically.

## Fragments at build time and runtime

When a parent document spreads `...SpriteInfo`, the compiler does two things:

1. Inlines `SpriteInfo`'s fields into the parent's `selection` tree with `visible: false` so the parent's masked read hides them.
2. Appends the `fragment SpriteInfo` definition to the parent's printed `raw` string so the entire component tree fetches in a single HTTP request.

When the response lands, every field is written to the cache record (`Species:1`). Masking happens only when reading: the parent receives its own fields plus a ` $fragments` reference, and the child reads its own fields from that same record through `useFragment`. See [Fragments](/fragments) for masking rules, fragment arguments, and pagination.

## Routes, layouts, and composed loaders

Files under `src/pages/` generate `.flamme/routes.ts`. Each page's `+page.gql` (or `+page.ts`) becomes a route loader that runs during navigation before the page mounts.

::: diagram The route-loading sequence
route-loading
:::

| File pattern                    | Role                                                                                               |
| ------------------------------- | -------------------------------------------------------------------------------------------------- |
| `src/pages/**/*.vue`            | Route page component paired with its `+page.gql` or `+page.ts` query.                              |
| `src/pages/**/+layout.vue`      | Persistent layout wrapping child routes through `<RouterView>`; can declare its own `+layout.gql`. |
| `src/pages/(group)/+layout.vue` | Pathless layout group that shares a layout without adding a URL segment.                           |
| `.flamme/routes.ts`             | Generated route records with coerced param mappings and loader factories.                          |

By default (`routing.compose: 'route'`), the compiler merges each route's query with every ancestor layout query into a single **composed operation**. Navigating into a nested layout + page sends one HTTP request while preserving every participant artifact so component reads and fragment masking behave identically.

Composition trades compile size for fewer round trips: measured on a 402-route project, `routing.compose: 'route'` compiles in 660 ms and emits 2.6 MB of artifacts, compared to 288 ms and 1.0 MB with `routing.compose: 'document'`. Set `routing.compose: 'document'` if you want smaller generated output or must stick to a strict server-side operation allowlist. See [Routing and route loaders](/routing#what-composition-costs).

## The three plugin hosts

Flamme exposes three plugin hosts with the same basic shape (an object with a `name` and optional lifecycle hooks):

| Host                        | Runs in              | Configured via                              | Unit of work                      |
| --------------------------- | -------------------- | ------------------------------------------- | --------------------------------- |
| Compiler (`CompilerPlugin`) | Node (build time)    | `flamme.config.ts` or `flamme({ plugins })` | Once per project or per document. |
| Client (`ClientPlugin`)     | App runtime          | `createFlamme()` or `createClient()`        | Once per request.                 |
| Vite (`FlammeVitePlugin`)   | Dev server and build | `flamme({ plugins })`                       | Per Vite module.                  |

A single `flamme({ plugins })` entry can supply both a Vite plugin and a compiler plugin so features that span codegen and Vite stay together:

```ts:vite.config.ts
flamme({
  plugins: [{ name: 'flamme:routes', compiler: flammeRoutesPlugin() }],
});
```

Any compiler plugin registered there also runs under `flamme generate`. See [Plugins](/plugins) for full hook signatures and examples.

## Package boundaries

Flamme keeps package dependencies strictly acyclic so browser bundles stay small and compiler code never leaks to the client:

- **`@flamme-graphql/runtime`** has zero workspace dependencies. It runs anywhere (browser, Node, SSR, or DOM-free unit tests).
- **`@flamme-graphql/core`** is Node-only and wraps the native Rust compiler. Your app source never imports it at runtime.
- **`@flamme-graphql/vue`** and **`@flamme-graphql/router`** bind `@flamme-graphql/runtime` to Vue reactivity and `vue-router`.
- Feature packages like **`@flamme-graphql/local`** attach cleanly as a `ClientPlugin` passed to `createFlamme({ plugins })` rather than reaching into internal client state.
- **`@flamme-graphql/content-mapper`** bridges TypeScript 7.1 and `@flamme-graphql/core` so `.gql` and `.graphql` imports are typed in memory with full UTF-16 span maps.
- `@flamme-graphql/vite` serves compiled artifact modules and `virtual:flamme/*` shims straight from memory (with `flamme generate` available whenever you want materialized files or persisted query manifests).

## Where to go next

- [Core concepts](/concepts) for the core vocabulary and how documents, caches, and local-first state fit together.
- [Fragments](/fragments) for masking, fragment props, arguments, and pagination.
- [Cache](/cache) for record keys, optimistic layers, and cache policies.
- [Routing and route loaders](/routing) for route conventions and request composition.
- [Plugins](/plugins) for extending the compiler, client, or Vite host.
- [Comparison with other clients](/parity) for how Flamme stacks up against Relay, Houdini, urql, graphql-codegen, and gql.tada.
- [Limitations](/limitations) for what Flamme intentionally leaves out today.

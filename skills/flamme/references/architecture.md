# Architecture

> Start here · https://flamme.hebilicious.workers.dev/architecture

Flamme splits GraphQL work cleanly across build time and runtime: a native Rust compiler validates and compiles your documents into typed artifacts and selection trees, while a compact zero-parser TypeScript runtime (see [Client benchmarks](https://flamme.hebilicious.workers.dev/client-benchmarks#client-bundle-size) for measured bundle sizes) manages a normalized cache, reactive Vue subscriptions, and route loaders.

## Why Flamme works this way

Most GraphQL pain in Vue apps comes from queries living far away from the components that render their fields.

| Problem            | Root cause                                            | Flamme's answer                                                 |
| ------------------ | ----------------------------------------------------- | --------------------------------------------------------------- |
| Over-fetching      | Page queries grow as children change and never shrink | Components own fragments; the compiler merges spreads           |
| Prop drilling      | Parents forward fields they never render              | Parents pass opaque `$key` refs; child fields stay masked       |
| Stale mutation UI  | Components hold separate copies of responses          | Every query and fragment subscribes to one normalized cache     |
| Request waterfalls | Components fetch on mount in sequence                 | Route loaders compose and fetch layouts + pages before mount    |
| Query / type drift | Queries live apart from types or rely on casts        | Content mappers type `.gql` and `<fragment>` directly in memory |

## How the pieces fit together

1. **Documents live with their owners.** Page queries sit beside `+page.vue`, and component fragments live in `<fragment lang="graphql">` or a sibling `.gql` file (`FLM1075`, `FLM1076`).
2. **In-memory TypeScript mappers and Vite virtual modules.** `@flamme-graphql/content-mapper` and `@vue/content-mapper` project GraphQL types straight into TypeScript, while `@flamme-graphql/vite` serves compiled artifacts (`raw`, SHA-256 `hash`, selection tree) straight from memory.
3. **Artifact-driven normalized cache.** Responses split into `Type:key` records; reads walk the precompiled selection tree.
4. **Fragments are data contracts, not requests.** Parents spread fragments by name into one wire operation; children read from cache through `fragmentProp` and `useFragment`.

_[Diagram: The compile pipeline]_

## Rust compiler, TypeScript orchestration

`@flamme-graphql/core` loads a native Rust binding via optional platform dependencies (with a WASI fallback and no JS compiler implementation; missing binaries fail loudly with `FLM2010`).

| Responsibility            | Layer        | Scope                                                         |
| ------------------------- | ------------ | ------------------------------------------------------------- |
| Config & schema loading   | TypeScript   | Loads `flamme.config.ts`, local SDL, or remote introspection  |
| Schema indexing           | Rust         | Indexes types, fields, `@key`, and `@list` registrations      |
| Discovery & validation    | Rust         | Scans `.gql`, `.graphql`, `.vue` in parallel; emits `FLM1xxx` |
| IR & artifact emission    | Rust         | Builds selection trees, masking, and virtual/disk modules     |
| Incremental session cache | Rust         | Caches schema hash, `@list` fingerprint, and per-document IR  |
| Plugins & route planning  | TypeScript   | Runs hooks and collects plugin edits to the generated files   |
| Atomic writes             | Rust binding | Compares the final files and renames changed ones into place  |

The compiler keeps generated text in memory. Plugins can read or replace it before the driver sends the final file list to the binding. The driver removes stale files and commits the cache after a successful write.

Incremental rebuilds reuse cached IR whenever a document's text, transitive spreads, schema hash, and `@list` fingerprint are unchanged, producing output byte-identical to a cold build.

> **Note: Plugin hooks across the Rust boundary**
>
> Observer hooks (`config`, `configResolved`, `beforeExtract`) and emit hooks (`beforeEmit`, `afterEmit`, `routeDocuments`) run normally. Mid-compile AST hooks (`transformDocument`, `validate`, `afterExtract`) fail fast with `FLM2005`.

## The four compile stages

1. **Extract:** Discovers `.gql`/`.graphql` documents, `<fragment>` SFC blocks, and `+page`/`+layout` modules.
2. **Validate:** Runs GraphQL schema rules plus Flamme diagnostics (`FLM1001`, `FLM1002`, `FLM1008`, `FLM1036`, `FLM1075`, `FLM1076`).
3. **Build IR:** Resolves spreads, computes `visible` masking flags, and attaches `@list`, `@paginate`, `@loading`, `@defer`, and `@stream` metadata.
4. **Emit:** Produces deterministic modules served in memory by Vite (or written to `.flamme/` via `flamme generate`, plus `.flamme/persisted.json` with `--persisted`).

## Runtime data flow

Components never touch raw GraphQL strings or `fetch`; they read reactive Vue refs backed by the normalized cache.

_[Diagram: The runtime data flow]_

| Layer            | Package                                         | Role                                                                     |
| ---------------- | ----------------------------------------------- | ------------------------------------------------------------------------ |
| Document         | App source                                      | `.gql` files and `<fragment>` SFC blocks                                 |
| Artifact         | Compiled (`@flamme-graphql/runtime` types)      | `raw`, SHA-256 `hash`, `selection`, policies, directives                 |
| Client           | `@flamme-graphql/runtime`                       | Plugin pipeline, request dedupe, refcounted stores                       |
| Normalized cache | `@flamme-graphql/runtime`                       | `Type:key` store with field-level dirty tracking                         |
| Composables      | `@flamme-graphql/vue`, `@flamme-graphql/router` | `useQuery`, `useFragment`, `useFragments`, `useMutation`, `usePageQuery` |

Every request passes through five client plugin stages (`start`, `beforeNetwork`, `network`, `afterNetwork`, `end`, plus `cleanup`) in fixed order: `cachePlugin`, `fetchPlugin`, the operation-kind plugin, custom plugins, and `throwOnError` last. Built-in transports cover HTTP + `@defer`/`@stream` (`createFetchTransport`), `graphql-transport-ws` (`createWebSocketTransport`), and `graphql-sse` (`createSseTransport`). Subscriptions write into the same normalized cache as queries and mutations.

`@flamme-graphql/vue` and `@flamme-graphql/router` build on standard Vue reactivity and dependency injection with no Vapor-only runtime calls. Walkthroughs default to Vue 3.6 Vapor (`createVaporApp`, `createVaporSSRApp`, `<script setup vapor>`, `useDeferred`), while standard Vue VDOM apps (`createApp`, `createSSRApp`, `<script setup>`, standard `RouterView` from `vue-router`, and either `<Deferred>` or `useDeferred`) work out of the box.

## Routes, layouts, and composed loaders

Files under `src/pages/` compile into route records (`virtual:flamme/routes`). Each `+page.gql` becomes a loader that runs before mount, and `+layout.gql` wraps nested routes (`(group)/+layout.vue` shares a layout without adding a URL segment).

_[Diagram: The route-loading sequence]_

By default (`routing.compose: 'route'`), Flamme merges a page query with every ancestor layout query into one composed operation so navigation costs one HTTP request while keeping masking intact. Set `routing.compose: 'document'` if you need smaller output or a fixed per-document server allowlist ([details](./routing.md#what-composition-costs)).

## The three plugin hosts

| Host                        | Runs in   | Configured via                              | Granularity         |
| --------------------------- | --------- | ------------------------------------------- | ------------------- |
| Compiler (`CompilerPlugin`) | Node      | `flamme.config.ts` or `flamme({ plugins })` | Project or document |
| Client (`ClientPlugin`)     | Runtime   | `createFlamme()` or `createClient()`        | Per request         |
| Vite (`FlammeVitePlugin`)   | Dev/build | `flamme({ plugins })`                       | Per Vite module     |

A single `flamme({ plugins })` entry can provide both a Vite plugin and a compiler plugin:

`vite.config.ts`

```ts
flamme({
  plugins: [{ name: "flamme:routes", compiler: flammeRoutesPlugin() }],
});
```

## Package boundaries

Package dependencies stay strictly acyclic so compiler code never enters browser bundles:

| Package                          | Role                                                                           |
| -------------------------------- | ------------------------------------------------------------------------------ |
| `@flamme-graphql/runtime`        | Zero-dependency cache, client, and transports (plus `/core` minimal SSR entry) |
| `@flamme-graphql/core`           | Node-only wrapper around the native Rust compiler                              |
| `@flamme-graphql/vue`, `router`  | Vue composables (Vapor and standard VDOM) and `vue-router` data loaders        |
| `@flamme-graphql/local`          | Local-first persistence and offline queue `ClientPlugin`                       |
| `@flamme-graphql/content-mapper` | TypeScript content mapper and Vue `<fragment>` plugin                          |
| `@flamme-graphql/vite`           | In-memory virtual modules and HMR integration                                  |

## Where to go next

- [Core concepts](./concepts.md), [Fragments](./fragments.md), [Cache](./cache.md), and [Routing and route loaders](./routing.md).
- [GraphQL over REST](./graphql-over-rest.md), [Plugins](./plugins.md), [Comparison with other clients](https://flamme.hebilicious.workers.dev/parity), and [Limitations](./limitations.md).

---
title: "Errors"
group: "Operating"
order: 1
slug: "errors"
---

# Errors

Every `FLM` code in Flamme is unique across compiler, router, Vite, and runtime subsystems. Select any code below for its full message templates and explanation, or fetch `/errors/<CODE>.md` directly as plain Markdown (for example `/errors/FLM1062.md`).

::: error-index

## How errors surface

Errors in Flamme surface through three distinct channels:

1. **Compile diagnostics (`FLM1xxx`, `FLM2xxx`, `FLM3xxx`).** The compiler and route generator report structured `Diagnostic` records with stable, unique codes, source locations, optional `related` entries, and optional `hint`s. `formatDiagnostic` renders `file:line:column severity CODE: message` followed by indented `related` entries and `hint:`. When any error-severity diagnostic exists, `.flamme/` is left untouched.
2. **Result errors (`QueryResult.errors`).** GraphQL execution errors and transport failures appear on the result object. The store never hides `errors` behind `data: null`.
3. **Thrown runtime errors (`FLM3001`-`FLM3004`, `FLM4xxx`).** Runtime failures extend `FlammeRuntimeError` (`name`, literal `readonly code`, optional `hint` and `cause`) so you can branch on `instanceof` or `error.code`. Setup and wiring mistakes (`FLM4009`-`FLM4021`) throw a plain `Error` synchronously and are excluded from the tagged `FlammeError` union in `@flamme-graphql/effect`. Development warnings (`FLM4007`, `FLM4008`, `FLM4024`) log to `console.warn`.

Invalid GraphQL documents are caught before they ever reach a browser:

```proof
id: flamme-check-reports-error
claim: A broken GraphQL document fails `flamme check` with an error code, message, file, line, and column.
check: flamme-check-reports-error
expected: `flamme check --json` reports `FLM1003` with severity `error` at the exact line and column of the invalid document.
```

Runtime transport failures are wrapped in typed error classes so application code can branch on `instanceof` or `error.code`:

```proof
id: transport-failure-is-network-error
claim: A failed transport call rejects with a typed `NetworkError` (`FLM3001`) preserving the original cause.
check: transport-failure-is-network-error
expected: A rejecting transport throws `NetworkError` (`FLM3001`) with `cause` intact, and an errors-only response rejects with the server message.
```

## How request failures surface

| API                                        | Behavior on failure                                                                                                        |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| `useQuery`                                 | Catches `store.send` rejections automatically; inspect reactive `errors`, `fetching`, and `data` on the handle.            |
| `useQuery.refetch()`                       | Runs a `NetworkOnly` fetch and rejects on transport errors or data-less GraphQL error payloads.                            |
| `useQuery.loadNextPage()`                  | Awaits `client.fetchNextPage` and rejects on transport or GraphQL error payloads.                                          |
| `useMutation.mutate()`                     | Rejects unless `throwOnError: false`. On a data-less GraphQL error payload, throws `new Error(result.errors[0]?.message)`. |
| `useSubscription`                          | Turns transport failures into a single-entry `errors` list and sets `connected` to `false`.                                |
| `client.query` / `client.mutate`           | Rejects when the response has no data and at least one error.                                                              |
| `client.readQuery` / `client.readFragment` | Reads only from cache, never issues requests, and always returns `errors: null`.                                           |

Rejections are controlled by the built-in `throwOnError` plugin at the end of the client pipeline (`cachePlugin` -> `fetchPlugin` -> operation plugin -> custom plugins -> `throwOnError`). It throws the first `Error` instance when present (so `instanceof NetworkError` works), or rejects with the GraphQL error array otherwise. `CacheOnly` misses never reject. Set `throwOnError: false` in `ClientConfig` to keep errors on the returned result instead of throwing.

Each GraphQL execution error has the standard response shape:

```ts
interface GraphQLResponseError {
  readonly message: string;
  readonly path?: readonly (string | number)[];
  readonly locations?: readonly { readonly line: number; readonly column: number }[];
  readonly extensions?: Readonly<Record<string, unknown>>;
}
```

## Route planner `onError` modes

The route planner (`planRoutes` in `@flamme-graphql/router`) reports route-table findings through `flammeRoutesPlugin({ onError })`. Invalid records are omitted rather than partially generated, while valid routes still emit. The Vite plugin runs the same planner and logs any findings not already reported by a registered plugin.

| `onError` mode       | Behavior                                                                 |
| -------------------- | ------------------------------------------------------------------------ |
| `'report'` (default) | Reports findings as warnings and exits `0`.                              |
| `'fail'`             | Promotes findings to errors, aborts before writing files, and exits `1`. |
| `'ignore'`           | Suppresses findings and writes the route table.                          |

Route composition (`planComposition` in `@flamme-graphql/router`) merges a route's layout and page documents into a single operation. Except for [FLM3018](/errors/FLM3018) (a fatal name collision), composition conflicts emit warnings and never break the build: most fall the route back to one request per document ([FLM3014](/errors/FLM3014), [FLM3024](/errors/FLM3024), and [FLM3025](/errors/FLM3025) still compose).

## Compiler and Vite error classes

- **`CompileError`**: Thrown by `compileProject`, the Vite codegen path, and the CLI when an error diagnostic exists. Fields: `diagnostics: readonly Diagnostic[]` (sorted); `message` is `formatDiagnostics(diagnostics)`.
- **`ConfigError`**: Thrown during config loading and resolution. Fields: `code: 'FLM2001' | 'FLM2004' | 'FLM2005'`.
- **`SchemaError`**: Thrown during schema loading, parsing, and indexing. Fields: `code = 'FLM2002'`.
- **`EmitError`**: Thrown when writing the generated tree fails. Fields: `code = 'FLM2003'`.
- **`VizeSeamError`**: Thrown by `@flamme-graphql/vite` when `@vizejs/native` cannot load or a `graphql()` document survives Vize. Fields: `code = 'FLM2012'`, `hint: string | undefined`.

The CLI maps these error classes to exit codes and prints diagnostics via `formatDiagnostics` to stderr (or stdout in `check` mode).

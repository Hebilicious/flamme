---
title: "Errors"
group: "Operating"
order: 1
slug: "errors"
---

# Errors

Every `FLM` code is unique across compiler, config, route, and runtime subsystems. Select any code below for message templates and fixes, hover any `FLMxxxx` badge across the docs for a quick card, or fetch `/errors/<CODE>.md` as plain Markdown.

::: error-index

## How errors surface

Errors surface through three channels:

1. **Compile diagnostics (`FLM1xxx`, `FLM2xxx`, `FLM3xxx`):** Structured `Diagnostic` records (`file:line:column severity CODE: message`, plus `related` and `hint`). Any error diagnostic leaves `.flamme/` untouched.
2. **Result errors (`QueryResult.errors`):** GraphQL execution errors and transport failures stay visible on the result alongside any cached `data`.
3. **Thrown runtime errors (`FLM3001`–`FLM3004`, `FLM4xxx`):** Runtime errors extend `FlammeRuntimeError` (`code`, `hint`, `cause`). Setup mistakes (`FLM4009`–`FLM4021`) throw a plain `Error` synchronously; dev warnings (`FLM4007`, `FLM4008`, `FLM4024`) log to `console.warn`.

```proof
id: flamme-check-reports-error
claim: A broken GraphQL document fails `flamme check` with an error code, message, file, line, and column.
check: flamme-check-reports-error
expected: `flamme check --json` reports `FLM1003` with severity `error` at the exact line and column of the invalid document.
```

```proof
id: transport-failure-is-network-error
claim: A failed transport call rejects with a typed `NetworkError` (`FLM3001`) preserving the original cause.
check: transport-failure-is-network-error
expected: A rejecting transport throws `NetworkError` (`FLM3001`) with `cause` intact, and an errors-only response rejects with the server message.
```

## How request failures surface

| API                                        | Failure behavior                                                              |
| ------------------------------------------ | ----------------------------------------------------------------------------- |
| `useQuery`                                 | Catches rejections; inspect reactive `errors`, `fetching`, and `data`         |
| `useQuery.refetch()` / `loadNextPage()`    | Rejects on transport or data-less GraphQL error payloads                      |
| `useMutation.mutate()`                     | Rejects unless `throwOnError: false` (default `false` in local-first mode)    |
| `useSubscription`                          | Surfaces transport error in `errors` and sets `connected: false`              |
| `client.query` / `client.mutate`           | Rejects when response has errors and no data (`CacheOnly` misses never throw) |
| `client.readQuery` / `client.readFragment` | Pure cache read; never issues requests; always `errors: null`                 |

The built-in `throwOnError` plugin runs last in the client pipeline; set `throwOnError: false` in `ClientConfig` to keep all errors on the returned result.

```ts
interface GraphQLResponseError {
  readonly message: string;
  readonly path?: readonly (string | number)[];
  readonly locations?: readonly { readonly line: number; readonly column: number }[];
  readonly extensions?: Readonly<Record<string, unknown>>;
}
```

## Route planner `onError` modes

| `onError` mode       | Behavior                                        |
| -------------------- | ----------------------------------------------- |
| `'report'` (default) | Warns on route findings and exits `0`           |
| `'fail'`             | Promotes route findings to errors and exits `1` |
| `'ignore'`           | Suppresses route findings                       |

Except for [FLM3018](/errors/FLM3018) (fatal name collision), route composition conflicts warn and fall back to per-document loaders ([FLM3014](/errors/FLM3014), [FLM3024](/errors/FLM3024), and [FLM3025](/errors/FLM3025) still compose).

## Compiler and Vite error classes

| Class              | Codes                           | Trigger                                                    |
| ------------------ | ------------------------------- | ---------------------------------------------------------- |
| `CompileError`     | `FLM1xxx` (`diagnostics` array) | Document extraction or validation errors                   |
| `ConfigError`      | `FLM2001`, `FLM2004`, `FLM2005` | Config loading, resolution, or plugin error                |
| `SchemaError`      | `FLM2002`                       | Schema load, parse, or indexing failure                    |
| `EmitError`        | `FLM2003`                       | Failed disk write during `flamme generate`                 |
| `VizeSeamError`    | `FLM2012`                       | `@flamme-graphql/vite` Vize integration error              |
| `ManifestError`    | `FLM2013`                       | Unreadable or malformed `--manifest` file                  |
| `GitError`         | `FLM2014`                       | Missing git repository or invalid `--base` ref             |
| `FixConflictError` | `FLM2015`                       | Overlapping, stale, out-of-project, or failed `flamme fix` |

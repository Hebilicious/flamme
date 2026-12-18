---
title: "Plugins"
group: "Operating"
order: 3
slug: "plugins"
---

# Plugins

Flamme provides three extension points: compiler plugins for code generation, client plugins for the runtime request pipeline, and Vite host plugins that wire both into your build.

| Host     | Type                                        | Registered via                                                      | Built-ins                                                                      |
| -------- | ------------------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Compiler | `CompilerPlugin` (`@flamme-graphql/core`)   | `plugins` in `flamme.config.ts` or `flamme({ plugins })`            | None by default; `flammeRoutesPlugin()` is the standard route generator plugin |
| Client   | `ClientPlugin` (`@flamme-graphql/runtime`)  | `plugins` in `createFlamme()`, `createClient()`, or `flammeLayer()` | `cachePlugin`, `fetchPlugin`, operation-kind plugin, `throwOnError`            |
| Vite     | `FlammeVitePlugin` (`@flamme-graphql/vite`) | `plugins` in `flamme()`                                             | `vite:flamme:transform` and `vite:flamme`                                      |

Every plugin is a plain object with a `name` and whichever hooks it needs. Plugins communicate through a shared context object and run in deterministic order without needing to know about each other.

## Compiler plugins

Wrap compiler plugins in `definePlugin()` for full type inference and editor completion:

```ts:flamme.config.ts
import { defineConfig, definePlugin } from '@flamme-graphql/core';

/** Writes a JSON index of compiled document names into `.flamme/documents.json`. */
const documentIndex = definePlugin({
  name: 'document-index',
  beforeEmit(context) {
    const names = context.documents.map((document) => document.name);
    context.emit.add('documents.json', `${JSON.stringify(names, null, 2)}\n`);
  },
});

export default defineConfig({
  schemaPath: './server/schema.graphql',
  plugins: [documentIndex],
});
```

By the time `beforeEmit` runs, the compiler has populated `context.emit` with its generated artifacts, types, and runtime files. Your plugin can inspect `context.documents` (compiled documents) and `context.rawDocuments` (all extracted documents), then add, edit, or remove files in the emit bag.

### Lifecycle hooks

All hooks are optional and may return a Promise (which the host awaits before moving to the next plugin).

| Hook                | Timing                                                                          | Allowed behavior                                                                 |
| ------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `config`            | Inside `loadConfig`, before config normalization.                               | Return a replacement `FlammeConfig` (or `undefined` to keep the current config). |
| `configResolved`    | Once per run, after config resolution and before schema loading.                | Inspect the final `ResolvedConfig`.                                              |
| `beforeExtract`     | After schema loading, before file discovery.                                    | Inspect config and run options.                                                  |
| `afterExtract`      | After parsing.                                                                  | Unsupported (`FLM2005`): IR compilation runs inside Rust.                        |
| `transformDocument` | Per document after IR build.                                                    | Unsupported (`FLM2005`).                                                         |
| `validate`          | Per document after transforms.                                                  | Unsupported (`FLM2005`).                                                         |
| `beforeEmit`        | Before writing files (also runs during `flamme check`).                         | Add, replace, or delete files in `context.emit`, or call `context.report()`.     |
| `afterEmit`         | After files are written to disk (skipped in `check` mode or on earlier errors). | Inspect `context.written`.                                                       |

### Execution order

Compiler plugins run in three phases based on `enforce`:

1. Plugins with `enforce: 'pre'` (for example, setup work in `beforeExtract`).
2. Plugins without `enforce`, in the order listed in `flamme.config.ts`.
3. Plugins with `enforce: 'post'` (for example, `beforeEmit` hooks that read files added by earlier plugins).

The same ordering applies to `config` hooks. Generated files are always written in sorted path order so output stays deterministic.

### Modifying generated output with `context.emit`

`context.emit` maps paths relative to `.flamme/` to their string contents:

| Method                  | Behavior                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------- |
| `add(path, content)`    | Adds a new file. Throws if another plugin already added `path`.                                   |
| `set(path, content)`    | Adds or replaces a file, clearing any previous tombstone for `path`.                              |
| `get(path)`             | Returns the current file content, or `undefined` if absent.                                       |
| `has(path)`             | Returns `true` if `path` is in the bag.                                                           |
| `delete(path)`          | Removes `path` from the bag and records a tombstone so the file is deleted from disk after write. |
| `paths()` / `entries()` | Iterates paths or `[path, content]` pairs in insertion order.                                     |
| `deleted()`             | Lists tombstoned paths in insertion order.                                                        |
| `size`                  | Number of files currently in the bag.                                                             |

Paths are normalized lexically (backslashes become `/`, and `artifacts/./A.ts` becomes `artifacts/A.ts`). Passing an absolute path or a path that escapes `.flamme/` (such as `../escaped.ts`) throws and is reported as `FLM2005`. Because validation is lexical, avoid symlinks inside `.flamme/` that point outside the directory.

In `flamme check` mode, `beforeEmit` still runs so plugins can report diagnostics, but nothing is written to or deleted from disk.

Common patterns for customizing generated files:

- **Replace a file:** `context.emit.set('props.ts', customProps(context))`
- **Remove a file:** `context.emit.delete('graphql/inputs.ts')`
- **Append to a file:** `context.emit.set(file, `${context.emit.get(file) ?? ''}${extra}`)`

By default, the compiler populates `artifacts/<Name>.ts`, `index.ts`, `ambient.d.ts`, `props.ts`, `schema.graphql`, `graphql/enums.ts`, `graphql/inputs.ts`, `tsconfig.json`, `runtime/index.ts`, `manifest.json`, and (with `--persisted`) `persisted.json`. Adding `flammeRoutesPlugin()` adds `routes.ts`, `auto-routes.ts`, and `records/*`.

(`createCompilerHost` is also exported if you are building a custom driver that orchestrates compiler stages manually.)

### Error handling

If a compiler plugin hook throws or rejects, Flamme records diagnostic `FLM2005` naming the plugin and hook:

```text
flamme.config.ts:1:1  FLM2005  Compiler plugin "document-index" failed in beforeEmit: EACCES: permission denied
```

Remaining plugins still run so all diagnostics appear in a single pass. If any error occurs before files are written (including in `config` or `beforeEmit`), disk writes are skipped and the previous `.flamme/` directory remains intact. If an `afterEmit` hook throws, the files are already on disk and are not rolled back.

To report warnings or non-throwing errors from a plugin, call `context.report(diagnostic)` instead of throwing.

### Working with GraphQL 17 ASTs

`context.rawDocuments[i].ast` is parsed with GraphQL 17 (`experimentalFragmentArguments` enabled). Documents using [fragment arguments](/fragments#fragment-arguments) include `FragmentSpread.arguments` and `FragmentDefinition.variableDefinitions`.

If your plugin prints or traverses these ASTs using `graphql` 16, `print()` and `visit()` silently strip fragment arguments:

```text
...SpeciesName(format: Slug) @as(name: "slug")   graphql 17 print()
...SpeciesName @as(name: "slug")                 graphql 16 print()
```

Import `print` and `visit` from `graphql` 17 in plugins that inspect or serialize ASTs. If your project resolves `graphql` < 17 while using compiler plugins and fragment arguments, Flamme emits warning `FLM2009`.

### Configuring `flammeRoutesPlugin`

`flammeRoutesPlugin({ onError })` controls how filesystem routing findings (`FLM3001`-`FLM3017`) affect builds:

| `onError`            | Behavior                                                     | `flamme generate` / `flamme check` |
| -------------------- | ------------------------------------------------------------ | ---------------------------------- |
| `'report'` (default) | Reports findings as warnings and writes the route table.     | Prints warnings, exits `0`         |
| `'fail'`             | Promotes findings to errors and aborts before writing files. | Prints errors, exits `1`           |
| `'ignore'`           | Suppresses route findings and writes the route table.        | Silent, exits `0`                  |

Use `'report'` during development and switch to `'fail'` in CI if you want route warnings to block merges.

## Client plugins

A `ClientPlugin` hooks into every network-bound request passing through the runtime client. The pipeline runs plugins in forward order for `start`, `beforeNetwork`, and `network`, reverse order for `afterNetwork`, and forward order again for `end`.

| Hook            | When it runs                                                            |
| --------------- | ----------------------------------------------------------------------- |
| `start`         | At request start, before cache lookup.                                  |
| `beforeNetwork` | After cache policy resolution, right before sending over the transport. |
| `network`       | Executes the transport call (`fetchPlugin` provides the default).       |
| `afterNetwork`  | Runs in reverse plugin order as the response is written to cache.       |
| `end`           | Runs last in forward order, after commits finish.                       |
| `cleanup`       | Runs when the last subscriber disconnects or the client is disposed.    |

The built-in pipeline order is: `cachePlugin`, `fetchPlugin`, the operation-kind plugin, your custom plugins, and `throwOnError`. Call `pluginsFor(client, kind)` to inspect the resolved list.

Here is a plugin that logs request durations:

```ts
import { createFetchTransport } from "@flamme-graphql/runtime";
import type { ClientPlugin } from "@flamme-graphql/runtime";
import { createFlamme } from "@flamme-graphql/vue";

const started = new Map<number, number>();

const timing: ClientPlugin = {
  name: "timing",
  start(context) {
    started.set(context.requestId, performance.now());
  },
  end(context) {
    const began = started.get(context.requestId);
    started.delete(context.requestId);
    if (began !== undefined) {
      console.debug(`${context.artifact.name} took ${Math.round(performance.now() - began)} ms`);
    }
  },
};

export const flamme = createFlamme({
  fetch: createFetchTransport({ url: "/graphql" }),
  plugins: [timing],
});
```

```proof
id: client-plugin-sees-request
claim: A client plugin receives `start` and `end` hooks for network requests and is not invoked for direct cache hits.
check: client-plugin-sees-request
expected: A network read fires `start` and `end` in order for `DocPage`, while a subsequent cache read triggers neither hook.
```

Each hook receives `RequestContext`, which exposes the `client`, `cache`, `artifact`, `variables`, `policy`, `AbortSignal`, monotonic `requestId`, live `result`, `commit()`, and `fetchNetwork()`.

For a production example, `@flamme-graphql/local` exposes its persistence layer as `local.plugin` (automatically installed by `createFlamme({ local: true })`). `@flamme-graphql/effect` accepts the same `plugins` option in `flammeLayer()`.

## Vite host plugins

The `flamme()` Vite plugin accepts a `plugins` array whose entries can register a `compiler` plugin, a standard `vite` plugin, or both:

| Field      | Behavior                                                                                                      |
| ---------- | ------------------------------------------------------------------------------------------------------------- |
| `compiler` | Appends compiler plugin(s) to the resolved config for Vite dev, build, and CLI passes.                        |
| `vite`     | Appends Vite plugin(s) to the array returned by `flamme()`, right after the two built-in Flamme Vite plugins. |

```ts:vite.config.ts
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { flamme } from '@flamme-graphql/vite';
import { definePlugin } from '@flamme-graphql/core';
import type { Plugin } from 'vite';

const buildStamp: Plugin = {
  name: 'build-stamp',
  transform(code, id) {
    return id.endsWith('.ts') ? { code, map: null } : null;
  },
};

const documentIndex = definePlugin({
  name: 'document-index',
  beforeEmit(context) {
    context.emit.add('documents.json', `${JSON.stringify(context.documents.length)}\n`);
  },
});

export default defineConfig({
  plugins: [
    flamme({
      plugins: [
        { name: 'build-stamp', vite: buildStamp },
        { name: 'document-index', compiler: documentIndex },
      ],
    }),
    vue(),
  ],
});
```

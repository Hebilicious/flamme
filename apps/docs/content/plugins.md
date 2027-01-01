---
title: "Plugins"
description: "Extend Flamme through CompilerPlugin, ClientPlugin, and FlammeVitePlugin hooks with ordered execution and virtual file emission."
group: "Operating"
order: 3
slug: "plugins"
---

# Plugins

Flamme exposes three plugin hosts with plain `{ name, ...hooks }` objects:

| Host     | Type                                        | Configured via                                      | Built-ins                                                 |
| -------- | ------------------------------------------- | --------------------------------------------------- | --------------------------------------------------------- |
| Compiler | `CompilerPlugin` (`@flamme-graphql/core`)   | `flamme.config.ts` or `flamme({ plugins })`         | `flammeRoutesPlugin()` (filesystem route generator)       |
| Client   | `ClientPlugin` (`@flamme-graphql/runtime`)  | `createFlamme()`, `createClient()`, `flammeLayer()` | `cachePlugin`, `fetchPlugin`, kind plugin, `throwOnError` |
| Vite     | `FlammeVitePlugin` (`@flamme-graphql/vite`) | `flamme({ plugins })`                               | `vite:flamme:transform` and `vite:flamme`                 |

## Compiler plugins

Wrap compiler plugins in `definePlugin()` for type inference:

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

| Hook                | Timing                                      | Behavior                                                                                                   |
| ------------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `config`            | Inside `loadConfig` before normalization    | Return replacement `FlammeConfig` or `undefined`                                                           |
| `configResolved`    | Once after config resolution                | Inspect `ResolvedConfig`                                                                                   |
| `beforeExtract`     | After schema load, before discovery         | Inspect config and run options                                                                             |
| `afterExtract`      | Mid-compile AST stage                       | Unsupported (`FLM2005`; runs in Rust)                                                                      |
| `transformDocument` | Mid-compile IR stage                        | Unsupported (`FLM2005`)                                                                                    |
| `validate`          | Mid-compile validation stage                | Unsupported (`FLM2005`)                                                                                    |
| `beforeEmit`        | Before writes (also runs in `flamme check`) | Edit `context.emit` (starts empty in `flamme check`, which skips tree emission) or call `context.report()` |
| `afterEmit`         | After disk writes (skipped in `check` mode) | Inspect `context.written`                                                                                  |

Plugins run in `enforce: 'pre'`, default, then `enforce: 'post'` order. Inside `beforeEmit`, `context.emit` exposes `add`, `set`, `get`, `has`, `delete` (records a tombstone), `paths`, `entries`, `deleted`, and `size`, normalizing paths lexically under `.flamme/` (escaping paths fail with `FLM2005`).

Throwing inside a hook records `FLM2005`; pre-emit errors skip disk writes cleanly while `afterEmit` errors do not roll back already-written files. Prefer `context.report(diagnostic)` for non-throwing warnings or errors.

`context.rawDocuments[i].ast` uses GraphQL 17 (`experimentalFragmentArguments`). Plugins printing or traversing ASTs must use `graphql` 17 (`FLM2009` warns if `graphql` < 17 is resolved alongside fragment arguments; see [Fragments](/fragments#fragment-arguments)).

### Configuring `flammeRoutesPlugin`

| `onError`            | Behavior                                         | CLI exit |
| -------------------- | ------------------------------------------------ | -------- |
| `'report'` (default) | Reports `FLM3007`–`FLM3025` as warnings          | `0`      |
| `'fail'`             | Promotes route findings to errors; aborts writes | `1`      |
| `'ignore'`           | Suppresses route findings                        | `0`      |

## Client plugins

A `ClientPlugin` hooks into every network-bound request (`start`, `beforeNetwork`, and `network` run in forward order; `afterNetwork` runs in reverse; `end` runs last; `cleanup` runs when the last subscriber leaves or on `dispose()`). Built-in order: `cachePlugin`, `fetchPlugin`, operation-kind plugin, custom plugins, `throwOnError`.

```ts
import { createFetchTransport, type ClientPlugin } from "@flamme-graphql/runtime";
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

## Vite host plugins

Pass `{ name, compiler?, vite? }` entries to `flamme({ plugins })` to bundle Vite and compiler plugins together:

```ts:vite.config.ts
import { defineConfig, type Plugin } from 'vite';
import vue from '@vitejs/plugin-vue';
import { flamme } from '@flamme-graphql/vite';
import { definePlugin } from '@flamme-graphql/core';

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

---
title: "Plugins"
group: "Operating"
order: 3
slug: "plugins"
---

# Plugins

Flamme is a core plus three plugin hosts. The compiler, the client and the Vite integration each
define a hook interface and take your plugins the same way; the client and the Vite integration also
run every built-in feature through theirs.

| Host     | Interface                                      | Registered with                                                                         | Built-ins                                                                                                           |
| -------- | ---------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Compiler | `CompilerPlugin` from `@flamme-graphql/core`   | `plugins` in `flamme.config.ts`, and `plugins` on `flamme()` for the Vite-driven passes | none: the compiler owns the generated tree, and `flammeRoutesPlugin()` is the one compiler plugin the apps register |
| Client   | `ClientPlugin` from `@flamme-graphql/runtime`  | `plugins` on `createFlamme()`, `createClient()` or `flammeLayer()`                      | `cachePlugin`, `fetchPlugin`, the artifact-kind plugin, `throwOnError`                                              |
| Vite     | `FlammeVitePlugin` from `@flamme-graphql/vite` | `plugins` on `flamme()`                                                                 | `vite:flamme:transform` and `vite:flamme`                                                                           |

A plugin is an object with a `name` and any subset of the host's hooks. Plugins see one shared context
and run in a defined order, so a plugin does not need to know another plugin exists.

## A compiler plugin

`definePlugin()` is an identity function that gives a plugin object full type checking and
completion, the same way `defineConfig()` does for the config.

```ts:flamme.config.ts
import { defineConfig, definePlugin } from '@flamme-graphql/core';

/** Writes the compiled document names beside the artifacts. */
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

`beforeEmit` is where a compiler plugin contributes files. The compiler has already filled the bag with
the tree it compiled, so a plugin adds to or replaces that tree.

### The lifecycle

Every hook is optional.

| Hook                | When                                                                                                   | What it can do                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| `config`            | In `loadConfig`, before the config is resolved.                                                        | Return a replacement `FlammeConfig` (or a promise for one); `undefined` keeps the current one. |
| `configResolved`    | Once per run, after resolution, before the schema loads.                                               | Observe the `ResolvedConfig`.                                                                  |
| `beforeExtract`     | After the schema, before any file is discovered.                                                       | Observe the config and the run options.                                                        |
| `afterExtract`      | Once, after discovery and parsing.                                                                     | Refused: the compiler has already compiled the documents (`FLM2005`).                          |
| `transformDocument` | Once per compiled document, after the IR exists.                                                       | Refused (`FLM2005`).                                                                           |
| `validate`          | Once per document, after every transform.                                                              | Refused (`FLM2005`).                                                                           |
| `beforeEmit`        | Once, before anything is written, in check mode too.                                                   | Add, replace or delete files in `context.emit`.                                                |
| `afterEmit`         | Once, after the tree is on disk; not in check mode, and not when an earlier failure stopped the write. | Observe `context.written`.                                                                     |

A hook that returns a promise is awaited before the next plugin's hook starts; `config` is the one
hook that runs before the plugin host exists, and it is awaited and ordered by `enforce` the same
way. `context.documents` holds the compiled documents the request asked for; `context.rawDocuments`
holds every extracted document.

### Ordering

Three positions, in this order:

1. your plugins with `enforce: 'pre'`;
2. your plugins without `enforce`, in the order the config file lists them;
3. your plugins with `enforce: 'post'`.

`pre` prepares input: a `beforeExtract` hook that must run before the compiler compiles. `post` reads
the finished tree: its `beforeEmit` sees every file the compiler and the unordered plugins contributed.
Files are written in sorted path order, so a plugin's position never changes a file's bytes. `config`
hooks follow the same order.

### The emit bag

`context.emit` is the set of files the run will write, keyed by path relative to the generated
directory.

| Member                  | Behaviour                                                                         |
| ----------------------- | --------------------------------------------------------------------------------- |
| `add(path, content)`    | Adds a file. Throws when another plugin already claimed the path.                 |
| `set(path, content)`    | Adds a file, replacing one another plugin claimed.                                |
| `get(path)`             | The content of one file, or `undefined`.                                          |
| `has(path)`             | `true` when the bag holds the path.                                               |
| `delete(path)`          | Removes a file from the bag and tombstones its path; `true` when the bag held it. |
| `paths()` / `entries()` | Every path, or every `[path, content]` pair, in insertion order.                  |
| `deleted()`             | Every path a plugin removed, in insertion order.                                  |
| `size`                  | How many files the bag holds.                                                     |

Every member normalizes the key, so `artifacts/./A.ts` is `artifacts/A.ts` in `paths()`, in
`entries()` and in the `written` list. A backslash becomes `/` before that normalization, so
`artifacts\A.ts` and `artifacts/A.ts` are one key, and a POSIX file name containing a backslash
(`a\b.ts`) is stored as `a/b.ts` rather than as a file of its own. `add`, `set` and `delete` reject an
absolute path, or one that normalizes out of the directory (`../escaped.ts`): the call throws, and the
host reports it as the `FLM2005` failure of the hook that made it. `get` and `has` treat a key outside
the directory as absent instead of throwing.

The check is lexical: it compares path text, so a symlink inside the generated directory that points
elsewhere is not caught, and a plugin that writes through one writes outside the directory.

`delete` is a tombstone, not only a removal from this run's writes: after a successful write the
compiler deletes that path from the generated directory, so a generated file an earlier run left there
is gone. A later plugin that `set`s the same path clears the tombstone and wins. In check mode nothing
is written or deleted, so a delete takes effect only on a real run and the bag is discarded;
`beforeEmit` still runs there, because a plugin decides what check mode reports.

### The error contract

A plugin that throws fails the run. The compiler reports one diagnostic, `FLM2005`, whose message
names the plugin and the hook:

```text
flamme.config.ts:1:1  FLM2005  Compiler plugin "document-index" failed in beforeEmit: EACCES: permission denied
```

The hint is always `fix or remove the plugin in flamme.config.ts; a plugin that throws fails the
run`. The rest of the plugins still run, so every other diagnostic is reported in the same pass.
What the failure does to the tree depends on where it happened:

- An error diagnostic reported before the write, including every `beforeEmit` failure and a failed
  `config` hook, writes nothing: the previous generated tree is left exactly as it was.
- `afterEmit` runs after the tree is on disk, so its failure is reported once the write has already
  happened. Nothing is rolled back at that point, and the next successful run repairs the tree.

To report a problem without failing the run, a plugin calls `context.report()` with a `Diagnostic` of
its own. A failed `config` hook is reported the same way, `FLM2005` naming the plugin and the `config`
hook; the config it returned is discarded, the remaining hooks still run, and the run fails before
anything is written. Both drivers
keep that diagnostic rather than recoding it as a config-file error, because the file itself loaded:
`flamme generate` and `flamme check` print the `FLM2005` line and exit `1`, not the `FLM2001`/exit `2`
of an unreadable config, and `flamme()` throws the same diagnostic while resolving the config.

### Documents use the graphql 17 AST

`context.rawDocuments[i].ast` is parsed by graphql 17 with `experimentalFragmentArguments`, so a
document with [fragment arguments](/fragments#fragment-arguments) carries AST members graphql 16
does not know: `FragmentSpread.arguments` (of kind `FragmentArgument`) and
`FragmentDefinition.variableDefinitions`. graphql 16's `print()` and `visit()` skip them without an
error, so a plugin that prints or rewrites a document with them loses `...F(arg: value)`:

```text
...SpeciesName(format: Slug) @as(name: "slug")   graphql 17 print()
...SpeciesName @as(name: "slug")                 graphql 16 print() of the same AST
```

A plugin that prints or walks documents imports `print` and `visit` from graphql 17. When the
project itself resolves an older `graphql`, a compiler plugin is configured and a document uses
fragment arguments, the run warns once with `FLM2009`:

```text
flamme.config.ts:1:1  FLM2009  The project resolves graphql 16.9.0, whose print() and visit() drop fragment arguments (...F(arg: value)) from the documents compiler plugins receive.
```

The warning reads the version the project directory resolves; a plugin that bundles its own
`graphql` is not checked.

### The route plugin

The route plugin is the one compiler plugin the apps register. Its planner's findings
(`FLM3001`-`FLM3009`) are warnings, and `flammeRoutesPlugin({ onError })` decides what they do:

| `onError`            | What happens                                                                    | `flamme generate`      | `flamme check`         |
| -------------------- | ------------------------------------------------------------------------------- | ---------------------- | ---------------------- |
| `'report'` (default) | Every finding is a warning diagnostic; the route table is written anyway.       | prints them, exits `0` | prints them, exits `0` |
| `'fail'`             | Every finding is an error diagnostic; the run stops before anything is written. | prints them, exits `1` | prints them, exits `1` |
| `'ignore'`           | Nothing is reported; the route table is written.                                | exits `0`              | exits `0`              |

`'report'` is the default because the planner's findings are deliberate warnings: a root layout that
renders `/` through `meta.layout`, for example, is legitimate. A project that wants its page tree clean
in CI passes `'fail'`. A project that registers this plugin gets each finding once.

## A client plugin

`ClientPlugin` has five stages and one cleanup hook. The stages run over the plugin list in order for
`start`, `beforeNetwork` and `network`, in reverse order for `afterNetwork`, and in order again for
`end`.

| Hook            | When                                                                     |
| --------------- | ------------------------------------------------------------------------ |
| `start`         | The request begins, before any cache read.                               |
| `beforeNetwork` | The policy decision is made and the request is about to go out.          |
| `network`       | The transport call. `fetchPlugin` supplies the default one.              |
| `afterNetwork`  | The payload is written back, in reverse plugin order.                    |
| `end`           | Last, in plugin order, so it sees the state every other plugin produced. |
| `cleanup`       | The last subscriber left, or the client was disposed.                    |

The list a client runs is `cachePlugin`, `fetchPlugin`, the artifact kind's plugin, your plugins, then
`throwOnError`. `pluginsFor(client, kind)` returns that list.

```ts
import { createFetchTransport } from "@flamme-graphql/runtime";
import type { ClientPlugin } from "@flamme-graphql/runtime";
import { createFlamme } from "@flamme-graphql/vue";

const started = new Map<number, number>();

/** Logs how long each request took, without touching the cache or the result. */
const timing: ClientPlugin = {
  name: "timing",
  start(context) {
    started.set(context.requestId, performance.now());
  },
  end(context) {
    const began = started.get(context.requestId);
    started.delete(context.requestId);
    if (began !== undefined) {
      console.debug(`${context.artifact.name} in ${Math.round(performance.now() - began)} ms`);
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
claim: A client plugin sees every request the app makes and none it does not.
check: client-plugin-sees-request
expected: Two reads through the app's client are seen by the plugin as `start` and `end` in order, and a third read served from the cache is seen by neither.
```

`RequestContext` carries the client, the cache, the artifact, the variables, the policy, an
`AbortSignal`, the monotonic `requestId`, `commit()` and `fetchNetwork()`. A plugin that reads the
result during a stage reads `context.result`, which is live: `end` sees what the write side committed.

`@flamme-graphql/local` is the worked example of a larger one. Its store exposes `plugin`, a `ClientPlugin`
whose `end` persists after every request, and an app passes it as
`createFlamme({ plugins: [local.plugin], ... })` (or lets `createFlamme({ local: true })` do the
same). `@flamme-graphql/effect` forwards its own `plugins` option into the same `ClientConfig` field.

## A Vite plugin

`flamme()` is a host. Its `plugins` option takes objects that may contribute a compiler plugin, a
Vite plugin, or both:

| Member     | Effect                                                                                                                                               |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `compiler` | Compiler plugin(s) added to the resolved config's `plugins`, so every codegen pass runs them, including a `flamme generate` of the same config file. |
| `vite`     | Vite plugin(s) appended to the array `flamme()` returns, after the two built-ins.                                                                    |

```ts:vite.config.ts
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { flamme } from '@flamme-graphql/vite';
import { definePlugin } from '@flamme-graphql/core';
import type { Plugin } from 'vite';

/** A Vite plugin of your own, contributed through the same host. */
const buildStamp: Plugin = {
  name: 'build-stamp',
  transform(code, id) {
    return id.endsWith('.ts') ? { code, map: null } : null;
  },
};

/** A compiler plugin: it runs in dev, in build and in the CLI pass. */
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

A Vite plugin contributed this way is an ordinary Vite plugin: it sees every module, and it can be
listed in the same array as the Vue compiler plugin. Its name appears in Vite's own plugin list and in
the ordering warning.

## Replacing a generated file

The compiler's tree is in the bag before `beforeEmit` runs, so a plugin changes it through the same
three seams.

| Goal                    | How                                                                                                                                                                                             |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Change a generated file | Replace it: `context.emit.set('props.ts', myProps(context))`.                                                                                                                                   |
| Drop a generated file   | Delete it: `context.emit.delete('graphql/inputs.ts')`. The path is removed from disk after a successful write, and nothing is deleted in check mode. A later plugin that re-adds the path wins. |
| Add to a generated file | Read it, extend it, write it back: `context.emit.set(file, `${context.emit.get(file) ?? ''}${extra}`)`.                                                                                         |

The compiler contributes `artifacts/<Name>.ts`, `index.ts`, `ambient.d.ts`, `props.ts`,
`schema.graphql`, `graphql/enums.ts`, `graphql/inputs.ts`, `tsconfig.json`, `runtime/index.ts`,
`manifest.json` and, under `--persisted`, `persisted.json`; `flammeRoutesPlugin()` contributes
`routes.ts`, `auto-routes.ts` and `records/*`.

`defaultPlugins()` and the plugin factories (`artifactsPlugin()`, `propsPlugin()`, `schemaPlugin()`,
`tsconfigPlugin()`, `runtimePlugin()`, `persistedPlugin()`) no longer exist. `createCompilerHost` is
still exported because it is the lifecycle `generate()` drives, and a host that owns the whole pipeline
can call its stage methods in order.

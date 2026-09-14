---
title: "Plugins"
---

# Plugins

Flamme is a lean core plus three plugin hosts. The compiler, the client and the Vite integration
each define a small hook interface, run every built-in feature through it, and take your plugins the
same way. Adding a feature is a plugin; changing the core is not part of it.

| Host | Interface | Registered with | Built-ins |
| --- | --- | --- | --- |
| Compiler | `CompilerPlugin` from `@flamme/core` | `plugins` in `flamme.config.ts`, and `plugins` on `flamme()` for the Vite-driven passes | `flamme:artifacts`, `flamme:props`, `flamme:schema`, `flamme:tsconfig`, `flamme:runtime` and, under `--persisted`, `flamme:persisted` |
| Client | `ClientPlugin` from `@flamme/runtime` | `plugins` on `createFlamme()`, `createClient()` or `flammeLayer()` | `cachePlugin`, `fetchPlugin`, the artifact-kind plugin, `throwOnError` |
| Vite | `FlammeVitePlugin` from `@flamme/vite` | `plugins` on `flamme()` | `vite:flamme:transform` and `vite:flamme` |

A plugin is an object with a `name` and any subset of the host's hooks. It does not have to know that
another plugin exists: plugins see one shared context, and they run in a defined order.

## A compiler plugin

`definePlugin()` is an identity function that gives a plugin object full type checking and
completion, the same way `defineConfig()` does for the config.

```ts
// flamme.config.ts
import { defineConfig, definePlugin } from '@flamme/core';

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

`beforeEmit` is where a compiler plugin contributes files. `defaultPlugins()` is the list
`generate()` composes with your plugins, so a plugin runs after the built-ins have filled the bag
unless it asks otherwise.

### The lifecycle

Every hook is optional. The first column is the hook name, the second when it runs, and the third
what it can change.

| Hook | When | What it can do |
| --- | --- | --- |
| `config` | In `loadConfig`, before the config is resolved. | Return a replacement `FlammeConfig` (or a promise for one); `undefined` keeps the current one. |
| `configResolved` | Once per run, after resolution, before the schema loads. | Observe the `ResolvedConfig`. |
| `schema` | After the schema index is built, before extraction. | Observe the index and the project directory. |
| `beforeExtract` | After the schema, before any file is discovered. | Observe the config and the run options. |
| `afterExtract` | Once, after discovery and parsing. | Add a raw document to the array it receives. |
| `transformDocument` | Once per compiled document, after the IR exists. | Return a replacement document; `undefined` keeps the current one. |
| `validate` | Once per document, after every transform. | Report diagnostics through the sink it receives. |
| `beforeEmit` | Once, before anything is written, in check mode too. | Add, replace or delete files in `context.emit`. |
| `afterEmit` | Once, after the tree is on disk; not in check mode, and not when an earlier failure stopped the write. | Observe `context.written`. |

A hook that returns a promise is awaited before the next plugin's hook starts; `config` is the one
hook that runs before the plugin host exists, and it is awaited and ordered by `enforce` the same
way. `transformDocument` chains: each plugin receives the document the plugin before it returned.
`context.documents` holds the compiled documents and grows while `transformDocument` runs;
`context.rawDocuments` holds every extracted document from `afterExtract` on.

### Ordering

Four positions, in this order:

1. your plugins with `enforce: 'pre'`;
2. the built-ins, from `defaultPlugins()`;
3. your plugins without `enforce`, in the order the config file lists them;
4. your plugins with `enforce: 'post'`.

`pre` is for preparing input: a `beforeExtract` or `transformDocument` hook that has to run before
the artifacts are built. `post` is for reading the finished tree: its `beforeEmit` sees every file
the built-ins and the unordered plugins contributed. Files are written in sorted path order, so a
plugin's position never changes a file's bytes.

`config` hooks follow the same order with the built-ins left out, since no built-in declares one:
your `pre` plugins, then your unordered plugins, then your `post` plugins.

### The emit bag

`context.emit` is the set of files the run will write, keyed by path relative to the generated
directory.

| Member | Behavior |
| --- | --- |
| `add(path, content)` | Adds a file. Throws when another plugin already claimed the path. |
| `set(path, content)` | Adds a file, replacing one another plugin claimed. |
| `get(path)` | The content of one file, or `undefined`. |
| `has(path)` | `true` when the bag holds the path. |
| `delete(path)` | Removes a file from the bag and tombstones its path; `true` when the bag held it. |
| `paths()` / `entries()` | Every path, or every `[path, content]` pair, in insertion order. |
| `size` | How many files the bag holds. |

A key is a path relative to the generated directory. Every member normalizes it, so
`artifacts/./A.ts` is `artifacts/A.ts` in `paths()`, in `entries()` and in the `written` list. A
backslash is rewritten to `/` before that normalization, so `artifacts\A.ts` is the same key as
`artifacts/A.ts`, and a POSIX file name whose text contains a backslash (`a\b.ts`) is stored as
`a/b.ts` rather than as a file of its own. `add`, `set` and `delete` reject an absolute path, or one
that normalizes out of the directory (`../escaped.ts`): the call throws, and the host reports it as
the `FLM2005` failure of the hook that made it. `get` and `has` treat a key outside the directory as
absent instead of throwing.

The check is lexical: it compares path text, so a **symlink** inside the generated directory that
points elsewhere is not caught. A plugin that writes through one writes outside the directory, and
the compiler does not stop it.

`delete` is a tombstone, not just a removal from this run's writes: after a successful write the
compiler deletes that path from the generated directory, so a built-in output an earlier run left
there is really gone. A delete applies to the run that made it, and a damaged tree is repaired: a
built-in artifact whose module file is missing on disk is re-serialized by the next run even when
its document came from the incremental cache. Two limits follow. A later plugin that `set`s the same
path clears the tombstone and wins. In check mode nothing is written **or deleted**, so a delete
only takes effect on a real run.

Check mode writes nothing, so the bag is discarded there; `beforeEmit` still runs, because a plugin
is what decides what check mode reports.

### The error contract

A plugin that throws fails the run. The compiler reports one diagnostic, `FLM2005`, whose message
names the plugin and the hook, for example:

```text
flamme.config.ts:1:1 error FLM2005: Compiler plugin "document-index" failed in beforeEmit: EACCES: permission denied
hint: fix or remove the plugin in flamme.config.ts; a plugin that throws fails the run
```

The rest of the plugins still run, so every other diagnostic is reported in the same pass. What the
failure does to the tree depends on where it happened, and the two cases are worth keeping apart:

- An error diagnostic reported before the write, including every `beforeEmit` failure and a failed
  `config` hook, writes nothing: the previous generated tree is left exactly as it was.
- `afterEmit` runs after the tree is on disk, so its failure is reported once the write has already
  happened. Nothing is rolled back at that point, and the next successful run repairs the tree.

A plugin that wants to report a problem without failing the run calls `context.report()`, or
`diagnostics.report()` inside `validate`, with a `Diagnostic` of its own.

A failed `config` hook is reported the same way, `FLM2005` naming the plugin and the `config` hook;
the config it returned is discarded, the remaining hooks still run, and the run fails before
anything is written. Both drivers keep that diagnostic rather than recoding it as a config-file
error, because the file itself loaded:

- `flamme generate` and `flamme check` print the `FLM2005` line and exit `1`, the code every other
  compile failure uses, not the `FLM2001`/exit `2` of an unreadable or missing config.
- `flamme()` throws the same diagnostic while resolving the config, so a build fails with
  `FLM2005` naming the plugin instead of an `FLM2004` "no flamme.config.ts could be loaded".

The one built-in exception is the route plugin. The route planner's findings (`FLM3001`-`FLM3009`)
are warnings, and `flammeRoutesPlugin({ onError })` decides what they do:

| `onError` | What happens | `flamme generate` | `flamme check` |
| --- | --- | --- | --- |
| `'report'` (default) | Every finding is a warning diagnostic; the route table is written anyway. | prints them, exits `0` | prints them, exits `0` |
| `'fail'` | Every finding is an error diagnostic; the run stops before anything is written. | prints them, exits `1` | prints them, exits `1` |
| `'ignore'` | Nothing is reported; the route table is written. | exits `0` | exits `0` |

`'report'` is the default because the planner's findings are deliberate warnings: a root layout that
renders `/` through `meta.layout`, for example, is legitimate. A project that wants its page tree
clean in CI passes `'fail'`; the Vite plugin's own route pass keeps reporting the same findings
through its logger either way, and a project that registers this plugin gets each one once.

## A client plugin

`ClientPlugin` has five stages and one cleanup hook. The stages run over the plugin list in order for
`start`, `beforeNetwork` and `network`, in reverse order for `afterNetwork`, and in order again for
`end`.

| Hook | When |
| --- | --- |
| `start` | The request begins, before any cache read. |
| `beforeNetwork` | The policy decision is made and the request is about to go out. |
| `network` | The transport call. `fetchPlugin` supplies the default one. |
| `afterNetwork` | The payload is written back, in reverse plugin order. |
| `end` | Last, in plugin order, so it sees the state every other plugin produced. |
| `cleanup` | The last subscriber left, or the client was disposed. |

The list a client runs is `cachePlugin`, `fetchPlugin`, the artifact kind's plugin, your plugins,
then `throwOnError` last. `pluginsFor(client, kind)` returns that list for inspection.

```ts
import { createFetchTransport } from '@flamme/runtime';
import type { ClientPlugin, TransportRequest } from '@flamme/runtime';
import { createFlamme } from '@flamme/vue';

const started = new Map<number, number>();

/** Logs how long each request took, without touching the cache or the result. */
const timing: ClientPlugin = {
  name: 'timing',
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
  fetch: createFetchTransport({ url: '/graphql' }),
  plugins: [timing],
});
```

`RequestContext` carries the client, the cache, the artifact, the variables, the policy, an
`AbortSignal`, the monotonic `requestId`, `commit()` and `fetchNetwork()`. A plugin that reads the
result during a stage reads `context.result`, which is live: `end` sees what the write side
committed.

`@flamme/local` is the worked example of a larger one. Its store exposes `plugin`, a `ClientPlugin`
whose `end` persists after every request, and an app passes it as
`createFlamme({ plugins: [local.plugin], … })` (or lets `createFlamme({ local: true })` do the same
thing). `@flamme/effect` forwards its own `plugins` option into the same `ClientConfig` field.

## A Vite plugin

`flamme()` is a host. Its `plugins` option takes objects that may contribute a compiler plugin, a
Vite plugin, or both:

| Member | Effect |
| --- | --- |
| `compiler` | Compiler plugin(s) added to the resolved config's `plugins`, so every codegen pass runs them, including a `flamme generate` of the same config file. |
| `vite` | Vite plugin(s) appended to the array `flamme()` returns, after the two built-ins. |

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { flamme } from '@flamme/vite';
import { definePlugin } from '@flamme/core';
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

A Vite plugin that is contributed this way is an ordinary Vite plugin: it sees every module, and it
can be listed in the same array as the Vue compiler plugin. Its name appears in Vite's own plugin
list and in the ordering warning.

## Replacing a built-in

The built-ins are ordinary plugins, so the ways to change one are the ordinary ways.

| Goal | How |
| --- | --- |
| Change what a built-in writes | Run after it and replace the file: `context.emit.set('props.ts', myProps(context))`. An unordered plugin and a `post` plugin both see the built-ins' files. |
| Drop a built-in output | Delete it: `context.emit.delete('graphql/inputs.ts')`. Any key can be deleted, including a built-in's, and the file is removed from disk after a successful write. A later plugin that re-adds the path wins; in check mode nothing is deleted. |
| Add to a built-in's output | Read it, extend it, write it back: `context.emit.set(file, `${context.emit.get(file) ?? ''}${extra}`)`. |

`generate()` always composes `defaultPlugins()`, and it takes no option that changes that list, so a
config file cannot remove a built-in by listing plugins. Replacing or deleting its output is the
supported seam. `createCompilerHost` is exported because it is the lifecycle `generate()` itself
drives, and a host that owns the whole pipeline (a second build system) can call its stage methods
in that order; it is not a way to make `generate()` use a different default set.

The built-ins, and the files each one contributes:

| Plugin | Files | Registered by |
| --- | --- | --- |
| `flamme:artifacts` | `artifacts/<Name>.ts`, `index.ts`, `ambient.d.ts` | always |
| `flamme:props` | `props.ts` | always |
| `flamme:schema` | `schema.graphql`, `graphql/enums.ts`, `graphql/inputs.ts` | always |
| `flamme:tsconfig` | `tsconfig.json` | always |
| `flamme:runtime` | `runtime/index.ts`, `manifest.json` | always |
| `flamme:persisted` | `persisted.json`; in check mode, the `FLM1025` drift report | `persisted: true`, which `flamme generate --persisted` sets |

`defaultPlugins()` and `defaultPlugins({ persisted: true })` return those lists, and the plugin
factories (`artifactsPlugin()`, `propsPlugin()`, `schemaPlugin()`, `tsconfigPlugin()`,
`runtimePlugin()`, `persistedPlugin()`) are exported from `@flamme/core` so a host can compose its
own.

## Related pages

- [Architecture](/architecture) for how the three hosts fit into the compile and runtime legs.
- [API reference](/api-reference) for the exported names of each package.
- [Errors](/errors) for the diagnostic taxonomy, including `FLM2005`.
- [Limitations](/limitations) for what is declared but not wired.

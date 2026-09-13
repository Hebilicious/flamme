---
title: ""
layout: home
---

<div class="hero">
  <div class="hero-copy">
    <p class="hero-eyebrow">GraphQL for Vue</p>
    <h1 class="hero-title">Write the query <em>where you use the data</em>.</h1>
    <p class="hero-lede">
      Flamme is a compiler-first GraphQL client for Vue. You write documents next to the
      components that read them, a build step compiles them into typed artifacts, and the runtime
      keeps those artifacts in a normalized cache that every component subscribes to.
    </p>
    <div class="hero-actions">
      <a class="button button-primary" href="/getting-started">Get started</a>
      <a class="button" href="/architecture">How it works</a>
      <a class="button" href="/concepts">Core concepts</a>
    </div>
    <ul class="hero-facts">
      <li>Documents compile at build time: no document parsing in the browser.</li>
      <li>Fragment masking is real at runtime, not a type-level trick.</li>
      <li>One cache, one subscription per fragment, no prop drilling.</li>
    </ul>
  </div>
</div>

## The problem Flamme solves

A Vue app with GraphQL usually grows the same three problems. They show up late, and each of
them is a shape of the same mistake: the query lives somewhere other than the component that
needs it.

- **Over-fetching.** The parent fetches everything its children might need, so a card that grows
  a field makes the list query bigger.
- **Prop drilling.** A field selected for a grandchild is threaded through every component in
  between, and each of those components now has a prop it only passes on.
- **Stale props.** A mutation returns the new value and the cache has it, but the copy that
  reached the leaf component is a snapshot taken at fetch time.

Flamme's answer is the fragment. A component declares the fields it needs next to itself; a
parent spreads that fragment without reading its fields; the compiler merges the selection into
the parent document; and the runtime hands the child a reference that can only read its own
fields and that re-reads from the cache whenever those records change.

## The same component, twice

Both versions below render a species name and its sprite, and both refresh after a mutation. The
left one is the hand-rolled version most apps reach for first: it fetches in the parent, watches
the props that came back, and hopes every caller remembers to pass them.

<div class="compare">
  <div class="compare-col">
    <p class="compare-head">By hand: <code>fetch</code> + <code>watch</code></p>

```vue:SpeciesCard.by-hand.vue
<script setup lang="ts">
import { ref, watch } from 'vue';

const props = defineProps<{ id: number }>();

// The parent owns the shape of the data. Every field a child needs has to be
// selected here, and every change to a child's needs edits this query.
const name = ref<string | null>(null);
const front = ref<string | null>(null);
const favorite = ref(false);

async function load(id: number): Promise<void> {
  const response = await fetch('/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      query: `
        query SpeciesCard($id: Int!) {
          species(id: $id) { id name favorite sprites { front } }
        }`,
      variables: { id },
    }),
  });
  const body = await response.json();
  name.value = body.data.species.name;
  front.value = body.data.species.sprites.front;
  favorite.value = body.data.species.favorite;
}

watch(() => props.id, load, { immediate: true });

// A mutation elsewhere in the app cannot reach these refs: they are copies,
// so the sprite and the star stay on the values this fetch returned.
</script>
```

  </div>
  <div class="compare-col">
    <p class="compare-head">With Flamme: a fragment and a composable</p>

```vue:Sprite.vue
<script setup lang="ts">
import { computed } from 'vue';
import { isPending, useFragment } from '@flamme/vue';
import { graphql } from '$flamme';
import type { SpriteInfo$key } from '$flamme';

// Colocated: this component's fields, in this component's file. A new field
// here widens the selection of whatever operation spreads it, automatically.
const document = graphql(`
  fragment SpriteInfo on Species @loading {
    name
    sprites { front }
  }
`);

const props = defineProps<{ species: SpriteInfo$key }>();
const { data, pending } = useFragment(() => props.species, document);

const info = computed(() => {
  const value = data.value;
  if (value === null || pending.value) return null;
  return { name: value.name, front: value.sprites.front };
});
</script>

<template>
  <img v-if="info" :src="info.front" :alt="info.name" />
</template>
```

```vue:SpeciesPanel.vue
<script setup lang="ts">
import { usePageQuery } from '@flamme/router/auto';
import Sprite from './Sprite.vue';

// No variables, no document, no fetch, no argument: the generated route loader
// owns the read and this is a cache subscription. `data.species` is typed as
// SpriteInfo$key, so the only thing this component can do with it is hand it
// to Sprite.
const { data, errors, fetching } = usePageQuery();
</script>

<template>
  <Sprite v-if="data?.species" :species="data.species" />
</template>
```

  </div>
</div>

The right-hand version has no `ref` holding a copy of a response, so there is nothing to go
stale: `useFragment` reads the cache on every relevant write. It also cannot read `sprites.front`
in the parent, because the mask does not expose it. That restriction is the feature; it is what
stops a parent from growing a dependency on a child's fields.

## Quickstart

Three steps, about five minutes. The [getting started guide](/getting-started) covers each one
in full, including the generated tree and the `$flamme` alias.

<div class="steps">
  <div class="step">
    <p class="step-num">1</p>
    <p class="step-title">Install and point at a schema</p>

```bash
pnpm add @flamme/vue @flamme/runtime
pnpm add -D @flamme/vite
```

```ts:flamme.config.ts
import { defineConfig } from '@flamme/core';

export default defineConfig({
  schemaPath: './schema.graphql',
  url: '/graphql',
});
```

  </div>
  <div class="step">
    <p class="step-num">2</p>
    <p class="step-title">Write a document next to its component</p>

```vue:src/Species.vue
<script setup lang="ts">
import { useQuery } from '@flamme/vue';
import { Info } from '$flamme';

// `Info` is a .gql file, a graphql() template or a <gql> block. The Vite
// plugin compiles it and the import is typed against the result.
const { data, errors, fetching } = useQuery(Info, { id: 1 });
</script>

<template>
  <p v-if="fetching && !data">Loading</p>
  <p v-else-if="errors">{{ errors[0]?.message }}</p>
  <h1 v-else-if="data">{{ data.species?.name }}</h1>
</template>
```

The three surfaces are compared in [Core concepts](/concepts#the-three-surfaces).

  </div>
  <div class="step">
    <p class="step-num">3</p>
    <p class="step-title">Run codegen and mount the plugin</p>

```ts:src/main.ts
import { createApp } from 'vue';
import { createFetchTransport } from '@flamme/runtime';
import { createFlamme } from '@flamme/vue';
import { cacheKeys, defaultKeys } from '$flamme/runtime';
import App from './App.vue';

const app = createApp(App);
app.use(
  createFlamme({
    fetch: createFetchTransport({ url: '/graphql' }),
    keys: cacheKeys,
    defaultKeys,
  }).plugin,
);
app.mount('#app');
```

The Vite plugin runs codegen for you in dev; in CI, `flamme check` compiles without writing and
exits non-zero on an error. See [For agents and CI](/agents-and-ci).

Routing is two more lines when you want it: put pages in `src/pages/`, then
`const { router, dataLoader } = await createFlammeRouter({ client })`. Each page's query loads itself.
See [Routing and route loaders](/routing).

  </div>
</div>

## Package map

Six packages and one example app. The dependency direction is a rule, not a convention: the
runtime imports nothing from the workspace, so the compiler can be replaced without touching the
client.

<div class="cards">
  <a class="card" href="/getting-started">
    <p class="card-name">@flamme/core</p>
    <p class="card-role">Compiler</p>
    <p class="card-body">Config, schema indexing, extraction, validation, IR and the generated tree. Node only.</p>
  </a>
  <a class="card" href="/cache">
    <p class="card-name">@flamme/runtime</p>
    <p class="card-role">Client and cache</p>
    <p class="card-body">Document store, plugin pipeline and normalized cache. Framework-agnostic, no workspace dependencies.</p>
  </a>
  <a class="card" href="/fragments">
    <p class="card-name">@flamme/vue</p>
    <p class="card-role">Vue bindings</p>
    <p class="card-body">The app plugin and the four composables: useQuery, useFragment, useMutation, useSubscription.</p>
  </a>
  <a class="card" href="/getting-started#the-vite-plugin">
    <p class="card-name">@flamme/vite</p>
    <p class="card-role">Build integration</p>
    <p class="card-body">One flamme() call returning an SFC rewrite plugin and the codegen plus HMR plugin.</p>
  </a>
  <a class="card" href="/agents-and-ci">
    <p class="card-name">@flamme/cli</p>
    <p class="card-role">Command line</p>
    <p class="card-body">flamme generate, flamme check and flamme init, with documented exit codes.</p>
  </a>
  <a class="card" href="/routing">
    <p class="card-name">@flamme/router</p>
    <p class="card-role">Routing and loaders</p>
    <p class="card-body">src/pages is the route table; each page's query loads itself. usePageQuery() takes no argument.</p>
  </a>
</div>

## How it fits together

[Architecture](/architecture) is the birds-eye view: the five problems the design answers, the
compile leg (document, compiler, artifact), the runtime leg (artifact, client, normalized cache,
composable, component) and the routing side (pages, routes, layouts, loaders), with a diagram for
each. [Core concepts](/concepts) is the vocabulary, including the answer to the question this site
used to leave open: a **page query** is a page's own document, generated into its route's loader and
read with `usePageQuery()` and no argument, while a **route query** is attached to a route by hand
through `createRouteLoaders` and `meta.loaders` and read with `useRouteQuery(loader)`.

## Not finished yet

- `@defer` and `@stream` are implemented client-side, with "server waits, client defers" SSR: the
  request resolves after the last patch, so a route loader renders complete data and the deferral is
  invisible during a navigation. There is no server-side streaming of HTML patches.
- A `<gql>` block compiles and runs, but typed access needs `import { Name } from '$flamme'`;
  without it the compiler warns `FLM1018` and the component has no typed handle for its own document.
- Persisted queries ship on both client and compiler sides, with an external server contract:
  nothing here registers ids with a GraphQL server or serves the manifest.
- Every package is `"private": true` at `0.0.0` on this branch, so the install commands need
  `link:`/`file:` dependencies until they are published.

[Limitations](/limitations) is the itemised version.

## Where to go next

| If you want to | Read |
| --- | --- |
| See the whole machine on one page | [Architecture](/architecture) |
| Learn the vocabulary, including page query against route query | [Core concepts](/concepts) |
| Install it and see the generated tree | [Getting started](/getting-started) |
| Understand why fragments come first | [Fragments](/fragments) |
| Build the worked example end to end | [Pokedex tutorial](/tutorial-pokedex) |
| Learn the routing convention | [Routing and route loaders](/routing) |
| Know what the cache does with a write | [Cache](/cache) |
| Ship ids instead of documents, and gate them in CI | [Persisted queries](/persisted-queries) |
| Drive this from a script or an agent | [For agents and CI](/agents-and-ci) |
| Look up one export | [API reference](/api-reference) |
| Know what does not work yet | [Limitations](/limitations) |

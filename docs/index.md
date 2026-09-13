---
title: ""
layout: home
---

<div class="hero">
  <div class="hero-copy">
    <p class="hero-eyebrow">GraphQL for Vue</p>
    <h1 class="hero-title">Write the query <em>where you use the data</em>.</h1>
    <p class="hero-lede">
      Flamme is a compiler-first GraphQL client for Vue built on one idea: a fragment describes a
      component's data requirements, and the parent query spreads the fragments of the components
      it renders. A build step compiles every document into typed artifacts, and the runtime keeps
      those artifacts in a normalized cache that every component subscribes to.
    </p>
    <div class="hero-actions">
      <a class="button button-primary" href="/getting-started">Get started</a>
      <a class="button" href="/fragments">Why fragments first</a>
      <a class="button" href="/concepts">Core concepts</a>
    </div>
    <ul class="hero-facts">
      <li>Documents compile at build time: no document parsing in the browser.</li>
      <li>Fragment masking is real at runtime, not a type-level trick.</li>
      <li>One cache, one subscription per fragment, no prop drilling.</li>
    </ul>
  </div>
</div>

## One page, three files

A page's query is a route contract, so it lives in a file the router can find: `+page.gql` beside
the page, or `+page.ts` when the document is easier to express in TypeScript. The fields the
components need do not live there. Each component declares its own fragment, next to the code that
reads those fields, and the page's query spreads the fragments in.

```graphql:src/pages/user/[id]/+page.gql {style=gql}
query UserPage($id: ID!) {
  user(id: $id) {
    id
    ...UserAvatar
    ...UserStats
  }
}
```

```ts:src/pages/user/[id]/+page.ts {style=ts}
import { graphql } from '$flamme';

export const Page = graphql(`
  query UserPage($id: ID!) {
    user(id: $id) {
      id
      ...UserAvatar
      ...UserStats
    }
  }
`);
```

### `src/components/UserAvatar.vue`

The avatar owns the fields it draws. Nothing outside this file decides them: the fragment is
declared inline, and the component's prop is the generated `UserAvatar$key`, which is the only
thing `useFragment` accepts.

```vue
<script setup lang="ts">
import { useFragment } from '@flamme/vue';
import { graphql } from '$flamme';
import type { UserAvatar$key } from '$flamme';

const UserAvatarFragment = graphql(`
  fragment UserAvatar on User {
    initials
    avatarUrl
  }
`);

const props = defineProps<{ readonly user: UserAvatar$key }>();
const { data } = useFragment(() => props.user, UserAvatarFragment);
</script>

<template>
  <img v-if="data" :src="data.avatarUrl" :alt="data.initials" />
</template>
```

### `src/components/UserStats.vue`

The second child does the same for the fields it owns. It never asks the page for data, and the
page never learns which fields it selected.

```vue
<script setup lang="ts">
import { useFragment } from '@flamme/vue';
import { graphql } from '$flamme';
import type { UserStats$key } from '$flamme';

const UserStatsFragment = graphql(`
  fragment UserStats on User {
    name
    reputation
  }
`);

const props = defineProps<{ readonly user: UserStats$key }>();
const { data } = useFragment(() => props.user, UserStatsFragment);
</script>

<template>
  <p v-if="data">{{ data.name }} &middot; {{ data.reputation }}</p>
</template>
```

### `src/pages/user/[id]/[id].vue`

The page component calls `usePageQuery()` with no argument. The router already ran the page's
loader during navigation, so this is a cache read, and `data.user` arrives typed as a masked
object carrying both fragment references. The page cannot read `initials` or `reputation`: the
mask does not expose them, at runtime or in the type.

```vue
<script setup lang="ts">
import { usePageQuery } from '@flamme/router/auto';
import UserAvatar from '../../components/UserAvatar.vue';
import UserStats from '../../components/UserStats.vue';

const { data, errors, fetching } = usePageQuery();
</script>

<template>
  <p v-if="fetching && !data">Loading</p>
  <p v-else-if="errors">{{ errors[0]?.message }}</p>
  <template v-else-if="data">
    <UserAvatar :user="data.user" />
    <UserStats :user="data.user" />
  </template>
</template>
```

Three things to take from the example.

- **The page query owns the request.** `+page.gql` (or `+page.ts`) is the document the route's
  loader runs, and `id` comes from the URL. Nothing in the components fetches.
- **Each component owns its fields.** Adding `email` to `UserAvatar` is one edit to one file; the
  page query picks it up on the next compile, and no caller changes.
- **The mask keeps it that way.** The parent holds a reference, not the data. That is what stops
  a page from growing a dependency on a child's fields, which is the same thing as stopping the
  child from being reusable.

[Fragments](/fragments) is the full statement of this idea, from the thesis to the mechanics.

## The problem this removes

A Vue app with GraphQL usually grows the same three problems. They show up late, and each is a
shape of the same mistake: the field list lives somewhere other than the component that needs it.

- **Over-fetching.** The parent fetches everything its children might need, so a card that grows
  a field makes the list query bigger.
- **Prop drilling.** A field selected for a grandchild is threaded through every component in
  between, and each of those components now has a prop it only passes on.
- **Stale props.** A mutation returns the new value and the cache has it, but the copy that
  reached the leaf component is a snapshot taken at fetch time. A fragment read is a
  subscription, so there is no copy to go stale.

## Quickstart

Three steps, about five minutes. The [getting started guide](/getting-started) covers each one in
full, including the generated tree and the `$flamme` alias.

<div class="steps">
  <div class="step">
    <p class="step-num">1</p>
    <p class="step-title">Install and point at a schema</p>

```bash
pnpm add @flamme/vue @flamme/runtime @flamme/router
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
    <p class="step-title">Put pages in `src/pages/`</p>

```ts:src/pages/user/[id]/+page.ts
import { graphql } from '$flamme';

export const Page = graphql(`
  query UserPage($id: ID!) {
    user(id: $id) {
      id
      ...UserAvatar
    }
  }
`);
```

The Vite plugin runs codegen for you in dev: `$flamme` appears, the page's loader is generated
into the route table, and the fragment above compiles to an artifact. In CI, `flamme check`
compiles without writing and exits non-zero on an error. See
[For agents and CI](/agents-and-ci).

  </div>
  <div class="step">
    <p class="step-num">3</p>
    <p class="step-title">Mount the client and the router</p>

```ts:src/main.ts
import { createApp } from 'vue';
import { DataLoaderPlugin } from '@flamme/router';
import { createFlammeRouter } from '@flamme/router/auto';
import { createFetchTransport } from '@flamme/runtime';
import { createFlamme } from '@flamme/vue';
import { cacheKeys, defaultKeys } from '$flamme/runtime';
import App from './pages/+layout.vue';

const flamme = createFlamme({
  fetch: createFetchTransport({ url: '/graphql' }),
  keys: cacheKeys,
  defaultKeys,
});
const { router, dataLoader } = await createFlammeRouter({ client: flamme.client });
const app = createApp(App);

app.use(flamme.plugin);
app.use(DataLoaderPlugin, dataLoader()); // before the router
app.use(router);
app.mount('#app');
```

`src/pages/` is the route table, and every page query loads itself before the page mounts. See
[Routing and route loaders](/routing).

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
    <p class="card-body">One flamme() call returning the codegen plus HMR plugin that compiles documents and generates the route table.</p>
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
each. [Core concepts](/concepts) is the vocabulary, including which parts of a page query the
compiler generates, which parts you write, and which single call the page makes.

Flamme is not the only client in this space, and it is not the best one at everything.
[Comparison with other clients](/parity) is the feature matrix against Houdini, urql,
graphql-codegen's client preset and gql.tada: what each one ships, which rows are partial and why,
the measured client bundle size, and the gaps ranked with what each would cost.

## Not finished yet

- `@defer` and `@stream` are implemented client-side, with "server waits, client defers" SSR: the
  request resolves after the last patch, so a route loader renders complete data and the deferral is
  invisible during a navigation. There is no server-side streaming of HTML patches.
- Persisted queries ship on both client and compiler sides, with an external server contract:
  nothing here registers ids with a GraphQL server or serves the manifest.
- Every package is `"private": true` at `0.0.0` on this branch, so the install commands need
  `link:`/`file:` dependencies until they are published.

[Limitations](/limitations) is the itemised version, and [Comparison](/parity) is the feature
matrix against Houdini, urql, graphql-codegen and gql.tada.

## Where to go next

| If you want to | Read |
| --- | --- |
| See the whole machine on one page | [Architecture](/architecture) |
| Understand why fragments come first | [Fragments](/fragments) |
| Learn the vocabulary, including page query against route query | [Core concepts](/concepts) |
| Install it and see the generated tree | [Getting started](/getting-started) |
| Build the worked example end to end | [Pokedex tutorial](/tutorial-pokedex) |
| Learn the routing convention | [Routing and route loaders](/routing) |
| Know what the cache does with a write | [Cache](/cache) |
| Ship ids instead of documents, and gate them in CI | [Persisted queries](/persisted-queries) |
| Drive this from a script or an agent | [For agents and CI](/agents-and-ci) |
| Compare it with the alternatives | [Comparison](/parity) |
| Look up one export | [API reference](/api-reference) |
| Know what does not work yet | [Limitations](/limitations) |

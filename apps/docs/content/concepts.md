---
title: "Core concepts"
group: "Core concepts"
order: 1
slug: "concepts"
---

# Core concepts

Nine terms carry the model, and each one is defined here by what you do with it.

| Term                                                                          | What you do with it                                                                |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| [Document](#document)                                                         | Write the one GraphQL definition the compiler compiles.                            |
| [Artifact and compiled selection](#artifact-and-compiled-selection)           | Import the generated module, and know why a masked field is absent from a read.    |
| [The masked read](#the-masked-read)                                           | Hand a child its own fields and nothing else.                                      |
| [Page query](#page-query)                                                     | Give a page its one document and let the router find it.                           |
| [Route loader](#route-loader)                                                 | Get the page's data into the cache before the page renders.                        |
| [Components and route-level documents](#components-and-route-level-documents) | Give a component a fragment, a region its own query, or put chrome above the page. |
| [The normalized cache](#the-normalized-cache)                                 | Rely on one copy of a record and reads that update themselves.                     |
| [Key fields](#key-fields)                                                     | Make records addressable, so a write and a read meet at the same record.           |
| [Local-first](#local-first)                                                   | Keep the app usable when the network is not.                                       |

## Document

A document is one GraphQL definition: a query, a mutation, a subscription or a fragment. The compiler extracts it and generates exactly one artifact from it.

A document holds exactly one operation or one fragment. Two definitions in one file is `FLM1011`: `a document must contain exactly one operation or fragment, found 2`. Fragments that an operation spreads are separate documents, and the compiler follows the spread graph to merge them into the operation's printed document ([Fragments](/fragments)).

An operation carries variables. Every document has a name, the operation name or the fragment name, and that name is the artifact's file name, the name in the `$flamme` barrel, and the name `flamme explain` takes ([Types](/types)).

Two diagnostics catch most mistakes:

- **Reachability.** A fragment no operation can reach, directly or through other fragments, is `FLM1002`, an error: `Fragment "FavoritePreview" (...) is never spread by an operation; add it to a query or delete it.` Colocation makes dead fragments common, so the compiler refuses to let one sit in the project. When the project declares no operations at all, the hint points at the `include` globs, since every fragment is then unreachable.
- **Unused variables.** A variable the operation declares and never uses is a `graphql.validate` failure, reported as `FLM1007`. A variable consumed only by a conditional directive such as `@when` is the exception the compiler knows about, and it is not reported.

### Where a document is declared

| Surface         | Looks like                      | Choose it when                                                                     | The cost                                     |
| --------------- | ------------------------------- | ---------------------------------------------------------------------------------- | -------------------------------------------- |
| Document file   | `+page.gql`                     | the query is the page's contract, and it reads as a document on its own            | a second file per page                       |
| Page module     | `+page.ts` exporting `Page`     | several pages share one document, or the document is easier to build in TypeScript | the query sits one import away from the page |
| Inline fragment | `graphql()` in `<script setup>` | every component that reads fragment fields                                         | none: this is the only form a fragment takes |

Ownership decides the surface:

- **A page query is a route contract.** It lives where the router finds it: `+page.gql` in the page's directory, or `+page.ts` in the same directory exporting `Page`. `+layout.gql` and `+layout.ts` are the same pair for a layout.
- **A fragment belongs to a component.** It is declared inline, with a `graphql()` tag in the component's `<script setup>`, and never in a `.gql` file.
- **A document that belongs to neither** is still a `.gql` file or a `graphql()` tag in a `.ts` module, imported by whichever component needs it: a modal, a search box, a bar that is not a route.
- **An inline query in a `.vue` is `FLM1027`**, because a query is a route contract and the router has to be able to find it. A mutation or a subscription may be declared inline, because no route owns it.

A page module may also re-export a document that already exists, which is how several pages share one document:

```ts:src/pages/species/[id]/+page.ts
export { Species as Page } from '../../documents/species.js';
```

Three rules hold for every surface:

- The `graphql` tag is recognised only when it resolves to an import from `$flamme`. A tag bound to anything else is ignored with a warning (`FLM1011`), and the call throws at runtime because nothing compiled it away.
- The document text is a static string. A template with `${...}` is `FLM1011`.
- `GraphQL<...>` with type arguments is not a surface (`FLM1022`).

## Artifact and compiled selection

The compiler extracts each document, validates it against the schema, prints the merged document and writes one artifact module per document into `.flamme/artifacts/`. A `.gql` file and a `graphql()` tag differ only in where the text came from: both become the same artifact with the same hash. Every generated file that can carry a comment opens with `/** This file is automatically generated by Flamme. Do not edit. */`, so a file with that first line is derived output: read it, and never edit it.

The page document below spreads `...UserAvatar`, and the artifact is the module the runtime reads:

```gql:src/pages/user/[id]/+page.gql
query UserPage($id: ID!) {
  user(id: $id) {
    id
    ...UserAvatar
  }
}
```

```ts:.flamme/artifacts/UserPage.ts (excerpt)
/** This file is automatically generated by Flamme. Do not edit. */
const artifact = {
    "name": "UserPage",
    "kind": "query",
    // …
    "raw": `query UserPage($id: ID!) {
    user(id: $id) {
        __typename
        id
        ...UserAvatar
    }
}

fragment UserAvatar on User {
    __typename
    avatarUrl
    initials
}
`,
    // …
};
```

Two details of that string are the compiler's own. An operation prints with `__typename` first, then its fields in name order, then its spreads; an appended fragment definition prints the same way, which is why the fragment's fields are alphabetical above rather than in the order the component wrote them. The document is printed once, at build time: `hash` is the sha256 of exactly those bytes, and the browser never prints or hashes a document.

The same artifact carries `selection`: the **compiled selection**, the tree the runtime walks to answer one read. Each field carries its response key, its type, whether it is nullable, and a `visible` flag saying whether a reader of this document may see it. A spread's fields are inlined at the spread position with `visible: false`, and one `fragments` entry names the fragment a component can read them through.

```ts:.flamme/artifacts/UserPage.ts (excerpt)
/** This file is automatically generated by Flamme. Do not edit. */
// … the artifact literal above, then:
"selection": {
    "fields": {
        "user": {
            "type": "User",
            "keyRaw": "user(id: $id)",
            "nullable": true,
            "selection": {
                "fields": {
                    "__typename": { "type": "String", "keyRaw": "__typename" },
                    "id": { "type": "ID", "keyRaw": "id", "visible": true },
                    "avatarUrl": { "type": "String", "keyRaw": "avatarUrl", "visible": false },
                    "initials": { "type": "String", "keyRaw": "initials", "visible": false }
                },
                "fragments": {
                    "UserAvatar": { "arguments": {} }
                }
            }
        }
    }
}
```

Read the two halves together and the masking rule is visible before any prose about it: `id` is the page's own field, so it stays `visible: true`; `initials` and `avatarUrl` came from the spread, so they are in the cache selection and invisible to a masked read of `UserPage`.

## The masked read

A masked read projects only the fields `visible` for the document doing the reading, plus the fragment references that document may hand on. The page's own read of `UserPage` therefore yields `id` and a ` $fragments` entry, and not `initials` or `avatarUrl`; the component that declared `UserAvatar` reads those two through the reference. `data.user.avatarUrl` is `undefined` in the parent at runtime and a `vue-tsc` error before that, while the record for `User:1` in the cache holds every field the request selected: masking is a read-time projection, not a storage decision. [Fragments](/fragments) covers the prop types, the runtime validator and the per-spread opt-out.

## Page query

A page query is the query a page owns. Under the routing convention nothing declares that ownership: the document the page's directory holds **is** the page query, and the loader generated from it is what runs during navigation.

```gql:src/pages/species/[id]/+page.gql {style=gql}
query Species($id: Int!) {
  species(id: $id) {
    id
    name
    ...SpriteInfo
  }
}
```

```ts:src/pages/species/[id]/+page.ts {style=ts}
import { graphql } from '$flamme';

export const Page = graphql(`
  query Species($id: Int!) {
    species(id: $id) {
      id
      name
      ...SpriteInfo
    }
  }
`);
```

The page component names neither the document nor the client. It calls `usePageQuery()` with no argument, because the route already knows which loader this page's document became:

```vue:src/pages/species/[id]/[id].vue
<script setup lang="ts">
import { usePageQuery } from '@flamme-graphql/router/auto';

// No argument. The route carries the loader, the loader carries the artifact.
const { data, errors, fetching, refetch } = usePageQuery();
</script>
```

`usePageQuery()` walks `route.matched` from the deepest record outwards, takes the first record whose `meta.flamme` is `'page'`, and returns that loader's read: `data`, `errors`, `fetching`, `partial`, `stale`, `source`, `variables`, `pageInfo`, `hasNextPage`, `hasPreviousPage`, `loadingNextPage`, `loadingPreviousPage`, `loadNextPage`, `loadPreviousPage`, `refetch` and `loaderError`. It skips layout records deliberately, so a page and its layout may each declare a query and neither call site has to say which one it means.

A page record with no loader is an error, not an empty handle: `usePageQuery()` throws `FLM4010`, naming the route and saying that a page declares a query with a colocated document (`+page.gql`) or a page module (`+page.ts`). A page with no query renders without calling the composable.

One query per surface is the convention's limit. The generator makes the page's **first** `query` operation its loader, and `FLM3004` names both documents when one surface yields several. A directory that declares both `+page.gql` and `+page.ts` is `FLM1030`: the document file is the loader. A second document on the same URL is not the answer: data a component renders is a fragment that rides the route's payload, and a region that genuinely needs its own request owns a query ([below](#components-and-route-level-documents)).

## Route loader

A loader turns a route into a request. It is a vue-router data loader that the runtime owns through `createPageLoader` (the generated route table) or `queryLoader` (the explicit API). During a navigation it does four things:

1. **Resolves variables from the route.** A generated loader coerces a param by the document's variable types, so `$id: Int!` turns the URL's `"152"` into `152`.
2. **Subscribes to the document's cache read** and exposes the result as a stable reactive object, so the page renders from the cache and keeps updating after the navigation commits.
3. **Fetches before render.** It calls `client.query({ variables, policy, signal })`, the client's own pipeline: a cache read first, a request only on a miss. The guard awaits it, so the page mounts with data rather than a loading state. A failed read becomes a `QueryLoaderError`, and `createFlammeRouter` lists that error as expected, so the navigation commits and the page renders its own error state.
4. **Cancels on abort.** The navigation's `context.signal` is passed to the request. A second navigation that supersedes the first aborts it, and the rejection is rethrown as the signal's own reason, so the loader machinery swallows it rather than failing the app.

The compiler writes the loader and the registry: `.flamme/routes.ts` gets one record per page and layout, and the page's record carries the loader factory its document produced.

```ts:.flamme/routes.ts (excerpt, the Pokedex)
/** This file is automatically generated by Flamme. Do not edit. */
export const records: readonly FlammeRoute[] = [
  {
    name: '[[id]]',
    path: '/:id?',
    parent: '+layout',
    meta: { flamme: 'page' },
    component: Page2,
    params: ['id'],
    loaders: [
      {
        load: (client) =>
          createPageLoader(client, DocInfo, [{ variable: 'id', param: 'id', coercion: 'int' }]),
      },
    ],
  },
];
```

::: diagram The route-loading sequence
route-loading
:::

`createFlammeRouter()` materialises each factory against the app's client and fills `meta.loaders`, which is the list the navigation guard runs. `.flamme/index.ts` also carries `pages` (file, path, params and document names, for typed links and tests) and `pageQueries`, the type-only registry, and it augments `FlammeGeneratedRoutes`, which is what makes a call site typed without naming either end.

The relationship with the cache is one of ownership. **The cache is the source of truth; the loader is a prefetch.** The loader writes nothing directly: it runs a query, the response is written into the cache, and the loader's `data` is a cache read kept in sync by a subscription. That is why the page's own read costs nothing after navigation, why back and forward cost zero requests, and why a component that reads the same document is not a second source of truth. [Routing](/routing) has the measured request counts, and [Router integration](/router) has the explicit loader API.

## Components and route-level documents

A component's data is a **fragment**. The component declares the fields it renders next to itself with `graphql()`, the route's document spreads the fragment, and the component reads its own masked view with `useFragment`. The fields therefore ride the payload the navigation already requested: a page with five fragment children is still one request, no child has a loading state of its own, and the fragment is the contract that keeps a component from reading a field its document did not select ([Fragments](/fragments)).

A region that genuinely needs its own request owns a **query of its own**. The document is a file next to the component, and the read is `useQuery(Artifact, variables)`:

```ts:src/components/LinkedFrom.vue (excerpt)
import { useQuery } from '@flamme-graphql/vue';
import LinkedFrom from './LinkedFrom.gql';

const props = defineProps<{ readonly slug: string }>();

const { data, errors } = useQuery(LinkedFrom, () => ({ slug: props.slug }));
```

Its own variables, its own `fetching`, its own `errors`, its own request: nothing in the route's chain pays for it. It is for the region whose data no loader selected, and not a way to split a route's payload into sections. [Routing and route loaders](/routing) has the shape and the check that holds it.

Route-level chrome follows the same rule. For a sidebar, a favourites bar, a modal or a wizard step, the data belongs to a **route-level document**:

- a layout's `+layout.gql`, whose loader runs in the same navigation, read through a fragment by the component that needs the fields;
- a nested route's `+page.gql`, when the chrome is a piece of the URL rather than of the path.

A layout is the `+layout.vue` of a directory. It wraps the pages of that directory through a nested `<RouterView>`, so it is not unmounted when the path changes inside it: state it holds, and subscriptions it started, survive a navigation between its pages. A layout that owns a `+layout.gql` gets its own loader on the layout record, and the layout's data is in the cache before either the layout or its page renders. Because `usePageQuery()` skips layout records on purpose, a layout reads its own document with `useQuery`, and a component the layout renders can take that read instead and pass the fields down through a fragment.

A parenthesised directory is not a second record: `(name)` adds no URL segment and holds a layout that wraps the routes declared inside it, nothing more.

`useRouteQuery` is the explicit-API escape hatch for an app that builds its own loaders, and the convention above covers every case a route-level document can express.

## The normalized cache

The cache is **normalized**: a response is not stored as a result tree but written into records keyed by `Type:key` (`Species:1`, and `_ROOT_` for the query root), and every read is answered by walking the artifact's compiled selection over those records. What that gives you:

- **One copy of a record.** A mutation that writes `Species:1` is visible to every reader of it, whether the reader fetched it, read it through a fragment, or is a second component with the same document.
- **A read is a subscription.** The cache notifies the readers whose selected fields were written, coalesced per microtask, so there is no invalidation step and no refetch to remember.
- **A masked fragment read is the same machinery with a smaller selection**, so a child that declares a fragment issues no request and still updates.

The runtime object behind one read is a **store**: a refcounted wrapper over the lifecycle of one `(artifact, variables)` pair. `useQuery`, `useFragment` and `usePageQuery` each acquire a store, subscribe to it and release it when the component unmounts. Two components that read the same document with the same variables share one store, and the client's in-flight table is keyed by `hash::variables`, so:

- the same query in two components is one request;
- a prefetch that races a component's read is joined, not duplicated;
- a route loader and a component that read the same document during one navigation produce one request;
- a second navigation to a route the cache can answer produces none.

## Key fields

Record keys come from the compiler's configuration: `keys` per type in `flamme.config.ts`, compiled into `.flamme/runtime/index.ts` as `cacheKeys` and `defaultKeys`. Pass them to `createFlamme`; without them the runtime falls back to `['id']`, and two records can collide or miss. A type with no key field is not addressable: its fields are inlined into the parent's read and no reference is generated, with `FLM1023` naming the type. That is also why a fragment on such a type produces no ` $fragments` marker. [Cache](/cache) has the layers, the policies and the four result flags.

## Local-first

Local-first is the mode in which **the cache is the state the app reads, and the app keeps working when the network does not**. It is one option on the app container, `createFlamme({ local })`, and it is off until you set it: a store is built only when `local` is `true` or an options object, and `flamme.local` is `null` otherwise. Turning it on changes nothing about documents, fragments, the routing convention or the composables.

The mode rests on one invariant: **the serialized cache is the confirmed state; the queue is the local intent.**

- **Confirmed state.** The records the server has answered for, and the only thing a snapshot carries: `local.persist()` writes `client.serialize()`, which is the base layer by itself, plus the queue. The snapshot type is `LocalSnapshot`. A local write is never in the cache half of a snapshot.
- **Local intent.** One call's worth of not-yet-confirmed change: the `optimistic` payload the caller supplied, written into an optimistic cache layer (`CacheLayer`, the same machinery a plain optimistic mutation uses) and held as one entry in the queue. A reader sees it immediately, with no request and no refetch, because reads walk the layer stack top-down.
- **The queue.** The ordered, durable list of intents the server has not confirmed: one entry per call (`StoredMutation`, holding the artifact, the variables, the optimistic payload, the enqueue time and the attempt count). The queue is per browser profile, and it replays strictly in order, one entry at a time: nothing behind a parked entry is sent.
- **Replay.** The delivery pass that sends the queue's head, confirms it, and moves to the next entry. `restore()` is the other half: it loads the snapshot, rebuilds the base cache and re-derives each queued entry's optimistic layer from the queue. Deriving the layers rather than storing them is what stops a reload from losing a queued write or applying one twice.

What `mutate()` did with one call is the **outcome**, its type is `MutationOutcome`, and `useMutation`'s `outcome` ref carries it:

| Outcome       | What happened                                                              |
| ------------- | -------------------------------------------------------------------------- |
| `'confirmed'` | The server answered during the call, and its payload is in the base cache. |
| `'queued'`    | The change is visible locally and waits for a delivery pass.               |
| `'parked'`    | The server rejected it; it stays queued until `retry()` or `discard(id)`.  |

The object a UI renders is the **status**, its type is `LocalStatus`, and `useSyncStatus()` from `@flamme-graphql/vue` is that object as refs plus the queue's `flush()`, `retry()`, `resume()` and `discard(id)` controls:

| Field                 | What a UI renders                                                                                           |
| --------------------- | ----------------------------------------------------------------------------------------------------------- |
| `online`              | Whether a delivery pass can run.                                                                            |
| `pending`             | The queue's count of unconfirmed writes.                                                                    |
| `syncing`             | A delivery pass is running.                                                                                 |
| `lastSyncedAt`        | When a pass last confirmed an entry.                                                                        |
| `error`               | The failure that stopped the queue.                                                                         |
| `awaitingCredentials` | A 401 or an `UNAUTHENTICATED` error holds the queue until `resume()`; a 403 or `FORBIDDEN` parks the entry. |
| `durable`             | `false` while the adapter refuses writes: the queue still delivers, but crash recovery is off.              |

Two counts are easy to confuse. The queue's `pending` is not one call's lifetime: a control that disables itself while its own write is on the wire takes `pending` from `useMutation`'s handle instead.

Conflicts have one policy: last write wins per field. The local layer sits above the base while an entry is pending, the response's payload is written into the base layer when it arrives, and a field the response does not mention reverts to what the base holds. Two queued writes to one field replay in order, so the later response wins. [Local-first](/local-first) is the full statement, including the conflict table and the adapter rules.

## An optional field and the variable that gates it

A field under `@include(if: $withTag)` is optional in the generated type, and the selection follows the variable: `$withTag: false` sends one request whose selection leaves `tag` out and whose response has no `tag` key, while `$withTag: true` sends one request whose response has it. Absence, not `null`, is what an optional field produces, which is why the generated property carries a `?` ([Types](/types)).

```gql:src/pages/species/[id]/+page.gql
query Species($id: Int!, $withTag: Boolean!) {
  species(id: $id) {
    id
    name
    tag @include(if: $withTag)
  }
}
```

A gated field is absent from the result rather than `null`, and its type is optional. [Directives](/directives) carries the proof you can press for that rule.

## Where to read next

- [Fragments](/fragments) for the masking model, the `$key` prop and `useFragment`.
- [Types](/types) for every generated name and where it comes from.
- [Cache](/cache) for record keys, layers and the result flags.
- [Local-first](/local-first) for the durable queue, replay and the conflict table.
- [Getting started](/getting-started) for the five files of a minimal app.

---
title: "Multiple clients"
group: "Guides"
order: 6
slug: "clients"
---

# Multiple clients

An app that talks to two GraphQL services (a shop API and a CMS, a public API and an authenticated
one) declares them as `clients` in `flamme.config.ts`. Each client owns one schema, and a document
belongs to exactly one client at build time: the client whose `include` globs match its file. The
document is validated against that schema, typed by it, and its cache keys come from it. Reach for
this when the schemas are genuinely separate: two clients do not make one graph.

## The config

```ts:flamme.config.ts
import { defineConfig } from '@flamme-graphql/core'
import { flammeRoutesPlugin } from '@flamme-graphql/vite'

export default defineConfig({
  clients: {
    shop: {
      schemaPath: './schema/shop.graphql',
      include: ['src/shop/**', 'src/pages/product/**'],
    },
    cms: {
      schemaPath: './schema/cms.graphql',
      include: ['src/cms/**', 'src/pages/+layout.gql'],
    },
  },
  plugins: [flammeRoutesPlugin()],
})
```

Every option that describes one schema moves inside a client: `schemaPath`, `schema`, `url`,
`headers`, `include`, `exclude`, `scalars` and `types`. `clients` and those top-level members are
mutually exclusive, because each of them is a decision about a single schema. A client name is a
TypeScript identifier: it becomes the generated barrel name (`$flamme/shop`) and a runtime key.

Ownership has to be unambiguous: a document no client claims is `FLM2006` and a document two clients
claim is `FLM2007`, and both fail the build.

The check runs on documents, not on every source file: a `.vue` or `.ts` file that carries no document
does not have to be owned. With two clients each one needs its `include`, because the glob is the only
thing that decides an owner. A document outside its client's tree is claimed at file granularity by a
glob of its own (`include: ['src/shop/**', 'src/pages/dashboard/shop.gql']`), and a fragment belongs
to the client of its directory like any other document, so a spread across clients is an unknown
fragment in the other client's pass.

## The generated tree

```text
.flamme/
  clients.ts   the client names, as a value and as a type
  index.ts     the root barrel: the names, and no document
  routes.ts    the one route table ($flamme/routes)
  shop/ cms/   a complete tree per client
```

`clients.ts` exports the names as a value (`export const clients = ['shop', 'cms'] as const`) and as a
type (`ClientName`), and the root barrel re-exports only those names. Each client's directory is a
complete single-schema tree: its barrel, its `bindings.ts`, its artifacts, its `graphql()`, its
`runtime/index.ts` with that schema's `cacheKeys` and `defaultKeys`, its manifest and its own
`schema.graphql`.

`$flamme/shop` is the shop client's surface, and a component reaches a document with
`import { Product } from '$flamme/shop'`. Every artifact in it carries `client: 'shop'`, so the
runtime knows which cache and which transport the document belongs to; the root barrel has no
artifacts and no `graphql()`. The barrel's composables are bound to the client: `useQuery`,
`useFragment`, `usePaginatedFragment`, `useMutation` and `useSubscription` come from one
`bindClient('shop')` call, and handing one of them a document compiled for `cms` throws instead of
reading the wrong cache.

## The runtime registry

```ts:src/main.ts
import { createFlamme } from '@flamme-graphql/vue'
import { cacheKeys as shopKeys, defaultKeys as shopDefaults } from '$flamme/shop'
import { cacheKeys as cmsKeys, defaultKeys as cmsDefaults } from '$flamme/cms'
import type { ClientName } from '$flamme/clients'

const flamme = createFlamme<ClientName>({
  clients: {
    shop: { fetch: shopTransport, keys: shopKeys, defaultKeys: shopDefaults, local: true },
    cms: { fetch: cmsTransport, keys: cmsKeys, defaultKeys: cmsDefaults },
  },
})

await flamme.ready // every client is usable
app.use(flamme.plugin)
```

Each entry is one client with its own cache, durable snapshot, offline queue, subscription transport
and SSR payload entry. Nothing is shared by accident, so two schemas can both define a `User` type
without a collision. The handle returns `client` (the default, for tests and plugins), `clients` by
name, `resolver`, `locals` and `ready`, which resolves when every client is usable, durable snapshots
included.

`createFlamme<ClientName>` types the record against the generated names, so a client the build
declares and the runtime forgets is a compile error rather than a request against the wrong endpoint.

`useQuery(Artifact)` takes no client argument: the artifact names its client, and the composable
resolves it through the registry. A document that names a client the app did not register throws
rather than falling back to the default client, and the names come from `$flamme/clients`.

Local-first is per client: `local: true` on an entry builds that client's own store, and a named
client's durable snapshot is stored under `<key>.<name>`. On the server each client serializes its own
cache and takes its own `hydrate` snapshot; `flamme.ready` waits for all of them.

## The router

```ts:src/main.ts
const { router, dataLoader } = await createFlammeRouter({
  clients: flamme.clients,
})
```

A navigation whose route chain touches both clients issues one composed request per client, in
parallel: two requests against the two schemas, not one merged document. The composed artifact's name
and hash include the client, so two clients' compositions of one record are different operations. A
record whose chain is entirely one client still costs exactly one request, and `usePageQuery()` and
the generated loaders take no client argument: the route table binds each loader to its document's
client.

## Persisted queries and the CLI

A persisted-query allowlist is a server-side artifact of one schema, so each client gets its own:
`flamme generate --persisted` writes `.flamme/<client>/persisted.json`, one file per endpoint, and
`flamme check --persisted` compares each one. `check`, `explain` and `refs` are per client as well,
and a diagnostic names its client in both the human output and the `--json` record.

## What the feature does not do

- **A document name cannot be shared across clients through a `.gql` import.** Two clients that both
  declare `Info` collide when a file imports it by its relative path, because the ambient declaration
  matches the import specifier (`*/Info.gql`) rather than the file it resolves to: `FLM2008`. Rename
  one document, or import the artifact from the client's barrel instead of the document path.
- **Two clients do not make one graph.** There is no stitching and no gateway; when two endpoints are
  one logical graph, a BFF is the right answer.
- **`@flamme-graphql/effect` stays single-client in this version.** Its bindings build one client from one
  config, and the fragment-reference behaviour is unchanged.

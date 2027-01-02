---
title: "Pothos"
description: "Pair Pothos GraphQL with Flamme using @flamme-graphql/pothos, deterministic schema.graphql sync, @pothos/plugin-relay, @pothos/plugin-errors, persisted operations, and Nuxt 5."
group: "Guides"
order: 6
slug: "pothos"
---

# Pothos

[Pothos GraphQL](https://pothos-graphql.dev) is a code-first TypeScript schema builder whose executable `GraphQLSchema` pairs directly with Flamme. `@flamme-graphql/pothos` bridges the code-first server definition and Flamme's SDL-driven compiler so both humans and coding agents get instant types, zero duplicated cache keys, and deterministic schema diffs.

## Recommended workflow (agent-friendly)

Keep a deterministic `schema.graphql` file on disk synced from your Pothos builder with `writeFlammeSchema()` (or `flammePothosSchema()` in Vite):

- **Fast, isolated tooling:** TypeScript 7.1 content mappers (`@flamme-graphql/content-mapper` and `@flamme-graphql/content-mapper/vue-plugin`), `flamme check`, `flamme impact`, and `flamme-lsp` read `schema.graphql` directly in Rust without importing your database, ORM, or server runtime on every editor reload.
- **Zero churn:** `writeFlammeSchema()` sorts the schema lexicographically, preserves `@key` directives (which `graphql`'s `printSchema()` otherwise drops), hashes the SDL with SHA-256, and writes atomically only when the hash changes so Vite HMR and LSP sessions never thrash.
- **Programmatic fallback:** `flamme.config.ts` also accepts an executable `GraphQLSchema` directly (`schema: builder.toSchema()`), which is useful in tests and build scripts while `schema.graphql` stays the primary checked-in artifact.

## Installation

```bash
pnpm add @flamme-graphql/pothos @pothos/core graphql
```

## Declaring cache keys, embedded merges, and `resolveQuery`

Register `FlammePlugin` in your `SchemaBuilder` to declare Flamme metadata right next to your Pothos types (`objectType`, `interfaceType`, `prismaObject`, `drizzleObject`, `scalarType`):

```ts:server/schema.ts
import SchemaBuilder from '@pothos/core';
import FlammePlugin from '@flamme-graphql/pothos';

export const builder = new SchemaBuilder<{
  Scalars: {
    DateTime: { Input: Date; Output: Date };
  };
}>({
  plugins: [FlammePlugin],
});

builder.scalarType('DateTime', {
  flamme: { type: 'Date' },
  serialize: (value) => value.toISOString(),
  parseValue: (value) => new Date(String(value)),
});

const Author = builder.objectRef<{ readonly slug: string; readonly name: string }>('Author');
builder.objectType(Author, {
  flamme: {
    keys: ['slug'],
    resolveQuery: { field: 'author', arg: 'slug', key: 'slug' },
  },
  fields: (t) => ({
    slug: t.exposeString('slug'),
    name: t.exposeString('name'),
  }),
});

const Coordinates = builder.objectRef<{ readonly lat: number; readonly lng: number }>('Coordinates');
builder.objectType(Coordinates, {
  flamme: { merge: true },
  fields: (t) => ({
    lat: t.exposeFloat('lat'),
    lng: t.exposeFloat('lng'),
  }),
});

builder.queryType({
  fields: (t) => ({
    author: t.field({
      type: Author,
      nullable: true,
      args: { slug: t.arg.string({ required: true }) },
      resolve: () => null,
    }),
    location: t.field({
      type: Coordinates,
      resolve: () => ({ lat: 0, lng: 0 }),
    }),
  }),
});

export const schema = builder.toSchema();
```

`FlammePlugin` validates at `builder.toSchema()` time that every key field exists on the GraphQL type and is a scalar or enum, rejects combining `keys` with `merge: true`, and verifies `resolveQuery` targets exist on `Query`.

## Printing and syncing `schema.graphql`

Write `schema.graphql` from a script (and check for drift in CI with `{ check: true }`):

```ts:scripts/sync-schema.ts
import { writeFlammeSchema } from '@flamme-graphql/pothos';
import { schema } from '../server/schema.ts';

const check = process.argv.includes('--check');
const result = await writeFlammeSchema(schema, './schema.graphql', { check });

if (check && result.changed) {
  console.error('schema.graphql is out of date; run pnpm run sync-schema');
  process.exit(1);
}
```

To sync automatically during `vite dev` and `vite build`, place `flammePothosSchema()` **before** `flamme()` in `vite.config.ts`:

```ts:vite.config.ts
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';
import { flamme } from '@flamme-graphql/vite';
import { flammePothosSchema } from '@flamme-graphql/pothos/vite';

export default defineConfig({
  plugins: [
    flammePothosSchema({
      schema: async ({ server }) => {
        const mod = server
          ? await server.ssrLoadModule('/server/schema.ts')
          : await import('./server/schema.ts');
        return mod.schema;
      },
      output: './schema.graphql',
      watch: ['./server/graphql', './server/schema.ts'],
    }),
    flamme(),
    vue(),
  ],
});
```

If you use `flamme.resolveQuery` or `flamme.merge` (metadata that does not live in SDL), spread `extractFlammeConfig(schema)` into `flamme.config.ts` or mirror those entries in `flamme.config.json`.

## `@pothos/plugin-relay` compatibility

Flamme supports `@pothos/plugin-relay` conventions natively:

- **`Node`, `Query.node`, and `Query.nodes`:** Types implementing `Node` automatically generate `<Fragment>_Pagination_Query` and `<Fragment>_Refetch_Query` companions and batch `useFragments().refetch()` through `Query.nodes(ids:)`.
- **Custom `cursorType` (`'ID'`, `'String'`, or custom scalar):** Flamme reads `after` and `before` argument types directly from the schema when generating `@paginate` operation variables and fragment pagination companions. Schemas with `relay: { cursorType: 'ID' }` emit `$after: ID, $before: ID` automatically without `FLM1024`.
- **Custom `idFieldName`:** When `relay: { idFieldName: 'globalId' }` changes `Node`'s sole `ID!` field, Flamme keys `Node` and every implementing type by `globalId` automatically and wires `Query.node(id: $id)` companions with `keyField: 'globalId'` and `argName: 'id'`.
- **`nodesOnConnection: true`:** Selecting `nodes { ... }` on a `@paginate` connection works out of the box; Flamme injects internal `edges { node { <key> } }` and `pageInfo` selections so cursor pagination and cache normalization stay intact while keeping `edges` masked from component reads.

## `@pothos/plugin-errors` result unions

Mutations built with `@pothos/plugin-errors` return a union (`MutationCreatePostResult = MutationCreatePostSuccess | ValidationError`). Place list-operation spreads (`...Posts_insert`, `_remove`, `_toggle`, `_upsert`) directly inside the success branch's inline fragment:

```graphql:src/documents/CreatePost.gql
mutation CreatePost($title: String!) {
  createPost(title: $title) {
    __typename
    ... on MutationCreatePostSuccess {
      data {
        id
        title
        ...User_Posts_insert @prepend
      }
    }
    ... on ValidationError {
      field
      message
    }
  }
}
```

When a mutation returns `ValidationError`, the success inline fragment does not match and no list update runs; when it returns `MutationCreatePostSuccess`, Flamme writes the record and applies the list insert in the same cache commit (and rolls it back cleanly on optimistic failure).

## Persisted operations with GraphQL Yoga

Most Pothos servers run on GraphQL Yoga or Envelop. Use `@flamme-graphql/core/persisted` to load `.flamme/persisted.json` with SHA-256 verification and wire it straight into `@graphql-yoga/plugin-persisted-operations`:

```ts:server/yoga.ts
import { createYoga } from 'graphql-yoga';
import { usePersistedOperations } from '@graphql-yoga/plugin-persisted-operations';
import { createPersistedOperations, loadPersistedManifest } from '@flamme-graphql/core/persisted';
import { schema } from './schema.ts';

const persisted = createPersistedOperations(loadPersistedManifest('./.flamme/persisted.json'));

export const yoga = createYoga({
  schema,
  plugins: [
    usePersistedOperations({
      getPersistedOperation: persisted.getPersistedOperation,
      extractPersistedOperationId: persisted.extractPersistedOperationId,
    }),
  ],
});
```

For zero-downtime rolling deployments, pass every active client manifest to `loadPersistedManifests(['./manifests/v1.persisted.json', './.flamme/persisted.json'])`. See [Persisted queries](/persisted-queries) for CI drift checks (`flamme check --persisted`) and client configuration.

## `@defer` and `@stream`

Enable incremental delivery on your Pothos server by adding `@graphql-yoga/plugin-defer-stream` to GraphQL Yoga. If you also use `@pothos/plugin-prisma`, enable `skipDeferredFragments` so deferred fragments execute only when streamed rather than eagerly inside the initial SQL query.

## Full-stack Nuxt 5 + Nitro 3 + Pothos

Mount GraphQL Yoga in a Nitro route handler (`server/api/graphql.ts`) with your Pothos schema and set `flamme: { endpoint: '/api/graphql' }` in `nuxt.config.ts`. During SSR, `@flamme-graphql/nuxt`'s transport routes relative URLs through Nuxt's `$fetch`, executing your Pothos schema **in-process** with zero HTTP loopback while streaming `@defer` and `@stream` patches into the SSR HTML response. See [Nuxt](/nuxt) for setup details.

## Related pages

- [Persisted queries](/persisted-queries) for `.flamme/persisted.json` and `@flamme-graphql/core/persisted`.
- [Directives](/directives) for `@key`, `@paginate`, `@list`, and `@refetchable`.
- [Nuxt](/nuxt) for Nuxt 5 + Nitro 3 SSR integration.
- [API reference: `@flamme-graphql/pothos`](/api-reference/pothos) for every exported symbol and option.

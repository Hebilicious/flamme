---
title: "Multiple clients"
group: "Guides"
order: 6
slug: "clients"
---

# Multiple clients

When an app talks to more than one independent GraphQL schema (such as a storefront API and a headless CMS), configure a `clients` map in `flamme.config.ts`. Each client owns its own schema, normalized cache, transport, and virtual runtime keys.

Use multiple clients only for genuinely separate schemas; if two services represent one graph, combine them behind a BFF or federated gateway.

## Configuration

Move per-schema options (`schemaPath`, `schema`, `url`, `headers`, `include`, `exclude`, `scalars`, `types`) into each named entry under `clients`:

```ts:flamme.config.ts
import { defineConfig } from '@flamme-graphql/core';
import { flammeRoutesPlugin } from '@flamme-graphql/vite';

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
});
```

`clients` cannot combine with top-level single-schema options. Client names must be valid TypeScript identifiers. Every GraphQL document must match **exactly one** client's `include` globs (`FLM2006` if matched by none; `FLM2007` if matched by two or more), and fragments belong strictly to their client's schema.

## Importing documents and registering clients

Import each client's `.gql` files directly (every compiled artifact stamps `client: '<name>'`), and register every configured client in `createFlamme<ClientName>()`. Multi-client runtime metadata is exported per client under `$flamme/<client>` and `$flamme/clients`: while Vite resolves `$flamme/*` in memory, TypeScript (`tsc`) resolves `$flamme/*` through `.flamme/tsconfig.json`, so pass `flamme({ virtual: false })` (or run `flamme generate`) and extend `./.flamme/tsconfig.json` (or map `"$flamme/*": ["./.flamme/*"]` in `tsconfig.json` `paths`):

```ts:src/main.ts
import { createLocalFirst } from '@flamme-graphql/local';
import { createFlamme } from '@flamme-graphql/vue';
import type { ClientName } from '$flamme/clients';
import { cacheKeys as shopKeys, defaultKeys as shopDefaults } from '$flamme/shop';
import { cacheKeys as cmsKeys, defaultKeys as cmsDefaults } from '$flamme/cms';

const flamme = createFlamme<ClientName>({
  clients: {
    shop: {
      fetch: shopTransport,
      keys: shopKeys,
      defaultKeys: shopDefaults,
      local: createLocalFirst({ key: 'flamme.local.v1.shop' }),
    },
    cms: {
      fetch: cmsTransport,
      keys: cmsKeys,
      defaultKeys: cmsDefaults,
    },
  },
});

await flamme.ready;
app.use(flamme.plugin);
```

Each entry gets its own isolated normalized cache, subscription transport, SSR snapshot, and optional local-first store (`<key>.<name>`), so two schemas can both define a `User` type without collisions. Standard composables (`useQuery`, `useFragment`, `useFragments`, `useMutation`, `usePageQuery`) read `artifact.client` and route to the right client automatically (`flamme.clients`, `flamme.locals`, and `flamme.resolver` expose the full registry).

## Routing across multiple clients

```ts:src/main.ts
import { createFlammeRouter } from '@flamme-graphql/router/auto';

const { router, dataLoader } = await createFlammeRouter({
  clients: flamme.clients,
});
```

When a route spans two clients (for example, a `cms` `+layout.gql` wrapping a `shop` `+page.gql`), navigation sends **one composed request per client in parallel**. Routes touching one client still send a single request.

## Persisted queries, CLI, and limitations

`flamme generate --persisted` writes a separate `.flamme/<client>/persisted.json` per endpoint, `flamme check --persisted` verifies each manifest independently, and CLI diagnostics tag every entry with its client name.

Two current limits apply: two clients cannot both expose the same relative `.gql` basename when using ambient path imports (`FLM2008`; rename one file or import from `$flamme/<client>`), and `@flamme-graphql/effect` currently wraps one client per layer.

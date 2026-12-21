---
title: "Multiple clients"
group: "Guides"
order: 6
slug: "clients"
---

# Multiple clients

When your Vue app talks to more than one independent GraphQL API (for example, a storefront API and a headless CMS, or a public endpoint and an authenticated internal API), declare a `clients` map in `flamme.config.ts`.

Each client owns its own schema, normalized cache, transport, and generated barrel. At build time, every GraphQL document is matched to exactly one client by its `include` globs, validated against that client's schema, and stamped with its client name.

Use multiple clients when your endpoints have genuinely separate schemas. If two services represent one logical graph, combine them behind a BFF or federated gateway instead.

## Configuration

Move per-schema options (`schemaPath`, `schema`, `url`, `headers`, `include`, `exclude`, `scalars`, `types`) inside each named entry under `clients`:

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

Key rules:

- `clients` is mutually exclusive with top-level single-schema options (`schemaPath`, `include`, etc.).
- Client names must be valid TypeScript identifiers; they become barrel paths (`$flamme/shop`, `$flamme/cms`) and runtime registry keys.
- Every GraphQL document must match **exactly one** client's `include` globs:
  - Matched by no client: build fails with `FLM2006`.
  - Matched by two or more clients: build fails with `FLM2007`.
- Files containing no GraphQL documents do not need to be matched.
- Fragments belong to their client's schema, so spreading a `cms` fragment inside a `shop` query fails validation as an unknown fragment.

## Generated output

Flamme emits one complete tree per client plus a shared root index and route table:

```text
.flamme/
  clients.ts   exports `clients` array and `ClientName` union type
  index.ts     re-exports client names only (no documents)
  routes.ts    unified route table (`$flamme/routes`)
  shop/        complete generated tree for `shop` (`$flamme/shop`)
  cms/         complete generated tree for `cms` (`$flamme/cms`)
```

Import each client's `.gql` documents directly (typed by `@flamme-graphql/content-mapper`), or import cache keys from `virtual:flamme/runtime` or `$flamme/<client>`:

```ts
import Product from "./pages/products/[id]/+page.gql";
import SiteNav from "./pages/+layout.gql";
```

Every compiled artifact carries `client: '<name>'`. Each client barrel also exports pre-bound composables (`useQuery`, `useFragment`, `usePaginatedFragment`, `useMutation`, `useSubscription`) created via `bindClient('<name>')`; passing a `cms` document to a `shop`-bound composable throws immediately rather than reading the wrong cache.

## Creating the runtime registry

Pass `clients` to `createFlamme<ClientName>()` in `src/main.ts` so TypeScript checks that every configured client is registered at runtime:

```ts:src/main.ts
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
      local: true,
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

Each entry gets its own isolated normalized cache, subscription transport, SSR serialization/hydration snapshot, and optional local-first store (persisted under `<key>.<name>`). Two schemas can both define a `User` type without cache collisions.

`flamme` exposes:

- `flamme.clients`: map of all clients by name.
- `flamme.client`: the default client.
- `flamme.locals`: map of per-client local-first stores.
- `flamme.resolver`: client lookup function.
- `flamme.ready`: resolves once every client's local-first store has restored.

Standard composables like `useQuery(Product)` do not need a client parameter: Flamme reads `Product.client` and resolves the matching client automatically. Passing a document for an unregistered client throws rather than silently falling back.

## Routing across multiple clients

Pass `flamme.clients` to `createFlammeRouter()`:

```ts:src/main.ts
import { createFlammeRouter } from '@flamme-graphql/router/auto';

const { router, dataLoader } = await createFlammeRouter({
  clients: flamme.clients,
});
```

When a route chain touches two clients (for example, a `cms` `+layout.gql` wrapping a `shop` `+page.gql`), navigation issues **one composed request per client in parallel** rather than trying to merge different schemas. Routes touching only one client still send a single request. `usePageQuery(Doc)` requires no client argument because both the document and the generated loader carry the document's client.

## Persisted queries and CLI commands

Persisted query allowlists and CLI diagnostics are scoped per client:

- `flamme generate --persisted` writes a separate `.flamme/<client>/persisted.json` for each endpoint.
- `flamme check --persisted` verifies each client's manifest independently.
- `flamme check`, `flamme explain`, and `flamme refs` tag every diagnostic with its client name in both terminal and `--json` output.

## Limitations

- **Duplicate document names imported by `.gql` path collide (`FLM2008`):** Ambient module declarations match `*/Info.gql` by filename, so two clients cannot both expose a `.gql` file named `Info.gql` for relative imports. Rename one file or import from `$flamme/<client>` instead.
- **No cross-client stitching or federation:** Each client queries its own endpoint and maintains its own cache.
- **`@flamme-graphql/effect` is single-client:** Effect bindings currently wrap one client per layer.

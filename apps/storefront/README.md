# Storefront

Two GraphQL endpoints, one screen. This is the worked example for `clients` in `flamme.config.ts`:
a shop API and a CMS, each with its own schema, its own generated tree and its own cache, composed
into one page.

## The two endpoints

| client | schema                | endpoint        | owns                                  |
| ------ | --------------------- | --------------- | ------------------------------------- |
| `shop` | `schema/shop.graphql` | `/graphql/shop` | `src/shop/**`, `src/pages/product/**` |
| `cms`  | `schema/cms.graphql`  | `/graphql/cms`  | `src/cms/**`, `src/pages/+layout.gql` |

`server/shop.ts` and `server/cms.ts` are tiny in-memory `graphql-js` schemas, mounted by
`vite.config.ts` on the dev server and the preview server alike. Each reads its SDL from the same
`schema/*.graphql` file the compiler validates the documents against, so the endpoint and the build
cannot drift.

## The screen

`src/pages/+layout.gql` (cms) is the root layout's document and `src/pages/product/[id]/+page.gql`
(shop) is the product page's, so the route chain of `/product/1` spans both clients:

```
/product/1
  +layout       → Chrome   (cms)  ┐
  product.[id]  → Product  (shop) ┘  one composed request per client, in parallel
```

The navigation therefore costs two requests, one per endpoint, and each response lands in its own
client's cache. `src/main.ts` awaits `flamme.ready` (every client usable), builds the router with
`createFlammeRouter({ clients: flamme.clients })` and installs `DataLoaderPlugin` before the router.

The components name no client: `+layout.vue` imports `Chrome` and `useQuery` from `$flamme/cms`, and
`product/[id]/+page.vue` imports `Product` and `useQuery` from `$flamme/shop`. The artifact carries
`client: 'shop'`, and the bound composable resolves that client through the registry.

## Running it

```sh
export PATH=/home/heb/.proto/tools/node/22.23.2/bin:$PATH
moon run storefront:codegen     # writes .flamme/ (gitignored)
pnpm --filter @flamme/storefront dev
moon run storefront:test
moon run storefront:typecheck
moon run storefront:build
moon run storefront:lint
```

## Two notes on the wiring

- `tsconfig.json` extends `../../tsconfig.base.json` (as `apps/pokedex` and `apps/docs` do) rather than
  the generated `.flamme/tsconfig.json`: the generated config sets `baseUrl`, which this repo's
  type-aware lint rejects as a removed TypeScript option, so extending it fails `storefront:lint`.
  The generated files are listed in `include` instead.
- `createStorefrontClient` checks its client record with `satisfies Record<ClientName, FlammeClientOptions>`
  because the container factory takes no type parameter today; the generated `ClientName` union is what
  makes a forgotten client a compile error.

## The tests

| file                            | claim                                                                                                                                                                                                               |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test/two-clients.test.ts`      | one request per endpoint per navigation, and the two overlap; each payload lands in its own client's cache; the bound composables read their client and refuse the other's documents; `ready` gates on both clients |
| `test/screen.test.ts`           | the DOM carries the shop's product and the CMS's site title; a second navigation re-reads only the shop document                                                                                                    |
| `server/test/endpoints.test.ts` | each endpoint answers its own schema and rejects the other's fields                                                                                                                                                 |
| `server/test/transport.test.ts` | `src/client.ts`'s real transport, against the real endpoints: a round trip and its two `HttpError` shapes                                                                                                           |

The transports in `test/helpers/transports.ts` stand in for `fetch` and record what each endpoint was
asked for; the barrier in the same file is what makes "in parallel" an assertion rather than a hope
(a sequential implementation never releases it, so the navigation cannot settle).

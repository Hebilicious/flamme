# Nuxt Pokédex — `@flamme-graphql/nuxt` against the Pokédex fixture

The Nuxt fixture for `@flamme-graphql/nuxt`, set up the way vue-router's
[data-loader guide for Nuxt](https://router.vuejs.org/data-loaders/nuxt.html) and its reference app
([posva/nuxt-examples-data-loaders](https://github.com/posva/nuxt-examples-data-loaders)) set an app
up:

- **Nuxt owns the route table**: `app/pages/`, typed with `experimental.typedPages`.
- **The app owns `DataLoaderPlugin`**: `app/plugins/data-loaders.ts`, `dependsOn: ['nuxt:router']`,
  `isSSR: import.meta.server`. The module never installs it.
- **Loaders are exported from the page component**: a page with a document beside it
  (`species/[id].gql` for `species/[id].vue`) exports its generated Flamme loader, and
  `mixed/[id].vue` exports a `defineBasicLoader` loader of its own beside it.

The schema and resolvers are the Pokédex fixture's (`apps/pokedex/server`), served at `/graphql` by
a Nitro route.

| Page               | What it shows                                                         |
| ------------------ | --------------------------------------------------------------------- |
| `/`                | a Flamme page loader (`index.gql`)                                    |
| `/species/:id`     | a Flamme page loader with a coerced param (`species/[id].gql`)        |
| `/mixed/:id`       | a Flamme loader and a `defineBasicLoader` loader on one navigation    |
| `/generation/:gen` | a parent page and its child, whose documents compose into one request |
| every page         | the layout's own query (`layouts/default.vue`, `useAwaitedQuery`)     |
| `/species/abc`     | a failed read, answered 404 by the page                               |

`/generation/**` is server-rendered as a stream and every other route as one response. Two test
scenarios work on any route: `?status=401` fails the request from a plugin (`createError`), and
`?redirect` redirects it from a route middleware; `/api/clients` reports how many Flamme clients the
server created and how many are still alive.

```sh
pnpm dev                      # nuxi dev
moon run nuxt-pokedex:test    # nuxi build, then the tests against the built server
```

# Nuxt SSR fixture

The end-to-end server-rendering tests of `@flamme-graphql/nuxt`, run against a built Nuxt app in CI. It
is a test fixture, not an example app: the pages are unstyled. The app is set up the way vue-router's
[data-loader guide for Nuxt](https://router.vuejs.org/data-loaders/nuxt.html) and its reference app
([posva/nuxt-examples-data-loaders](https://github.com/posva/nuxt-examples-data-loaders)) set an app
up:

- **Nuxt owns the route table**: `app/pages/`, typed with `experimental.typedPages`.
- **The app owns `DataLoaderPlugin`**: `app/plugins/data-loaders.ts`, `dependsOn: ['nuxt:router']`,
  `isSSR: import.meta.server`. The module never installs it.
- **Loaders are exported from the page component**: a page with a document beside it
  (`product/[id].page.gql` for `product/[id].vue`) exports its generated Flamme loader, and
  `mixed/[id].vue` exports a `defineBasicLoader` loader of its own beside it.

The schema (`server/schema.graphql`) and its data (`server/catalog.ts`) are a small product catalog the
fixture owns, served at `/graphql` by a Nitro route.

| Page                  | What it shows                                                         |
| --------------------- | --------------------------------------------------------------------- |
| `/`                   | a Flamme page loader (`index.page.gql`)                               |
| `/product/:id`        | a Flamme page loader with a coerced param (`product/[id].page.gql`)   |
| `/mixed/:id`          | a Flamme loader and a `defineBasicLoader` loader on one navigation    |
| `/category/:category` | a parent page and its child, whose documents compose into one request |
| every page            | the layout's own query (`layouts/default.vue`, `useAwaitedQuery`)     |
| `/product/abc`        | a failed read, answered 404 by the page                               |

`/category/**` is server-rendered as a stream and every other route as one response. Two test
scenarios work on any route: `?status=401` fails the request from a plugin (`createError`), and
`?redirect` redirects it from a route middleware; `/api/clients` reports how many Flamme clients the
server created and how many are still alive.

```sh
moon run nuxt-ssr:dev     # nuxi dev
moon run nuxt-ssr:test    # nuxi build, then the tests against the built server
```

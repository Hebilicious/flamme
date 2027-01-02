# @flamme-graphql/effect

## 0.1.0 (2027-01-02)

### Features

- Migrate @flamme-graphql/cli to AcidCat with JSON-first output by default and an MCP stdio server (`flamme mcp`), remove `--watch` / watch mode, drop internal CLI package exports, and bump minimum Node.js support to >=24.0.0. ([#154](https://github.com/Hebilicious/flamme/pull/154), [`ddccdd4`](https://github.com/Hebilicious/flamme/commit/ddccdd4d0b112200ced1fd74d22d63cc6f641f5d))
- Widen FlammeEndpointConfig.headers in @flamme-graphql/effect to accept dynamic FetchHeaders functions for per-request auth token rotation. ([#199](https://github.com/Hebilicious/flamme/pull/199), [`41cdff7`](https://github.com/Hebilicious/flamme/commit/41cdff73117487005a97aafd5799141b958cfc47))
- Add createSubscriptionRouter in @flamme-graphql/runtime and streamSubscriptionTransport in @flamme-graphql/effect for custom non-GraphQL WebSocket/SSE streams, and harden Client.subscribe disposal and subscriptionPlugin clearData() restarts. ([#200](https://github.com/Hebilicious/flamme/pull/200), [`a986792`](https://github.com/Hebilicious/flamme/commit/a986792b5245fb4305bdf5f994b710b893ca0022))
- Upgrade workspace to Vue 3.6.0-rc.20 (Vapor), Vue Router 5.7.6, and Nuxt 5.0.0-alpha.0 + Nitro 3. Migrate apps/pokedex, apps/storefront, and apps/docs to pure Vue Vapor without vaporInteropPlugin, and enable Nuxt 5 Vapor mode in apps/nuxt-pokedex. ([#131](https://github.com/Hebilicious/flamme/pull/131), [`908c396`](https://github.com/Hebilicious/flamme/commit/908c3966684ff087149142e276e31622e2297794))

### Improvements

- Freeze spec/spec.md as v1/alpha archive, thin package READMEs to canonical entry cards, and add CI readme-sync check. ([#338](https://github.com/Hebilicious/flamme/pull/338), [`6d51bd6`](https://github.com/Hebilicious/flamme/commit/6d51bd6f1fc5ca7a153f3d30ad69c930fa1c9940))
- Upgrade workspace toolchain to TypeScript 7.1.2 and @vue/content-mapper, drop removed baseUrl from emitted tsconfigs, and keep all packages compatible with strict TS 7.1 checks. ([#123](https://github.com/Hebilicious/flamme/pull/123), [`d5fa01b`](https://github.com/Hebilicious/flamme/commit/d5fa01bf2da2a94054d34d2385e6fe247aa2a507))

### Fixes

- Replace payloadTappedClient in @flamme-graphql/effect subscribe() with SubscriptionHandlers.payload on @flamme-graphql/runtime so Effect subscriptions never leak cache.onDataCleared listeners, drop stale clearData() frames cleanly, and close on client.dispose(). ([#210](https://github.com/Hebilicious/flamme/pull/210), [`b78661f`](https://github.com/Hebilicious/flamme/commit/b78661ffa5003ab4f6dedffe395899b8a2bc6647))

### Updated dependencies

- Updated dependency `@flamme-graphql/runtime@0.1.0`

### Internal

- Tests report coverage without failing on a percentage. ([#169](https://github.com/Hebilicious/flamme/pull/169), [`d379802`](https://github.com/Hebilicious/flamme/commit/d379802fd603b77acbc05fb80d1c47748ce941c5))

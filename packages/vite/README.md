# @flamme-graphql/vite

Vite plugin (Vite 7 and Vite 8) and HMR codegen integration for [Flamme](https://github.com/Hebilicious/flamme).

## Install

```sh
pnpm add -D @flamme-graphql/vite
```

## Usage

Place `flamme()` before `vue()` in `vite.config.ts` so `graphql` tags are rewritten before `@vitejs/plugin-vue` compiles SFCs:

```ts
import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";
import { flamme } from "@flamme-graphql/vite";

export default defineConfig({
  plugins: [flamme(), vue()],
});
```

## Exports

- `flamme(options?)`: returns the Flamme SFC rewrite plugin and codegen/HMR plugin pair (`FlammePluginOptions`, `FlammeVitePlugin`, `BuildRuntimeCapabilities`, `RuntimeCapabilitiesOption`). In browser production builds that import `virtual:flamme/runtime` (or `$flamme`), `flamme()` reads the compiler-detected `runtimeCapabilities` manifest and scans app sources for SSR snapshot, focus/reconnect refresh, and persisted query usage to drop unused `Client`/`Cache` subsystems automatically; pass `capabilities: { ... }` to override individual flags or `capabilities: false` to disable automatic pruning.
- `flammeRoutesPlugin(options?)`: compiler plugin for filesystem route codegen under `flamme.config.ts` (`FlammeRoutesPluginOptions`, `FlammeRoutesErrorMode`; requires the optional peer `@flamme-graphql/router`).
- `generateProject`, `VizeSeamError`, and plugin constants (`FLAMME_ALIAS`, `ARTIFACT_UPDATE_EVENT`, `CODEGEN_PLUGIN_NAME`, `TRANSFORM_PLUGIN_NAME`, `SKIP_GENERATE_ENV`).
- `@flamme-graphql/vite/client`: ambient TypeScript declarations for `virtual:flamme/runtime` (including `runtimeCapabilities` and `capabilities`), `virtual:flamme/routes`, and `virtual:flamme/manifest` (also referenced automatically when `@flamme-graphql/vite` is imported).

## License

MIT

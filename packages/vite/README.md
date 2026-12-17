# @flamme-graphql/vite

Vite plugin and HMR codegen integration for [Flamme](https://github.com/Hebilicious/flamme).

## Install

```sh
pnpm add -D @flamme-graphql/vite
```

## Usage

Place `flamme()` before `vue()` in `vite.config.ts` so `graphql` tags are rewritten before `@vitejs/plugin-vue` compiles SFCs:

```ts
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';
import { flamme } from '@flamme-graphql/vite';

export default defineConfig({
  plugins: [flamme(), vue()],
});
```

## Exports

- `flamme(options?)`: returns the Flamme SFC rewrite plugin and codegen/HMR plugin pair.
- `flammeRoutesPlugin(options?)`: compiler plugin for filesystem route codegen under `flamme.config.ts`.
- `generateProject`, `generateRoutes`, `flammeAliases`, and the low-level transform/analyzer seams.

## License

MIT

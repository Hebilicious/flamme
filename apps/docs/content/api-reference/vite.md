---
slug: "vite"
package: "@flamme-graphql/vite"
subpaths: ""
exports: 13
summary: "One `flamme()` call returning the SFC rewrite plugin and the codegen/HMR plugin, plus `flammeRoutesPlugin()` for CLI route generation."
---

## `@flamme-graphql/vite`

One `flamme()` call returning the SFC rewrite plugin and the codegen/HMR plugin, plus `flammeRoutesPlugin()` for CLI route generation.

### `flamme (@flamme-graphql/vite)`

`function` · `src/plugin.ts`

```ts
function flamme(options?: FlammePluginOptions): Plugin[];
```

### `FlammePluginOptions (@flamme-graphql/vite)`

`interface` · `src/options.ts`

```ts
interface FlammePluginOptions {
  readonly config?: FlammeConfig;
  readonly configFile?: string;
  readonly sfc?: "auto" | "vize" | "vue-compiler";
  readonly skipCodegen?: boolean;
  readonly virtual?: boolean;
  readonly plugins?: readonly FlammeVitePlugin[];
}
```

### `ARTIFACT_UPDATE_EVENT`

`const` · `src/names.ts`

```ts
const ARTIFACT_UPDATE_EVENT = "flamme:artifact-update";
```

### `CODEGEN_PLUGIN_NAME`

`const` · `src/names.ts`

```ts
const CODEGEN_PLUGIN_NAME = "vite:flamme";
```

### `TRANSFORM_PLUGIN_NAME`

`const` · `src/names.ts`

```ts
const TRANSFORM_PLUGIN_NAME = "vite:flamme:transform";
```

### `VizeSeamError`

`class` · `src/errors.ts`

```ts
class VizeSeamError extends Error {
  readonly code: "FLM2012";
  readonly hint: string | undefined;
  constructor(
    message: string,
    options?: {
      readonly hint?: string;
      readonly cause?: unknown;
    },
  );
  format(): string;
}
```

### `FLAMME_ALIAS`

`const` · `src/aliases.ts`

```ts
const FLAMME_ALIAS = "$flamme";
```

### `SKIP_GENERATE_ENV`

`const` · `src/actions.ts`

```ts
const SKIP_GENERATE_ENV = "FLAMME_SKIP_GENERATE";
```

### `generateProject`

`function` · `src/actions.ts`

```ts
async function generateProject(root: string, options?: FlammePluginOptions): Promise<CodegenRun>;
```

### `FlammeVitePlugin`

`interface` · `src/plugins.ts`

```ts
interface FlammeVitePlugin {
  readonly name: string;
  readonly compiler?: CompilerPlugin | readonly CompilerPlugin[];
  readonly vite?: Plugin | readonly Plugin[];
}
```

### `flammeRoutesPlugin`

`function` · `src/plugin-config.ts`

```ts
function flammeRoutesPlugin(options?: FlammeRoutesPluginOptions): CompilerPlugin;
```

### `FlammeRoutesErrorMode`

`type` · `src/plugin-config.ts`

```ts
type FlammeRoutesErrorMode = "report" | "fail" | "ignore";
```

### `FlammeRoutesPluginOptions`

`interface` · `src/plugin-config.ts`

```ts
interface FlammeRoutesPluginOptions {
  readonly onError?: FlammeRoutesErrorMode;
}
```

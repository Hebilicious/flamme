---
slug: "vite"
package: "@flamme-graphql/vite"
subpaths: "@flamme-graphql/vite/client"
exports: 18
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
  readonly capabilities?: RuntimeCapabilitiesOption;
  readonly plugins?: readonly FlammeVitePlugin[];
}
```

### `BuildRuntimeCapabilities`

`interface` · `src/capabilities.ts`

```ts
interface BuildRuntimeCapabilities extends ProjectRuntimeCapabilities {
  readonly snapshot: boolean;
  readonly windowRefetch: boolean;
  readonly apq: boolean;
}
```

### `RuntimeCapabilitiesOption`

`type` · `src/capabilities.ts`

```ts
type RuntimeCapabilitiesOption = false | Partial<BuildRuntimeCapabilities>;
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

## `@flamme-graphql/vite/client`

Ambient TypeScript module declarations for `virtual:flamme/runtime`, `virtual:flamme/routes`, and `virtual:flamme/manifest`.

### `virtual:flamme/runtime`

`module` · `client.d.ts`

```ts
declare module "virtual:flamme/runtime" {
  import type { RuntimeCapabilities, ScalarCodecs } from "@flamme-graphql/runtime";
  export * from "@flamme-graphql/runtime";
  export const COMPILER_VERSION: string;
  export const RUNTIME_VERSION: string;
  export const schemaHash: string;
  export const cacheKeys: Readonly<Record<string, readonly string[]>>;
  export const cacheMerge: readonly string[];
  export const defaultKeys: readonly string[];
  export const snapshotScope: string;
  export interface ProjectRuntimeCapabilities {
    readonly abstract: boolean;
    readonly defer: boolean;
    readonly directives: boolean;
    readonly embeddedMerge: boolean;
    readonly fragmentAliases: boolean;
    readonly lists: boolean;
    readonly loading: boolean;
    readonly optimistic: boolean;
    readonly paginate: boolean;
    readonly refetch: boolean;
    readonly required: boolean;
    readonly scalars: boolean;
    readonly subscriptions: boolean;
    readonly uploads: boolean;
  }
  export const runtimeCapabilities: ProjectRuntimeCapabilities;
  export const capabilities: RuntimeCapabilities;
  export const scalars: ScalarCodecs | undefined;
}
```

### `virtual:flamme/routes`

`module` · `client.d.ts`

```ts
declare module "virtual:flamme/routes" {
  export interface VirtualFlammeRouteRecord {
    readonly name: string;
    readonly path: string;
    readonly segment?: string | undefined;
    readonly parent?: string | undefined;
    readonly params?: readonly string[] | undefined;
    readonly meta: {
      readonly flamme: "page" | "layout";
    };
  }
  export interface VirtualFlammePageMeta {
    readonly file: string;
    readonly path: string;
    readonly params: readonly string[];
    readonly documents: readonly string[];
  }
  export const records: readonly VirtualFlammeRouteRecord[];
  export const pages: Readonly<Record<string, VirtualFlammePageMeta>>;
  export const pageQueries: Readonly<Record<string, unknown>>;
  export const routes: readonly Record<string, unknown>[];
  export default routes;
}
```

### `virtual:flamme/manifest`

`module` · `client.d.ts`

```ts
declare module "virtual:flamme/manifest" {
  export interface VirtualFlammeManifestDocument {
    readonly name: string;
    readonly kind: "query" | "mutation" | "subscription" | "fragment";
    readonly hash: string;
    readonly file: string;
    readonly sources: readonly string[];
    readonly client?: string;
  }
  export interface VirtualFlammeManifest {
    readonly version: number;
    readonly compiler: string;
    readonly runtime: string;
    readonly schemaHash: string;
    readonly documents: readonly VirtualFlammeManifestDocument[];
    readonly lists: Readonly<
      Record<string, { readonly type: string; readonly connection: boolean }>
    >;
    readonly fragments: Readonly<Record<string, string>>;
    readonly paginated: Readonly<Record<string, readonly string[]>>;
    readonly persisted?: boolean;
  }
  const manifest: VirtualFlammeManifest | null;
  export default manifest;
}
```

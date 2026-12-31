---
slug: "content-mapper"
package: "@flamme-graphql/content-mapper"
subpaths: "@flamme-graphql/content-mapper/node-loader, @flamme-graphql/content-mapper/register, @flamme-graphql/content-mapper/vue-plugin"
exports: 37
summary: "**Node only.** TypeScript 7.1 Content Mapper and Node ESM loader for `.gql` and `.graphql` documents and schemas."
---

## `@flamme-graphql/content-mapper`

**Node only.** TypeScript 7.1 Content Mapper and Node ESM loader for `.gql` and `.graphql` documents and schemas.

### `createContentMapper`

`function` · `src/mapper.ts`

```ts
function createContentMapper(deps?: ContentMapperDeps): ContentMapperServer;
```

### `ContentMapperDeps`

`interface` · `src/mapper.ts`

```ts
interface ContentMapperDeps {
  readonly loadNative?: () => NativeModule;
  readonly loadProjectConfig?: (input: ConfigWorkerInput) => Promise<ConfigWorkerOutput>;
}
```

### `ContentMapperServer`

`interface` · `src/mapper.ts`

```ts
interface ContentMapperServer {
  initialize(params: InitializeParams): InitializeResult;
  openProject(params: OpenProjectParams): Promise<OpenProjectResult>;
  transform(params: TransformParams): TransformResult;
  closeProject(params: CloseProjectParams): null;
  handleRequest(request: JsonRpcRequest): Promise<JsonRpcResponse | null>;
  dispose(): void;
}
```

### `FlammeContentMapperOptions`

`interface` · `src/mapper.ts`

```ts
interface FlammeContentMapperOptions {
  readonly config?: string;
  readonly schema?: string;
  readonly include?: readonly string[];
}
```

### `FrameDecoder`

`class` · `src/protocol.ts`

```ts
class FrameDecoder {
  push(chunk: Buffer): string[];
}
```

### `encodeFrame`

`function` · `src/protocol.ts`

```ts
function encodeFrame(response: JsonRpcResponse): Buffer;
```

### `CloseProjectParams`

`interface` · `src/protocol.ts`

```ts
interface CloseProjectParams {
  readonly projectHandle: string;
}
```

### `InitializeParams`

`interface` · `src/protocol.ts`

```ts
interface InitializeParams {
  readonly locale?: string;
  readonly positionEncodings: readonly PositionEncoding[];
}
```

### `InitializeResult`

`interface` · `src/protocol.ts`

```ts
interface InitializeResult {
  readonly positionEncoding: PositionEncoding;
  readonly diagnosticSource: string;
}
```

### `JsonRpcRequest`

`interface` · `src/protocol.ts`

```ts
interface JsonRpcRequest {
  readonly jsonrpc?: string;
  readonly id?: string | number | null;
  readonly method?: string;
  readonly params?: unknown;
}
```

### `JsonRpcResponse`

`interface` · `src/protocol.ts`

```ts
interface JsonRpcResponse {
  readonly jsonrpc: "2.0";
  readonly id: string | number | null;
  readonly result?: unknown;
  readonly error?: {
    readonly code: number;
    readonly message: string;
  };
}
```

### `MapperDiagnostic`

`interface` · `src/protocol.ts`

```ts
interface MapperDiagnostic {
  readonly messageText: string;
  readonly start: number;
  readonly length: number;
  readonly code: number;
}
```

### `OpenProjectParams`

`interface` · `src/protocol.ts`

```ts
interface OpenProjectParams {
  readonly configFileName: string;
  readonly projectHandle: string;
  readonly options?: unknown;
  readonly compilerOptions: Readonly<Record<string, unknown>>;
}
```

### `OpenProjectResult`

`interface` · `src/protocol.ts`

```ts
interface OpenProjectResult {
  readonly configIdentity?: string;
  readonly watchedFiles?: readonly string[];
  readonly optionDiagnostics?: readonly OptionDiagnosticResult[];
}
```

### `OptionDiagnosticResult`

`interface` · `src/protocol.ts`

```ts
interface OptionDiagnosticResult {
  readonly path: readonly (string | number)[];
  readonly messageText: string;
  readonly code: number;
}
```

### `PositionEncoding`

`type` · `src/protocol.ts`

```ts
type PositionEncoding = "utf-8" | "utf-16";
```

### `SpanMapSegment`

`type` · `src/protocol.ts`

```ts
type SpanMapSegment = readonly [number, number, number, number, number, number?];
```

### `TransformParams`

`interface` · `src/protocol.ts`

```ts
interface TransformParams {
  readonly fileName: string;
  readonly content: string;
  readonly projectHandle: string;
}
```

### `TransformResult`

`interface` · `src/protocol.ts`

```ts
interface TransformResult {
  readonly text: string;
  readonly extension: ".ts" | ".tsx" | ".js" | ".jsx" | ".mts" | ".cts" | ".mjs" | ".cjs" | ".json";
  readonly mappings?: readonly SpanMapSegment[] | null;
  readonly diagnostics?: readonly MapperDiagnostic[];
}
```

### `ConfigWorkerInput`

`interface` · `src/config-worker.ts`

```ts
interface ConfigWorkerInput {
  readonly projectDir: string;
  readonly configPath?: string;
  readonly schemaPath?: string;
  readonly include?: readonly string[];
}
```

### `ConfigWorkerOutput`

`interface` · `src/config-worker.ts`

```ts
interface ConfigWorkerOutput {
  readonly projectDir: string;
  readonly clients: readonly ResolvedMapperClient[];
  readonly watchedFiles: readonly string[];
  readonly optionDiagnostics: readonly OptionDiagnosticResult[];
}
```

### `ResolvedMapperClient`

`interface` · `src/config-worker.ts`

```ts
interface ResolvedMapperClient {
  readonly name: string;
  readonly schemaSdl: string;
  readonly schemaPath: string | null;
  readonly config: Record<string, unknown>;
}
```

Also exported from `@flamme-graphql/content-mapper/node-loader`: [`registerFlammeNodeLoader`](/api-reference/content-mapper#registerflammenodeloader), [`FlammeNodeLoader`](/api-reference/content-mapper#flammenodeloader), [`NodeLoaderOptions`](/api-reference/content-mapper#nodeloaderoptions).

## `@flamme-graphql/content-mapper/node-loader`

**Node only.** Synchronous `module.registerHooks` loader for importing `.gql` and `.graphql` files directly in Node without writing `.flamme/` to disk.

### `NodeLoaderOptions`

`interface` · `src/node-loader.ts`

```ts
interface NodeLoaderOptions {
  readonly projectDir?: string;
  readonly configFile?: string;
  readonly config?: ResolvedConfig;
}
```

### `FlammeNodeLoader`

`interface` · `src/node-loader.ts`

```ts
interface FlammeNodeLoader {
  deregister(): void;
  readonly artifacts: readonly CompiledArtifact[];
  readonly files: ReadonlyMap<string, string>;
}
```

### `FlammeNodeLoaderHooks`

`interface` · `src/node-loader.ts`

```ts
interface FlammeNodeLoaderHooks {
  resolve<
    C extends {
      readonly parentURL?: string | undefined;
    },
  >(
    specifier: string,
    context: C,
    nextResolve: (specifier: string, context: C) => unknown,
  ): unknown;
  load<C extends object>(
    url: string,
    context: C,
    nextLoad: (url: string, context: C) => unknown,
  ): unknown;
}
```

### `createNodeLoaderHooks`

`function` · `src/node-loader.ts`

```ts
function createNodeLoaderHooks(
  config: ResolvedConfig,
  artifacts: readonly CompiledArtifact[],
  files: ReadonlyMap<string, string>,
): FlammeNodeLoaderHooks;
```

### `registerFlammeNodeLoader`

`function` · `src/node-loader.ts`

```ts
async function registerFlammeNodeLoader(options?: NodeLoaderOptions): Promise<FlammeNodeLoader>;
```

## `@flamme-graphql/content-mapper/register`

**Node only.** CLI preload entry point (`node --import @flamme-graphql/content-mapper/register`) that compiles the project in memory and installs the `.gql`/`.graphql` ESM hooks.

### `flammeNodeLoader`

`const` · `register.d.ts`

```ts
const flammeNodeLoader: FlammeNodeLoader;
```

## `@flamme-graphql/content-mapper/vue-plugin`

**Node only.** `@vue/content-mapper` codegen plugin that resolves `flamme.config.ts` and types `<fragment lang="graphql">` and `<fragment lang="gql">` Vue SFC blocks against the project schema.

### `VueCustomBlockLike`

`interface` · `src/vue-plugin.ts`

```ts
interface VueCustomBlockLike {
  readonly type: string;
  readonly lang: string;
  readonly content: string;
  readonly offset: number;
}
```

### `VueCodegenFileLike`

`interface` · `src/vue-plugin.ts`

```ts
interface VueCodegenFileLike {
  readonly fileName: string;
  readonly ir: {
    readonly customBlocks: readonly VueCustomBlockLike[];
  };
}
```

### `VueCodegenContextLike`

`interface` · `src/vue-plugin.ts`

```ts
interface VueCodegenContextLike {
  readonly projectDirectory: string;
  readonly config: Readonly<Record<string, unknown>>;
}
```

### `VueDeclarationPiece`

`type` · `src/vue-plugin.ts`

```ts
type VueDeclarationPiece =
  | string
  | {
      readonly source: VueCustomBlockLike;
      readonly start: number;
      readonly end: number;
      readonly data: {
        readonly features: number;
      };
      readonly text?: string;
    };
```

### `VueCodegenResultLike`

`interface` · `src/vue-plugin.ts`

```ts
interface VueCodegenResultLike {
  readonly declarations?: () => readonly (readonly VueDeclarationPiece[])[];
}
```

### `codegen`

`function` · `src/vue-plugin.ts`

```ts
function codegen(file: VueCodegenFileLike, ctx: VueCodegenContextLike): VueCodegenResultLike;
```

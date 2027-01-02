---
slug: "pothos"
package: "@flamme-graphql/pothos"
subpaths: "@flamme-graphql/pothos/vite"
exports: 19
summary: "Pothos GraphQL plugin (`FlammePlugin`) for declaring cache keys, embedded `merge`, `resolveQuery`, and scalar TS types alongside schema builders, plus deterministic `@key`-preserving SDL printing and hash-gated writes."
---

## `@flamme-graphql/pothos`

Pothos GraphQL plugin (`FlammePlugin`) for declaring cache keys, embedded `merge`, `resolveQuery`, and scalar TS types alongside schema builders, plus deterministic `@key`-preserving SDL printing and hash-gated writes.

### `default (@flamme-graphql/pothos)`

`const` · `src/plugin.ts`

```ts
const default: "flamme";
```

### `FlammePlugin (@flamme-graphql/pothos)`

`const` · `src/plugin.ts`

```ts
const FlammePlugin: "flamme";
```

### `PothosFlammePlugin`

`class` · `src/plugin.ts`

```ts
class PothosFlammePlugin<Types extends SchemaTypes> extends BasePlugin<Types> {
  onTypeConfig(typeConfig: PothosTypeConfig): PothosTypeConfig;
  afterBuild(schema: GraphQLSchema): GraphQLSchema;
}
```

### `extractFlammeConfig`

`function` · `src/schema.ts`

```ts
function extractFlammeConfig(schema: GraphQLSchema): ExtractedFlammeConfig;
```

### `printFlammeSchema`

`function` · `src/schema.ts`

```ts
function printFlammeSchema(schema: GraphQLSchema, options?: PrintFlammeSchemaOptions): string;
```

### `writeFlammeSchema`

`function` · `src/schema.ts`

```ts
async function writeFlammeSchema(
  schema: GraphQLSchema,
  filePath: string,
  options?: WriteFlammeSchemaOptions,
): Promise<WriteFlammeSchemaResult>;
```

### `writeFlammeSchemaSync`

`function` · `src/schema.ts`

```ts
function writeFlammeSchemaSync(
  schema: GraphQLSchema,
  filePath: string,
  options?: WriteFlammeSchemaOptions,
): WriteFlammeSchemaResult;
```

### `ExtractedFlammeConfig`

`interface` · `src/types.ts`

```ts
interface ExtractedFlammeConfig {
  readonly types: Readonly<Record<string, FlammeTypeOptions>>;
  readonly scalars: Readonly<Record<string, FlammeScalarOptions>>;
}
```

### `FlammePluginOptions (@flamme-graphql/pothos)`

`interface` · `src/types.ts`

```ts
interface FlammePluginOptions {
  readonly defaultKeys?: readonly string[];
}
```

### `FlammeResolveQueryConfig`

`interface` · `src/types.ts`

```ts
interface FlammeResolveQueryConfig {
  readonly field: string;
  readonly arg?: string;
  readonly key?: string;
  readonly batchField?: string;
  readonly batchArg?: string;
}
```

### `FlammeScalarOptions`

`interface` · `src/types.ts`

```ts
interface FlammeScalarOptions {
  readonly type: string;
  readonly module?: string;
  readonly default?: boolean;
}
```

### `FlammeSchemaMetadata`

`interface` · `src/types.ts`

```ts
interface FlammeSchemaMetadata {
  readonly types: Readonly<Record<string, FlammeTypeOptions>>;
  readonly scalars: Readonly<Record<string, FlammeScalarOptions>>;
}
```

### `FlammeTypeOptions`

`interface` · `src/types.ts`

```ts
interface FlammeTypeOptions {
  readonly keys?: readonly string[];
  readonly merge?: boolean;
  readonly resolveQuery?: string | FlammeResolveQueryConfig;
}
```

### `PrintFlammeSchemaOptions`

`interface` · `src/types.ts`

```ts
interface PrintFlammeSchemaOptions {
  readonly sort?: boolean;
  readonly includeKeyDirective?: boolean;
}
```

### `WriteFlammeSchemaOptions`

`interface` · `src/types.ts`

```ts
interface WriteFlammeSchemaOptions extends PrintFlammeSchemaOptions {
  readonly check?: boolean;
}
```

### `WriteFlammeSchemaResult`

`interface` · `src/types.ts`

```ts
interface WriteFlammeSchemaResult {
  readonly path: string;
  readonly written: boolean;
  readonly changed: boolean;
  readonly hash: string;
  readonly sdl: string;
}
```

## `@flamme-graphql/pothos/vite`

**Node only.** Vite dev/build plugin (`flammePothosSchema`) that syncs a Pothos schema to `schema.graphql` atomically only when the SDL changes.

### `PothosSchemaLoader`

`type` · `src/vite.ts`

```ts
type PothosSchemaLoader =
  | GraphQLSchema
  | ((context: {
      readonly server: ViteDevServer | null;
    }) => GraphQLSchema | Promise<GraphQLSchema>);
```

### `FlammePothosViteOptions`

`interface` · `src/vite.ts`

```ts
interface FlammePothosViteOptions extends PrintFlammeSchemaOptions {
  readonly schema: PothosSchemaLoader;
  readonly output?: string;
  readonly watch?: string | readonly string[] | ((file: string) => boolean);
  readonly onSync?: (result: WriteFlammeSchemaResult) => void;
}
```

### `flammePothosSchema`

`function` · `src/vite.ts`

```ts
function flammePothosSchema(options: FlammePothosViteOptions): Plugin;
```

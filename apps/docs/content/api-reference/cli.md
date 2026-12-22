---
slug: "cli"
package: "@flamme-graphql/cli"
subpaths: ""
exports: 6
summary: "The AcidCat-powered `flamme` CLI and MCP stdio server: generate, check, explain, refs, init, lsp, and mcp."
---

## `@flamme-graphql/cli`

The AcidCat-powered `flamme` CLI and MCP stdio server: generate, check, explain, refs, init, lsp, and mcp.

### `flamme (@flamme-graphql/cli)`

`const` · `src/app.ts`

```ts
const flamme: App<FlammeCliContext>;
```

### `FlammeCliContext`

`interface` · `src/app.ts`

```ts
interface FlammeCliContext {
  readonly cwd: string;
  readonly serverSignal?: AbortSignal | undefined;
  readonly input?: Readable | undefined;
  readonly output?: Writable | undefined;
}
```

### `run`

`function` · `src/main.ts`

```ts
async function run(argv: readonly string[], io?: CliIo, options?: RunOptions): Promise<number>;
```

### `RunOptions`

`interface` · `src/main.ts`

```ts
interface RunOptions {
  readonly signal?: AbortSignal | undefined;
  readonly input?: Readable | undefined;
  readonly output?: Writable | undefined;
}
```

### `CliIo`

`interface` · `src/io.ts`

```ts
interface CliIo {
  readonly cwd?: string;
  readonly stdout?: (line: string) => void;
  readonly stderr?: (line: string) => void;
}
```

### `cliVersion`

`function` · `src/version.ts`

```ts
function cliVersion(): string;
```

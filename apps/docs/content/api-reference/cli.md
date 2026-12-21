---
slug: "cli"
package: "@flamme-graphql/cli"
subpaths: ""
exports: 21
summary: "The `flamme` executable and its programmatic surface: generate, check, explain, refs, init, and lsp."
---

## `@flamme-graphql/cli`

The `flamme` executable and its programmatic surface: generate, check, explain, refs, init, and lsp.

### `EXIT_CODES`

`const` · `src/exit-codes.ts`

```ts
const EXIT_CODES = {
  success: 0,
  compileError: 1,
  configError: 2,
  schemaError: 3,
  internalError: 4,
} as const;
```

### `exitMessage`

`function` · `src/exit-codes.ts`

```ts
function exitMessage(code: ExitCode): string;
```

### `ExitCode`

`type` · `src/exit-codes.ts`

```ts
type ExitCode = (typeof EXIT_CODES)[keyof typeof EXIT_CODES];
```

### `parseArgs`

`function` · `src/args.ts`

```ts
function parseArgs(argv: readonly string[]): ParseResult;
```

### `usageLines`

`function` · `src/args.ts`

```ts
function usageLines(command?: CommandName): readonly string[];
```

### `CheckArgs`

`interface` · `src/args.ts`

```ts
interface CheckArgs {
  readonly command: "check";
  readonly configFile: string | undefined;
  readonly json: boolean;
  readonly persisted: boolean;
  readonly client: string | undefined;
}
```

### `CommandName`

`type` · `src/args.ts`

```ts
type CommandName = "generate" | "check" | "explain" | "refs" | "init" | "lsp";
```

### `ExplainArgs`

`interface` · `src/args.ts`

```ts
interface ExplainArgs {
  readonly command: "explain";
  readonly configFile: string | undefined;
  readonly document: string | undefined;
  readonly fragment: string | undefined;
  readonly json: boolean;
  readonly client: string | undefined;
}
```

### `GenerateArgs`

`interface` · `src/args.ts`

```ts
interface GenerateArgs {
  readonly command: "generate";
  readonly configFile: string | undefined;
  readonly watch: boolean;
  readonly force: boolean;
  readonly silent: boolean;
  readonly persisted: boolean;
  readonly declarations: boolean;
  readonly client: string | undefined;
}
```

### `InitArgs`

`interface` · `src/args.ts`

```ts
interface InitArgs {
  readonly command: "init";
  readonly dryRun: boolean;
}
```

### `LspArgs`

`interface` · `src/args.ts`

```ts
interface LspArgs {
  readonly command: "lsp";
  readonly configFile: string | undefined;
  readonly client: string | undefined;
  readonly stdio: boolean;
}
```

### `ParseResult`

`type` · `src/args.ts`

```ts
type ParseResult =
  | {
      readonly kind: "command";
      readonly args: ParsedArgs;
    }
  | {
      readonly kind: "help";
      readonly command: CommandName | undefined;
    }
  | {
      readonly kind: "version";
    }
  | {
      readonly kind: "usage-error";
      readonly command: CommandName | undefined;
      readonly message: string;
      readonly json: boolean;
    };
```

### `ParsedArgs`

`type` · `src/args.ts`

```ts
type ParsedArgs = GenerateArgs | CheckArgs | ExplainArgs | RefsArgs | InitArgs | LspArgs;
```

### `RefsArgs`

`interface` · `src/args.ts`

```ts
interface RefsArgs {
  readonly command: "refs";
  readonly configFile: string | undefined;
  readonly fragment: string;
  readonly json: boolean;
  readonly client: string | undefined;
}
```

### `main`

`function` · `src/main.ts`

```ts
async function main(argv: readonly string[], io?: CliIo, options?: RunOptions): Promise<ExitCode>;
```

### `run`

`const` · `src/main.ts`

```ts
const run = main;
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

### `jsonDiagnostics`

`function` · `src/commands/report.ts`

```ts
function jsonDiagnostics(
  diagnostics: readonly Diagnostic[],
  rows?: readonly ClientDiagnostic[],
): readonly JsonDiagnostic[];
```

### `JsonDiagnostic`

`interface` · `src/commands/report.ts`

```ts
interface JsonDiagnostic {
  readonly code: string;
  readonly severity: "error" | "warning" | "info";
  readonly message: string;
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly hint: string | null;
  readonly client?: string | null;
}
```

### `cliVersion`

`function` · `src/version.ts`

```ts
function cliVersion(): string;
```

---
title: "Editor setup and LSP"
group: "Operating"
order: 7
slug: "editor-setup"
---

# Editor setup and LSP

Flamme ships two editor layers backed by the same Rust compiler:

| Layer                              | Package                                                  | What it gives you                                                                                                                                                        |
| ---------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **TypeScript 7.1 content mappers** | `@flamme-graphql/content-mapper` + `@vue/content-mapper` | Native types for `.gql`/`.graphql` imports and `<fragment lang="graphql">` Vue SFC blocks with zero generated files or watchers.                                         |
| **GraphQL Language Server**        | `@flamme-graphql/cli` (`flamme lsp --stdio`)             | Schema-aware field & directive completion, hover docs, fragment go-to-definition, and live `FLM1xxx`/`FLM2xxx` diagnostics inside `.gql` and `.vue` `<fragment>` blocks. |

## 1. TypeScript 7.1 content mappers

Install the published mapper packages:

```bash
pnpm add -D typescript@7.1.2 @vue/content-mapper @flamme-graphql/content-mapper @flamme-graphql/cli
```

Register both mappers in `tsconfig.json`:

```json:tsconfig.json
{
  "contentMappers": [
    {
      "package": "@vue/content-mapper",
      "extensions": [".vue"]
    },
    {
      "package": "@flamme-graphql/content-mapper",
      "extensions": [".gql", ".graphql"]
    }
  ]
}
```

In VS Code or Cursor, install **TypeScript Native Preview** (`TypeScriptTeam.native-preview`). In CI, run `pnpm exec tsc --runExternalCode --noEmit`.

## 2. GraphQL Language Server (`flamme lsp`)

`flamme lsp --stdio` loads your `flamme.config.ts` (including introspection JSON or HTTP schema endpoints) and bridges directly to the native Rust engine:

```bash
pnpm exec flamme lsp --stdio
```

Scope a multi-client workspace with `--config <path>` and `--client <name>`.

### Neovim (0.11+)

```lua:init.lua
vim.lsp.config('flamme', {
  cmd = { 'pnpm', 'exec', 'flamme', 'lsp', '--stdio' },
  filetypes = { 'graphql', 'vue', 'typescript', 'typescriptreact' },
  root_markers = { 'flamme.config.ts', 'flamme.config.json', 'schema.graphql' },
})
vim.lsp.enable('flamme')
```

### Helix

Add the server to `~/.config/helix/languages.toml`:

```toml:languages.toml
[language-server.flamme-lsp]
command = "pnpm"
args = ["exec", "flamme", "lsp", "--stdio"]

[[language]]
name = "graphql"
language-servers = ["flamme-lsp"]

[[language]]
name = "vue"
language-servers = ["vuels", "flamme-lsp"]

[[language]]
name = "typescript"
language-servers = ["typescript-language-server", "flamme-lsp"]
```

### Zed

```json:settings.json
{
  "lsp": {
    "flamme-lsp": {
      "binary": {
        "path": "pnpm",
        "arguments": ["exec", "flamme", "lsp", "--stdio"]
      }
    }
  }
}
```

### VS Code and Cursor

For GraphQL hover/completion/diagnostics alongside TypeScript Native Preview, point a workspace extension at `flamme lsp --stdio` via `vscode-languageclient` (a dedicated Marketplace extension package is tracked separately):

```ts:extension.ts
import { LanguageClient, TransportKind } from 'vscode-languageclient/node';

let client: LanguageClient | undefined;

export function activate(): void {
  client = new LanguageClient(
    'flamme',
    'Flamme GraphQL Language Server',
    {
      command: 'pnpm',
      args: ['exec', 'flamme', 'lsp', '--stdio'],
      transport: TransportKind.stdio,
    },
    {
      documentSelector: [
        { scheme: 'file', language: 'graphql' },
        { scheme: 'file', language: 'vue' },
        { scheme: 'file', language: 'typescript' },
        { scheme: 'file', language: 'typescriptreact' },
      ],
    },
  );
  void client.start();
}

export function deactivate(): Thenable<void> | undefined {
  return client?.stop();
}
```

## Related pages

- [For agents and CI](/agents-and-ci) for `flamme check --json`, `flamme explain`, and `flamme refs`.
- [Directives](/directives) for every directive completed by `flamme lsp`.
- [Comparison with other clients](/parity) for how Flamme's editor stack compares with Relay, Houdini, urql, and gql.tada.

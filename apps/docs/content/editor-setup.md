---
title: "Editor setup and LSP"
description: "Configure TypeScript 7.1 content mappers and the Rust-backed flamme lsp GraphQL language server in VS Code, Neovim, and other editors."
group: "Operating"
order: 7
slug: "editor-setup"
---

# Editor setup and LSP

Flamme provides two editor layers backed by the same native Rust compiler:

| Layer                  | Package                                                  | Capabilities                                                                                                               |
| ---------------------- | -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| **TypeScript mappers** | `@flamme-graphql/content-mapper` + `@vue/content-mapper` | In-memory types for `.gql` imports and Vue `<fragment lang="graphql">` blocks                                              |
| **GraphQL LSP**        | `@flamme-graphql/cli` (`flamme lsp --stdio`)             | Schema-aware completion, hover docs, go-to-definition, find references, quick-fix code actions, and live `FLM` diagnostics |

## 1. TypeScript content mappers

Install TypeScript 7.1 alongside the mapper packages:

```bash
pnpm add -D typescript@7.1.2 @vue/content-mapper @flamme-graphql/content-mapper @flamme-graphql/cli
```

Register both mappers and Flamme's Vue `<fragment>` plugin in `tsconfig.json`:

```json:tsconfig.json
{
  "contentMappers": [
    {
      "package": "@vue/content-mapper",
      "extensions": [".vue"],
      "options": {
        "plugins": [
          {
            "name": "@flamme-graphql/content-mapper/vue-plugin",
            "schema": "./schema.graphql"
          }
        ]
      }
    },
    {
      "package": "@flamme-graphql/content-mapper",
      "extensions": [".gql", ".graphql"]
    }
  ]
}
```

In VS Code or Cursor, install **TypeScript Native Preview** (`TypeScriptTeam.native-preview`). In CI, check types and unread fragment fields in one pass with `flamme typecheck` (keep native `tsc --runExternalCode --noEmit` for `--watch` and composite `tsc -b` builds):

```bash
pnpm exec flamme typecheck
```

## 2. GraphQL Language Server (`flamme lsp`)

`flamme lsp --stdio` reads `flamme.config.ts` (including introspection JSON or HTTP endpoints) and provides completions, hover docs, go-to-definition, find-all-references (`textDocument/references` for fragments, schema fields, and schema types across `.gql`, `.vue` `<fragment>` blocks, `.ts`, and `schema.graphql`), quick-fix code actions (`textDocument/codeAction` returning versioned workspace edits), and live `FLM` diagnostics:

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

Until the standalone Marketplace extension ships, wire `flamme lsp --stdio` through `vscode-languageclient` in a workspace extension:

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

- [For agents and CI](/agents-and-ci) for `flamme check`, `flamme explain`, `flamme refs`, `flamme usage`, `flamme impact`, and `flamme diff`.
- [Directives](/directives) for every directive completed by `flamme lsp`.
- [Comparison with other clients](/parity) for how Flamme's editor stack compares with Relay, Houdini, urql, and gql.tada.

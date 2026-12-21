---
title: "Editor setup and LSP"
group: "Operating"
order: 7
slug: "editor-setup"
---

# Editor setup and LSP

Flamme pairs two complementary editor integrations backed by the same native Rust compiler:

1. **`@flamme-graphql/content-mapper` (TypeScript 7.1):** maps `.gql` and `.graphql` files directly inside TypeScript 7.1 (`tsc --runExternalCode` and VS Code's `TypeScriptTeam.native-preview`) and pairs with `@flamme-graphql/content-mapper/vue-plugin` under `@vue/content-mapper` to type `<fragment lang="graphql">` / `<fragment lang="gql">` SFC blocks with zero manual codegen. Syntax errors (`FLM1011`) surface immediately as mapper diagnostics.
2. **`flamme-lsp` (GraphQL Language Server):** provides schema-aware completions, directive snippets, hover docs, and live cross-file `FLM1xxx`/`FLM2xxx` validation across `.gql`/`.graphql` files and `<fragment>` blocks in `.vue` files, matching `flamme check` without drift.

## What the language server provides

- **Schema-aware completion:** Schema fields, nested object/interface fields, and compatible workspace fragment spreads inside `.gql`, `.graphql`, and `.vue` `<fragment>` blocks.
- **Flamme directive completion:** Location-aware completions with enum value suggestions and argument snippets (when the client advertises snippet support) for `@list`, `@paginate`, `@as`, `@required`, `@loading`, `@defer`, `@stream`, `@cache`, `@dedupe`, `@mask_enable`, `@mask_disable`, `@prepend`, `@append`, `@listTarget`, `@allLists`, `@when`, `@when_not`, `@listID`, `@includeListID`, `@optimisticKey`, `@include`, and `@skip`.
- **Hover documentation:** Field signatures, SDL descriptions, deprecation reasons, cache key badges, directive signatures, and fragment definition previews.
- **Go-to-definition:** Jump from a fragment spread (`...SpriteInfo`) to its `.gql` file, or from a fragment type condition (`on Species`) to its declaration in `schema.graphql`.
- **Real-time `FLM` diagnostics:** Live squiggles with diagnostic codes (`FLM1xxx` / `FLM2xxx`), links to `/errors/<CODE>`, and related locations as you type.

## Running the language server

Most projects run the server through `@flamme-graphql/cli`, which loads `flamme.config.ts` (including TypeScript configs, introspection JSON files, and HTTP schema endpoints) and bridges stdio directly to the native Rust engine:

```bash
pnpm exec flamme lsp --stdio
```

Pass `--config <path>` to target a non-default config file, or `--client <name>` to scope the language server to one client in a [multi-client project](/clients):

```bash
pnpm exec flamme lsp --stdio --config ./apps/web/flamme.config.ts --client shop
```

If you prefer a standalone native binary with no Node wrapper, install or build the `flamme-lsp` binary and run `flamme-lsp --stdio`. Standalone mode discovers `flamme.config.json`, `schemaPath` in `flamme.config.ts`, or a root `schema.graphql` file automatically.

## Editor configurations

### VS Code and Cursor

Wire `flamme lsp --stdio` through `vscode-languageclient` in a VS Code extension targeting GraphQL, Vue, and TypeScript documents:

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

Pair this with VS Code's **TypeScript Native Preview** (`TypeScriptTeam.native-preview`) so TypeScript 7.1 runs `@vue/content-mapper` and `@flamme-graphql/content-mapper` live against your `.vue` and `.gql` files with zero manual codegen.

### Neovim

Register `flamme-lsp` with Neovim's built-in LSP configuration (`vim.lsp.config` in Neovim 0.11+):

```text:init.lua
vim.lsp.config('flamme', {
  cmd = { 'pnpm', 'exec', 'flamme', 'lsp', '--stdio' },
  filetypes = { 'graphql', 'vue', 'typescript', 'typescriptreact' },
  root_markers = { 'flamme.config.ts', 'flamme.config.json', 'schema.graphql' },
})
vim.lsp.enable('flamme')
```

### Helix

Add the language server in `~/.config/helix/languages.toml` and attach it to `graphql`, `vue`, and `typescript`:

```text:languages.toml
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

Configure a custom language server command in Zed's settings:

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

## Related pages

- [For agents and CI](/agents-and-ci) for non-interactive `flamme check`, `flamme explain`, and `flamme refs`.
- [Directives](/directives) for the full reference of directives completed by the language server.
- [Comparison with other clients](/parity) for how Flamme's editor tooling compares with Relay, Houdini, urql, and gql.tada.

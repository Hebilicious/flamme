/**
 * `@flamme-graphql/cli` — AcidCat-powered CLI and MCP stdio server for Flamme
 * (`generate`, `check`, `explain`, `refs`, `init`, `lsp`, `mcp`).
 */

export { flamme, type FlammeCliContext } from './app.js';
export { main, run, type RunOptions } from './main.js';
export type { CliIo } from './io.js';
export { cliVersion } from './version.js';

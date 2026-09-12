/**
 * `@houdini-vue/cli` — codegen CLI.
 *
 * Scaffolding placeholder: argument parsing and codegen orchestration land here.
 */
import { createArtifact, version } from '@houdini-vue/core';

/** Options accepted by {@link run}. */
export interface RunOptions {
  /** Directory the CLI operates in. */
  readonly cwd: string;
}

/** Runs the CLI for `options` and returns the status line to print. */
export function run(options: RunOptions): string {
  const artifact = createArtifact('cli/noop.json', options.cwd);

  return `houdini-vue ${version}: nothing to generate in ${artifact.code}`;
}

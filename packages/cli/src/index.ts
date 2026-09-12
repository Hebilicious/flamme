/**
 * `@houdini-vue/cli` — codegen CLI.
 *
 * Scaffolding placeholder: argument parsing, `generate`/`check` and the exit
 * codes land with the CLI slice. This module deliberately imports no workspace
 * package, so it never has to wait for the compiler to build.
 */

/** Options accepted by {@link run}. */
export interface RunOptions {
  /** Directory the CLI operates in. */
  readonly cwd: string;
}

/**
 * Runs the CLI for `options` and returns the status line to print.
 *
 * Scaffolding placeholder replaced by the CLI slice: there is no compiler to
 * drive yet, so it always reports that nothing was generated.
 */
export function run(options: RunOptions): string {
  return `houdini-vue: nothing to generate in ${options.cwd}`;
}

/**
 * Error formatting shared by the commands. `@flamme-graphql/core` keeps its
 * `errorMessage` internal, so the CLI carries its own copy rather than widening
 * core's public surface for one line of text.
 */

/** The message of a thrown value, without claiming it is an `Error`. */
export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The one JSON value a `--json` run prints when it stops before it can report: the command line was
 * unusable, or the config or schema could not be loaded. It is deliberately not a diagnostic record:
 * a usage error has no file or position, and inventing one would break the location contract.
 */
export interface JsonFailure {
  readonly error: {
    readonly code: string;
    readonly message: string;
  };
}

/** One JSON payload carrying {@link JsonFailure}, ready for stdout. */
export function jsonFailure(code: string, message: string): string {
  const failure: JsonFailure = { error: { code, message } };
  return JSON.stringify(failure, null, 2);
}

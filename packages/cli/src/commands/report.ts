/**
 * Turning a codegen result into output and an exit code. `generate` logs to
 * stderr because it fails builds; `check` reports to stdout because it is a
 * read-only report.
 */

import { join } from 'node:path';
import {
  clientsOf,
  isMultiClient,
  runtimeDirRelative,
  sortDiagnostics,
  toPosix,
  type CodegenResult,
  type Diagnostic,
  type DocumentExplanation,
  type ExplainResult,
  type FragmentDefinitionSite,
  type FragmentSpreadSite,
  type ReferencesResult,
  type ResolvedConfig,
} from '@flamme/core';

import { attributeClient, type ClientDiagnostic } from '../client-scope.js';
import { formatCliDiagnostic } from '../diagnostics-output.js';
import { EXIT_CODES, type ExitCode } from '../exit-codes.js';
import type { ResolvedIo } from '../io.js';

/** Which command is reporting; it decides the destination of the diagnostics. */
export type ReportMode = 'generate' | 'check';

/**
 * True when a diagnostic reports a failure to write the generated tree
 * (`FLM2003`). Such a run can leave a half-updated tree behind, so the summary
 * must not promise that nothing was written (A2).
 */
function isWriteFailure(diagnostic: Diagnostic): boolean {
  return diagnostic.code === 'FLM2003';
}

/**
 * One diagnostic in the `--json` shape; `hint` is always present, `null` when absent.
 *
 * `client` is present only for a project that declares `clients` (`spec/spec.md` §4.10): a
 * single-schema run must stay byte-identical, and its records have never carried the key. Within a
 * multi-client run the key is always there, `null` when the diagnostic is project-level (a schema
 * failure, an ownership error) and a name when one client owns the file it points at.
 */
export interface JsonDiagnostic {
  readonly code: string;
  readonly severity: 'error' | 'warning' | 'info';
  readonly message: string;
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly hint: string | null;
  readonly client?: string | null;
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

/** One line of JSON carrying {@link JsonFailure}, ready for stdout. */
export function jsonFailure(code: string, message: string): string {
  const failure: JsonFailure = { error: { code, message } };
  return JSON.stringify(failure, null, 2);
}

/**
 * True when the diagnostics carry the schema load failure `FLM2002`, which is exit code `3`
 * whichever command reported it.
 */
export function hasSchemaFailure(diagnostics: readonly Diagnostic[]): boolean {
  return diagnostics.some((diagnostic) => diagnostic.code === 'FLM2002');
}

/** The one stderr line every human path prints for a schema failure, then returns `3`. */
export function reportSchemaFailure(io: ResolvedIo): ExitCode {
  io.stderr('flamme: the GraphQL schema could not be loaded (FLM2002).');
  return EXIT_CODES.schemaError;
}

/**
 * A run's diagnostics, and the client each one was reported for.
 *
 * A single-schema project carries `undefined` and behaves exactly as it always has. A multi-client
 * project carries one row per diagnostic; a row's `client` is absent when no single client owns the
 * file the diagnostic points at, and the reporting surfaces leave the marker off those.
 */
export interface RunDiagnostics {
  readonly diagnostics: readonly Diagnostic[];
  readonly rows: readonly ClientDiagnostic[] | undefined;
}

/** The run's diagnostics, tagged per client when the project declares clients. */
export function runDiagnosticsOf(
  result: CodegenResult,
  config: ResolvedConfig,
): RunDiagnostics {
  return {
    diagnostics: result.diagnostics,
    rows: isMultiClient(config) ? attributeClient(config, result.diagnostics) : undefined,
  };
}

/**
 * The sort key of one diagnostic: zero-padded `line`/`column`, so one string comparison orders the
 * rows numerically without a callback that rebuilds the key on every comparison. Codes are distinct
 * at one position, so exact ties do not occur.
 */
function orderKeyOf(diagnostic: Diagnostic): string {
  const { file, line, column } = diagnostic.location;
  return `${file}\u0000${String(line).padStart(9, '0')}\u0000${String(column).padStart(9, '0')}\u0000${diagnostic.code}`;
}

/**
 * The rows in the order the CLI prints them: sorted by `(file, line, column, code)` like every other
 * diagnostic list, so a multi-client run stays diffable.
 */
function sortedRows(run: RunDiagnostics): readonly ClientDiagnostic[] {
  const rows =
    run.rows ?? run.diagnostics.map((diagnostic): ClientDiagnostic => ({ diagnostic }));
  return [...rows].toSorted((a, b) =>
    orderKeyOf(a.diagnostic) < orderKeyOf(b.diagnostic) ? -1 : 1,
  );
}

/** Writes every diagnostic to `sink`, naming the client when the project has several. */
export function writeDiagnostics(run: RunDiagnostics, sink: (line: string) => void): void {
  for (const row of sortedRows(run)) {
    sink(
      row.client === undefined
        ? formatCliDiagnostic(row.diagnostic)
        : formatCliDiagnostic(row.diagnostic, row.client),
    );
  }
}

/** One `--json` record for a single-schema run: the seven keys the contract has always had. */
function jsonDiagnosticRecord(diagnostic: Diagnostic): JsonDiagnostic {
  return {
    code: diagnostic.code,
    severity: diagnostic.severity,
    message: diagnostic.message,
    file: diagnostic.location.file,
    line: diagnostic.location.line,
    column: diagnostic.location.column,
    hint: diagnostic.hint ?? null,
  };
}

/** Maps the diagnostics of one run to the machine-readable `--json` shape. */
export function jsonDiagnostics(
  diagnostics: readonly Diagnostic[],
  rows?: readonly ClientDiagnostic[],
): readonly JsonDiagnostic[] {
  const sorted = sortDiagnostics(diagnostics);
  if (rows === undefined) {
    return sorted.map((diagnostic) => jsonDiagnosticRecord(diagnostic));
  }
  // A multi-client run keys every record, `null` included, so one array has one shape whether or not
  // a diagnostic could be attributed. A single-schema run adds no key at all.
  const owners = new Map(rows.map((row) => [row.diagnostic, row.client ?? null] as const));
  return sorted.map((diagnostic) =>
    // The record is built here, so assigning the key is not a mutation anyone else can observe.
    Object.assign(jsonDiagnosticRecord(diagnostic), { client: owners.get(diagnostic) ?? null }),
  );
}

/**
 * The `check --json` report: one JSON array on stdout, nothing else, and the
 * same exit codes as the human format (schema failure `3`, any other error `1`).
 *
 * `run` is the client-attributed view a multi-client project reports through; without it (a
 * single-schema run) the records keep the seven keys they have always had.
 */
export function reportJson(result: CodegenResult, io: ResolvedIo, run?: RunDiagnostics): ExitCode {
  io.stdout(JSON.stringify(jsonDiagnostics(result.diagnostics, run?.rows), null, 2));
  if (hasSchemaFailure(result.diagnostics)) {
    return EXIT_CODES.schemaError;
  }
  if (result.diagnostics.some((diagnostic) => diagnostic.severity === 'error')) {
    return EXIT_CODES.compileError;
  }
  return EXIT_CODES.success;
}

/**
 * One `explain --json` report. `document` is `null` when the project has no such document (or when
 * it does not compile), which keeps every key present whichever way the run ends; `names` is the
 * same "did you mean" list the human output prints. `client` is the `--client` the invocation named,
 * and is absent without the flag, so a single-schema report keeps its exact keys.
 */
export interface JsonExplanation {
  readonly document: DocumentExplanation | null;
  readonly names: readonly string[];
  readonly diagnostics: readonly JsonDiagnostic[];
  readonly client?: string;
}

/** Maps one `flamme explain` result to its `--json` report. */
export function jsonExplanation(result: ExplainResult, client?: string): JsonExplanation {
  return {
    document: result.explanation ?? null,
    names: result.names,
    diagnostics: jsonDiagnostics(result.diagnostics),
    ...(client === undefined ? {} : { client }),
  };
}

/** One `refs --json` report; `definition` is `null` when no document defines the fragment. */
export interface JsonReferences {
  readonly fragment: string;
  readonly definition: FragmentDefinitionSite | null;
  readonly references: readonly FragmentSpreadSite[];
  readonly diagnostics: readonly JsonDiagnostic[];
  readonly client?: string;
}

/** Maps one `flamme refs` result to its `--json` report. */
export function jsonReferences(result: ReferencesResult, client?: string): JsonReferences {
  return {
    fragment: result.fragment,
    definition: result.definition ?? null,
    references: result.references,
    diagnostics: jsonDiagnostics(result.diagnostics),
    ...(client === undefined ? {} : { client }),
  };
}

/**
 * The `flamme check` summary, or `undefined` when the run has nothing to add.
 *
 * A single-schema project keeps the line it always had: one error line when the run failed, and
 * nothing at all on a clean run. A multi-client project additionally says which clients were
 * checked, and does so on a clean run too, because that is the only way a caller of
 * `check --client shop` can tell the run was narrowed to one client. `--json` never gets a summary:
 * its stdout is one JSON value and nothing else.
 *
 * `documents` is the run's own artifact count. `core` produces no artifacts for a multi-client run
 * that failed, so a failed summary reads `checked 0 document(s)`; the error count is what a failed
 * run is about, and the client that owns each error is named on its own diagnostic line.
 */
function checkSummary(
  config: ResolvedConfig,
  client: string | undefined,
  run: RunDiagnostics,
  documents: number,
): string | undefined {
  const errors = run.diagnostics.filter((diagnostic) => diagnostic.severity === 'error').length;
  const warnings = run.diagnostics.length - errors;
  const counts = `${errors} error(s), ${warnings} warning(s)`;
  if (client !== undefined) {
    return `flamme: checked ${documents} document(s) in client "${client}": ${counts}.`;
  }
  if (!isMultiClient(config)) {
    return errors === 0 ? undefined : `flamme: ${errors} error diagnostic(s).`;
  }
  const names = clientsOf(config).map((entry) => entry.name);
  // The clients whose files the run points at are named with their own error count; a diagnostic no
  // client owns (a schema failure, an ownership error) is counted as project-wide. A client with
  // nothing to report is left out of the breakdown rather than printed as `cms 0 error(s)`.
  const attributed = new Map<string, number>();
  let projectWide = 0;
  for (const row of run.rows ?? []) {
    if (row.diagnostic.severity !== 'error') {
      continue;
    }
    if (row.client === undefined) {
      projectWide += 1;
    } else {
      attributed.set(row.client, (attributed.get(row.client) ?? 0) + 1);
    }
  }
  const parts = [
    ...names
      .filter((name) => (attributed.get(name) ?? 0) > 0)
      .map((name) => `${name} ${attributed.get(name) ?? 0} error(s)`),
    ...(projectWide === 0 ? [] : [`project-wide ${projectWide}`]),
  ];
  const breakdown = parts.length === 0 ? '' : ` (${parts.join(', ')})`;
  return `flamme: checked ${documents} document(s) in clients ${names.join(', ')}${breakdown}: ${counts}.`;
}

/**
 * Prints every diagnostic and returns the exit code: `3` for a schema failure
 * (`FLM2002`), `1` for any other error diagnostic, `0` otherwise. In `generate`
 * mode a clean run also lists the written files, unless `silent`.
 *
 * `client` is the `--client` the invocation narrowed the run to, or `undefined`; it changes the
 * marker on each diagnostic and the wording of the summary, and nothing about the exit code. `run`
 * is the same diagnostic view the caller already built, so a narrowed run does not attribute its
 * diagnostics twice.
 */
export function reportResult(
  result: CodegenResult,
  config: ResolvedConfig,
  io: ResolvedIo,
  mode: ReportMode,
  silent: boolean,
  client?: string,
  run: RunDiagnostics = runDiagnosticsOf(result, config),
): ExitCode {
  const diagnostics = run.diagnostics;
  const sink = mode === 'check' ? io.stdout : io.stderr;
  writeDiagnostics(run, sink);

  if (hasSchemaFailure(diagnostics)) {
    return reportSchemaFailure(io);
  }

  const errors = diagnostics.filter((diagnostic) => diagnostic.severity === 'error').length;
  if (errors > 0) {
    // A write failure (`FLM2003`) may have rewritten part of the tree before it
    // failed, and an `afterEmit` failure is reported after the whole write, so only
    // a run that wrote nothing can say that "nothing was written".
    if (mode !== 'generate') {
      const summary = checkSummary(config, client, run, result.artifacts.length);
      if (summary !== undefined) {
        sink(summary);
      }
    } else if (result.written.length > 0) {
      // The only hook after the write is `afterEmit`, so this failure must not read
      // like a run that never reached the emitter.
      sink(
        `flamme: ${errors} error diagnostic(s); the generated tree was written, but a plugin failed afterwards.`,
      );
    } else if (diagnostics.some(isWriteFailure)) {
      sink(`flamme: ${errors} error diagnostic(s); the generated tree may be incomplete.`);
    } else {
      sink(`flamme: ${errors} error diagnostic(s); nothing was written.`);
    }
    return EXIT_CODES.compileError;
  }

  if (mode === 'check') {
    // A clean single-schema check prints nothing, exactly as it always has. A multi-client one names
    // its clients, which is the only way a caller can see that `--client` narrowed the run.
    const summary = checkSummary(config, client, run, result.artifacts.length);
    if (summary !== undefined) {
      sink(summary);
    }
  }

  if (mode === 'generate' && !silent) {
    const directory = runtimeDirRelative(config);
    for (const file of result.written) {
      io.stdout(toPosix(join(directory, file)));
    }
  }
  return EXIT_CODES.success;
}

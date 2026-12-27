/**
 * Optional `--human` output formatters for `@flamme-graphql/cli`.
 *
 * The CLI is JSON-first by default (`default: "json"`); `--human` switches to
 * these line-oriented formatters and `--json` stays accepted as an explicit
 * JSON selector.
 */

import { cliFailureFormat, cliFormat, type CliOutput } from '@acid-cat/core-ts';

import {
  FailureCompileFailed,
  FailureConfigError,
  FailureFixConflictError,
  FailureGitError,
  FailureManifestError,
  FailureNativeUnavailable,
  FailureNotFound,
  FailureSchemaError,
  FailureTypeScriptUnavailable,
  type Diagnostic,
  type ProjectCheckOutput,
  type ProjectTypecheckOutput,
  type TsDiagnostic,
} from './acidcatgen/catalog.js';
import {
  documentExplain,
  documentFixture,
  fragmentRefs,
  operationsDiff,
  projectCheck,
  projectFix,
  projectGenerate,
  projectInit,
  projectTypecheck,
  schemaImpact,
  schemaUsage,
} from './app.js';
import {
  formatDiff,
  formatExplanation,
  formatFixture,
  formatImpact,
  formatReferences,
  formatUsage,
} from './inspect-output.js';

/** Renders one JSON diagnostic record in `file:line:col  FLMxxxx  message` form. */
function formatDiagnosticRecord(diagnostic: Diagnostic): string {
  const owner =
    diagnostic.client === undefined || diagnostic.client === null ? '' : `${diagnostic.client}  `;
  return `${diagnostic.file}:${diagnostic.line}:${diagnostic.column}  ${diagnostic.code}  ${owner}${diagnostic.message}`;
}

/** Renders a list of diagnostics as lines. */
function formatDiagnosticLines(diagnostics: readonly Diagnostic[]): string[] {
  return diagnostics.map(formatDiagnosticRecord);
}

/** Renders a human summary line for `flamme check --human`. */
function checkSummaryLine(report: ProjectCheckOutput): string | undefined {
  const errors = report.diagnostics.filter((entry) => entry.severity === 'error').length;
  const warnings = report.diagnostics.length - errors;
  const counts = `${errors} error(s), ${warnings} warning(s)`;
  if (report.client !== undefined) {
    return `flamme: checked ${report.documents} document(s) in client "${report.client}": ${counts}.`;
  }
  if (report.clients !== undefined && report.clients.length > 0) {
    return `flamme: checked ${report.documents} document(s) in clients ${report.clients.join(', ')}: ${counts}.`;
  }
  return errors === 0 ? undefined : `flamme: ${errors} error diagnostic(s).`;
}

/** Renders one TypeScript diagnostic in `file(line,col): category TSxxxx: message` form. */
function formatTsDiagnosticRecord(diagnostic: TsDiagnostic): string {
  const location =
    diagnostic.file === undefined
      ? ''
      : diagnostic.line !== undefined && diagnostic.column !== undefined
        ? `${diagnostic.file}(${String(diagnostic.line)},${String(diagnostic.column)}): `
        : `${diagnostic.file}: `;
  return `${location}${diagnostic.category} ${diagnostic.source}${String(diagnostic.code)}: ${diagnostic.message}`;
}

/** Renders a human summary line for `flamme typecheck --human`. */
function typecheckSummaryLine(report: ProjectTypecheckOutput): string {
  const tsErrors = report.tsDiagnostics.filter((entry) => entry.category === 'error').length;
  const unreadWarnings = report.diagnostics.filter((entry) => entry.severity === 'warning').length;
  const unreadInfos = report.diagnostics.filter((entry) => entry.severity === 'info').length;
  const unreadPart = report.unreadFields.skipped
    ? `unread-fields skipped (${report.unreadFields.skipReason ?? 'not applicable'})`
    : `${String(report.unreadFields.fragmentsAnalyzed)} fragment(s) analyzed` +
      (report.unreadFields.fragmentsSkipped > 0
        ? `, ${String(report.unreadFields.fragmentsSkipped)} skipped`
        : '') +
      `, ${String(unreadWarnings)} warning(s)` +
      (unreadInfos > 0 ? `, ${String(unreadInfos)} info` : '');
  return `flamme: typechecked ${String(report.projects.length)} project(s) (${String(tsErrors)} TS error(s); ${unreadPart}).`;
}

/** AcidCat CLI output configuration: JSON-first by default, with `--human` and `--json`. */
export const flammeCliOutput: CliOutput = {
  default: 'json',
  flags: [
    { names: ['--json'], form: 'json' },
    { names: ['--human'], form: 'human' },
  ],
  formats: [
    cliFormat(projectCheck, {
      value: (report) => {
        const lines = formatDiagnosticLines(report.diagnostics);
        const summary = checkSummaryLine(report);
        if (summary !== undefined) {
          lines.push(summary);
        }
        return lines.join('\n');
      },
    }),
    cliFormat(projectTypecheck, {
      value: (report) => {
        const lines = [
          ...report.tsDiagnostics.map(formatTsDiagnosticRecord),
          ...formatDiagnosticLines(report.diagnostics),
          typecheckSummaryLine(report),
        ];
        return lines.join('\n');
      },
    }),
    cliFormat(projectFix, {
      value: (report) => {
        const lines: string[] = [];
        for (const entry of report.applied) {
          lines.push(`${entry.file}  ${entry.code}  ${entry.title}`);
        }
        lines.push(...formatDiagnosticLines(report.diagnostics));
        if (report.applied.length === 0) {
          lines.push('flamme: no fixable diagnostics found.');
        } else if (report.dryRun) {
          lines.push(
            `flamme: dry run; ${report.applied.length} fix(es) planned across ${report.filesChanged.length} file(s), nothing written.`,
          );
        } else {
          lines.push(
            `flamme: applied ${report.applied.length} fix(es) across ${report.filesChanged.length} file(s).`,
          );
        }
        return lines.join('\n');
      },
    }),
    cliFormat(projectGenerate, {
      value: (report) => {
        const lines = formatDiagnosticLines(report.diagnostics);
        if (report.declarations === true) {
          lines.push(`flamme: emitted ${report.written.length} declaration file(s).`);
        } else {
          lines.push(...report.written);
        }
        return lines.join('\n');
      },
    }),
    cliFormat(documentExplain, {
      value: (report) => {
        const lines = formatDiagnosticLines(report.diagnostics);
        lines.push(...formatExplanation(report.document, report.client));
        return lines.join('\n');
      },
    }),
    cliFormat(documentFixture, {
      value: (report) => {
        const lines = formatDiagnosticLines(report.diagnostics);
        lines.push(...formatFixture(report));
        return lines.join('\n');
      },
    }),
    cliFormat(fragmentRefs, {
      value: (report) => {
        const lines = formatDiagnosticLines(report.diagnostics);
        lines.push(...formatReferences(report, report.client));
        return lines.join('\n');
      },
    }),
    cliFormat(schemaUsage, {
      value: (report) => {
        const lines = formatDiagnosticLines(report.diagnostics);
        lines.push(...formatUsage(report));
        return lines.join('\n');
      },
    }),
    cliFormat(schemaImpact, {
      value: (report) => {
        const lines = formatDiagnosticLines(report.diagnostics);
        lines.push(...formatImpact(report));
        return lines.join('\n');
      },
    }),
    cliFormat(operationsDiff, {
      value: (report) => {
        const lines = formatDiagnosticLines(report.diagnostics);
        lines.push(...formatDiff(report));
        return lines.join('\n');
      },
    }),
    cliFormat(projectInit, {
      value: (report) => {
        if (report.changes.length === 0) {
          return 'flamme: already initialized; nothing to write.';
        }
        if (report.dryRun) {
          const lines: string[] = [];
          for (const change of report.changes) {
            if (change.diff !== undefined) {
              lines.push(...change.diff);
            }
          }
          lines.push('flamme: dry run; nothing was written.');
          return lines.join('\n');
        }
        return report.changes
          .map(
            (change) =>
              `flamme: ${change.kind === 'create' ? 'created' : 'updated'} ${change.path}`,
          )
          .join('\n');
      },
    }),
    cliFailureFormat(
      'ConfigError',
      FailureConfigError,
      (failure) => `flamme: ${failure.code}: ${failure.message}`,
    ),
    cliFailureFormat(
      'SchemaError',
      FailureSchemaError,
      (failure) => `flamme: ${failure.code}: ${failure.message}`,
    ),
    cliFailureFormat(
      'ManifestError',
      FailureManifestError,
      (failure) => `flamme: ${failure.code}: ${failure.message}`,
    ),
    cliFailureFormat(
      'GitError',
      FailureGitError,
      (failure) => `flamme: ${failure.code}: ${failure.message}`,
    ),
    cliFailureFormat(
      'FixConflictError',
      FailureFixConflictError,
      (failure) => `flamme: ${failure.code}: ${failure.message}`,
    ),
    cliFailureFormat(
      'NativeUnavailable',
      FailureNativeUnavailable,
      (failure) => `flamme: ${failure.code}: ${failure.message}`,
    ),
    cliFailureFormat(
      'TypeScriptUnavailable',
      FailureTypeScriptUnavailable,
      (failure) => `flamme: ${failure.code}: ${failure.message}`,
    ),
    cliFailureFormat('CompileFailed', FailureCompileFailed, (failure) =>
      [...formatDiagnosticLines(failure.diagnostics), `flamme: ${failure.message}`].join('\n'),
    ),
    cliFailureFormat('NotFound', FailureNotFound, (failure) => {
      const lines = [`flamme: no ${failure.kind} named "${failure.name}".`];
      if (failure.kind === 'document' || failure.available.length > 0) {
        const list = failure.available.length === 0 ? '(none)' : failure.available.join(', ');
        lines.push(`flamme: ${failure.kind}s: ${list}`);
      }
      return lines.join('\n');
    }),
  ],
};

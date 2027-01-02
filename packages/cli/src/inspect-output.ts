/**
 * Text rendering for the `--human` inspection surfaces: `flamme explain` and
 * `flamme refs`.
 */

import type {
  CardinalityBound,
  DocumentExplanation,
  ExplainList,
  ExplainSelection,
  FragmentReferences,
} from '@flamme-graphql/core';

import type {
  DocumentFixtureOutput,
  OperationsDiffOutput,
  ProjectInspectOutput,
  SchemaImpactOutput,
  SchemaUsageOutput,
} from './acidcatgen/catalog.js';

/** The label column every explanation line pads to. */
const LABEL = 12;

/** The column the selection tree pads each key to. */
const KEY_COLUMN = 26;

/** `(none)` for an empty value; a stable marker beats an empty line. */
function orNone(text: string): string {
  return text.length === 0 ? '(none)' : text;
}

/** Pads `value` to `width`, guaranteeing at least two trailing spaces before the next column. */
function padColumn(value: string, width = KEY_COLUMN): string {
  return value.length + 2 > width ? `${value}  ` : value.padEnd(width);
}

/** `label` in the label column, padded for the value column. */
function line(label: string, value: string): string {
  return `${label.padEnd(LABEL)}${value}`;
}

/** `key = value` for a defaulted variable, `key` alone otherwise. */
function variableText(entry: DocumentExplanation['variables'][number]): string {
  return `${entry.name}: ${entry.type}${entry.hasDefault ? ' = <default>' : ''}`;
}

/** `Name (Type)` per `@list` registration. */
function listText(entry: ExplainList): string {
  return `${entry.name} (${entry.type}${entry.connection ? ', connection' : ''})`;
}

/** `path (method, mode, pageSize n)` per `@paginate` field. */
function paginationText(explanation: DocumentExplanation): string {
  return explanation.paginated
    .map((path) => {
      const pagination = findField(explanation.selection, path)?.pagination;
      return pagination === undefined
        ? path.join('.')
        : `${path.join('.')} (${pagination.method}, ${pagination.mode}, pageSize ${pagination.pageSize})`;
    })
    .join(', ');
}

/** The selection row at a document-relative field path, if the tree has one. */
function findField(
  rows: readonly ExplainSelection[],
  path: readonly string[],
): ExplainSelection | undefined {
  let current: readonly ExplainSelection[] | undefined = rows;
  let found: ExplainSelection | undefined;
  for (const key of path) {
    found = (current ?? []).find((row) => row.key === key);
    current = found?.fields;
  }
  return found;
}

/** The flags of one tree row, in a fixed order. */
function flagsOf(row: ExplainSelection): string {
  const flags: string[] = [];
  if (row.isKey === true) {
    flags.push('key');
  }
  if (!row.visible) {
    flags.push('visible=false');
  }
  if (row.nullable) {
    flags.push('nullable');
  }
  if (row.inlined === true) {
    flags.push('inlined');
  }
  if (row.loading !== undefined) {
    const count = row.loading.list === undefined ? '' : `, count: ${row.loading.list.count}`;
    flags.push(`@loading(${row.loading.kind}${count})`);
  }
  if (row.list !== undefined) {
    flags.push(`@list(${row.list.name})`);
  }
  if (row.pagination !== undefined) {
    flags.push(`@paginate(${row.pagination.mode})`);
  }
  if (row.updates !== undefined) {
    flags.push(`@updates(${row.updates.join(',')})`);
  }
  if (row.kind === 'fragment' && Object.keys(row.arguments ?? {}).length > 0) {
    flags.push(`arguments=${JSON.stringify(row.arguments)}`);
  }
  return flags.length === 0 ? '' : `  ${flags.join(' ')}`;
}

/** One tree row: indentation, key, type and flags. */
function treeLine(row: ExplainSelection, depth: number): string {
  const indent = '  '.repeat(depth);
  if (row.kind === 'inline') {
    return `${indent}${row.key}${flagsOf(row)}`;
  }
  const key = row.key.length >= KEY_COLUMN ? `${row.key} ` : row.key.padEnd(KEY_COLUMN);
  const type = row.kind === 'field' ? row.modifiers : `on ${orNone(row.type)}`;
  return `${indent}${key}${type}${flagsOf(row)}`;
}

/** The whole tree, depth first. */
function treeLines(rows: readonly ExplainSelection[], depth = 0): readonly string[] {
  return rows.flatMap((row) => [treeLine(row, depth), ...treeLines(row.fields ?? [], depth + 1)]);
}

/** Concise text representation of a static cardinality bound. */
function boundText(bound: CardinalityBound | undefined): string {
  if (bound === undefined) {
    return 'single';
  }
  return bound.value === undefined ? bound.kind : `${bound.kind}(${bound.value})`;
}

/** Every line `flamme explain --human` prints for one document. */
export function formatExplanation(
  explanation: DocumentExplanation,
  client?: string,
): readonly string[] {
  const card = explanation.cardinality;
  const cardinalitySummary =
    card.lists.length === 0
      ? '(none)'
      : `${boundText(card.worstBound)} (maxDepth ${card.maxDepth}, ${card.lists.length} list(s))`;
  const lines = [
    `${explanation.name} — ${explanation.kind}`,
    line('rootType', explanation.rootType),
    line('hash', explanation.hash),
    line('source', explanation.source),
    line('types', explanation.types.join(', ')),
    line('variables', orNone(explanation.variables.map(variableText).join(', '))),
    line('loading', orNone(explanation.loading ?? '')),
    line('policy', orNone(explanation.policy ?? '')),
    line('partial', explanation.partial === true ? 'true' : 'false'),
    line('lists', orNone(explanation.lists.map(listText).join(', '))),
    line('pagination', orNone(paginationText(explanation))),
    line('cardinality', cardinalitySummary),
  ];
  for (const entry of card.lists) {
    const own = boundText(entry.ownBound);
    const eff = boundText(entry.effectiveBound);
    const detail = own === eff ? eff : `${own} -> ${eff}`;
    lines.push(line('', `${entry.path.join('.')}  ${entry.fieldType}  ${detail}`));
  }
  if (explanation.keys.length === 0) {
    lines.push(line('keys', '(none)'));
  } else {
    explanation.keys.forEach((entry, index) => {
      const path = entry.path.length === 0 ? '(root)' : entry.path.join('.');
      const fields = entry.fields.length === 0 ? '(none)' : entry.fields.join(', ');
      const injected = entry.injected ? ' [injected]' : '';
      const value = `${path}  ${entry.type}  ${fields}${injected}`;
      lines.push(index === 0 ? line('keys', value) : line('', value));
    });
  }
  if (client !== undefined) {
    lines.push(line('client', client));
  }
  lines.push('raw:');
  lines.push(
    ...explanation.raw
      .trimEnd()
      .split('\n')
      .map((text) => (text.length === 0 ? '' : `  ${text}`)),
  );
  lines.push('selection:');
  const tree = treeLines(explanation.selection);
  lines.push(...(tree.length === 0 ? ['  (none)'] : tree));
  return lines;
}

/** Every line `flamme refs --human` prints for one fragment. */
export function formatReferences(
  references: FragmentReferences,
  client?: string,
): readonly string[] {
  const onType = references.definition?.onType ?? '';
  const lines = [
    `${references.fragment} — fragment${onType === '' ? '' : ` on ${onType}`}`,
    line(
      'definition',
      references.definition === undefined
        ? '(none)'
        : `${references.definition.file}:${references.definition.line}:${references.definition.column}`,
    ),
    line('spreads', String(references.references.length)),
  ];
  if (client !== undefined) {
    lines.push(line('client', client));
  }
  for (const entry of references.references) {
    lines.push(
      `  ${padColumn(entry.document)}${entry.file}:${entry.line}:${entry.column}  ${entry.kind}`,
    );
  }
  return lines;
}

/** Every line `flamme usage --human` prints for a schema usage report. */
export function formatUsage(report: SchemaUsageOutput): readonly string[] {
  const lines: string[] = [line('documents', String(report.documents))];
  if (report.client !== undefined) {
    lines.push(line('client', report.client));
  } else if (report.clients !== undefined && report.clients.length > 0) {
    lines.push(line('clients', report.clients.join(', ')));
  }
  if (report.unusedNote !== undefined) {
    lines.push(line('note', report.unusedNote));
  }
  if (report.entries.length === 0) {
    lines.push(report.unusedOnly ? 'unused: (none)' : 'coordinates: (none)');
  } else {
    for (const entry of report.entries) {
      const prefix = entry.client === undefined ? '' : `[${entry.client}] `;
      const status = entry.used
        ? `${entry.sites.length} site(s), ${entry.operations.length} op(s)`
        : 'unused';
      const tags: string[] = [];
      if (entry.deprecated) {
        tags.push('@deprecated');
      }
      if (entry.aliases.length > 0) {
        tags.push(`aliases=${entry.aliases.join(',')}`);
      }
      const suffix = tags.length === 0 ? '' : `  ${tags.join(' ')}`;
      lines.push(`${prefix}${padColumn(entry.coordinate)}${entry.type}  ${status}${suffix}`);
      for (const site of entry.sites) {
        const aliasText = site.alias === undefined ? '' : ` as ${site.alias}`;
        const opsText = site.operations.length === 0 ? '' : `  ops=[${site.operations.join(', ')}]`;
        lines.push(
          `  ${site.file}:${site.line}:${site.column}  ${site.document}${aliasText}${opsText}`,
        );
      }
    }
  }
  if (report.overlaps !== undefined) {
    lines.push('overlaps:');
    if (report.overlaps.length === 0) {
      lines.push('  (none)');
    } else {
      for (const overlap of report.overlaps) {
        const prefix = overlap.client === undefined ? '' : `[${overlap.client}] `;
        const args = overlap.canonicalArgs === '' ? '' : `(${overlap.canonicalArgs})`;
        lines.push(`  ${prefix}Query.${overlap.field}${args}  [${overlap.equality}]`);
        for (const site of overlap.operations) {
          const siteArgs = site.args === '' ? '' : `(${site.args})`;
          lines.push(
            `    ${padColumn(site.operation)}${site.file}:${site.line}:${site.column}  ${overlap.field}${siteArgs}`,
          );
        }
      }
    }
  }
  return lines;
}

/** Every line `flamme impact --human` prints for a schema impact report. */
export function formatImpact(report: SchemaImpactOutput): readonly string[] {
  const s = report.summary;
  const lines: string[] = [
    line('status', report.ok ? 'ok' : `failed (--fail-on ${report.failOn})`),
    line(
      'summary',
      `${s.breaking} breaking, ${s.risk} risk, ${s.deprecated} deprecated, ${s.safe} safe`,
    ),
    line(
      'analyzed',
      `${s.sourceDocuments} source doc(s), ${s.deployedOperations} deployed op(s) (${s.deployedOnlyOperations} deployed-only)`,
    ),
  ];
  if (report.client !== undefined) {
    lines.push(line('client', report.client));
  }
  if (report.changes.length === 0) {
    lines.push('changes: (none)');
    return lines;
  }
  for (const change of report.changes) {
    lines.push(
      `[${change.severity.toUpperCase()}] ${change.coordinate} (${change.kind}) — ${change.message}`,
    );
    for (const site of change.affectedSource) {
      const ops = site.operations.length === 0 ? '' : `  ops=[${site.operations.join(', ')}]`;
      lines.push(`  source    ${site.file}:${site.line}:${site.column}  ${site.document}${ops}`);
      for (const err of site.errors) {
        lines.push(`    error: ${err}`);
      }
    }
    for (const dep of change.affectedDeployed) {
      const badge = dep.deployedOnly ? ' [deployed-only]' : '';
      lines.push(`  deployed  ${dep.manifest}  ${dep.operation}${badge}`);
      for (const err of dep.errors) {
        lines.push(`    error: ${err}`);
      }
    }
  }
  return lines;
}

/** Every line `flamme diff --human` prints (or Markdown verbatim when `--markdown` is set). */
export function formatDiff(report: OperationsDiffOutput): readonly string[] {
  if (report.markdown !== undefined) {
    return report.markdown.split('\n');
  }
  const s = report.summary;
  const lines: string[] = [
    line('status', report.ok ? 'ok' : `failed (--fail-on ${report.failOn})`),
    line('base', `${report.baseRef} (${report.mergeBase.slice(0, 8)}, ${report.baseSource})`),
    line(
      'summary',
      `${s.added} added, ${s.changed} changed, ${s.removed} removed, ${s.unchanged} unchanged, ${s.renamed} renamed, ${s.regressions} regression(s)`,
    ),
  ];
  if (report.client !== undefined) {
    lines.push(line('client', report.client));
  }
  if (report.operations.length === 0) {
    lines.push('operations: (none)');
    return lines;
  }
  for (const op of report.operations) {
    const before = boundText(op.beforeCardinality?.worstBound);
    const after = boundText(op.afterCardinality?.worstBound);
    const transition =
      op.status === 'added' ? after : op.status === 'removed' ? before : `${before} -> ${after}`;
    const note = op.regression === undefined ? '' : `  [${op.regression}]`;
    lines.push(`  ${op.status.padEnd(8)} ${op.name.padEnd(KEY_COLUMN)} ${transition}${note}`);
  }
  return lines;
}

/** Every line `flamme fixture --human` prints for one generated fixture. */
export function formatFixture(report: DocumentFixtureOutput): readonly string[] {
  const lines: string[] = [
    `${report.name} — ${report.kind} fixture`,
    line('rootType', report.rootType),
    line('seed', String(report.seed)),
  ];
  if (report.client !== undefined) {
    lines.push(line('client', report.client));
  }
  const selectedEntries = Object.entries(report.selectedTypes);
  if (selectedEntries.length > 0) {
    lines.push(
      line('types', selectedEntries.map(([path, typeName]) => `${path}=${typeName}`).join(', ')),
    );
  }
  if (report.customScalars.length > 0) {
    lines.push(
      line(
        'scalars',
        report.customScalars
          .map((entry) =>
            entry.tsType === undefined ? entry.name : `${entry.name} (${entry.tsType})`,
          )
          .join(', '),
      ),
    );
  }
  if (report.variables !== undefined) {
    lines.push('variables:');
    lines.push(
      ...JSON.stringify(report.variables, null, 2)
        .split('\n')
        .map((row) => `  ${row}`),
    );
  }
  lines.push('data:');
  lines.push(
    ...JSON.stringify(report.data, null, 2)
      .split('\n')
      .map((row) => `  ${row}`),
  );
  return lines;
}

/** Every line `flamme inspect --capabilities --human` prints for runtime capability attribution. */
export function formatCapabilitiesInspection(report: ProjectInspectOutput): readonly string[] {
  const lines: string[] = [
    line(
      'pruning',
      report.usesVirtualRuntime
        ? `active (${report.virtualRuntimeFile ?? 'virtual:flamme/runtime'})`
        : 'inactive (no virtual:flamme/runtime or $flamme import detected)',
    ),
    line('enabled', String(report.enabledCount)),
    line('pruned', String(report.prunedCount)),
  ];
  if (report.client !== undefined) {
    lines.push(line('client', report.client));
  }
  const detected = report.capabilities.filter(
    (entry) => entry.enabled && entry.cause !== undefined,
  );
  const enabledWithoutCause = report.capabilities.filter(
    (entry) => entry.enabled && entry.cause === undefined,
  );
  const pruned = report.capabilities.filter((entry) => !entry.enabled);
  lines.push('enabled capabilities:');
  if (detected.length === 0 && (report.usesVirtualRuntime || enabledWithoutCause.length === 0)) {
    lines.push('  (none)');
  } else {
    for (const entry of detected) {
      const cause = entry.cause;
      const where =
        cause === undefined
          ? ''
          : `${cause.file}${cause.document === undefined ? '' : ` (${cause.document})`} — ${cause.reason}`;
      lines.push(`  ${padColumn(entry.capability, 18)}${padColumn(entry.define, 28)}${where}`);
    }
    if (report.usesVirtualRuntime) {
      for (const entry of enabledWithoutCause) {
        lines.push(`  ${padColumn(entry.capability, 18)}${entry.define}`);
      }
    }
  }
  if (!report.usesVirtualRuntime && enabledWithoutCause.length > 0) {
    lines.push('unused capabilities (not pruned while pruning is inactive):');
    for (const entry of enabledWithoutCause) {
      lines.push(`  ${padColumn(entry.capability, 18)}${entry.define}`);
    }
  }
  lines.push('pruned capabilities:');
  if (pruned.length === 0) {
    lines.push(report.usesVirtualRuntime ? '  (none)' : '  (none — pruning inactive)');
  } else {
    for (const entry of pruned) {
      lines.push(`  ${padColumn(entry.capability, 18)}${entry.define}`);
    }
  }
  return lines;
}

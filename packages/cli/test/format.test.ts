import { describe, expect, it } from 'vitest';

import { sortDiagnostics, type Diagnostic } from '@flamme-graphql/core';

import { formatCliDiagnostic, formatCliDiagnostics } from '../src/diagnostics-output.js';

/** Builds a diagnostic with the given position. */
function diagnostic(
  file: string,
  line: number,
  column: number,
  code: `FLM${number}`,
  message = 'broken',
): Diagnostic {
  return {
    code,
    severity: 'error',
    message,
    location: { file, line, column, length: 1 },
  };
}

describe('diagnostic formatting', () => {
  it('renders exactly file:line:col  FLMxxxx  message and optional client marker', () => {
    expect(
      formatCliDiagnostic(diagnostic('src/a.graphql', 3, 7, 'FLM1005', 'Type "X" is bad.')),
    ).toBe('src/a.graphql:3:7  FLM1005  Type "X" is bad.');
    expect(
      formatCliDiagnostic(diagnostic('src/a.graphql', 3, 7, 'FLM1005', 'Type "X" is bad.'), 'shop'),
    ).toBe('src/a.graphql:3:7  FLM1005  shop  Type "X" is bad.');
  });

  it('sorts by file, line, column and code before rendering', () => {
    const unsorted = [
      diagnostic('src/b.graphql', 1, 1, 'FLM1001'),
      diagnostic('src/a.graphql', 9, 2, 'FLM1002'),
      diagnostic('src/a.graphql', 2, 5, 'FLM1003'),
      diagnostic('src/a.graphql', 2, 1, 'FLM1004'),
      diagnostic('src/a.graphql', 2, 1, 'FLM1001'),
    ];
    expect(formatCliDiagnostics(unsorted)).toEqual(
      sortDiagnostics(unsorted).map((entry) => formatCliDiagnostic(entry)),
    );
    expect(formatCliDiagnostics(unsorted)).toEqual([
      'src/a.graphql:2:1  FLM1001  broken',
      'src/a.graphql:2:1  FLM1004  broken',
      'src/a.graphql:2:5  FLM1003  broken',
      'src/a.graphql:9:2  FLM1002  broken',
      'src/b.graphql:1:1  FLM1001  broken',
    ]);
  });

  it('renders nothing for no diagnostics', () => {
    expect(formatCliDiagnostics([])).toEqual([]);
  });
});

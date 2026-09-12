import { describe, expect, it } from 'vitest';

import { sortDiagnostics, type Diagnostic } from '@houdini-vue/core';

import { formatCliDiagnostic, formatCliDiagnostics } from '../src/index.js';

/** Builds a diagnostic with the given position. */
function diagnostic(
  file: string,
  line: number,
  column: number,
  code: `HV${number}`,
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
  it('renders exactly file:line:col  HVxxxx  message', () => {
    expect(
      formatCliDiagnostic(diagnostic('src/a.graphql', 3, 7, 'HV1005', 'Type "X" is bad.')),
    ).toBe('src/a.graphql:3:7  HV1005  Type "X" is bad.');
  });

  it('sorts by file, line, column and code before rendering', () => {
    const unsorted = [
      diagnostic('src/b.graphql', 1, 1, 'HV1001'),
      diagnostic('src/a.graphql', 9, 2, 'HV1002'),
      diagnostic('src/a.graphql', 2, 5, 'HV1003'),
      diagnostic('src/a.graphql', 2, 1, 'HV1004'),
      diagnostic('src/a.graphql', 2, 1, 'HV1001'),
    ];
    expect(formatCliDiagnostics(unsorted)).toEqual(
      sortDiagnostics(unsorted).map(formatCliDiagnostic),
    );
    expect(formatCliDiagnostics(unsorted)).toEqual([
      'src/a.graphql:2:1  HV1001  broken',
      'src/a.graphql:2:1  HV1004  broken',
      'src/a.graphql:2:5  HV1003  broken',
      'src/a.graphql:9:2  HV1002  broken',
      'src/b.graphql:1:1  HV1001  broken',
    ]);
  });

  it('renders nothing for no diagnostics', () => {
    expect(formatCliDiagnostics([])).toEqual([]);
  });
});

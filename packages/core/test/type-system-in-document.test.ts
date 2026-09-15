/**
 * A type system definition inside a *document*.
 *
 * graphql-js's `parse` accepts both grammars in one source, so the oracle parses
 * `type Extra { … }`, `schema { … }`, `scalar Date`, `extend type …` and
 * `directive @x` happily and rejects them at extraction with `FLM1011`:
 *
 * - one definition, and it is not an operation or a fragment, gives
 *   `only operations and fragments can be compiled into artifacts.`;
 * - beside a real definition it gives
 *   `a document must contain exactly one operation or fragment, found 2.`
 *
 * Both are reported at the top of the document, not at the offending keyword, which
 * is where the Rust parser used to reject the source. The parity suite could not see
 * the difference because no fixture carried a type definition in a document.
 */

import { describe, expect, it } from 'vitest';

import { resolveConfig } from '../src/config.js';
import type { Diagnostic } from '../src/diagnostics.js';
import { generate } from '../src/generate.js';
import { nativeModuleBuilt } from '../src/native.js';
import { createFixtureProject } from './fixtures.js';

const IS_ORACLE = process.env['FLAMME_COMPILER'] === 'ts';

const SCHEMA = `type Query { species(id: Int!): Species }
type Species { id: ID! name: String! }
`;

/** One document per shape the finding names, plus the mixed document. */
const DOCUMENTS: Readonly<Record<string, string>> = {
  'src/TypeExtra.gql': 'type Extra { id: ID }\n',
  'src/SchemaDef.gql': 'schema { query: Query }\n',
  'src/ScalarDate.gql': 'scalar Date\n',
  'src/ExtendType.gql': 'extend type Species { extra: ID }\n',
  'src/DirectiveDef.gql': 'directive @x on FIELD\n',
  'src/Mixed.gql': 'type Extra { id: ID }\nquery Mixed { species(id: 1) { id } }\n',
};

/** The `only operations and fragments` diagnostic, at the top of `file`. */
function notAnArtifact(file: string): Diagnostic {
  return {
    code: 'FLM1011',
    severity: 'error',
    message: `${file}:1:1 only operations and fragments can be compiled into artifacts.`,
    location: { file, line: 1, column: 1, length: 1 },
  };
}

/** The `exactly one operation or fragment` diagnostic, at the top of `Mixed.gql`. */
const MIXED: Diagnostic = {
  code: 'FLM1011',
  severity: 'error',
  message: 'src/Mixed.gql:1:1 a document must contain exactly one operation or fragment, found 2.',
  location: { file: 'src/Mixed.gql', line: 1, column: 1, length: 1 },
};

/** Every diagnostic the project is expected to report, sorted by (file, line, column, code). */
const EXPECTED: readonly Diagnostic[] = [
  notAnArtifact('src/DirectiveDef.gql'),
  notAnArtifact('src/ExtendType.gql'),
  MIXED,
  notAnArtifact('src/ScalarDate.gql'),
  notAnArtifact('src/SchemaDef.gql'),
  notAnArtifact('src/TypeExtra.gql'),
];

/** The sorted diagnostics of one run, as they are reported. */
function sorted(diagnostics: readonly Diagnostic[]): readonly Diagnostic[] {
  return diagnostics
    .filter((diagnostic) => diagnostic.severity === 'error')
    .toSorted(
      (a, b) =>
        a.location.file.localeCompare(b.location.file) ||
        a.location.line - b.location.line ||
        a.location.column - b.location.column ||
        a.code.localeCompare(b.code),
    );
}

/** Runs the project with one backend and returns its error diagnostics. */
async function diagnosticsWith(compiler: 'rust' | 'ts'): Promise<readonly Diagnostic[]> {
  const project = await createFixtureProject({
    'flamme.config.ts': `export default { schemaPath: './server/schema.graphql', include: ['src/**/*.gql'] }\n`,
    'server/schema.graphql': SCHEMA,
    ...DOCUMENTS,
  });
  try {
    const config = resolveConfig(
      { schemaPath: './server/schema.graphql', include: ['src/**/*.gql'], compiler },
      project.root,
    );
    const result = await generate(config);
    return sorted(result.diagnostics);
  } finally {
    await project.dispose();
  }
}

describe('the oracle reports a type system definition in a document at extraction', () => {
  it('names each shape at the top of its document', async () => {
    expect(await diagnosticsWith('ts')).toEqual(EXPECTED);
  });
});

describe.skipIf(IS_ORACLE || !nativeModuleBuilt())(
  'the Rust backend reports the same diagnostics',
  () => {
    it('names each shape at the top of its document', async () => {
      expect(await diagnosticsWith('rust')).toEqual(EXPECTED);
    });
  },
);

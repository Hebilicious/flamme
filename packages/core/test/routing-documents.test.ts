/**
 * The routing-document exemption and the configured document extensions.
 *
 * A colocated page document (`+page.gql` …) is never imported by path, so one per
 * page directory is legal and `FLM1010` must not fire for it. The exemption has to
 * name every spelling the configured extensions imply: with the default
 * `routing.documentExtensions` of `.gql` and `.graphql`, a project may hold
 * `src/pages/a/+page.graphql` and `src/pages/b/+page.graphql`, and a list that names
 * only `+page.gql` reports `Ambiguous document filename "+page.graphql"` for a legal
 * project.
 */

import { describe, expect, it } from 'vitest';

import { resolveConfig } from '../src/config.js';
import type { Diagnostic } from '../src/diagnostics.js';
import { generate } from '../src/generate.js';
import { nativeModuleBuilt } from '../src/native.js';
import { createFixtureProject } from './fixtures.js';

const SCHEMA = `type Query { species(id: Int!): Species }
type Species { id: ID! name: String! }
`;

/** Two page directories, each with the `.graphql` spelling of the page document. */
const DOCUMENTS: Readonly<Record<string, string>> = {
  'server/schema.graphql': SCHEMA,
  'src/pages/a/+page.graphql': 'query A { species(id: 1) { id } }\n',
  'src/pages/b/+page.graphql': 'query B { species(id: 2) { id } }\n',
};

/** Compiles the project with one backend and returns its diagnostics. */
async function compileWith(compiler: 'rust' | 'ts'): Promise<readonly Diagnostic[]> {
  const project = await createFixtureProject({
    'flamme.config.ts': `export default { schemaPath: './server/schema.graphql', include: ['src/**/*.{gql,graphql}'] }\n`,
    ...DOCUMENTS,
  });
  try {
    const config = resolveConfig(
      { schemaPath: './server/schema.graphql', include: ['src/**/*.{gql,graphql}'], compiler },
      project.root,
    );
    const result = await generate(config, { check: true });
    return result.diagnostics;
  } finally {
    await project.dispose();
  }
}

describe('the routing document exemption', () => {
  it('does not report FLM1010 for a +page.graphql in two directories (oracle)', async () => {
    const diagnostics = await compileWith('ts');
    expect(diagnostics.map((diagnostic) => diagnostic.code)).not.toContain('FLM1010');
    expect(diagnostics).toEqual([]);
  });

  it.skipIf(!nativeModuleBuilt())(
    'does not report FLM1010 for a +page.graphql in two directories (Rust)',
    async () => {
      const diagnostics = await compileWith('rust');
      expect(diagnostics.map((diagnostic) => diagnostic.code)).not.toContain('FLM1010');
      expect(diagnostics).toEqual([]);
    },
  );

  it('still reports FLM1010 for two hand-written documents of one basename', async () => {
    // The exemption is for the routing convention's own file names, not for a
    // basename collision between documents a project wrote.
    const project = await createFixtureProject({
      'flamme.config.ts': `export default { schemaPath: './server/schema.graphql', include: ['src/**/*.{gql,graphql}'] }\n`,
      'server/schema.graphql': SCHEMA,
      'src/a/Info.graphql': 'query InfoA { species(id: 1) { id } }\n',
      'src/b/Info.graphql': 'query InfoB { species(id: 2) { id } }\n',
    });
    try {
      const config = resolveConfig(
        { schemaPath: './server/schema.graphql', include: ['src/**/*.{gql,graphql}'] },
        project.root,
      );
      const result = await generate(config, { check: true });
      expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(['FLM1010']);
    } finally {
      await project.dispose();
    }
  });
});

/**
 * The features the retired TypeScript backend refused and the Rust compiler implements.
 *
 * The oracle carried a `FLM1048` diagnostic for the surfaces it did not port: an
 * offset `@paginate` lost its whole pagination surface, and `...<List>_upsert` was
 * reported as an unknown fragment. There is one compiler now, so those documents
 * compile, and this is the test that keeps them compiling.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { resolveConfig, type FlammeConfig } from '../src/config.js';
import type { Diagnostic } from '../src/diagnostics.js';
import { generate } from '../src/generate.js';
import { createFixtureProject, type FixtureProject } from './fixtures.js';

const SCHEMA = `type Query {
  paged(offset: Int, limit: Int): [Move!]!
}
type Mutation { paged(offset: Int, limit: Int): [Move!]! }
type Move { id: ID! name: String! }
`;

/** An offset-paginated list field: the compiler emits its page surface. */
const OFFSET = `query Offset($limit: Int = 5) {
  paged(limit: $limit, offset: 0) @paginate(mode: Infinite, name: "Paged_Moves") { id name }
}`;

/** A list declared by a query and mutated by the `_upsert` spread. */
const LIST = `query Favorites { paged(limit: 2) @list(name: "Fav") { id name } }`;

/** The mutation whose spread the oracle rejected as an unknown fragment (FLM1001). */
const UPSERT = `mutation AddMove { paged(limit: 1) { ...Fav_upsert } }`;

const INCLUDE = ['src/**/*.gql'] as const;
const open: FixtureProject[] = [];

afterEach(async () => {
  await Promise.all(open.splice(0).map((project) => project.dispose()));
});

/** One compiled project: its diagnostics and a reader for its generated artifacts. */
interface Compiled {
  readonly diagnostics: readonly Diagnostic[];
  readonly artifact: (name: string) => Promise<string>;
}

/** Compiles one synthetic project. */
async function compile(
  files: Readonly<Record<string, string>>,
  extra: FlammeConfig,
): Promise<Compiled> {
  const project = await createFixtureProject({ 'server/schema.graphql': SCHEMA, ...files });
  open.push(project);
  const config = resolveConfig(
    { schemaPath: './server/schema.graphql', include: [...INCLUDE], ...extra },
    project.root,
  );
  const result = await generate(config, { update: true });
  return {
    diagnostics: result.diagnostics,
    artifact: (name) => readFile(join(config.runtimeDir, `artifacts/${name}.ts`), 'utf8'),
  };
}

describe('the Rust compiler implements what the TypeScript backend refused', () => {
  it('compiles offset pagination with its page surface and no backend-gap diagnostic', async () => {
    const compiled = await compile({ 'src/P.gql': OFFSET }, {});
    expect(compiled.diagnostics).toEqual([]);
    const source = await compiled.artifact('Offset');
    expect(source).toContain('"method": "offset"');
    expect(source).toContain('"paginated": false');
  });

  it('compiles the _upsert spread as a list operation', async () => {
    const compiled = await compile({ 'src/Favorites.gql': LIST, 'src/AddMove.gql': UPSERT }, {});
    expect(compiled.diagnostics).toEqual([]);
    const source = await compiled.artifact('AddMove');
    expect(source).toContain('"action": "upsert"');
  });
});

/**
 * `FLM1048`: the TypeScript backend refuses a feature only the Rust backend implements.
 *
 * The oracle exists to pin the artifact shape the shared corpus exercises, and everything outside
 * that corpus used to compile to a *weaker* document with no diagnostic on either side: an offset
 * `@paginate` lost its whole pagination surface (`refetch`, `pagination`, `updates`, the
 * `::paginated` key and the page variables), and `...<List>_upsert` was reported as an unknown
 * fragment by the oracle while the Rust compiler compiled it (`review-f4b`). A project that ends
 * up on the TypeScript compiler, either by `compiler: 'ts'` or through the plugin-driven fallback,
 * now gets a diagnostic that names the backend gap and the fix.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { resolveConfig, type FlammeConfig } from '../src/config.js';
import type { Diagnostic } from '../src/diagnostics.js';
import { generate } from '../src/generate.js';
import { createFixtureProject, type FixtureProject } from './fixtures.js';

/** `core:test-oracle` runs the TypeScript compiler, where the Rust backend cannot be selected. */
const IS_ORACLE = process.env['FLAMME_COMPILER'] === 'ts';

const SCHEMA = `type Query {
  paged(offset: Int, limit: Int): [Move!]!
}
type Mutation { paged(offset: Int, limit: Int): [Move!]! }
type Move { id: ID! name: String! }
`;

/** An offset-paginated list field: the Rust backend emits its page surface, the oracle cannot. */
const OFFSET = `query Offset($limit: Int = 5) {
  paged(limit: $limit, offset: 0) @paginate(mode: Infinite, name: "Paged_Moves") { id name }
}`;

/** A list declared by a query and mutated by the `_upsert` spread. */
const LIST = `query Favorites { paged(limit: 2) @list(name: "Fav") { id name } }`;

/** The mutation whose spread the oracle used to reject as an unknown fragment (FLM1001). */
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

/** Compiles one synthetic project with the backend the caller pins. */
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

describe('the TypeScript backend names the features it does not implement (FLM1048)', () => {
  it('refuses offset pagination instead of compiling it away', async () => {
    const compiled = await compile({ 'src/P.gql': OFFSET }, { compiler: 'ts' });
    const gaps = compiled.diagnostics.filter((entry) => entry.code === 'FLM1048');
    expect(gaps).toHaveLength(1);
    expect(gaps[0]?.severity).toBe('error');
    expect(gaps[0]?.message).toContain('Offset pagination is not implemented');
    expect(gaps[0]?.message).toContain('"paged"');
    expect(gaps[0]?.hint).toContain("compiler: 'rust'");
  });

  it('refuses the _upsert list operation instead of calling it an unknown fragment', async () => {
    const compiled = await compile(
      { 'src/Favorites.gql': LIST, 'src/AddMove.gql': UPSERT },
      { compiler: 'ts' },
    );
    const codes = compiled.diagnostics.map((entry) => entry.code);
    expect(codes).toContain('FLM1048');
    expect(codes).not.toContain('FLM1001');
    const gap = compiled.diagnostics.find((entry) => entry.code === 'FLM1048');
    expect(gap?.message).toContain('...Fav_upsert');
    expect(gap?.hint).toContain("compiler: 'rust'");
  });
});

describe.skipIf(IS_ORACLE)('the Rust backend compiles the same documents without FLM1048', () => {
  it('compiles offset pagination with its page surface and no backend-gap diagnostic', async () => {
    const compiled = await compile({ 'src/P.gql': OFFSET }, { compiler: 'rust' });
    expect(compiled.diagnostics).toEqual([]);
    const source = await compiled.artifact('Offset');
    expect(source).toContain('"method": "offset"');
    expect(source).toContain('"paginated": false');
  });

  it('compiles the _upsert spread as a list operation', async () => {
    const compiled = await compile(
      { 'src/Favorites.gql': LIST, 'src/AddMove.gql': UPSERT },
      { compiler: 'rust' },
    );
    expect(compiled.diagnostics).toEqual([]);
    const source = await compiled.artifact('AddMove');
    expect(source).toContain('"action": "upsert"');
  });
});

/**
 * `@paginate(name:)`, the four argument-shape diagnostics and offset pagination, through the real
 * compiler driver.
 *
 * **Rust only.** These are the surfaces the TypeScript oracle does not carry (the name's list
 * registration, the argument-shape diagnostics, the offset argument plan), so the suite is skipped
 * under `FLAMME_COMPILER=ts` (`moon run core:test-oracle`) and pins `compiler: 'rust'` so the normal
 * run never falls back to the oracle either. The IR itself is pinned by
 * `crates/flamme-core/tests/pagination.rs`; this suite proves the diagnostics and the emitted
 * artifact a project actually gets.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { resolveConfig, type FlammeConfig, type ResolvedConfig } from '../src/config.js';
import type { Diagnostic } from '../src/diagnostics.js';
import { generate } from '../src/generate.js';
import { createFixtureProject, type FixtureProject } from './fixtures.js';

/** `core:test-oracle` runs the TypeScript compiler; this surface is Rust-only. */
const IS_ORACLE = process.env['FLAMME_COMPILER'] === 'ts';

const SCHEMA = `type Query {
  moves(first: Int, after: String, last: Int, before: String): MoveConnection!
  movesOffset(offset: Int, limit: Int, first: Int): MoveConnection!
  paged(offset: Int, limit: Int): [Move!]!
  plain: [Move!]!
}
type MoveConnection { edges: [MoveEdge!]! pageInfo: PageInfo! }
type MoveEdge { cursor: String node: Move! }
type Move { id: ID! name: String! }
type PageInfo { hasNextPage: Boolean! hasPreviousPage: Boolean! startCursor: String endCursor: String }
`;

const INCLUDE = ['src/**/*.gql'] as const;
const open: FixtureProject[] = [];

afterEach(async () => {
  await Promise.all(open.splice(0).map((project) => project.dispose()));
});

/** One compiled project: its diagnostics, its resolved config and a reader for its artifacts. */
interface Compiled {
  readonly diagnostics: readonly Diagnostic[];
  readonly config: ResolvedConfig;
  readonly artifact: (name: string) => Promise<string>;
}

/** Compiles one synthetic project with the Rust backend. */
async function compile(
  files: Readonly<Record<string, string>>,
  extra: FlammeConfig = {},
): Promise<Compiled> {
  const project = await createFixtureProject({ 'server/schema.graphql': SCHEMA, ...files });
  open.push(project);
  const config = resolveConfig(
    {
      schemaPath: './server/schema.graphql',
      include: [...INCLUDE],
      // pinned: the oracle raises no diagnostic for a missing `name` and does not plan offset pages
      compiler: 'rust',
      ...extra,
    },
    project.root,
  );
  const result = await generate(config, { update: true });
  return {
    diagnostics: result.diagnostics,
    config,
    artifact: (name) => readFile(join(config.runtimeDir, `artifacts/${name}.ts`), 'utf8'),
  };
}

describe.skipIf(IS_ORACLE)('@paginate(name:) and offset pagination (Rust backend)', () => {
  it('enrols a named connection in the list system', async () => {
    const compiled = await compile({
      'src/Q.gql':
        'query Q { moves(first: 1) @paginate(name: "Moves_List") { edges { node { name } } } }',
    });
    expect(compiled.diagnostics).toEqual([]);
    const source = await compiled.artifact('Q');
    expect(source).toContain('"list": {');
    expect(source).toContain('"name": "Moves_List"');
    expect(source).toContain('"connection": true');
    expect(source).toContain('"type": "Move"');
    expect(source).toContain('"method": "cursor"');
  });

  it('warns when the name is missing, naming the fix, and still compiles', async () => {
    const compiled = await compile({
      'src/Q.gql': 'query Q { moves(first: 1) @paginate { edges { node { name } } } }',
    });
    expect(compiled.diagnostics.map((entry) => entry.code)).toEqual(['FLM1032']);
    expect(compiled.diagnostics[0]?.severity).toBe('warning');
    expect(compiled.diagnostics[0]?.message).toContain('has no "name"');
    expect(compiled.diagnostics[0]?.hint).toContain('...Moves_insert');
    // the document still compiles: it simply has no list spec to target from a mutation
    expect(await compiled.artifact('Q')).not.toContain('"list"');
  });

  it('rejects @list and @paginate on one field with Houdini’s message', async () => {
    const compiled = await compile({
      'src/Q.gql':
        'query Q { moves(first: 1) @paginate(name: "Moves_List") @list(name: "Other") { edges { node { name } } } }',
    });
    const error = compiled.diagnostics.find((entry) => entry.code === 'FLM1033');
    expect(error?.severity).toBe('error');
    expect(error?.message).toBe(
      "@list is unnecessary on a field annotated with @paginate, simply use the 'name' parameter on @paginate instead",
    );
  });

  it('reports each argument shape with its own code and a fix', async () => {
    const missing = await compile({
      'src/A.gql':
        'query A { moves @paginate(mode: Infinite, name: "A") { edges { node { name } } } }',
    });
    expect(missing.diagnostics.map((entry) => entry.code)).toEqual(['FLM1034']);
    expect(missing.diagnostics[0]?.message).toContain('add "first: 10"');

    const both = await compile({
      'src/B.gql':
        'query B { moves(first: 1, last: 1) @paginate(mode: Infinite, name: "B") { edges { node { name } } } }',
    });
    expect(both.diagnostics.map((entry) => entry.code)).toEqual(['FLM1035']);

    const noLimit = await compile({
      'src/C.gql': 'query C { paged(offset: 0) @paginate(mode: Infinite, name: "C") { name } }',
    });
    expect(noLimit.diagnostics.map((entry) => entry.code)).toEqual(['FLM1036']);

    const neither = await compile({
      'src/D.gql': 'query D { plain @paginate(mode: Infinite, name: "D") { name } }',
    });
    expect(neither.diagnostics.map((entry) => entry.code)).toEqual(['FLM1037']);

    // SinglePage exempts the cursor requirements, exactly as Houdini's guard does
    const single = await compile({
      'src/E.gql':
        'query E { moves @paginate(mode: SinglePage, name: "E") { edges { node { name } } } }',
    });
    expect(single.diagnostics).toEqual([]);
  });

  it('compiles an offset list with limit/offset variables, append updates and an offset refetch', async () => {
    const compiled = await compile({
      'src/P.gql':
        'query P($limit: Int = 5) { paged(limit: $limit, offset: 0) @paginate(mode: Infinite, name: "Paged_Moves") { name } }',
    });
    // FLM1048 is the TypeScript backend's own refusal of offset pagination; the Rust backend
    // compiles it, so no such diagnostic may appear here (`review-f4b`, quiet path)
    expect(compiled.diagnostics.map((entry) => entry.code)).not.toContain('FLM1048');
    expect(compiled.diagnostics).toEqual([]);
    const source = await compiled.artifact('P');
    expect(source).toContain('"method": "offset"');
    expect(source).toContain('"direction": "forward"');
    expect(source).toContain('"pageSize": 5');
    expect(source).toContain('"updates": [');
    expect(source).toContain('"append"');
    expect(source).toContain('"paginated": false');
    expect(source).toContain('"name": "Paged_Moves"');
    // the page variables are declared and the literal survives as the injected variable's default
    expect(source).toContain('paged(limit: $limit, offset: $offset)');
    expect(source).toContain('$offset: Int');
    expect(source).toContain('"offset": 0');
    // a list has no pageInfo to inject or read
    expect(source).not.toContain('pageInfo');
  });

  it('records the resolved mode for a bare @paginate', async () => {
    // The residual from the previous slice: a bare `@paginate` resolves to the
    // configured default (`Infinite`), and the artifact's recorded `directives` entry
    // has to name the same mode the `pagination` spec does.
    const compiled = await compile({
      'src/B.gql': 'query B { moves(first: 3) @paginate(name: "Bare_Moves") { edges { node { name } } } }',
    });
    expect(compiled.diagnostics).toEqual([]);
    const source = await compiled.artifact('B');
    expect(source).toContain('"mode": "Infinite"');
    expect(source).not.toContain('"mode": "SinglePage"');
  });

  it('reads the method from the value type even when the arguments look offset', async () => {
    const compiled = await compile({
      'src/M.gql':
        'query M { movesOffset(offset: 0, limit: 2) @paginate(mode: Infinite, name: "Moves") { edges { node { name } } } }',
    });
    // `movesOffset` returns a connection, so it is a *cursor* connection whose legal argument shape
    // happens to be offset; the arguments only supply the page size
    expect(compiled.diagnostics).toEqual([]);
    const source = await compiled.artifact('M');
    expect(source).toContain('"method": "cursor"');
    expect(source).toContain('"pageSize": 2');
    expect(source).toContain('"direction": "forward"');
  });
});

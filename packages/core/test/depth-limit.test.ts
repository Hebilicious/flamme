/**
 * The document depth limit.
 *
 * A selection set nested deeply enough overflows the native stack: the compiler
 * used to exit with SIGSEGV on a 700-deep document, which no `catch_unwind` can
 * catch. The compiler now refuses such a document with a diagnostic before any
 * recursive stage sees it, and every stage that can see an arbitrary document is
 * bounded by that limit or by the parser's own pre-parse ceiling.
 *
 * The Rust backend is the only one with a limit (the TypeScript oracle fails the
 * run with `FLM2005` when its own stack overflows), so the limit assertions skip
 * under `FLAMME_COMPILER=ts`; the "a deep document below the limit still compiles"
 * assertion runs on both backends, because it must hold for both.
 */

import { describe, expect, it } from 'vitest';

import { resolveConfig } from '../src/config.js';
import { generate } from '../src/generate.js';
import { nativeModuleBuilt } from '../src/native.js';
import type { CompilerPlugin } from '../src/plugins/host.js';
import { createFixtureProject } from './fixtures.js';

const IS_ORACLE = process.env['FLAMME_COMPILER'] === 'ts';

/** The depth limit the compiler documents (`crates/flamme-core/src/depth.rs`). */
const LIMIT = 128;

/** The nesting the parser refuses to descend into (`crates/flamme-core/src/depth.rs`). */
const PARSE_CEILING = 1024;

/** The schema the finding used: `User` recurses through `friends`. */
const SCHEMA = `type Query { me: User! }
type User { id: ID! friends: [User!]! }
`;

/**
 * `query Deep { me { friends { … id } } }` with exactly `depth` selection sets: the
 * operation's own set is the first, `me`'s the second, and each `friends` adds one.
 */
function deepDocument(depth: number): string {
  let body = 'id';
  for (let level = 2; level < depth; level += 1) {
    body = `friends { ${body} }`;
  }
  return `query Deep { me { ${body} } }\n`;
}

/** A project with one document of `depth` selection sets, plus its config. */
async function deepProject(
  depth: number,
  plugins: readonly CompilerPlugin[] = [],
): Promise<{
  root: string;
  config: ReturnType<typeof resolveConfig>;
  dispose: () => Promise<void>;
}> {
  const project = await createFixtureProject({
    'flamme.config.ts': `export default { schemaPath: './server/schema.graphql', include: ['src/**/*.gql'] }\n`,
    'server/schema.graphql': SCHEMA,
    'src/Deep.gql': deepDocument(depth),
  });
  const config = resolveConfig(
    { schemaPath: './server/schema.graphql', include: ['src/**/*.gql'], plugins },
    project.root,
  );
  return { root: project.root, config, dispose: async () => project.dispose() };
}

describe.skipIf(IS_ORACLE || !nativeModuleBuilt())(
  'the document depth limit (Rust backend)',
  () => {
    it('reports a diagnostic for a 700-deep document on the full run', async () => {
      const project = await deepProject(700);
      try {
        // The process must survive, which is the whole finding: a stack overflow is
        // not catchable, so the compiler has to stop before it recurses.
        const result = await generate(project.config);
        expect(result.backend).toBe('rust');
        const errors = result.diagnostics.filter((diagnostic) => diagnostic.severity === 'error');
        expect(errors.map((diagnostic) => diagnostic.code)).toEqual(['FLM1049']);
        const [diagnostic] = errors;
        expect(diagnostic?.message).toBe(
          `src/Deep.gql:1:1 the document "Deep" nests 700 selection sets deep; the compiler's limit is ${LIMIT}.`,
        );
        expect(diagnostic?.location).toEqual({
          file: 'src/Deep.gql',
          line: 1,
          column: 1,
          length: 1,
        });
        expect(diagnostic?.hint).toBe(
          `split the chain across fragments so no definition nests deeper than ${LIMIT} selection sets.`,
        );
        // The run failed before the IR, so it lands no tree.
        expect(result.written).toEqual([]);
        expect(result.artifacts).toEqual([]);
      } finally {
        await project.dispose();
      }
    }, 60_000);

    it('reports the same diagnostic on the change-set entry point', async () => {
      const project = await deepProject(700);
      try {
        // `files` selects the `compile` entry point (the caller walked and read the
        // project); `compileProject` is the walk. Both must be bounded.
        const result = await generate(project.config, { files: ['src/Deep.gql'] });
        expect(result.backend).toBe('rust');
        expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(['FLM1049']);
      } finally {
        await project.dispose();
      }
    }, 60_000);

    it('reports a parse diagnostic instead of crashing past the parser ceiling', async () => {
      const project = await deepProject(PARSE_CEILING + 500);
      try {
        const result = await generate(project.config);
        expect(result.backend).toBe('rust');
        const errors = result.diagnostics.filter((diagnostic) => diagnostic.severity === 'error');
        expect(errors.map((diagnostic) => diagnostic.code)).toEqual(['FLM1011']);
        expect(errors[0]?.message).toContain(`nests deeper than ${PARSE_CEILING} levels`);
      } finally {
        await project.dispose();
      }
    }, 60_000);
  },
);

describe('a deep document below the limit', () => {
  it(`compiles at exactly ${LIMIT} selection sets, with the IR and the cache serialized`, async () => {
    // A plugin with `beforeEmit` makes the request ask for the full IR, and a cache
    // makes it build and serialize the session state: the two response members that
    // recurse over the same tree.
    const probe: CompilerPlugin = { name: 'probe', beforeEmit: () => {} };
    const project = await deepProject(LIMIT, [probe]);
    try {
      const result = await generate(project.config, { cache: {} });
      expect(result.diagnostics).toEqual([]);
      expect(result.artifacts.map((artifact) => artifact.name)).toEqual(['Deep']);
      expect(result.written.length).toBeGreaterThan(0);
    } finally {
      await project.dispose();
    }
  }, 60_000);
});

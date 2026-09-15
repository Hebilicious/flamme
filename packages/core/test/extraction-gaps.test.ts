/**
 * The extraction gaps the Rust compiler closed, one describe per gap: the oxc
 * semantic pass the oracle ran, a `<script src>` target the walk did not discover,
 * a CDATA section in an SFC, a lone surrogate escape in a template, and the
 * extensionless page-module probe against a configured document extension.
 *
 * Every case drives `generate()` through the shared harness, so it asserts what a
 * project sees: the code, the message and the location of the diagnostic, and
 * whether the document compiled. The messages are the ones the TypeScript oracle
 * reported, except where the oracle's own behaviour was wrong (the page-module
 * probe) or where it aborted the run (an escape past U+10FFFF).
 */

import { describe, expect, it } from 'vitest';

import type { Diagnostic } from '../src/diagnostics.js';
import { compileFixture, type CompiledFixture } from './harness.js';

const SCHEMA = `type Query { species(id: Int!): Species, search(term: String!): [Species!]! }
type Species { id: ID! name: String! }
`;

/** The one import every fixture's documents need. */
const IMPORT = "import { graphql } from '$flamme'\n";

/** One fixture's files, with the schema every case compiles against. */
function project(files: Readonly<Record<string, string>>): Record<string, string> {
  return { 'schema.graphql': SCHEMA, ...files };
}

/** `file:line:column` for one diagnostic. */
function at(diagnostic: Diagnostic | undefined): string {
  const location = diagnostic?.location;
  return `${location?.file ?? '?'}:${location?.line ?? '?'}:${location?.column ?? '?'}`;
}

/** The `(code, location, message)` triples of one run, for an exact comparison. */
function reported(compiled: CompiledFixture): readonly string[] {
  return compiled.diagnostics.map(
    (diagnostic) => `${diagnostic.code} ${at(diagnostic)} ${diagnostic.message}`,
  );
}

describe('the oxc semantic pass', () => {
  it('rejects a script with a duplicate lexical declaration', async () => {
    const compiled = await compileFixture(
      project({
        'src/A.ts': `${IMPORT}const a = 1;\nconst a = 2;\nexport const q = graphql\`query A { species(id: 1) { id } }\`\n`,
      }),
    );
    expect(reported(compiled)).toEqual([
      'FLM1011 src/A.ts:1:1 src/A.ts: cannot parse the script block: Identifier `a` has already been declared (2:7)',
    ]);
    expect(compiled.artifacts.map((artifact) => artifact.name)).toEqual([]);
    await compiled.dispose();
  });

  it('rejects a script with a top-level break', async () => {
    const compiled = await compileFixture(
      project({
        'src/A.ts': `${IMPORT}break;\nexport const q = graphql\`query A { species(id: 1) { id } }\`\n`,
      }),
    );
    expect(reported(compiled)).toEqual([
      'FLM1011 src/A.ts:1:1 src/A.ts: cannot parse the script block: Illegal break statement (2:1)',
    ]);
    await compiled.dispose();
  });

  it('reports the same failure for a component script block', async () => {
    const compiled = await compileFixture(
      project({
        'src/Comp.vue': `<script setup lang="ts">\n${IMPORT}const a = 1;\nconst a = 2;\nconst frag = graphql\`fragment C on Species { id }\`\n</script>\n`,
      }),
    );
    expect(reported(compiled)).toEqual([
      'FLM1011 src/Comp.vue:1:25 src/Comp.vue: cannot parse the script block: Identifier `a` has already been declared (3:7)',
    ]);
    await compiled.dispose();
  });

  it('counts the position in characters when the script holds astral text', async () => {
    const compiled = await compileFixture(
      project({
        'src/A.ts': `const s = '😀😀';\nconst a = 1;\nconst a = 2;\n`,
      }),
    );
    expect(reported(compiled)).toEqual([
      'FLM1011 src/A.ts:1:1 src/A.ts: cannot parse the script block: Identifier `a` has already been declared (2:7)',
    ]);
    await compiled.dispose();
  });

  it('still accepts a script the semantic pass has nothing to say about', async () => {
    const compiled = await compileFixture(
      project({
        'src/A.ts': `${IMPORT}export const q = graphql\`query A { species(id: 1) { id } }\`\n`,
      }),
    );
    expect(compiled.diagnostics).toEqual([]);
    expect(compiled.documents.map((document) => document.name)).toEqual(['A']);
    await compiled.dispose();
  });
});

describe('a <script src="…"> target the walk did not discover', () => {
  it('is read from disk and compiled', async () => {
    // `src/Comp.ts` is excluded by `include`, so the walk hands the extraction only
    // the component; the oracle reads the target itself, and so does the port.
    const compiled = await compileFixture(
      project({
        'src/Comp.vue':
          '<script lang="ts" src="./Comp.ts"></script>\n<template><div /></template>\n',
        'src/Comp.ts': `${IMPORT}export const frag = graphql\`fragment CompFields on Species { id }\`\n`,
        'src/Page.gql': 'query Page { search(term: "x") { ...CompFields } }\n',
      }),
      { include: ['src/**/*.{vue,gql}'] },
    );
    expect(compiled.diagnostics).toEqual([]);
    expect(compiled.documents.map((document) => document.name).toSorted()).toEqual([
      'CompFields',
      'Page',
    ]);
    expect(compiled.artifact('CompFields')).toContain('CompFields');
    await compiled.dispose();
  });

  it('reports a target that cannot be read the way node reports it', async () => {
    const compiled = await compileFixture(
      project({
        'src/Comp.vue':
          '<script lang="ts" src="./Nope.ts"></script>\n<template><div /></template>\n',
      }),
    );
    const diagnostic = compiled.diagnostics.find((entry) => entry.code === 'FLM1011');
    expect(diagnostic?.message).toMatch(
      /^src\/Comp\.vue: cannot read <script src="\.\/Nope\.ts">: ENOENT: no such file or directory, open '.*\/src\/Nope\.ts'$/,
    );
    expect({
      file: diagnostic?.location.file,
      line: diagnostic?.location.line,
      column: diagnostic?.location.column,
    }).toEqual({ file: 'src/Comp.vue', line: 1, column: 35 });
    await compiled.dispose();
  });
});

describe('a CDATA section in a single file component', () => {
  it('is reported at the sequence in template content', async () => {
    const compiled = await compileFixture(
      project({ 'src/Comp.vue': '<template>\n  <![CDATA[ x ]]>\n</template>\n' }),
    );
    expect(reported(compiled)).toEqual([
      'FLM1011 src/Comp.vue:2:3 src/Comp.vue: cannot parse the single file component: CDATA section is allowed only in XML context.',
    ]);
    await compiled.dispose();
  });

  it('is reported outside a template too', async () => {
    const compiled = await compileFixture(
      project({ 'src/Comp.vue': '<script setup lang="ts"></script>\n<![CDATA[ y ]]>\n' }),
    );
    expect(reported(compiled)).toEqual([
      'FLM1011 src/Comp.vue:2:1 src/Comp.vue: cannot parse the single file component: CDATA section is allowed only in XML context.',
    ]);
    await compiled.dispose();
  });

  it('is accepted in SVG content, which is an XML context', async () => {
    const compiled = await compileFixture(
      project({
        'src/Comp.vue':
          '<script setup lang="ts"></script>\n<template>\n  <svg><![CDATA[ x ]]></svg>\n</template>\n',
      }),
    );
    expect(compiled.diagnostics).toEqual([]);
    await compiled.dispose();
  });

  it('is raw text inside a script or style block', async () => {
    const compiled = await compileFixture(
      project({
        'src/Comp.vue': `${IMPORT}<script setup lang="ts">\nconst label = '<![CDATA['\n</script>\n<template>\n  <style><![CDATA[ .a {} ]]></style>\n</template>\n`,
      }),
    );
    expect(compiled.diagnostics).toEqual([]);
    await compiled.dispose();
  });
});

describe('a lone surrogate escape in a template', () => {
  it('fails to lex inside a string argument', async () => {
    const compiled = await compileFixture(
      project({
        'src/A.ts': `${IMPORT}export const q = graphql\`query A { search(term: "\\uD83D") { id } }\`\n`,
      }),
    );
    expect(reported(compiled)).toEqual([
      'FLM1011 src/A.ts:2:50 src/A.ts:2:50 cannot parse the document: Syntax Error: Invalid character within String: U+D83D.',
    ]);
    await compiled.dispose();
  });

  it('fails to lex outside a string, where the surrogate is a token of its own', async () => {
    const compiled = await compileFixture(
      project({
        'src/A.ts': `${IMPORT}export const q = graphql\`query A { \\uD83D }\`\n`,
      }),
    );
    expect(reported(compiled)).toEqual([
      'FLM1011 src/A.ts:2:36 src/A.ts:2:36 cannot parse the document: Syntax Error: Invalid character: U+D83D.',
    ]);
    await compiled.dispose();
  });

  it('accepts a surrogate pair written as two escapes', async () => {
    const compiled = await compileFixture(
      project({
        'src/A.ts': `${IMPORT}export const q = graphql\`query A { search(term: "\\uD83D\\uDE00") { id } }\`\n`,
      }),
    );
    expect(compiled.diagnostics).toEqual([]);
    expect(compiled.documents.map((document) => document.name)).toEqual(['A']);
    await compiled.dispose();
  });

  it('reports an escape past U+10FFFF instead of silently dropping its backslash', async () => {
    // `String.fromCodePoint(0x110000)` throws, and the TypeScript compiler aborted
    // the whole run on it. The port keeps the escape as written, so the document
    // fails to lex: a diagnostic, and never a different document.
    const compiled = await compileFixture(
      project({
        'src/A.ts': `${IMPORT}export const q = graphql\`query A { search(term: "\\u{110000}") { id } }\`\n`,
      }),
    );
    expect(reported(compiled)).toEqual([
      'FLM1011 src/A.ts:2:50 src/A.ts:2:50 cannot parse the document: Syntax Error: Invalid Unicode escape sequence: "\\u{110000}".',
    ]);
    expect(compiled.artifacts.map((artifact) => artifact.name)).toEqual([]);
    await compiled.dispose();
  });
});

describe('the page-module probe for a configured document extension', () => {
  it('resolves an extensionless import to a .gqlx document', async () => {
    const compiled = await compileFixture(
      project({
        'src/pages/index/+page.ts': "import Q from './Q'\nexport const Page = Q\n",
        'src/pages/index/Q.gqlx': 'query Index { species(id: 1) { id } }\n',
      }),
      {
        include: ['src/**/*.{gql,graphql,ts,tsx,vue,gqlx}'],
        routing: { documentExtensions: ['.gql', '.graphql', '.gqlx'] },
      },
    );
    expect(compiled.diagnostics).toEqual([]);
    expect(compiled.documents.map((document) => document.name)).toEqual(['Index']);
    await compiled.dispose();
  });

  it('still resolves an extensionless import to a .gql document', async () => {
    const compiled = await compileFixture(
      project({
        'src/pages/index/+page.ts': "import Q from './Q'\nexport const Page = Q\n",
        'src/pages/index/Q.gql': 'query Index { species(id: 1) { id } }\n',
      }),
    );
    expect(compiled.diagnostics).toEqual([]);
    expect(compiled.documents.map((document) => document.name)).toEqual(['Index']);
    await compiled.dispose();
  });
});

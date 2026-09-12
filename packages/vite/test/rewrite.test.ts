import { analyzeVueSfc } from '@houdini-vue/core';
import { TraceMap, originalPositionFor } from '@jridgewell/trace-mapping';
import { describe, expect, it } from 'vitest';

import { createArtifactIndex, documentNameOf } from '../src/indexes.js';
import { rewriteFile } from '../src/rewrite.js';

import { index, record } from './helpers/fixtures.js';

const APP = '/app/src/App.vue';

/** Reads a sourcemap position back to the original line/column. */
function trace(map: { toString(): string }, line: number, column: number) {
  return originalPositionFor(new TraceMap(map.toString()), { line, column });
}

describe('documentNameOf', () => {
  it('reads an operation name', () => {
    expect(documentNameOf('query Info($id: Int!) {\n  species(id: $id) { id }\n}')).toBe('Info');
  });

  it('reads a fragment name', () => {
    expect(documentNameOf('fragment SpriteInfo on Species { id }')).toBe('SpriteInfo');
  });

  it('ignores comments and leading whitespace', () => {
    expect(documentNameOf('\n# query NotThis\nquery Real { id }')).toBe('Real');
  });

  it('returns undefined for an anonymous operation', () => {
    expect(documentNameOf('{ species { id } }')).toBeUndefined();
  });
});

describe('rewriteFile: .ts tagged template', () => {
  const source = [
    "import { graphql } from '$houdini-vue'",
    '',
    'const query = graphql`query Info {',
    '  species { id }',
    '}`',
    '',
    'const after = 1',
    '',
  ].join('\n');

  it('replaces the tag with the artifact import and keeps every line number', () => {
    const result = rewriteFile(source, {
      filename: '/app/src/main.ts',
      relativePath: 'src/main.ts',
      index: index('Info'),
    });

    expect(result.changed).toBe(true);
    // The appended imports share the first line on purpose: an inserted line
    // would shift every mapped position after it (review C3).
    expect(result.code).toBe(
      [
        "import Info from '$houdini-vue/artifacts/Info';import { graphql } from '$houdini-vue'",
        '',
        'const query = Info',
        '',
        'const after = 1',
        '',
      ].join('\n'),
    );
    expect(result.documents).toEqual([
      { name: 'Info', local: 'Info', surface: 'tag', blockIndex: undefined },
    ]);

    if (result.map === undefined) {
      throw new Error('expected a sourcemap');
    }
    // `const after` is original line 7; the two tag lines that disappeared move
    // it up to generated line 5, and the map says exactly that.
    expect(trace(result.map, 5, 0)).toMatchObject({ line: 7, column: 0 });
  });

  it('reuses an existing binding from the barrel instead of re-importing', () => {
    const withImport = [
      "import { graphql, Info } from '$houdini-vue'",
      '',
      'const query = graphql`query Info {',
      '  species { id }',
      '}`',
      '',
    ].join('\n');

    const result = rewriteFile(withImport, {
      filename: '/app/src/main.ts',
      relativePath: 'src/main.ts',
      index: index('Info'),
    });

    expect(result.code).toBe(
      [
        "import { graphql, Info } from '$houdini-vue'",
        '',
        'const query = Info',
        '',
      ].join('\n'),
    );
  });

  it('aliases when the document name is already taken', () => {
    const collision = [
      "import { graphql } from '$houdini-vue'",
      '',
      'const Info = 1',
      'const query = graphql`query Info {',
      '  species { id }',
      '}`',
      '',
    ].join('\n');

    const result = rewriteFile(collision, {
      filename: '/app/src/main.ts',
      relativePath: 'src/main.ts',
      index: index('Info'),
    });

    expect(result.code).toContain("import Info$artifact from '$houdini-vue/artifacts/Info'");
    expect(result.code).toContain('const query = Info$artifact');
    expect(result.documents[0]?.local).toBe('Info$artifact');
  });

  it('rewrites both the tagged template and the graphql() call form', () => {
    const both = [
      "import { graphql } from '$houdini-vue'",
      'const a = graphql`query Info {',
      '  species { id }',
      '}`',
      "const b = graphql('query Other { species { name } }')",
      '',
    ].join('\n');

    const result = rewriteFile(both, {
      filename: '/app/src/main.ts',
      relativePath: 'src/main.ts',
      index: createArtifactIndex([record('Info'), record('Other')]),
    });

    expect(result.code).toContain('const a = Info');
    expect(result.code).toContain('const b = Other');
    expect(result.documents.map((entry) => entry.name)).toEqual(['Info', 'Other']);
  });

  it('leaves unbound graphql tags alone', () => {
    const unbound = ['const query = graphql`query Info {', '  species { id }', '}`', ''].join(
      '\n',
    );

    const result = rewriteFile(unbound, {
      filename: '/app/src/main.ts',
      relativePath: 'src/main.ts',
      index: index('Info'),
    });

    expect(result.changed).toBe(false);
    expect(result.code).toBe(unbound);
    expect(result.map).toBeUndefined();
  });

  it('rewrites a .gql import specifier to the artifact module', () => {
    const withImport = [
      "import Info from './Info.gql'",
      'export const query = Info',
      '',
    ].join('\n');

    const result = rewriteFile(withImport, {
      filename: '/app/src/routes/+page.ts',
      relativePath: 'src/routes/+page.ts',
      index: createArtifactIndex([
        record('Info', { file: '/app/src/routes/Info.gql', source: 'src/routes/Info.gql' }),
      ]),
    });

    expect(result.code).toBe(
      ["import Info from '$houdini-vue/artifacts/Info'", 'export const query = Info', ''].join(
        '\n',
      ),
    );
  });
});

describe('rewriteFile: <script setup> in a .vue file', () => {
  const source = [
    '<template>',
    '  <div>{{ species }}</div>',
    '</template>',
    '',
    '<script setup lang="ts">',
    "import { graphql } from '$houdini-vue'",
    '',
    'const query = graphql`query Info {',
    '  species { id }',
    '}`',
    '',
    'const after = 1',
    '</script>',
    '',
  ].join('\n');

  it('rewrites the script, keeps the template and maps past the document', () => {
    const result = rewriteFile(source, {
      filename: APP,
      relativePath: 'src/App.vue',
      index: index('Info'),
      analyze: analyzeVueSfc,
    });

    expect(result.code).toContain('  <div>{{ species }}</div>');
    expect(result.code).toContain("import Info from '$houdini-vue/artifacts/Info'");
    expect(result.code).not.toContain('graphql`query Info');
    expect(result.code).toContain('const query = Info');
    // The document disappears, so the trailing statement moves up four lines;
    // it was line 12 in the original file.
    const afterLine = result.code.split('\n').findIndex((line) => line.startsWith('const after'));
    expect(afterLine).toBeGreaterThan(-1);

    if (result.map === undefined) {
      throw new Error('expected a sourcemap');
    }
    expect(trace(result.map, afterLine + 1, 0)).toMatchObject({ line: 12, column: 0 });
    // The template must still map to itself.
    expect(trace(result.map, 2, 2)).toMatchObject({ line: 2, column: 2 });
  });

  it('rewrites documents in <script setup> and <script> in one pass', () => {
    const twoBlocks = [
      '<script setup lang="ts">',
      "import { graphql } from '$houdini-vue'",
      'const setup = graphql`query SetupQuery { species { id } }`',
      '</script>',
      '',
      '<script lang="ts">',
      "import { graphql } from '$houdini-vue'",
      'const plain = graphql`query PlainQuery { species { name } }`',
      '</script>',
      '',
    ].join('\n');

    const result = rewriteFile(twoBlocks, {
      filename: APP,
      relativePath: 'src/App.vue',
      index: createArtifactIndex([record('SetupQuery'), record('PlainQuery')]),
      analyze: analyzeVueSfc,
    });

    expect(result.code).toContain('const setup = SetupQuery');
    expect(result.code).toContain('const plain = PlainQuery');
    expect(result.documents.map((entry) => entry.name)).toEqual(['SetupQuery', 'PlainQuery']);
  });
});

describe('rewriteFile: <gql> blocks', () => {
  const source = [
    '<template>',
    '  <div />',
    '</template>',
    '',
    '<script setup lang="ts">',
    'const after = 1',
    '</script>',
    '',
    '<gql>',
    'query Info {',
    '  species { id }',
    '}',
    '</gql>',
    '',
  ].join('\n');

  it('appends a block import served by our own virtual module', () => {
    const result = rewriteFile(source, {
      filename: APP,
      relativePath: 'src/App.vue',
      index: index('Info'),
      analyze: analyzeVueSfc,
    });

    expect(result.changed).toBe(true);
    expect(result.code).toContain(
      "import Info from '/app/src/App.vue?vue&type=gql&index=0'",
    );
    expect(result.code).toContain('<gql>');
    expect(result.documents).toEqual([
      { name: 'Info', local: 'Info', surface: 'gql-block', blockIndex: 0 },
    ]);
  });

  it('reuses an existing typed import and serves no duplicate', () => {
    const typed = [
      '<script setup lang="ts">',
      "import { Info } from '$houdini-vue'",
      'const after = 1',
      '</script>',
      '',
      '<gql>query Info { species { id } }</gql>',
      '',
    ].join('\n');

    const result = rewriteFile(typed, {
      filename: APP,
      relativePath: 'src/App.vue',
      index: index('Info'),
      analyze: analyzeVueSfc,
    });

    expect(result.code).not.toContain('?vue&type=gql');
    expect(result.documents).toEqual([
      { name: 'Info', local: 'Info', surface: 'gql-block', blockIndex: 0 },
    ]);
  });

  it('handles several <gql> blocks, not just the first', () => {
    const two = [
      '<script setup lang="ts">',
      'const after = 1',
      '</script>',
      '<gql>query First { species { id } }</gql>',
      '<gql>query Second { species { name } }</gql>',
      '',
    ].join('\n');

    const result = rewriteFile(two, {
      filename: APP,
      relativePath: 'src/App.vue',
      index: createArtifactIndex([record('First'), record('Second')]),
      analyze: analyzeVueSfc,
    });

    expect(result.code).toContain('?vue&type=gql&index=0');
    expect(result.code).toContain('?vue&type=gql&index=1');
    expect(result.documents.map((entry) => entry.blockIndex)).toEqual([0, 1]);
  });

  it('adds a script block when the component has none', () => {
    const templateOnly = ['<template>', '  <div />', '</template>', '', '<gql>query Info { species { id } }</gql>', ''].join(
      '\n',
    );

    const result = rewriteFile(templateOnly, {
      filename: APP,
      relativePath: 'src/App.vue',
      index: index('Info'),
      analyze: analyzeVueSfc,
    });

    expect(result.code).toContain('<script setup>');
    expect(result.code).toContain("import Info from '/app/src/App.vue?vue&type=gql&index=0'");
    expect(result.documents[0]?.name).toBe('Info');
  });
});

describe('rewriteFile: skip paths', () => {
  it('leaves a tag whose document has no artifact', () => {
    const source = [
      "import { graphql } from '$houdini-vue'",
      'const a = graphql`query Unknown { id }`',
      '',
    ].join('\n');

    const result = rewriteFile(source, {
      filename: '/app/src/main.ts',
      relativePath: 'src/main.ts',
      index: index('Info'),
    });

    expect(result.changed).toBe(false);
    expect(result.code).toBe(source);
  });

  it('leaves a .gql import whose file has no artifact', () => {
    const source = ["import X from './Unknown.gql'", ''].join('\n');

    const result = rewriteFile(source, {
      filename: '/app/src/main.ts',
      relativePath: 'src/main.ts',
      index: index('Info'),
    });

    expect(result.changed).toBe(false);
  });

  it('leaves a <gql> block whose document has no artifact', () => {
    const source = [
      '<script setup lang="ts">',
      'const a = 1',
      '</script>',
      '<gql>query Unknown { id }</gql>',
      '',
    ].join('\n');

    const result = rewriteFile(source, {
      filename: APP,
      relativePath: 'src/App.vue',
      index: index('Info'),
      analyze: analyzeVueSfc,
    });

    expect(result.documents).toEqual([]);
    expect(result.blocks).toEqual([{ index: 0, name: 'Unknown', empty: false }]);
  });

  it('imports a document once when two surfaces need it', () => {
    const source = [
      '<script setup lang="ts">',
      "import { graphql } from '$houdini-vue'",
      'const a = graphql`query Info { species { id } }`',
      '</script>',
      '<gql>query Info { species { name } }</gql>',
      '',
    ].join('\n');

    const result = rewriteFile(source, {
      filename: APP,
      relativePath: 'src/App.vue',
      index: index('Info'),
      analyze: analyzeVueSfc,
    });

    expect(result.code.match(/import Info from/g)).toHaveLength(1);
  });

  it('escapes to a second alias when the first candidate is taken', () => {
    const source = [
      "import { graphql } from '$houdini-vue'",
      'const Info = 1',
      'const Info$artifact = 2',
      'const a = graphql`query Info { species { id } }`',
      '',
    ].join('\n');

    const result = rewriteFile(source, {
      filename: '/app/src/main.ts',
      relativePath: 'src/main.ts',
      index: index('Info'),
    });

    expect(result.code).toContain("import Info$artifact$ from '$houdini-vue/artifacts/Info'");
    expect(result.documents[0]?.local).toBe('Info$artifact$');
  });

  it('ignores type-only and default imports from the barrel', () => {
    const source = [
      "import type { Info } from '$houdini-vue'",
      "import Other from '$houdini-vue'",
      "import { graphql } from '$houdini-vue'",
      'const a = graphql`query Info { species { id } }`',
      '',
    ].join('\n');

    const result = rewriteFile(source, {
      filename: '/app/src/main.ts',
      relativePath: 'src/main.ts',
      index: index('Info'),
    });

    // A type-only import still occupies the name in the source text, so the
    // rewrite is conservative and binds its own local instead of reusing it.
    expect(result.code).toContain("from '$houdini-vue/artifacts/Info'");
    expect(result.code).toContain('const a = Info$artifact');
  });

  it('reads the language of a .tsx file', () => {
    const source = [
      "import { graphql } from '$houdini-vue'",
      'export const a = graphql`query Info { species { id } }`',
      '',
    ].join('\n');

    const result = rewriteFile(source, {
      filename: '/app/src/main.tsx',
      relativePath: 'src/main.tsx',
      index: index('Info'),
    });

    expect(result.code).toContain('export const a = Info');
  });
});

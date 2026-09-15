import { analyzeVueSfc } from '@flamme/core';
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
    "import { graphql } from '$flamme'",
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
        "import Info from '$flamme/artifacts/Info';import { graphql } from '$flamme'",
        '',
        'const query = Info',
        '',
        'const after = 1',
        '',
      ].join('\n'),
    );
    expect(result.documents).toEqual([{ name: 'Info', local: 'Info', surface: 'tag' }]);

    if (result.map === undefined) {
      throw new Error('expected a sourcemap');
    }
    // `const after` is original line 7; the two tag lines that disappeared move
    // it up to generated line 5, and the map says exactly that.
    expect(trace(result.map, 5, 0)).toMatchObject({ line: 7, column: 0 });
  });

  it('reuses an existing binding from the barrel instead of re-importing', () => {
    const withImport = [
      "import { graphql, Info } from '$flamme'",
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
        "import { graphql, Info } from '$flamme'",
        '',
        'const query = Info',
        '',
      ].join('\n'),
    );
  });

  it('aliases when the document name is already taken', () => {
    const collision = [
      "import { graphql } from '$flamme'",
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

    expect(result.code).toContain("import Info$artifact from '$flamme/artifacts/Info'");
    expect(result.code).toContain('const query = Info$artifact');
    expect(result.documents[0]?.local).toBe('Info$artifact');
  });

  it('rewrites both the tagged template and the graphql() call form', () => {
    const both = [
      "import { graphql } from '$flamme'",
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
      ["import Info from '$flamme/artifacts/Info'", 'export const query = Info', ''].join(
        '\n',
      ),
    );
  });

  it('rewrites a .graphql import specifier the same way, by default', () => {
    const withImport = [
      "import Info from './Info.graphql'",
      'export const query = Info',
      '',
    ].join('\n');

    const result = rewriteFile(withImport, {
      filename: '/app/src/routes/+page.ts',
      relativePath: 'src/routes/+page.ts',
      index: createArtifactIndex([
        record('Info', { file: '/app/src/routes/Info.graphql', source: 'src/routes/Info.graphql' }),
      ]),
    });

    expect(result.code).toBe(
      ["import Info from '$flamme/artifacts/Info'", 'export const query = Info', ''].join('\n'),
    );
  });

  it('leaves a narrowed extension alone and rewrites an added one', () => {
    const mixed = [
      "import Info from './Info.graphql'",
      "import Extra from './Extra.graphqls'",
      '',
    ].join('\n');
    const artifacts = createArtifactIndex([
      record('Info', { file: '/app/src/routes/Info.graphql', source: 'src/routes/Info.graphql' }),
      record('Extra', {
        file: '/app/src/routes/Extra.graphqls',
        source: 'src/routes/Extra.graphqls',
      }),
    ]);

    // narrowed to `.gql`: a `.graphql` specifier is not a document import any more
    const narrowed = rewriteFile(mixed, {
      filename: '/app/src/routes/+page.ts',
      relativePath: 'src/routes/+page.ts',
      index: artifacts,
      documentExtensions: ['.gql'],
    });
    expect(narrowed.changed).toBe(false);
    expect(narrowed.code).toBe(mixed);

    // extended with `.graphqls`: both the default pair and the added extension are rewritten
    const extended = rewriteFile(mixed, {
      filename: '/app/src/routes/+page.ts',
      relativePath: 'src/routes/+page.ts',
      index: artifacts,
      documentExtensions: ['.gql', '.graphql', '.graphqls'],
    });
    expect(extended.code).toBe(
      [
        "import Info from '$flamme/artifacts/Info'",
        "import Extra from '$flamme/artifacts/Extra'",
        '',
      ].join('\n'),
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
    "import { graphql } from '$flamme'",
    '',
    'const query = graphql`fragment Info on Species {',
    '  id',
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
    expect(result.code).toContain("import Info from '$flamme/artifacts/Info'");
    expect(result.code).not.toContain('graphql`fragment Info');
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
      "import { graphql } from '$flamme'",
      'const setup = graphql`fragment SetupQuery on Species { id }`',
      '</script>',
      '',
      '<script lang="ts">',
      "import { graphql } from '$flamme'",
      'const plain = graphql`fragment PlainQuery on Species { name }`',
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

describe('rewriteFile: skip paths', () => {
  it('leaves a tag whose document has no artifact', () => {
    const source = [
      "import { graphql } from '$flamme'",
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

  it('leaves an anonymous document alone', () => {
    const source = [
      "import { graphql } from '$flamme'",
      'const a = graphql`{ species { id } }`',
      '',
    ].join('\n');

    const result = rewriteFile(source, {
      filename: '/app/src/main.ts',
      relativePath: 'src/main.ts',
      index: index('Info'),
    });

    expect(result.changed).toBe(false);
    expect(result.documents).toEqual([]);
  });

  it('imports a document once when two tags need it', () => {
    const source = [
      '<script setup lang="ts">',
      "import { graphql } from '$flamme'",
      'const a = graphql`fragment Info on Species { id }`',
      'const b = graphql`fragment Info on Species { name }`',
      '</script>',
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
      "import { graphql } from '$flamme'",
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

    expect(result.code).toContain("import Info$artifact$ from '$flamme/artifacts/Info'");
    expect(result.documents[0]?.local).toBe('Info$artifact$');
  });

  it('ignores type-only and default imports from the barrel', () => {
    const source = [
      "import type { Info } from '$flamme'",
      "import Other from '$flamme'",
      "import { graphql } from '$flamme'",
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
    expect(result.code).toContain("from '$flamme/artifacts/Info'");
    expect(result.code).toContain('const a = Info$artifact');
  });

  it('reads the language of a .tsx file', () => {
    const source = [
      "import { graphql } from '$flamme'",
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

describe('rewriteFile: the usePageQuery import of a route component', () => {
  /** A page whose only import from the router entry is the composable. */
  const page = [
    '<template>{{ data }}</template>',
    '',
    '<script setup lang="ts">',
    "import { usePageQuery } from '@flamme/router/auto'",
    'const { data } = usePageQuery()',
    '</script>',
    '',
  ].join('\n');

  it('rewrites the import to the record module the compiler generated', () => {
    const result = rewriteFile(page, {
      filename: '/app/src/pages/[id].vue',
      relativePath: 'src/pages/[id].vue',
      index: index(),
      pageQueryRecord: '$flamme/records/_id_',
    });

    expect(result.changed).toBe(true);
    expect(result.code).toBe(page.replace("'@flamme/router/auto'", "'$flamme/records/_id_'"));
    // the call site itself is untouched: `usePageQuery()` still takes no argument
    expect(result.code).toContain('const { data } = usePageQuery()');
  });

  it('leaves the import alone without a record (a file that is not a route component)', () => {
    const result = rewriteFile(page, {
      filename: '/app/src/components/Panel.vue',
      relativePath: 'src/components/Panel.vue',
      index: index(),
    });

    expect(result.changed).toBe(false);
    expect(result.code).toBe(page);
  });

  it('moves only usePageQuery when the file imports other names too', () => {
    const source = [
      '<script setup lang="ts">',
      "import { createFlammeRouter, usePageQuery, type RouteQueryHandle } from '@flamme/router/auto'",
      'const { data } = usePageQuery()',
      'const handle: RouteQueryHandle<unknown> | undefined = undefined',
      'console.log(createFlammeRouter, handle)',
      '</script>',
      '',
    ].join('\n');

    const result = rewriteFile(source, {
      filename: '/app/src/pages/index.vue',
      relativePath: 'src/pages/index.vue',
      index: index(),
      pageQueryRecord: '$flamme/records/index',
    });

    expect(result.code).toBe(
      source.replace(
        "import { createFlammeRouter, usePageQuery, type RouteQueryHandle } from '@flamme/router/auto'",
        "import { createFlammeRouter, type RouteQueryHandle } from '@flamme/router/auto'" +
          ";import { usePageQuery } from '$flamme/records/index'",
      ),
    );
  });

  it('keeps the statement-level `type` of a type-only import', () => {
    // `import type { usePageQuery }` is a type-only statement: the rewrite moves the
    // name to the record module, and the `type` has to travel with it, or the import
    // becomes a value import of a module the file never loads.
    const all = [
      '<script setup lang="ts">',
      "import type { usePageQuery } from '@flamme/router/auto'",
      'type Data = ReturnType<typeof usePageQuery>',
      '</script>',
      '',
    ].join('\n');
    const result = rewriteFile(all, {
      filename: '/app/src/pages/index.vue',
      relativePath: 'src/pages/index.vue',
      index: index(),
      pageQueryRecord: '$flamme/records/index',
    });
    expect(result.code).toBe(
      all.replace(
        "import type { usePageQuery } from '@flamme/router/auto'",
        "import type { usePageQuery } from '$flamme/records/index'",
      ),
    );

    // and the names that stay keep it too
    const kept = [
      '<script setup lang="ts">',
      "import type { usePageQuery, RouteQueryHandle } from '@flamme/router/auto'",
      'type Data = ReturnType<typeof usePageQuery>',
      'const handle: RouteQueryHandle<unknown> | undefined = undefined',
      'void handle',
      '</script>',
      '',
    ].join('\n');
    const split = rewriteFile(kept, {
      filename: '/app/src/pages/index.vue',
      relativePath: 'src/pages/index.vue',
      index: index(),
      pageQueryRecord: '$flamme/records/index',
    });
    expect(split.code).toBe(
      kept.replace(
        "import type { usePageQuery, RouteQueryHandle } from '@flamme/router/auto'",
        "import type { RouteQueryHandle } from '@flamme/router/auto'" +
          ";import type { usePageQuery } from '$flamme/records/index'",
      ),
    );
  });

  it('keeps the local alias of an aliased import and is idempotent', () => {
    const source = [
      '<script setup lang="ts">',
      "import { usePageQuery as useQuery } from '@flamme/router'",
      'const { data } = useQuery()',
      '</script>',
      '',
    ].join('\n');

    const result = rewriteFile(source, {
      filename: '/app/src/pages/index.vue',
      relativePath: 'src/pages/index.vue',
      index: index(),
      pageQueryRecord: '$flamme/records/index',
    });
    expect(result.code).toBe(
      source.replace(
        "import { usePageQuery as useQuery } from '@flamme/router'",
        "import { usePageQuery as useQuery } from '$flamme/records/index'",
      ),
    );

    // a second pass over the rewritten source changes nothing
    const again = rewriteFile(result.code, {
      filename: '/app/src/pages/index.vue',
      relativePath: 'src/pages/index.vue',
      index: index(),
      pageQueryRecord: '$flamme/records/index',
    });
    expect(again.changed).toBe(false);
  });
});

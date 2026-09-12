import { describe, expect, it } from 'vitest';

import { scanBlock } from '../src/index.js';

/** Scans one standalone block at file offset 0. */
function scan(code: string, lang: 'ts' | 'tsx' = 'ts') {
  return scanBlock({
    code,
    file: '/app/src/a.ts',
    relativePath: 'src/a.ts',
    offset: 0,
    source: code,
    lang,
  });
}

describe('scanBlock range recovery', () => {
  it('recovers a graphql() call with a string literal', () => {
    const code = `import { graphql } from '$houdini-vue'\nconst a = graphql('query Info { id }')\n`;
    const result = scan(code);

    expect(result.ranges).toHaveLength(1);
    expect(result.ranges[0]).toMatchObject({ kind: 'call', form: 'string', text: 'query Info { id }' });
    const range = result.ranges[0];
    expect(code.slice(range?.start, range?.end)).toBe("graphql('query Info { id }')");
  });

  it('recovers a graphql() call whose argument spans lines', () => {
    const code = "import { graphql } from '$houdini-vue'\nconst a = graphql(\n  `query Info { id }`\n)\n";
    const result = scan(code);

    expect(result.ranges).toHaveLength(1);
    expect(result.ranges[0]?.kind).toBe('call');
    expect(result.ranges[0]?.form).toBe('template');
    const range = result.ranges[0];
    expect(code.slice(range?.start, range?.end)).toBe('graphql(\n  `query Info { id }`\n)');
  });

  it('documents the GraphQL<`…`> gap: core reports no candidate at all', () => {
    // §4.3 step 3 lists `GraphQL<\`…\`>` as a document surface, but
    // `scanCode` in @houdini-vue/core extracts nothing for it, so there is no
    // artifact to bind and the rewrite has nothing to replace. Pinned here so a
    // core fix shows up as a failure of this test.
    const code = 'type A = GraphQL<`query Info { id }`>\n';

    expect(scan(code).ranges).toEqual([]);
  });

  it('keeps the range correct when the document contains an escape', () => {
    const code = ["import { graphql } from '$houdini-vue'", 'const a = graphql`query Info {', '  x(arg: "a\\\\b")', '}`', ''].join('\n');
    const result = scan(code);

    expect(result.ranges).toHaveLength(1);
    const range = result.ranges[0];
    expect(code.slice(range?.start, range?.end)).toBe(code.slice(code.indexOf('graphql`')).trimEnd());
  });

  it('leaves a parenthesised tag alone instead of emitting broken code', () => {
    const code = "import { graphql } from '$houdini-vue'\nconst a = (graphql)`query Info { id }`\n";
    const result = scan(code);

    expect(result.ranges).toEqual([]);
  });

  it('reports interpolation as HV1011 and yields no range', () => {
    const code = "import { graphql } from '$houdini-vue'\nconst a = graphql(`query Info { ${field} }`)\n";
    const result = scan(code);

    expect(result.ranges).toEqual([]);
    expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toContain('HV1011');
  });

  it('collects .gql import specifier ranges for both quote styles', () => {
    const code = ['import Info from "./Info.gql"', "import Other from './Other.gql'", ''].join('\n');
    const result = scan(code);

    expect(result.imports).toHaveLength(2);
    const [first, second] = result.imports;
    expect(code.slice(first?.start, first?.end)).toBe('./Info.gql');
    expect(code.slice(second?.start, second?.end)).toBe('./Other.gql');
  });

  it('scans a tsx block', () => {
    const code = "import { graphql } from '$houdini-vue'\nconst a = graphql('query Info { id }')\nexport const b = <div />\n";
    const result = scan(code, 'tsx');

    expect(result.ranges).toHaveLength(1);
  });

  it('scans at a non-zero block offset', () => {
    const file = [
      '<script>',
      "import { graphql } from '$houdini-vue'",
      'const a = graphql`query Info { id }`',
      '</script>',
      '',
    ].join('\n');
    const offset = file.indexOf("import { graphql }");
    const code = file.slice(offset, file.indexOf('</script>'));
    const result = scanBlock({
      code,
      file: '/app/src/App.vue',
      relativePath: 'src/App.vue',
      offset,
      source: file,
      lang: 'js',
    });

    expect(result.ranges).toHaveLength(1);
    const range = result.ranges[0];
    expect(file.slice(range?.start, range?.end)).toBe('graphql`query Info { id }`');
  });
});

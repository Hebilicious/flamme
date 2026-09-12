/**
 * The Oxc-specific halves of extraction: the structural AST visit, the
 * `TemplateElement`/`Literal` span-to-offset conversion, and the degradation path
 * for a script the parser rejects.
 *
 * The parser swap is only safe if offsets stay *character* offsets into the file
 * text: the compiler's diagnostics and the Vite plugin's rewrite both slice the
 * original source with them (`research/extraction-and-vite.md` A.1, A.5). Byte
 * offsets and character offsets diverge exactly at multi-byte characters, so the
 * cases below put emoji before the document, inside it, and inside a string
 * literal argument, and use CRLF line endings (`\r\n` is two characters but one
 * line terminator).
 */

import { describe, expect, it } from 'vitest';

import { scanCode, walkAst, type ScanResult } from '../src/extract.js';

const IMPORT = "import { graphql } from '$flamme'\n";

/** Scans a whole file (`offset` 0). */
function scan(code: string, lang: 'js' | 'jsx' | 'ts' | 'tsx' = 'ts'): ScanResult {
  return scanCode(code, '/src/A.ts', 'src/A.ts', 0, code, lang);
}

/** The file text a candidate's span covers: the document exactly as written. */
function written(code: string, candidate: ScanResult['candidates'][number]): string {
  return code.slice(
    candidate.sourceOffsets[0] ?? -1,
    candidate.sourceOffsets[candidate.text.length] ?? -1,
  );
}

describe('Oxc span-to-offset conversion', () => {
  it('keeps character offsets when multi-byte text precedes the document', () => {
    const code = `${IMPORT}const label = '😀😀';\nexport const q = graphql\`query Emoji { emoji }\`\n`;
    const result = scan(code);
    expect(result.diagnostics).toEqual([]);
    const candidate = result.candidates[0];
    expect(candidate).toBeDefined();
    if (candidate === undefined) {
      return;
    }
    expect(candidate.text).toBe('query Emoji { emoji }');
    // The document starts exactly where `indexOf` finds it.
    const start = code.indexOf('query Emoji');
    expect(candidate.offset).toBe(start);
    expect(candidate.sourceOffsets[0]).toBe(start);
    // A UTF-8 byte offset would be later: each emoji is two UTF-16 units but four
    // bytes, so the two conventions are distinguishable on this input.
    const emoji = code.slice(0, start).split('😀').length - 1;
    expect(emoji).toBe(2);
    expect(Buffer.byteLength(code.slice(0, start))).toBe(start + 2 * emoji);
    expect(written(code, candidate)).toBe('query Emoji { emoji }');
  });

  it('maps every produced character of a multi-byte document back to the file', () => {
    const document = 'query Emoji { field(arg: "😀") }';
    const code = `${IMPORT}export const q = graphql\`${document}\`\n`;
    const candidate = scan(code).candidates[0];
    expect(candidate?.text).toBe(document);
    if (candidate === undefined) {
      return;
    }
    // Every character of `raw` maps to its own offset in the file (an astral
    // character to each of its two units), and the last entry is the offset just
    // past the document's last source character.
    expect(candidate.sourceOffsets).toHaveLength(document.length + 1);
    for (let index = 0; index < document.length; index += 1) {
      expect(code[candidate.sourceOffsets[index] ?? 0]).toBe(document[index]);
    }
    expect(candidate.sourceOffsets[document.length]).toBe(candidate.offset + document.length);
    expect(written(code, candidate)).toBe(document);
  });

  it('cooks CRLF to LF while keeping every source offset in the file', () => {
    const raw = 'query Crlf {\r\n  field\r\n}';
    const code = `${IMPORT}export const q = graphql\`${raw}\`\r\n`;
    const candidate = scan(code).candidates[0];
    expect(candidate?.text).toBe('query Crlf {\n  field\n}');
    if (candidate === undefined) {
      return;
    }
    const start = code.indexOf(raw);
    expect(candidate.offset).toBe(start);
    // The span is the template content exactly as written, CRLF included.
    expect(written(code, candidate)).toBe(raw);
    expect(candidate.sourceOffsets[candidate.text.length]).toBe(start + raw.length);
    // A cooked `\n` is mapped to the `\n` of the `\r\n` pair it came from, so the
    // line's first character still maps to the file's own character.
    const line = candidate.text.indexOf('\n') + 1;
    expect(candidate.text[line]).toBe(' ');
    expect(code[candidate.sourceOffsets[line] ?? 0]).toBe(' ');
    expect(code[(candidate.sourceOffsets[line] ?? 0) - 2]).toBe('\r');
  });

  it('keeps offsets of an escaped template aligned with the file', () => {
    const raw = 'query T { a(b: "\\`") }';
    const code = `${IMPORT}export const q = graphql\`${raw}\`\n`;
    const candidate = scan(code).candidates[0];
    expect(candidate?.text).toBe('query T { a(b: "`") }');
    if (candidate === undefined) {
      return;
    }
    // The cooked text is one character shorter than its source: the escape cooks
    // to one character, mapped at the backslash, and the span still covers the
    // escape sequence exactly.
    expect(candidate.sourceOffsets[candidate.text.length]).toBe(candidate.offset + raw.length);
    expect(written(code, candidate)).toBe(raw);
    const tick = candidate.text.indexOf('`');
    expect(candidate.text.length).toBe(raw.length - 1);
    expect(code[candidate.sourceOffsets[tick] ?? 0]).toBe('\\');
  });

  it('reads a string-literal argument with escapes and multi-byte text', () => {
    const raw = 'query S { a(b: "\\u00e9😀") }';
    const code = `${IMPORT}export const q = graphql('${raw}')\n`;
    const candidate = scan(code).candidates[0];
    expect(candidate?.text).toBe('query S { a(b: "é😀") }');
    if (candidate === undefined) {
      return;
    }
    // A `\uXXXX` escape cooks to one character mapped at its backslash.
    expect(code[candidate.sourceOffsets[candidate.text.indexOf('é')] ?? 0]).toBe('\\');
    expect(candidate.text).not.toBe(raw);
    // The literal's span excludes both quotes: it starts after the opening quote
    // and the final offset is the closing quote itself, so the Vite rewrite can
    // replace exactly the text between them.
    const openQuote = code.indexOf("'query S");
    const closeQuote = code.indexOf("')");
    expect(code[openQuote]).toBe("'");
    expect(code[closeQuote]).toBe("'");
    expect(candidate.offset).toBe(openQuote + 1);
    expect(candidate.sourceOffsets[candidate.text.length]).toBe(closeQuote);
  });
});

describe('Oxc AST shapes the walker has to visit', () => {
  it('walks an Oxc-shaped node in source order and ignores its spans', () => {
    const seen: string[] = [];
    walkAst(
      {
        type: 'Program',
        start: 0,
        end: 12,
        sourceType: 'module',
        body: [
          {
            type: 'ExpressionStatement',
            start: 0,
            end: 4,
            expression: { type: 'Identifier', start: 0, end: 1, name: 'a' },
          },
          { type: 'EmptyStatement', start: 5, end: 6 },
        ],
      },
      (node) => {
        seen.push(node.type);
      },
    );
    expect(seen).toEqual(['Program', 'ExpressionStatement', 'Identifier', 'EmptyStatement']);
  });

  it('finds the type-argument form, `as const` and parenthesised tags and calls', () => {
    const code = [
      IMPORT,
      'export const a = graphql<DocumentNode>`query A { x }`',
      'export const b = graphql(`query B { x }`) as const',
      'export const c = (graphql)`query C { x }`',
      "export const d = (graphql)('query D { x }')",
      '',
    ].join('\n');
    const names = scan(code).candidates.map((candidate) => candidate.text);
    expect(names).toEqual(['query A { x }', 'query B { x }', 'query C { x }', 'query D { x }']);
  });

  it('reports the type-reference form for properties and aliases, and ignores a bare reference', () => {
    const code = [
      IMPORT,
      'export interface A { q: GraphQL<`query T1 { x }`> }',
      'export type B = GraphQL<`query T2 { x }`>',
      'export interface C { q: GraphQL }',
      'export type D = GraphQL',
      '',
    ].join('\n');
    const result = scan(code, 'tsx');
    expect(result.candidates).toEqual([]);
    expect(result.diagnostics.map((entry) => entry.code)).toEqual(['FLM1022', 'FLM1022']);
    // Both point at the declaration's own start, not at the document.
    const lineOf = (needle: string): number => code.slice(0, code.indexOf(needle)).split('\n').length;
    expect(result.diagnostics.map((entry) => entry.location.line)).toEqual([
      lineOf('export interface A'),
      lineOf('export type B'),
    ]);
  });

  it('parses .js and .jsx blocks with the JSX flavour', () => {
    const js = `${IMPORT}export const a = graphql\`query FromJs { x }\`\n`;
    const jsx = `${IMPORT}export const B = () => <div>{graphql('query FromJsx { x }')}</div>\n`;
    const jsWithJsx = `${IMPORT}export const C = () => <div>{graphql\`query FromJsJsx { x }\`}</div>\n`;
    expect(scan(js, 'js').candidates.map((candidate) => candidate.text)).toEqual(['query FromJs { x }']);
    expect(scan(jsx, 'jsx').candidates.map((candidate) => candidate.text)).toEqual([
      'query FromJsx { x }',
    ]);
    // JSX in a `.js` block has to keep parsing: the old plugin set enabled `jsx`
    // for `.js` as well, and Oxc only parses JSX under its `jsx`/`tsx` languages.
    expect(scan(jsWithJsx, 'js').candidates.map((candidate) => candidate.text)).toEqual([
      'query FromJsJsx { x }',
    ]);
  });

  it('leaves documents in comments and string literals alone', () => {
    const code = [
      IMPORT,
      '// graphql`query Nope { x }`',
      'export const a = "graphql`query Nope2 { x }`"',
      'export const b = /graphql`query Nope3 { x }`/',
      '',
    ].join('\n');
    expect(scan(code).candidates).toEqual([]);
  });
});

describe('a script the parser rejects degrades to a diagnostic', () => {
  it('reports FLM1011 instead of throwing and extracts nothing', () => {
    const code = 'export const a = graphql`query A { x }`\nconst = 1\n';
    expect(() => scan(code)).not.toThrow();
    const result = scan(code);
    expect(result.candidates).toEqual([]);
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]?.code).toBe('FLM1011');
    expect(result.diagnostics[0]?.severity).toBe('error');
    expect(result.diagnostics[0]?.message).toContain('cannot parse the script block');
    expect(result.diagnostics[0]?.location).toEqual({
      file: 'src/A.ts',
      line: 1,
      column: 1,
      length: 1,
    });
  });

  it('rejects the early errors Babel rejected while parsing', () => {
    // Babel performed these checks inline; Oxc needs its semantic pass for them,
    // and the extraction contract ("a script that cannot parse is reported") keeps
    // them errors rather than silently extracting from a broken block.
    for (const code of ['let x = 1; let x = 2;\n', 'break;\n', 'with (a) {}\n']) {
      const result = scan(code);
      expect(result.candidates).toEqual([]);
      expect(result.diagnostics[0]?.message).toContain('cannot parse the script block');
    }
  });

  it('reports interpolation with the documented message and no candidate', () => {
    const code = `${IMPORT}export const a = graphql\`query A { x\${id} }\`\n`;
    const result = scan(code);
    expect(result.candidates).toEqual([]);
    expect(result.diagnostics[0]?.message).toBe(
      'src/A.ts: graphql`…` must be a static string; interpolation is not supported.',
    );
  });
});

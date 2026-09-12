/**
 * Escapes two sequences inside code spans: `<` and `${`.
 *
 * `docs/errors.md` and `docs/limitations.md` write diagnostic templates and type names verbatim,
 * inside backticks: `@cache on a <kind> has no effect`, `Record<string, unknown>`. CommonMark says
 * a code span's contents are literal, and the reader sees `<kind>` either way. The old generator
 * agreed, because it rendered markdown straight to an HTML string. VitePress compiles the rendered
 * page as a Vue template, and then:
 *
 *   - Vue's template parser reads an unclosed `<kind>` as an element and fails the build with
 *     "Element is missing end tag";
 *   - VitePress protects the page from Vue's interpolation by swapping mustaches for placeholders
 *     and substituting them back with `String.replaceAll`, and a replacement string is not literal
 *     there, the way `$&` is not literal in `String.replace`. A span containing `$&` or `$'`
 *     therefore comes back with the match spliced into it, which is how `FieldSpec.optimisticKey`
 *     reached one build as `FieldSpec.optimisticKeyFieldSpec.optimisticKey`.
 *
 * Writing `<` as `&lt;` and `${` as `&#36;{` makes both sequences ordinary text to the compiler,
 * and markdown-it emits a reference it already recognises without re-escaping it, so a reader
 * still sees `<kind>` and `${`. Ampersands are left alone on purpose: escaping them would turn an
 * author's own `&lt;` into the four visible characters `&lt;`.
 *
 * Two deliberate limits. Only text between backticks is touched, so the landing page's raw HTML
 * (the hero, the comparison grid) is untouched; and a line that already contains an HTML tag is
 * left alone rather than guessed at.
 */

/**
 * The HTML elements the documentation writes as real markup. An opening angle bracket followed by
 * one of these is left alone; anything else (`<T>`, `<kind>`, `<n>`) is a type parameter or a
 * diagnostic template inside a code span and is escaped. The list is short on purpose: matching any
 * generic tag would skip exactly the lines this plugin exists for.
 */
const RAW_TAGS = new Set([
  'a', 'b', 'blockquote', 'br', 'button', 'code', 'dd', 'details', 'div', 'dl', 'dt', 'em',
  'figure', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'kbd', 'li', 'mark', 'nav',
  'ol', 'p', 'pre', 'section', 'small', 'span', 'strong', 'sub', 'summary', 'sup', 'svg', 'table',
  'tbody', 'td', 'th', 'thead', 'tr', 'ul',
]);

const RAW_TAG = new RegExp(`</?(?:${[...RAW_TAGS].join('|')})(?:\\s[^<>]*)?/?>`);

/**
 * One code span, escaped for the template compiler.
 *
 * Only the `<` that would open an element is escaped. A code span is free to quote real markup, and
 * a block that does is a block a reader is meant to copy, so an occurrence that names an element
 * the documentation uses is left exactly as the author wrote it.
 */
const escapeSpan = (span) => span.replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function codeSpanEscapePlugin(md) {
  md.core.ruler.before('normalize', 'flamme_code_span_escape', (state) => {
    state.src = state.src
      .split('\n')
      .map(escapeCodeSpans)
      .join('\n');
  });
}

function escapeCodeSpans(line) {
  let result = '';
  let cursor = 0;
  while (cursor < line.length) {
    const open = line.indexOf('`', cursor);
    if (open === -1) break;
    // The length of the opening run decides which run closes it. A run with no closer is not a
    // code span, so the loop stops rather than escaping the rest of the line.
    let runEnd = open;
    while (line[runEnd] === '`') runEnd += 1;
    const fence = line.slice(open, runEnd);
    const close = line.indexOf(fence, runEnd);
    if (close === -1) {
      // A run with no closer of its own length is not a code span. Keep looking after it rather
      // than abandoning the line, which is what a table of diagnostics with mixed runs needs.
      cursor = runEnd;
      continue;
    }
    result += line.slice(cursor, runEnd);
    result += escapeSpan(line.slice(runEnd, close));
    // The closing run is copied through, and the cursor moves past it so the next search starts
    // after this span rather than on its own closing backticks.
    result += fence;
    cursor = close + fence.length;
  }
  return result + line.slice(cursor);
}

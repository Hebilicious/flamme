/**
 * Escapes the two sequences Vue's template compiler reads as expressions.
 *
 * This is the one VitePress limitation the port ran into, and it is worth stating plainly. The
 * rendered markdown is compiled as a Vue template. VitePress wraps the rendered page in `v-pre` so
 * that markdown content is not read as Vue, but that protection does not reach everything:
 *
 *   - a raw HTML block (the landing page's `<div>` grids) is hoisted verbatim, and its contents
 *     ARE compiled, so `{{ errors[0] }}` in a quoted template becomes a real interpolation;
 *   - text inside a code block is compiled as text, and `${...}` in a quoted template literal is
 *     read as an interpolation inside a template literal.
 *
 * Both reach a reader as a build failure (`_ctx.errors` is undefined at render time) or, worse, as
 * silently corrupted prose. The fix is the one Vue's own documentation gives for text that must
 * survive compilation: write the sequence as a character reference. `&#123;{` and `&#36;{` reach
 * the compiler as ordinary text and reach the reader as `{{` and `${`.
 *
 * The escaping is applied to the highlighted HTML of every code block and to every raw HTML block,
 * outside their tags: a character reference inside an attribute would change the attribute, and
 * the text between tags is exactly what a reader sees.
 */

/** Tags, so the text between them can be escaped without touching attributes. */
const TAG = /<[^>]*>/g;

/**
 * What Vue's compiler reads as an expression or an element.
 *
 * `{{` opens an interpolation, `${` opens a template literal, and a `<` that is not the start of
 * an element the documentation writes is read as an unclosed tag.
 */
const INTERPOLATION = [/\{\{/g, '&#123;{'];
const TEMPLATE_LITERAL = [/\$\{/g, '&#36;{'];
const ANGLED = [/<(?![a-zA-Z/])/g, '&lt;'];

export function escapeText(html) {
  let result = '';
  let cursor = 0;
  TAG.lastIndex = 0;
  let match = TAG.exec(html);
  const escape = (text) =>
    text
      .replace(INTERPOLATION[0], INTERPOLATION[1])
      .replace(TEMPLATE_LITERAL[0], TEMPLATE_LITERAL[1])
      .replace(ANGLED[0], ANGLED[1]);
  while (match !== null) {
    result += escape(html.slice(cursor, match.index));
    result += match[0];
    cursor = match.index + match[0].length;
    match = TAG.exec(html);
  }
  return result + escape(html.slice(cursor));
}

/**
 * The markdown-it plugin for raw HTML blocks.
 *
 * A `core` rule, so it runs once per page over the finished token stream. Code blocks are escaped
 * by the fence renderer instead, because it is the one that produces their HTML.
 */
export function escapeBlocksPlugin(md) {
  md.core.ruler.push('flamme_escape_blocks', (state) => {
    for (const token of state.tokens) {
      if (token.type !== 'html_block' && token.type !== 'html_inline') continue;
      token.content = escapeText(token.content);
    }
  });
}

/**
 * The one page that is raw HTML.
 *
 * `markdown.html` is off so that prose quoting `<Name>` or `<gql src="...">` stays prose. The
 * landing page is the exception: its hero, comparison grid, step list and package cards are
 * `<div>` wrappers around markdown, and escaping them would print the markup at the reader. So for
 * `index.md` and only there, markdown-it's `html` option is turned on for the length of the parse.
 *
 * markdown-it reads the option while it parses, so the switch is two core rules around the parse:
 * one before `block`, which is when html blocks and inline tags are recognised, and one after
 * `inline`, which is when the last of them has been read. Both rules are synchronous, so the
 * option cannot be seen in the on state by another page - no page is parsed during that window.
 */
export function landingPageHtmlPlugin(md, { page = 'index.md' } = {}) {
  const isLandingPage = (state) =>
    (state.env?.relativePath ?? '').replace(/\\/g, '/') === page;

  md.core.ruler.before('block', 'flamme_landing_html_on', (state) => {
    if (!isLandingPage(state)) return;
    state.__flammeHtml = md.options.html;
    md.options.html = true;
  });

  md.core.ruler.after('inline', 'flamme_landing_html_off', (state) => {
    if (state.__flammeHtml === undefined) return;
    md.options.html = state.__flammeHtml;
    delete state.__flammeHtml;
  });
}

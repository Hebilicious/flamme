/**
 * The `:::` container tokenizer, in the repository.
 *
 * markdown-it does not ship one and VitePress bundles its copy privately, so a plugin loaded
 * from `docs/.vitepress` cannot reach it. This is a small implementation of the same token
 * shape, which is all the site's plugins need: a `container_<name>_open` / `container_<name>_close`
 * pair with the info string on the opening token, the body tokenized with the same parser, and
 * `nesting` set the way markdown-it's own renderers expect.
 *
 * It is deliberately a subset of the upstream rule: `:` is the only marker, three or more of
 * them open a block, a bare `:::` on its own line closes it, and an unclosed block is closed by
 * the end of its parent. Anything more (marker characters, custom closers) would be machinery
 * the documentation does not use.
 */

/**
 * Registers one container.
 *
 * `validate` receives the info string (everything after the marker) and decides whether this
 * container claims the block; returning false lets the next block rule try, which is what keeps
 * `::: diagram` from being read as a callout titled "diagram".
 */
export function container(md, name, { validate, render }) {
  const marker = ':';
  const minMarkers = 3;

  function tokenize(state, startLine, endLine, silent) {
    const start = state.bMarks[startLine] + state.tShift[startLine];
    const max = state.eMarks[startLine];
    if (state.src.charCodeAt(start) !== marker.charCodeAt(0)) return false;

    let pos = start + 1;
    while (pos <= max && state.src[pos] === marker) pos += 1;
    const markerCount = pos - start;
    if (markerCount < minMarkers) return false;

    const params = state.src.slice(pos, max);
    if (!validate(params, state.src.slice(start, pos))) return false;
    if (silent) return true;

    let nextLine = startLine;
    while (!(nextLine >= endLine)) {
      nextLine += 1;
      const lineStart = state.bMarks[nextLine];
      const lineMax = state.eMarks[nextLine];
      // A non-empty line that is less indented than the container ends it, which is what keeps a
      // container inside a list item from swallowing the lines after the list.
      if (lineStart < lineMax && state.sCount[nextLine] < state.blkIndent) break;
      const markerStart = lineStart + state.tShift[nextLine];
      if (state.src.charCodeAt(markerStart) !== marker.charCodeAt(0)) continue;
      if (state.sCount[nextLine] - state.blkIndent >= 4) continue;
      let close = markerStart + 1;
      while (close <= lineMax && state.src[close] === marker) close += 1;
      if (close - markerStart < markerCount) continue;
      if (state.skipSpaces(close) < lineMax) continue;
      // A closing marker is bare. `::: example` inside a container opens a nested block and must
      // not close the outer one, or the nested block's fences are swallowed as body text.
      if (state.src[close] !== undefined && state.src[close] !== '\n' && state.src[close] !== '\r') {
        continue;
      }
      break;
    }

    const parentType = state.parentType;
    const lineMax = state.lineMax;
    state.parentType = 'container';
    // Keeps lazy continuation from running past the closing marker.
    state.lineMax = nextLine;

    const open = state.push(`container_${name}_open`, 'div', 1);
    open.markup = state.src.slice(start, pos);
    open.block = true;
    open.info = params;
    open.map = [startLine, nextLine];

    state.md.block.tokenize(state, startLine + 1, nextLine);

    const close = state.push(`container_${name}_close`, 'div', -1);
    close.markup = marker;
    close.block = true;

    state.parentType = parentType;
    state.lineMax = lineMax;
    state.line = nextLine + 1;
    return true;
  }

  md.block.ruler.before('fence', `container_${name}`, tokenize, {
    alt: ['paragraph', 'reference', 'blockquote', 'list'],
  });
  md.renderer.rules[`container_${name}_open`] = render;
  md.renderer.rules[`container_${name}_close`] = render;
}

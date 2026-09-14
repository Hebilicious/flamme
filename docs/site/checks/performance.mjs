/**
 * Compiler performance and the banner inventory: the measured numbers, not an estimate, and the
 * rule that no page may offer a compiler rewrite as the answer to the measured latency. The banner
 * inventory itself is asserted by the `.flamme/` example checks in `site.mjs`.
 */

import { OWNED_PAGES } from './harness.mjs';

/**
 * One page: no Rust port is offered as the answer to the measured latency. `run` asserts the
 * "Go compiler" half separately, and `parity.html` is exempt from both: that page's matrix names
 * Houdini's Go compiler and Relay's Rust compiler as facts about those projects, not as a port this
 * project offers. The exemption is the page's, not the assertion's: every other page is still swept.
 */
export const rustPage = (h, name) => {
  h.ok(`${name}: no Rust port is offered`, !/\bRust\b/i.test(h.articleText(name)));
};

export function run(h) {
  const { PAGES, decoded, articleText, has, ok, section } = h;
  section('compiler performance and the banner (served)');
  // The two corpora and what an edit costs on each.
  const gs = decoded('getting-started.html');
  const archText = articleText('architecture.html');
  has('getting-started: the incremental tick is measured', gs, '112-147 ms');
  has('getting-started: the full-run figure is given for contrast', gs, '271-336 ms');
  has('getting-started: the residue is named', gs, 'still whole-project');
  has('getting-started: the tree is byte-identical either way', gs, 'byte-identical cold and incremental');
  has('architecture: the reuse rule is stated', archText, 'Extraction keeps one record per source file');
  has('architecture: the edit cost is measured', archText, '112 ms min / 147 ms median');
  has('architecture: the full-run cost is measured', archText, '271 ms min / 336 ms median');
  has('architecture: the Pokedex row names eight documents', archText, 'the Pokedex (8 documents)');
  has('architecture: the compiler share of the loop is stated', archText, 'against an 8.4-11.8 s');
  has('getting-started: the banner inventory names the four files that cannot carry it', gs, 'Four files in the tree cannot hold that line');
  for (const file of ['manifest.json', 'persisted.json', 'tsconfig.json', 'schema.graphql']) {
    has(`getting-started: the banner exception ${file} is in the inventory`, gs, `<code>${file}</code>`);
  }
  // No page may offer a compiler rewrite as the answer to the measured latency.
  for (const page of PAGES) {
    const name = page.file.replace(/\.md$/, '.html');
    if (OWNED_PAGES.has(name)) continue;
    // The comparison page names other clients' compilers (Houdini's Go, Relay's Rust) in its
    // matrix, so it is exempt from the Rust sweep exactly as it is from the "Go compiler" one below.
    if (name === 'parity.html') continue;
    rustPage(h, name);
  }
  for (const name of ['architecture.html', 'getting-started.html']) {
    ok(
      `${name}: no compiler rewrite is offered`,
      !/Go compiler/i.test(articleText(name)),
      'a compiler port is named as an option',
    );
  }
}

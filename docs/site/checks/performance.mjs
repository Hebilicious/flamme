/**
 * Compiler performance and the banner inventory: the measured numbers, not an estimate, and the
 * rule that no page may offer a compiler rewrite as the answer to the measured latency. The banner
 * inventory itself is asserted by the `.flamme/` example checks in `site.mjs`.
 */

export function run({ PAGES, decoded, articleText, has, ok, section }) {
  section('compiler performance and the banner (served)');
  // The two corpora and what an edit costs on each.
  const gs = decoded('getting-started.html');
  const archText = articleText('architecture.html');
  has('getting-started: the incremental tick is measured', gs, '145-190 ms');
  has('getting-started: the full-run figure is given for contrast', gs, '549 ms');
  has('getting-started: the residue is named', gs, 'still whole-project');
  has('getting-started: the tree is byte-identical either way', gs, 'byte-identical cold and incremental');
  has('architecture: the reuse rule is stated', archText, 'Extraction keeps one record per source file');
  has('architecture: the edit cost is measured', archText, '145-190 ms');
  has('architecture: the full-run cost is measured', archText, '549 ms');
  has('architecture: the compiler share of the loop is stated', archText, 'against a 9-11 s');
  has('getting-started: the banner inventory names the four files that cannot carry it', gs, 'Four files in the tree cannot hold that line');
  for (const file of ['manifest.json', 'persisted.json', 'tsconfig.json', 'schema.graphql']) {
    has(`getting-started: the banner exception ${file} is in the inventory`, gs, `<code>${file}</code>`);
  }
  // No page may offer a compiler rewrite as the answer to the measured latency. `parity.html` is
  // exempt from the "Go compiler" half: that phrase is Houdini's column in the matrix, not an offer.
  for (const page of PAGES) {
    const name = page.file.replace(/\.md$/, '.html');
    const text = articleText(name);
    ok(`${name}: no Rust port is offered`, !/\bRust\b/i.test(text));
  }
  for (const name of ['architecture.html', 'getting-started.html']) {
    ok(
      `${name}: no compiler rewrite is offered`,
      !/Go compiler/i.test(articleText(name)),
      'a compiler port is named as an option',
    );
  }
}

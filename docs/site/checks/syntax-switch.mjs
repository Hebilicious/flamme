/**
 * The syntax switch: ONE control per page, in the nav bar, driving the panels-only groups in the
 * content. The counts run over the raw HTML, the group shapes over the content only, and the demo
 * page's own hand-written example is read as a code block.
 */

export function run({ PAGES, read, contentOf, decode, decoded, count, has, ok, section }) {
  section('the syntax switch (served)');
  // ONE control for the whole site, in the nav bar, and panels-only groups in the content. The counts
  // run over the raw HTML, not the decoded page: the demo page also SHOWS the emitted markup in a code
  // block of its own, where every tag is entity-escaped, and decoding first would count that example
  // as a second control.
  const expectedGroups = new Map([
    ['index.html', 1],
    ['concepts.html', 1],
    ['fragments.html', 1],
    ['routing.html', 1],
    ['router.html', 1],
    ['switch-demo.html', 1],
    ['parity.html', 0],
  ]);
  for (const page of PAGES) {
    const name = page.file.replace(/\.md$/, '.html');
    // The control is in the header, which is outside the content column, so the control assertions
    // read the whole page and the group assertions read the content only.
    const full = read(name);
    const raw = contentOf(name);
    const text = decode(full);
    // The nav-screen instance of the control is behind `v-if="open"`, so one control is served.
    ok(`${name}: one nav-bar syntax control`, count(full, /<div class="flamme-navswitch" data-flamme-navswitch/g) === 1);
    const buttons = [
      ...full.matchAll(/<button class="flamme-switch-tab"[^>]*data-style="([a-z]+)"/g),
    ].map((match) => match[1]);
    ok(`${name}: the control offers document file and TypeScript module`, buttons.join(',') === 'gql,ts', buttons.join(','));
    ok(
      `${name}: the control is a button group, not a tab strip`,
      count(full, /role="tablist"/g) === 0 && count(full, /role="tabpanel"/g) === 0,
    );
    has(`${name}: the document-file button carries its long label`, full, 'title="Document file (+page.gql or +layout.gql)"');
    has(`${name}: the module button carries its long label`, full, 'title="TypeScript module (+page.ts exporting Page)"');
    // The third style is gone from the site: no panel, no button, no label.
    ok(`${name}: no inline variant anywhere`, !text.includes('data-style="inline"') && !text.includes('>Inline<'));
    // `<gql>` blocks were removed from the compiler: no page may mention the surface, in prose or in
    // a code block, because a reader who finds one mention will try to write one.
    ok(`${name}: no removed <gql> block surface`, !text.includes('<gql') && !text.includes('</gql'));
    const groups = [...raw.matchAll(/<div class="flamme-switch" data-flamme-switch="([^"]+)" role="group" aria-label="([^"]*)"/g)].map(
      (match) => ({ id: match[1], label: match[2] }),
    );
    const panels = [
      ...raw.matchAll(/<div class="flamme-switch-panel" id="([^"]+)" data-style="([a-z]+)"( hidden)?>/g),
    ].map((match) => ({ id: match[1], style: match[2], hidden: match[3] !== undefined }));
    const groupOf = (panel) => groups.find((group) => panel.id.startsWith(`${group.id}-`))?.id;
    const stylesOf = (group) =>
      panels.filter((panel) => groupOf(panel) === group).map((panel) => panel.style);
    ok(
      `${name}: the control drives every group on the page`,
      groups.length === (expectedGroups.get(name) ?? 0),
      `${groups.length} groups`,
    );
    ok(
      `${name}: every group has one panel per style it offers`,
      groups.every((group) => {
        const styles = stylesOf(group.id);
        return styles.length > 0 && new Set(styles).size === styles.length;
      }),
    );
    ok(
      `${name}: exactly one panel per group is visible without JavaScript`,
      groups.every((group) => panels.filter((panel) => groupOf(panel) === group.id && !panel.hidden).length === 1),
    );
    ok(
      `${name}: the visible panel is each group's first`,
      groups.every((group) => {
        const first = panels.find((panel) => groupOf(panel) === group.id);
        return first !== undefined && !first.hidden;
      }),
    );
    ok(
      `${name}: every panel is a style the control offers`,
      panels.every((panel) => panel.style === 'gql' || panel.style === 'ts'),
    );
  }
  // The landing page's first example is the honest shape: a parent query that spreads two component
  // fragments, and the two components that own them. The test names the exact lines a reader needs.
  const landing = decoded('index.html');
  has('landing: the parent query spreads the avatar fragment', landing, '...UserAvatar');
  has('landing: the parent query spreads the second fragment', landing, '...UserStats');
  has('landing: the page query is shown as a document file', landing, '+page.gql');
  has('landing: the page query is shown as a TypeScript module', landing, 'export const Page = graphql(');
  has('landing: the avatar owns its fragment', landing, 'fragment UserAvatar on User');
  has('landing: the second child owns its fragment', landing, 'fragment UserStats on User');
  has('landing: the children declare the generated key props', landing, 'readonly user: UserAvatar$key');
  has('landing: the second child declares its key prop', landing, 'readonly user: UserStats$key');
  has('landing: the page reads its own query with no argument', landing, 'usePageQuery()');
  has('landing: the mask is stated as the reason callers do not change', landing, 'Adding <code>email</code> to <code>UserAvatar</code> is one edit to one file');
  // A fragment example has one variant, so the fragments page keeps it out of the switch entirely,
  // while the page query it spreads is a two-style group.
  ok(
    'fragments: the fragment example is not in a switch group',
    count(contentOf('fragments.html'), /data-flamme-switch="/g) === 1 &&
      count(contentOf('fragments.html'), /class="flamme-switch-panel"/g) === 2,
    `${count(contentOf('fragments.html'), /class="flamme-switch-panel"/g)} panels`,
  );
  has(
    'fragments: the thesis is stated',
    decoded('fragments.html'),
    "A fragment describes one component's data requirements",
  );
  has(
    'fragments: a fragment is not shared between components',
    decoded('fragments.html'),
    'A fragment is not shared between components',
  );
  // The fragment example must sit outside every switch group, which is what makes "the switch never
  // hides a fragment" true rather than promised: the declaration appears before the first panel.
  const fragmentAt = contentOf('fragments.html').indexOf('fragment SpriteInfo on Species');
  const firstPanelAt = contentOf('fragments.html').indexOf('class="flamme-switch-panel"');
  ok(
    'fragments: the fragment example is outside every switch group',
    fragmentAt !== -1 && (firstPanelAt === -1 || fragmentAt < firstPanelAt),
    `declaration at ${fragmentAt}, first panel at ${firstPanelAt}`,
  );
  // The page-query surfaces, the inline-query rule and the page module are the simplification this
  // site documents, so each page names the rule it relies on.
  has('concepts: the inline query diagnostic is named', decoded('concepts.html'), 'FLM1027');
  has('concepts: the page module exports Page', decoded('concepts.html'), 'export const Page = graphql(');
  has('concepts: a shared document is re-exported as Page', decoded('concepts.html'), 'Species as Page');
  has('fragments: a mutation may be declared inline', decoded('fragments.html'), 'mutation or a subscription');
  has('routing: the page module is documented', decoded('routing.html'), '<code>+page.ts</code>');
  has('routing: the both-surfaces rule is documented', decoded('routing.html'), 'FLM1030');
  has('router: queries are not inline', decoded('router.html'), 'an inline query is <code>FLM1027</code>');
  has('errors: the inline query diagnostic has a row', decoded('errors.html'), 'FLM1027');
  has('errors: the page module diagnostics have rows', decoded('errors.html'), 'FLM1028');
  has('errors: the ambiguous Page export has a row', decoded('errors.html'), 'FLM1029');
  // The demo page shows the emitted markup, so its own hand-written example has to name the control
  // that is really there.
  const sw = decoded('switch-demo.html');
  has('the no-JavaScript note is on the page', sw, 'What a reader with JavaScript off sees');
  const htmlExample = [
    ...contentOf('switch-demo.html').matchAll(/<div class="code-block"[^>]*data-lang="html"[^>]*>([\s\S]*?)<\/div>/g),
  ]
    .map((match) => decode(match[1].replace(/<[^>]*>/g, '')))
    .join('\n');
  ok('the note carries a hand-written HTML example', htmlExample !== '');
  has('the example shows the nav control', htmlExample, 'data-flamme-navswitch');
  has('the example shows the panels of both styles', htmlExample, 'data-style="ts"');
  has('the example shows the hidden variant', htmlExample, 'hidden');
  has('the example shows an untagged fragment block', htmlExample, 'the untagged fragment block');
}

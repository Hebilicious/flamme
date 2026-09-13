#!/usr/bin/env node
/**
 * Targeted assertions over the built site in `docs/site/dist`.
 *
 * This is the VitePress port of two scripts the hand-written generator owned:
 *
 *   - `checks.mjs`, which asserted that specific documented facts reached the served HTML, so a
 *     section could not be dropped by an edit that still built;
 *   - the parts of `verify.mjs` that are facts about the reader's copy rather than about a page:
 *     no remote asset, every referenced asset on disk, every code block whole, and the local
 *     search index.
 *
 * Both read the output of `vitepress build docs` and nothing else: a page is checked as it is
 * served, not as it was authored. Run it with `pnpm docs:site`, or on its own against an existing
 * `docs/site/dist/`.
 *
 * Three details of the port are worth knowing when reading the assertions:
 *
 *   - VitePress slugifies a heading differently from the old generator: `_` becomes `-` and a
 *     leading digit is prefixed with `_`, so `#when_and_when_not` is `id="when-and-when-not"` and
 *     `## 8. Routing` is `id="_8-routing-and-data-loading"`. No page links to the old spellings.
 *   - Text and attributes arrive with entities (`&#39;` for an apostrophe, `&amp;` for an
 *     ampersand), so every page is read through `decoded()` and the assertions name the character
 *     a reader sees.
 *   - The content container is VitePress's `class="vp-doc"`, not the old `<article class="prose">`,
 *     and `contentOf()` stops at `</main>` so the sidebar and the footer cannot satisfy a
 *     content assertion.
 *
 * Usage:  node docs/site/checks.mjs
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { PAGES, SITE, docsDir } from '../.vitepress/site.mjs';

const distDir = join(dirname(fileURLToPath(import.meta.url)), 'dist');

const read = (name) => readFileSync(join(distDir, name), 'utf8');

/** One page's article: from the content container to the end of `<main>`. */
function contentOf(name) {
  const html = read(name);
  const start = html.indexOf('class="vp-doc');
  const from = start === -1 ? 0 : html.indexOf('>', start) + 1;
  const end = html.lastIndexOf('</main>');
  return html.slice(from, end === -1 ? undefined : end);
}

/** One code block's text, with its highlighted spans taken out. */
const codeBlocks = (name) =>
  [...contentOf(name).matchAll(/<div class="code-block"[^>]*>([\s\S]*?)<\/div>/g)].map((match) =>
    match[1].replace(/<[^>]*>/g, ''),
  );

/** The entities a page uses for ordinary characters, back to those characters. */
const decode = (text) =>
  text
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&middot;/g, '·')
    .replace(/&#123;/g, '{')
    .replace(/&#36;/g, '$')
    .replace(/&amp;/g, '&');

const decoded = (name) => decode(contentOf(name));

/** The page's text with the tags taken out, for prose that spans inline markup. */
const articleText = (name) =>
  decode(contentOf(name).replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();

/**
 * The page's text with the tags removed and nothing put in their place.
 *
 * A `<code>` span in a table cell must not split the sentence it sits in, which is why this is not
 * `articleText`: "the CLI adds `explain`, `refs` and `init`" has to read as one run of text.
 */
const tagFreeText = (name) => decode(contentOf(name).replace(/<[^>]*>/g, ''));

const count = (text, re) => (text.match(re) ?? []).length;

let failed = 0;
const has = (label, text, needle) => {
  const ok = text.includes(needle);
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`);
  if (!ok) console.log(`     missing: ${JSON.stringify(needle.slice(0, 120))}`);
};
const ok = (label, condition, detail = '') => {
  if (!condition) failed += 1;
  console.log(`${condition ? 'ok  ' : 'FAIL'} ${label}`);
  if (!condition && detail !== '') console.log(`     ${detail}`);
};

const d = decoded('directives.html');
const l = decoded('limitations.html');
const declarations = tagFreeText('limitations.html');

console.log('--- directives.html (served) ---');
console.log(
  `     code blocks: ${count(d, /class="code-block"/g)} (all shiki: ${count(d, /<pre class="shiki /g)}), tables: ${count(d, /<table[ >]/g)}, rows: ${count(d, /<tr>/g)}`,
);
has('@required detail section', d, 'id="required"');
has('@when and @when_not detail section', d, 'id="when-and-when-not"');
has('reference row for @required', d, 'FieldSpec.required: true');
has('reference row for @when_not', d, 'The inverse of <code>@when</code>');
has('reference row for @when', d, 'polarity: true');
has('generated type excerpt shows non-null power', d, 'readonly power: number;');
has('absent-not-null comment', d, "'favorite' is not a key at all");
has('wire document prints @include(if:)', d, '@include(if: $isLoggedIn)');
has('misuse warning shown', d, 'is already non-null.');
has('abstract poison typename documented', d, 'REQUIRED_MISSING_TYPENAME');
has('partial: true documented', d, '<code>partial: true</code>');
has('reserved list still has @plural', d, '@plural</code>, <code>@refetch');
has('reserved list still has @includeListID', d, '@includeListID</code>, <code>@allLists');
has('reserved list cites RESERVED_DIRECTIVES', d, 'RESERVED_DIRECTIVES');

console.log('\n--- limitations.html (served) ---');
// The unsupported-limitations table's own rows, one per limitation. Parsed rather than matched
// with a substring: "when" occurs inside ordinary prose, so a substring test is not a test. The
// page carries two tables, so the unsupported one is found by its own header and only its rows are
// inspected: the "what landed" table above it is where `@required` and `@when` are expected to be.
const tables = [...l.matchAll(/<table[^>]*>([\s\S]*?)<\/table>/g)].map((match) => match[1]);
const unsupported = tables.find((table) => table.includes('Behavior in v1')) ?? '';
const rowsOf = (table) =>
  [...table.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((match) =>
    match[1]
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  );
const unsupportedRows = rowsOf(unsupported);
const namesReservedDirective = (name) =>
  unsupportedRows.some((row) => row.startsWith(`${name} `) || row.startsWith(`${name}(`));
has(
  '@required/@when moved to the Landed table',
  l,
  '<code>@required</code>, <code>@when</code> / <code>@when_not</code>',
);
console.log(`     tables: ${tables.length}, unsupported limitations: ${unsupportedRows.length - 1} rows`);
ok('the unsupported-limitations table is present', unsupported !== '');
ok('the unsupported table has no @required row', !namesReservedDirective('@required'));
ok('the unsupported table has no @when row', !namesReservedDirective('@when'));
ok('the unsupported table keeps the reserved-directives row', namesReservedDirective('Reserved directives'));
has('optimisticKey row rewritten', declarations, 'no longer in this group');
has('CLI command set updated', declarations, 'explain, refs and init');
has('persisted transport limitation kept', declarations, 'Persisted-query transport');
has('reserved directives row kept', declarations, 'Reserved directives');
has('remaining reserved set named in the page', declarations, '@optimisticKey');
has('one-query-per-page limitation added', declarations, 'One query per page');
has('lazy-route limitation added', declarations, 'No lazy route components');
has('catch-all limitation added', declarations, 'Catch-alls are top-level');
has('unmarked-value limitation added', declarations, 'No validator for an unmarked value');
has('filesystem routing recorded as landed', declarations, 'Filesystem routing');
has('runtime prop descriptors recorded as landed', declarations, 'Runtime prop descriptors');

console.log('\n--- routing.html (served) ---');
const routing = decoded('routing.html');
const gs = decoded('getting-started.html');
const fr = decoded('fragments.html');
console.log(
  `     code blocks: ${count(routing, /class="code-block"/g)} (shiki: ${count(routing, /<pre class="shiki /g)}), tables: ${count(routing, /<table[ >]/g)}`,
);
has('the page leads with the convention', routing, 'is the route table');
has('conventions table: index.vue', routing, '<code>index.vue</code>');
has('conventions table: [[id]].vue', routing, '<code>[[id]].vue</code>');
has('conventions table: catch-all is top level', routing, '<code>[...rest].vue</code>');
has('conventions table: +layout.vue', routing, '<code>+layout.vue</code>');
has('conventions table: +page.gql', routing, '<code>+page.gql</code>');
has('conventions table: 404.vue', routing, '<code>404.vue</code>');
has('usage snippet: createFlammeRouter', routing, 'createFlammeRouter');
has('usage snippet: usePageQuery with no argument', routing, 'usePageQuery()');
has('usage snippet: the shim import', routing, '@flamme/router/auto');
has('coercion table: Int', routing, '<code>Number(value)</code>');
has('coercion table: refused 1.5', routing, '<code>"1.5"</code> is refused');
has('coercion table: String stays a string', routing, '<code>"7"</code> → <code>"7"</code>');
has('FLM3003 documented', routing, 'FLM3003');
has('generated module table: records', routing, '<code>records</code>');
has('generated module table: pageQueries', routing, '<code>pageQueries</code>');
has('request counts: 0 extra for fragment children', routing, '<strong>0 extra</strong>');
has('request counts: exactly 1 on a param change', routing, 'exactly <strong>1</strong>');
has('escape hatch: prefetchFragment', routing, 'prefetchFragment');
has('escape hatch: fetchOnMount', routing, 'fetchOnMount: false');
has('FLM4010 documented', routing, 'FLM4010');
has('FLM3001 documented', routing, 'FLM3001');

console.log('\n--- fragments.html: the two prop paths (served) ---');
has('the section exists', fr, 'id="two-ways-to-declare-the-prop"');
has('the Vue compiler reason is stated', fr, 'a Vue compiler property, not a Flamme');
has('the type-only form is kept', fr, 'defineProps<{ species: SpriteInfo$key | null }>()');
has('the descriptor form is shown', fr, 'defineProps(SpriteInfoProp)');
has('the rename form is shown', fr, 'defineProps({ sprite: SpriteInfoProp.species })');
has('the module path is stated', fr, '$flamme/props');
has('the validator helper is named', fr, 'hasFragment');
has('the predicate is shown', fr, 'isSpriteInfoKey');
has('a plain object is rejected on purpose', fr, 'no marker, so <code>useFragment</code> would have no parent record');
has('@when accepted, @mask_disable rejected', fr, 'writes <strong>no</strong> marker');
has('the no-validator warning is present', fr, 'no validator can accept');

console.log('\n--- getting-started.html: routing and props (served) ---');
has('routing step exists', gs, 'id="_8-routing-and-data-loading"');
has('the two-line setup is stated', gs, 'DataLoaderPlugin, dataLoader()');
has('the generated tree lists props.ts', gs, '<code>props.ts</code>');
has('the generated tree lists routes.ts', gs, '<code>routes.ts</code>');
has('the config table lists routing', gs, '<code>routing</code>');
has('the config table lists pagesDir', gs, '<code>pagesDir</code>');

console.log('\n--- agents-and-ci.html (served) ---');
const a = decoded('agents-and-ci.html');
has('id-rule section', a, 'The id rule, and why it is not Apollo');
has('sha256(raw) stated', a, 'sha256(raw)');
has('Apollo rule contrasted', a, 'sortTopLevelDefinitions');
has('one-id rationale', a, 'One id, not two');
has('retry coherence rationale', a, 'retry stays coherent');
has('formatting-neutral rationale', a, 'Formatting-neutral, semantics-sensitive');
has('FLM1025 documented', a, 'FLM1025');
has('manifest persisted member documented', a, 'also adds a <code>persisted</code> member');
has('APQ shape documented', a, 'extensions.persistedQuery = { version: 1, sha256Hash }');
has('internal task runner labelled as internal', a, 'internal task runner');

console.log('\n--- figures (served) ---');
// One figure per `::: diagram` block. Each is an inline SVG drawn at build time from
// docs/site/figures.mjs: a real drawing, a screen-reader title/description, selectable text and
// no literal colour (every fill and stroke comes from a themed CSS custom property).
const figures = [
  ['getting-started.html', 'compile-pipeline', ['extract', 'validate', 'emit', '.flamme/**']],
  ['fragments.html', 'fragment-masking', ['PARENT DOCUMENT', 'CHILD FRAGMENT', "' $fragments'", 'sprites: undefined', 'SpriteInfo$key']],
  ['fragments.html', 'nested-fragments', ['INFO · QUERY', 'SPECIESPREVIEW.VUE', 'SPRITE.VUE', 'SpeciesPreview: {']],
  ['cache.html', 'runtime-flow', ['DocumentStore', 'subscribe(key, selection)', 'ON A MISS ONLY', 'RE-READ']],
  ['routing.html', 'route-loading', ['time', "push('/2')", 'the navigation guard runs the loader', 'usePageQuery()', 'src/pages/** is the route table']],
  ['agents-and-ci.html', 'scriptable-surfaces', ['generate(config, { check })', 'diagnostics[]', 'manifest.json', 'exit code']],
];
const figureOf = (page, id) => {
  const text = decoded(page);
  const start = text.indexOf(`<title id="${id}-title">`);
  return start === -1 ? '' : text.slice(start, text.indexOf('</svg>', start));
};
for (const [page, id, needles] of figures) {
  const text = decoded(page);
  const figure = figureOf(page, id);
  has(`${page}: ${id} renders inline SVG`, text, `<title id="${id}-title">`);
  has(`${page}: ${id} has a <desc> for screen readers`, figure, `<desc id="${id}-desc">`);
  has(`${page}: ${id} uses real text nodes`, figure, '<text ');
  has(`${page}: ${id} draws boxes`, figure, '<rect ');
  has(`${page}: ${id} draws an arrowhead`, figure, '<marker ');
  ok(
    `${page}: ${id} has no literal colour (themed by CSS variables)`,
    !/\b(?:fill|stroke)="#/.test(figure),
  );
  for (const needle of needles) has(`${page}: ${id} shows ${JSON.stringify(needle)}`, figure, needle);
}
// The masking boundary is the page's central idea: the masked field must be visibly cut, the
// $fragments entry must be present, and the child box must exist as its own group.
const masking = figureOf('fragments.html', 'fragment-masking');
has('masking: the cut element is dashed', masking, 'fig-box--danger fig-dash');
has('masking: the boundary is a dashed rule', masking, 'fig-link--soft fig-dash');
has('masking: the parent read names the child reference', masking, 'SpriteInfo: { parent:');
has('masking: the read is typed as a fragment key', masking, 'SpriteInfo$key');
has('masking: runtime undefined is stated', masking, '= undefined');

console.log('\n--- the syntax switch (served) ---');
// ONE control per page, at the top of the content column, and one panels-only group per run of
// style-tagged fences. The counts run over the raw HTML, not the decoded page: the demo page also
// SHOWS the emitted markup in a code block of its own, where every tag is entity-escaped, and
// decoding first would count that example as a second control.
const switchPages = ['fragments.html', 'routing.html', 'router.html', 'switch-demo.html'];
for (const page of switchPages) {
  const raw = contentOf(page);
  // The element itself, not the bare attribute name: the demo page's HTML example quotes
  // `data-flamme-stylebar` as text inside a code block.
  const bars = count(raw, /<div class="flamme-stylebar" data-flamme-stylebar>/g);
  const groups = [...raw.matchAll(/<div class="flamme-switch" data-flamme-switch="([^"]+)"/g)].map(
    (match) => match[1],
  );
  const tabs = [...raw.matchAll(/<button class="flamme-switch-tab"[^>]*data-style="([a-z]+)"/g)].map(
    (match) => match[1],
  );
  const panels = [
    ...raw.matchAll(
      /<div class="flamme-switch-panel" role="tabpanel" id="([^"]+)" aria-labelledby="([^"]+)" data-style="([a-z]+)"( hidden)?>/g,
    ),
  ].map((match) => ({ id: match[1], tab: match[2], style: match[3], hidden: match[4] !== undefined }));
  const panelIds = new Set(panels.map((panel) => panel.id));

  ok(`${page}: exactly one page-level control`, bars === 1 && count(raw, /role="tablist"/g) === 1);
  ok(`${page}: the control is the only tab strip`, count(raw, /role="tab"/g) === 3);
  ok(
    `${page}: the control sits after the page heading and before the first group`,
    raw.indexOf('<h1') !== -1 &&
      raw.indexOf('<h1') < raw.indexOf('data-flamme-stylebar') &&
      raw.indexOf('data-flamme-stylebar') < raw.indexOf('class="flamme-switch"'),
  );
  ok(`${page}: three tabs, gql/ts/inline`, tabs.join(',') === 'gql,ts,inline', tabs.join(','));
  ok(
    `${page}: ${groups.length} group(s), three panels each`,
    groups.length > 0 && panels.length === groups.length * 3,
    `${groups.length} groups, ${panels.length} panels`,
  );
  ok(
    `${page}: exactly one panel per group is visible without JavaScript`,
    panels.filter((panel) => !panel.hidden).length === groups.length,
    `${panels.filter((panel) => !panel.hidden).length} visible for ${groups.length} groups`,
  );
  ok(
    `${page}: the visible panel is each group's first`,
    groups.every((group) => {
      const first = panels.find((panel) => panel.id.startsWith(`${group}-`));
      return first !== undefined && !first.hidden;
    }),
  );
  ok(
    `${page}: every panel is a style the page's tabs offer`,
    panels.every((panel) => panel.tab === `flamme-style-tab-${panel.style}`),
  );
  ok(
    `${page}: the tabs name the panels they select`,
    [...raw.matchAll(/aria-controls="([^"]*)"/g)].every((match) =>
      match[1]
        .split(' ')
        .filter((id) => id !== '')
        .every((id) => panelIds.has(id)),
    ),
  );
  for (const [style, label] of [
    ['gql', 'Document file (+page.gql)'],
    ['ts', 'TypeScript module (graphql() in a .ts)'],
    ['inline', 'Inline (&lt;gql&gt; block or graphql() in the .vue)'],
  ]) {
    has(
      `${page}: the ${style} tab carries the long label`,
      raw,
      `data-style="${style}" title="${label}" aria-label="${label}"`,
    );
  }
}
// One group is a run of tagged fences, and a fence tagged with the style above it continues that
// variant: the demo's third example is a fragment definition plus the component that reads it, so
// its first panel holds two code blocks.
const demoRaw = contentOf('switch-demo.html');
const firstPanel = demoRaw.slice(
  demoRaw.indexOf('id="flamme-switch-3-gql"'),
  demoRaw.indexOf('id="flamme-switch-3-ts"'),
);
ok(
  'switch-demo: a variant can hold two files (the fragment and the component)',
  count(firstPanel, /class="code-block"/g) === 2,
  `${count(firstPanel, /class="code-block"/g)} blocks in one panel`,
);
const sw = decode(demoRaw);
has('the no-JavaScript note is on the page', sw, 'What a reader with JavaScript off sees');
const htmlExample = [...demoRaw.matchAll(/<div class="code-block"[^>]*data-lang="html"[^>]*>([\s\S]*?)<\/div>/g)]
  .map((match) => decode(match[1].replace(/<[^>]*>/g, '')))
  .join('\n');
ok('the note carries a hand-written HTML example', htmlExample !== '');
has('the example shows the page control', htmlExample, 'data-flamme-stylebar');
has('the example shows a style tag per panel', htmlExample, 'data-style="inline"');
has('the example shows the hidden variants', htmlExample, 'hidden');
ok(
  'switch-demo: the page control drives several groups',
  count(demoRaw, /data-flamme-switch="/g) >= 3,
  `${count(demoRaw, /data-flamme-switch="/g)} groups`,
);

console.log('\n--- escaping: no doubled word from the mustache round trip ---');
// Inline code only. A fenced block is protected by `v-pre` and is not compiled; a code span is
// compiled text, and VitePress protects it from Vue's interpolation by substituting a mustache
// back with `String.replace`, where `$&` and `$'` in the replacement are not literal. A span that
// went through that round trip came back with its own text spliced into it, which reads as a
// doubled word: `useQueryuseQuery`. The repeated unit has to start with a letter and be at least
// two characters long: a plain `\b(\w+)\1\b` also fires on `__` and on the `11` of a version.
const DOUBLED = /\b([A-Za-z][A-Za-z0-9_$]+)\1\b/;
let spans = 0;
let doubled = 0;
for (const page of PAGES) {
  const html = contentOf(page.file.replace(/\.md$/, '.html')).replace(/<pre[\s\S]*?<\/pre>/g, '');
  for (const match of html.matchAll(/<code>([^<]*)<\/code>/g)) {
    spans += 1;
    const span = decode(match[1]);
    if (DOUBLED.test(span)) {
      doubled += 1;
      failed += 1;
      console.log(`FAIL ${page.file}: inline code came back doubled: ${JSON.stringify(span)}`);
    }
  }
}
ok(`${spans} inline code spans, none doubled`, doubled === 0);

console.log('\n--- a code block is not compiled as a page template ---');
// `v-pre` is what stops Vue compiling a code block, and it is consumed by the compiler: it appears
// in the template, never in the served HTML, so the check is on the effect. Every `{{ ... }}` a
// fence carries in the source has to reach the page with its braces intact. Without the protection
// the page is an SSR error that renders it empty, or a block whose mustaches were evaluated.
const mustachesInFences = (file) => {
  const found = [];
  let inside = false;
  for (const line of readFileSync(join(docsDir, file), 'utf8').split('\n')) {
    if (line.trimStart().startsWith('```')) {
      inside = !inside;
      continue;
    }
    if (!inside) continue;
    for (const match of line.matchAll(/\{\{[^{}]*\}\}/g)) found.push(match[0]);
  }
  return found;
};
let mustaches = 0;
let lost = 0;
for (const page of PAGES) {
  const name = page.file.replace(/\.md$/, '.html');
  const text = codeBlocks(name).map(decode).join('\n');
  for (const mustache of mustachesInFences(page.file)) {
    mustaches += 1;
    if (text.includes(mustache)) continue;
    lost += 1;
    failed += 1;
    console.log(`FAIL ${name}: the fence's ${JSON.stringify(mustache)} was compiled away`);
  }
}
ok(`${mustaches} Vue mustaches in fences, every one served literally`, lost === 0);

console.log('\n--- build tooling is not user-facing ---');
// The owner's rule: a reader of the docs must never be told to run this repository's task runner.
// agents-and-ci.md names moon once, inside the paragraph that says plainly it is this repository's
// internal tooling; every other page and every other paragraph must be clean.
const INTERNAL_NOTE = /This repository's own workflow[\s\S]*?on moon\./;
for (const page of PAGES) {
  const name = page.file.replace(/\.md$/, '.html');
  let text = articleText(name);
  if (name === 'agents-and-ci.html') text = text.replace(INTERNAL_NOTE, ' ');
  const offending = /\bmoon\b|\bprototools\b|moon\.yml/i.test(text);
  ok(`${name}: no moon/proto instruction in the prose`, !offending);
}
const internal = articleText('agents-and-ci.html');
has('agents-and-ci: the internal note is present', internal, "This repository's own workflow");
ok(
  'agents-and-ci: every moon mention is inside the labelled internal note',
  !/\bmoon\b/i.test(internal.replace(INTERNAL_NOTE, '')),
);

console.log('\n--- renderer artefacts ---');
// A page that contains one of these was not rendered: it reached the reader as source. VitePress
// would fail the build on an unclosed container, but a container name the plugin does not know and
// a frontmatter block below the first line both survive to the output.
const POISON = [
  ['an unresolved promise', '[object Promise]'],
  ['an unrendered directive', ':::'],
  ['a frontmatter block rendered as a heading', 'title: &quot;'],
  ['a raw markdown link', 'href="./'],
];
for (const page of PAGES) {
  const name = page.file.replace(/\.md$/, '.html');
  const html = read(name);
  const found = POISON.filter(([, needle]) => html.includes(needle)).map(([label]) => label);
  ok(`${name}: no renderer artefact`, found.length === 0, found.join(', '));
}

console.log('\n--- every code block is whole, and both themes are in it ---');
for (const page of PAGES) {
  const name = page.file.replace(/\.md$/, '.html');
  // A figure is inline SVG inside its own frame, so it is removed before counting: the count is
  // about `.code-block` wrappers, which are what carry a copy button.
  const html = read(name).replace(/<figure class="diagram"[\s\S]*?<\/figure>/g, '');
  const blocks = count(html, /class="code-block"/g);
  const shiki = count(html, /<pre class="shiki /g);
  const plain = count(html, /<pre class="code-plain"/g);
  const copies = count(html, /class="code-copy"/g);
  ok(`${name}: ${blocks} code blocks, ${shiki + plain} rendered bodies`, blocks === shiki + plain);
  ok(`${name}: one copy button per code block`, copies === blocks, `${copies} buttons for ${blocks} blocks`);
  // A code block quotes its text, so a reader must get the characters the source spells: no
  // `&amp;lt;`, which is what an entity run through a second escape looks like on the page. (The
  // copy button's `data-copy` is an attribute, and an entity there is the correct encoding, so the
  // check looks inside the rendered bodies only.)
  const bodies = [...html.matchAll(/<pre[^>]*>([\s\S]*?)<\/pre>/g)].map((match) => match[1]).join('\n');
  const doubleEscaped = count(bodies, /&amp;(?:lt|gt|quot|amp);/g);
  ok(`${name}: no double-escaped character in a code block`, doubleEscaped === 0, `${doubleEscaped} found`);
  if (shiki > 0) {
    ok(
      `${name}: highlighted code carries both themes`,
      html.includes('--shiki-light:') && html.includes('--shiki-dark:'),
    );
  }
}

console.log('\n--- the site is local and offline ---');
// Remote asset references, which would break the offline guarantee. Prose links are not assets:
// only a fetched resource counts, and the patterns are applied where each one can occur. VitePress's
// own theme chunk builds an icon URL at runtime for a social link whose icon has no bundled mask,
// so the JavaScript is not scanned for a `url(...)` string; the browser pass (the request log in
// the Playwright run) is what proves nothing external is fetched.
const REMOTE_HTML = [
  /<script[^>]+src=["'](?:https?:)?\/\//i,
  /<link[^>]+href=["'](?:https?:)?\/\//i,
  /<img[^>]+src=["'](?:https?:)?\/\//i,
];
const REMOTE_CSS = [/@import\s+(?:url\()?["']?(?:https?:)?\/\//i, /url\(\s*["']?(?:https?:)?\/\//i];
const assetDir = join(distDir, 'assets');
const cssFiles = readdirSync(assetDir)
  .filter((name) => name.endsWith('.css'))
  .map((name) => join('assets', name));
let remote = 0;
const pages = [...PAGES.map((page) => page.file.replace(/\.md$/, '.html')), '404.html'];
for (const name of pages) {
  const text = read(name);
  for (const pattern of [...REMOTE_HTML, ...REMOTE_CSS]) {
    const match = pattern.exec(text);
    if (match === null) continue;
    remote += 1;
    failed += 1;
    console.log(`FAIL ${name}: remote asset ${JSON.stringify(match[0].slice(0, 70))}`);
  }
}
for (const name of cssFiles) {
  const text = read(name);
  for (const pattern of REMOTE_CSS) {
    const match = pattern.exec(text);
    if (match === null) continue;
    remote += 1;
    failed += 1;
    console.log(`FAIL ${name}: remote asset ${JSON.stringify(match[0].slice(0, 70))}`);
  }
}
ok(`${pages.length} pages and ${cssFiles.length} stylesheets reference no remote resource`, remote === 0);

// Every local reference resolves to a file on disk, which is what "offline" means for a reader.
const localTarget = (href) => {
  const path = href.split(/[?#]/)[0];
  const candidates = [join(distDir, path), join(distDir, `${path}.html`), join(distDir, path, 'index.html')];
  return candidates.some((candidate) => existsSync(candidate) && statSync(candidate).isFile());
};
let broken = 0;
for (const page of PAGES) {
  const name = page.file.replace(/\.md$/, '.html');
  const html = read(name);
  for (const match of html.matchAll(/(?:href|src)="(\/[^"#?]*)"/g)) {
    if (localTarget(match[1])) continue;
    broken += 1;
    failed += 1;
    console.log(`FAIL ${name}: link to a missing file: ${match[1]}`);
  }
}
ok('every local link and asset resolves under docs/site/dist', broken === 0);
ok('no hosted search service is referenced', !/algolia/i.test(read('index.html')));

// The local search index VitePress builds for `search.provider: 'local'`, and the only external
// URL in the site: the repository link, which is an anchor rather than a fetched resource.
const searchChunks = readdirSync(join(assetDir, 'chunks')).filter((name) =>
  name.startsWith('@localSearchIndex'),
);
ok('the local search index is on disk', searchChunks.length > 0);
if (searchChunks.length > 0) {
  const size = statSync(join(assetDir, 'chunks', searchChunks[0])).size;
  ok(`the search index has content (${size} bytes)`, size > 1000);
}
for (const page of PAGES) {
  const html = read(page.file.replace(/\.md$/, '.html'));
  const external = [...html.matchAll(/(?:href|src)="(https?:\/\/[^"]*)"/g)].map((match) => match[1]);
  const foreign = external.filter((url) => !url.startsWith(SITE.repo));
  ok(`${page.file}: the only external URL is the repository link`, foreign.length === 0, foreign.join(', '));
}

console.log('\n--- the header does not repeat the sidebar ---');
// The sidebar is the navigation spine: every documentation page is one of its entries. The header
// carries only what the sidebar cannot (the version's releases and the repository), plus search and
// the theme switch. Both lists are read from the served page, so what is compared is what a reader
// sees, not what the config intended.
const navEntries = (html) =>
  [...html.matchAll(/<a class="[^"]*VPNavBarMenuLink[^"]*"[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)].map(
    (match) => ({
      href: match[1],
      label: decode(match[2].replace(/<[^>]*>/g, ' '))
        .replace(/\s+/g, ' ')
        .trim(),
    }),
  );
const sidebarEntries = (html) => {
  const start = html.indexOf('id="VPSidebarNav"');
  if (start === -1) return [];
  return [
    ...html
      .slice(start)
      .matchAll(/<a class="[^"]*VPLink[^"]*"[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g),
  ].map((match) => ({
    href: match[1],
    label: decode(match[2].replace(/<[^>]*>/g, ' '))
      .replace(/\s+/g, ' ')
      .trim(),
  }));
};
const shell = read('routing.html');
const nav = navEntries(shell);
const sidebar = sidebarEntries(shell);
const sidebarLabels = sidebar.map((entry) => entry.label);
const sidebarHrefs = new Set(sidebar.map((entry) => entry.href));
console.log(`     nav: ${nav.map((entry) => `${entry.label} -> ${entry.href}`).join(', ')}`);
console.log(`     sidebar: ${sidebar.length} page links`);
ok('the header has entries', nav.length > 0);
ok(
  'no header label is also a sidebar label',
  nav.every((entry) => !sidebarLabels.includes(entry.label)),
  nav.filter((entry) => sidebarLabels.includes(entry.label)).map((entry) => entry.label).join(', '),
);
ok(
  'no header entry links to a sidebar page',
  nav.every((entry) => !sidebarHrefs.has(entry.href)),
  nav.filter((entry) => sidebarHrefs.has(entry.href)).map((entry) => entry.href).join(', '),
);
ok('every header entry leaves the site', nav.every((entry) => /^https?:\/\//.test(entry.href)));
ok(
  'the header links the repository',
  nav.some((entry) => entry.href === SITE.repo || entry.href.startsWith(`${SITE.repo}/`)),
);
ok('the local search button is in the header', /class="DocSearch DocSearch-Button"/.test(shell));
ok('the theme switch is in the header', shell.includes('VPSwitchAppearance'));
const navSignature = nav.map((entry) => `${entry.label}|${entry.href}`).join(',');
for (const page of PAGES) {
  const html = read(page.file.replace(/\.md$/, '.html'));
  const labels = navEntries(html);
  const side = sidebarEntries(html).map((entry) => entry.label);
  ok(
    `${page.file}: the header carries the same entries`,
    labels.map((entry) => `${entry.label}|${entry.href}`).join(',') === navSignature,
  );
  ok(
    `${page.file}: no header label repeats a sidebar label`,
    labels.every((entry) => !side.includes(entry.label)),
  );
}

console.log('\n--- figures and tables fit the page ---');
// A figure is responsive SVG, not a fixed drawing in a scroll box: a viewBox, an aspect ratio, a
// `width: 100%` rule and no minimum width. The stylesheet is read as it is served.
const stylesheets = cssFiles.map((name) => read(name)).join('\n');
const figureRule = /\.figure-svg\s*\{([^}]*)\}/.exec(stylesheets)?.[1] ?? '';
ok('the figure rule has no minimum width', !/min-width/.test(figureRule), figureRule.trim());
ok(
  'the figure rule scales to its container',
  /width:\s*100%/.test(figureRule) &&
    /height:\s*auto/.test(figureRule) &&
    /max-width:\s*100%/.test(figureRule),
);
const figurePages = [
  'getting-started.html',
  'fragments.html',
  'cache.html',
  'routing.html',
  'agents-and-ci.html',
];
let figureCount = 0;
for (const page of figurePages) {
  const html = read(page);
  for (const match of html.matchAll(/<svg\s+class="figure-svg"[^>]*>/g)) {
    figureCount += 1;
    const tag = match[0];
    ok(
      `${page}: figure ${figureCount} is responsive SVG`,
      /viewBox="0 0 \d+ \d+"/.test(tag) && tag.includes('preserveAspectRatio='),
    );
  }
  const sizes = [...html.matchAll(/<text[^>]*font-size="([\d.]+)"/g)].map((match) => Number(match[1]));
  const smallest = sizes.length === 0 ? 0 : Math.min(...sizes);
  ok(
    `${page}: every figure label is drawn for the scaled-down canvas (smallest ${smallest})`,
    sizes.length > 0 && smallest >= 13,
  );
  ok(
    `${page}: every table has its own scroll frame`,
    count(html, /<table/g) === count(html, /<div class="table-wrap"><table>/g),
    `${count(html, /<div class="table-wrap"><table>/g)} wrapped of ${count(html, /<table/g)}`,
  );
}
ok(`the site draws ${figureCount} figures`, figureCount === 6, `found ${figureCount}`);

console.log(`\n${failed === 0 ? 'ALL CHECKS PASSED' : `${failed} CHECK(S) FAILED`}`);
process.exitCode = failed === 0 ? 0 : 1;

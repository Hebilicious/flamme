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
ok(
  'the named-document basename limitation is gone, because the exemption follows the pattern',
  !declarations.includes("A named document's basename must be unique"),
  'the limitation page still claims two routes cannot declare the same handle',
);
has('the pattern exemption is recorded as landed', declarations, 'so two routes may declare the same handle');
ok(
  'the one-query-per-page row is gone',
  !declarations.includes('One query per page'),
  'the limitation page still says "One query per page"',
);
has('lazy components recorded as landed', declarations, 'Lazy route components');
has('several documents per page recorded as landed', declarations, 'Several documents per page');
has('@optimisticKey recorded as landed', declarations, 'id @optimisticKey marks the field');
has('the list positions recorded as landed', declarations, '@append, @prepend, @listTarget');
has('the subscription transport recorded as landed', declarations, 'Subscription transport');
has('the awaited SSR read recorded as landed', declarations, 'Awaited SSR read');
// The four rows the "Declared but not wired" table lost, asserted by the exact prose they used to
// carry: a stale row on this page is a claim that a shipped feature does not exist.
ok(
  'the @append declared-but-not-wired row is gone',
  !declarations.includes('Has no distinct compile-time branch'),
  'the @append row is still in the declared-but-not-wired table',
);
ok(
  'the config.defaultListTarget row is gone',
  !declarations.includes('so the target is always the configured value'),
  'the defaultListTarget row is still there',
);
ok(
  'the Artifact.optimisticKeys row is gone',
  !declarations.includes('Declared, no writer in the compiler'),
  'the Artifact.optimisticKeys row is still there',
);
has('the ListSpec.includeListID row is what remains', declarations, 'ListSpec.includeListID');
has('catch-all limitation added', declarations, 'Catch-alls are top-level');
has('unmarked-value limitation added', declarations, 'No validator for an unmarked value');
has('filesystem routing recorded as landed', declarations, 'Filesystem routing');
has('runtime prop descriptors recorded as landed', declarations, 'Runtime prop descriptors');
has('the incremental-compilation gap is stated with its numbers', declarations, '145-190 ms');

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
  ['fragments.html', 'one-operation', ['WHAT YOU WRITE', 'WHAT THE COMPILER EMITS', 'fragment MoveDisplay on SpeciesMove', 'visible: false', 'ONE REQUEST', 'THREE READS']],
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

console.log('\n--- the comparison page (served) ---');
const parityText = decoded('parity.html');
for (const column of ['Flamme', 'Houdini', 'urql', 'codegen client preset', 'gql.tada']) {
  has(`parity: the matrix has a ${column} column`, parityText, `<th>${column}</th>`);
}
for (const row of [
  'Compiler / codegen model',
  'Fragment masking',
  'Fragment colocation and reachability diagnostics',
  'Normalized cache',
  'Key configuration',
  'Lists and connections',
  'Cursor and offset pagination',
  'Optimistic updates and rollback',
  'Subscriptions',
  'Bundle size (client)',
  'Router integration',
  'Framework support',
  'Editor tooling',
  'Type inference source',
]) {
  has(`parity: the matrix has a ${row} row`, parityText, row);
}
has('parity: @defer and @stream rows are present', parityText, '<code>@defer</code> / <code>@stream</code>');
has('parity: persisted queries row is present', parityText, 'Persisted queries');
has('parity: SSR row is present', parityText, '>SSR<');
has('parity: the measured Flamme bundle size is stated', parityText, '32,466 B gzip');
has('parity: the gaps are ranked', parityText, 'Gaps worth closing, ranked');
has('parity: fragment-level pagination is ranked', parityText, 'Fragment-level pagination');
has('parity: the codegen/gql-tada answer is present', parityText, 'reuse or reimplementation');
has('parity: the bundle-size method is stated', parityText, 'esbuild --bundle --minify --format=esm');
has('parity: the gaps carry cost estimates', parityText, 'Cost: a generated companion query, a per-slot');
has('parity: the answer is that Flamme implements its own', parityText, 'Flamme implements fragment masking and type safety itself');
has('parity: the required brand is credited to gql.tada', parityText, 'From gql.tada: the <strong>required</strong> brand');
has('parity: type-level parsing is rejected with its reason', parityText, 'cannot produce a runtime selection tree');
has('parity: identity readFragment is rejected with its reason', parityText, 'if <code>useFragment</code> is identity we are strictly worse');

console.log('\n--- the parity cells that flipped (served) ---');
// Rows that moved from Partial/No to what the code now does. Each needle is the claim itself, so an
// edit that drops the feature from the page fails here rather than silently un-documenting it.
has(
  'parity: the lists row names the positions and the target',
  parityText,
  '<code>@append</code> / <code>@prepend</code> positions and <code>@listTarget(name:)</code>',
);
has(
  'parity: the optimistic row is a Yes with the generated-id remap',
  parityText,
  'writes an unresolved record under a generated id that the confirmation remaps',
);
has(
  'parity: the subscription row ships the websocket transport',
  parityText,
  '<code>createWebSocketTransport</code>',
);
has('parity: the subscription row names reconnection and resubscription', parityText, 'reconnection, resubscription');
has('parity: the SSR row names the awaited read', parityText, '<code>useAwaitedQuery</code>');
has('parity: the router row names lazy components', parityText, 'lazy-import their components');
has('parity: the router row names several documents on one route', parityText, 'a directory may declare several documents');
has('parity: the defer row says the loader resolves at its own first payload', parityText, 'resolves at its own first payload');
has('parity: the top-ranked gap is fragment-level pagination', parityText, 'Fragment-level pagination');
ok(
  'parity: the first-payload gap is closed and no longer ranked',
  !parityText.includes('Finish the first-payload path in the runtime'),
  'the ranked list still names the first-payload work',
);
ok(
  'parity: several queries per page is no longer a ranked gap',
  !parityText.includes('Several queries per page'),
  'the ranked list still names it',
);
ok(
  'parity: lazy route components are no longer a ranked gap',
  !parityText.includes('Lazy route components'),
  'the ranked list still names it',
);
has(
  'parity: @optimisticKey is no longer described as reserved',
  parityText,
  '<code>@optimisticKey</code> writes an unresolved record',
);

console.log('\n--- the comparison table is discoverable ---');
// A matrix nobody finds is a matrix nobody reads. It is a "Start here" page, and it is named where
// the question is actually asked: on the landing page beside the design description, in the
// architecture page's when-to-use section, and at the top of the limitations page, which is where a
// reader who has found a gap is already standing.
has(
  'landing: the comparison is offered as a feature, not only under "not finished yet"',
  articleText('index.html'),
  'Comparison with other clients',
);
ok(
  'landing: the comparison link points at /parity',
  contentOf('index.html').includes('href="/parity"'),
);
has(
  'architecture: the when-to-use section links the full matrix',
  articleText('architecture.html'),
  'is the full matrix against Houdini',
);
has(
  'limitations: the page links the comparison',
  articleText('limitations.html'),
  'puts every row here',
);
has(
  'parity: the sidebar entry names what the page compares',
  read('parity.html'),
  'Comparison with other clients',
);

console.log('\n--- every generated file example is marked as generated ---');
// The line the emitter writes as the first line of every generated file. A fenced block whose
// caption names a path under `.flamme/` is showing a generated file, so its first line has to be
// that banner: a reader who copies an example has to see the same line the compiler writes, and a
// page that shows a generated file without it teaches that the file is hand-written.
//
// JSON cannot carry a comment, so the one JSON example is checked the other way round: it must not
// pretend to hold a banner, and its page must name the command that writes it.
const BANNER = '/** This file is automatically generated by Flamme. Do not edit. */';
const CAPTION_OPEN = '<span class="code-caption">';
const codeBlockParts = (name) =>
  [...contentOf(name).matchAll(/<div class="code-block"([^>]*)>([\s\S]*?)<\/div>/g)].map((match) => {
    const open = match[2].indexOf(CAPTION_OPEN);
    const close = open === -1 ? -1 : match[2].indexOf('</span>', open);
    const caption = open === -1 ? '' : match[2].slice(open + CAPTION_OPEN.length, close);
    // From the end of the caption span: the language badge and the caption come before the body, so
    // reading from the start of the frame would prepend them to the first line of code.
    const body = close === -1 ? match[2] : match[2].slice(close + 7);
    return {
      lang: decode(/data-lang="([^"]*)"/.exec(match[1])?.[1] ?? ''),
      caption: decode(caption),
      code: decode(body.replace(/<[^>]*>/g, '')),
    };
  });
let bannerMarked = 0;
let bannerJson = 0;
for (const page of PAGES) {
  const name = page.file.replace(/\.md$/, '.html');
  for (const block of codeBlockParts(name)) {
    if (!block.caption.includes('.flamme/')) continue;
    const first = block.code.replace(/^\s+/, '').split('\n')[0] ?? '';
    if (block.lang === 'json') {
      bannerJson += 1;
      ok(
        `${name}: the JSON example ${block.caption} cannot hold a banner`,
        !first.startsWith('/**'),
        `first line: ${JSON.stringify(first.slice(0, 80))}`,
      );
      continue;
    }
    bannerMarked += 1;
    ok(
      `${name}: ${block.caption} starts with the generated banner`,
      first.startsWith(BANNER),
      `first line: ${JSON.stringify(first.slice(0, 80))}`,
    );
  }
}
ok(
  `every .flamme/ example is marked (${bannerMarked} with the banner, ${bannerJson} JSON)`,
  bannerMarked >= 6 && bannerJson === 1,
);
// The convention itself, stated where the generated tree is introduced and where the vocabulary
// lists what the compiler generates.
has('getting-started: the banner convention is stated', gs, BANNER);
has('concepts: the banner convention is named', decoded('concepts.html'), BANNER);
has(
  'persisted-queries: the JSON example names the command that writes it',
  decoded('persisted-queries.html'),
  'writes <code>.flamme/persisted.json</code>',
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
// The comparison matrix is the one table with a first column worth keeping in view while it scrolls
// sideways, so it is pinned with `position: sticky` and scoped to the page class the frontmatter
// sets; every other table on the site fits without it.
ok(
  'the comparison matrix pins its first column',
  read('parity.html').includes('parity-page') &&
    /\.parity-page \.table-wrap td:first-child\s*\{[^}]*position:\s*sticky/s.test(stylesheets) &&
    /\.parity-page \.table-wrap th:first-child\s*\{[^}]*background:/s.test(stylesheets),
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
ok(`the site draws ${figureCount} figures`, figureCount === 7, `found ${figureCount}`);

console.log('\n--- composition: one operation, one request (served) ---');
// The owner's question, and the page that answers it: a page query and the fragments it spreads are
// ONE GraphQL document in ONE request. The prose assertions are on the page's text with the tags
// taken out, because the claim is a sentence rather than a code block; the artifact assertions are on
// the fenced blocks, because a JSON literal inside Shiki's markup is split across spans.
const frText = articleText('fragments.html');
const frCode = codeBlocks('fragments.html').map(decode).join('\n');
has(
  'fragments: the compiler emits one operation and the wire carries one request',
  frText,
  'compile to a single GraphQL operation, sent as a single request',
);
has(
  'fragments: the rule is stated per document, not per fragment',
  frText,
  'one document, one request',
);
has(
  'fragments: the response is written once',
  frText,
  'The response is written once into the normalized cache',
);
has(
  'fragments: each component reads with zero further requests',
  frText,
  'any number of useFragment readers, at zero further requests',
);
has(
  'fragments: a fragment is never fetched on its own',
  frText,
  'A fragment is never fetched on its own',
);
has(
  'fragments: the layout case adds a document, not a fragment request',
  frText,
  'A layout can own a document too',
);
has(
  'fragments: the component read is a cache read, not a fetch',
  frText,
  'a cache read against the same record the page',
);
has(
  'fragments: Houdini is credited with the same mechanism',
  frText,
  "Houdini's compiler inlines fragments into the operation",
);
has(
  'fragments: Relay is credited with the same mechanism',
  frText,
  "Relay's compiler prints the operation",
);
// The before/after pair itself: what you write, the printed document with the definition appended,
// and the selection with the spread's fields inlined but invisible.
has('fragments: the page query is shown as a document file', frCode, 'query UserPage($id: ID!) {');
has('fragments: the appended definition is in the printed raw', frCode, 'fragment UserAvatar on User {');
has('fragments: the appended definition is printed sorted', frCode, 'avatarUrl\n    initials');
has('fragments: the spread fields are inlined as invisible', frCode, '"initials": { "type": "String", "keyRaw": "initials", "visible": false }');
has('fragments: the parent field stays visible', frCode, '"id": { "type": "ID", "keyRaw": "id", "visible": true }');
has('fragments: the fragment reference is emitted', frCode, '"UserAvatar": { "arguments": {} }');
for (const row of ['What you write', 'What the wire document contains', 'What the cache stores', 'What each component reads']) {
  has(`fragments: the composition table has a ${row} row`, frText, row);
}
has(
  'concepts: the pointer to the composition section is present',
  articleText('concepts.html'),
  'leave as one document in one request',
);
has(
  'architecture: the composition claim is stated on the architecture page',
  articleText('architecture.html'),
  'one GraphQL document in one HTTP request',
);

console.log('\n--- effect.html (served) ---');
// The two facts a reader needs before the API: the install line (Effect is a peer on the rc line,
// not the `latest` Effect 3) and the nine `Data.TaggedError`s the runtime taxonomy maps to.
const effectHtml = read('effect.html');
const effectText = tagFreeText('effect.html');
const effectCode = codeBlocks('effect.html').map(decode).join('\n');
console.log(
  `     code blocks: ${count(effectHtml, /class="code-block"/g)}, tables: ${count(effectHtml, /<table[ >]/g)}`,
);
has(
  'effect: the install line adds the package and its Effect peer',
  effectCode,
  'pnpm add @flamme/effect effect',
);
has('effect: the install line pins the rc line, not latest', effectCode, 'effect@4.0.0-rc.115');
// The taxonomy is one table row per tag, each row naming the runtime class it maps from. The row
// count is asserted, so a tag cannot be dropped or a tenth tag added silently.
const effectTables = [...contentOf('effect.html').matchAll(/<table[^>]*>([\s\S]*?)<\/table>/g)].map(
  (match) => match[1],
);
const taxonomy = effectTables.find((table) => table.includes('FlammeTransportError')) ?? '';
const taxonomyRows = rowsOf(taxonomy);
const ERROR_TAGS = [
  'FlammeTransportError',
  'FlammeHttpError',
  'FlammeGraphQLHttpError',
  'FlammeGraphQLError',
  'FlammeCacheMissError',
  'FlammeDisposedError',
  'FlammeSubscriptionError',
  'FlammeRuntimeFailure',
  'FlammeUnknownError',
];
ok(
  'effect: the error taxonomy table has one row per tagged error',
  taxonomy !== '' && taxonomyRows.length === ERROR_TAGS.length + 1,
  `${taxonomyRows.length === 0 ? 0 : taxonomyRows.length - 1} data rows`,
);
for (const tag of ERROR_TAGS) has(`effect: ${tag} is documented`, taxonomy, tag);
ok(
  'effect: all nine tagged errors reach the page',
  ERROR_TAGS.every((tag) => effectText.includes(tag)),
);
// The Vue half of the package: one client for the router's loaders and the atoms, the atom client's
// surface, and the page-query flow from `+page.gql` to the atom. The custom element is a plain
// `<script setup>` example, so the checks read the served code blocks rather than the prose.
has('effect: the atom bindings are installed at their rc version', effectCode, '@effect/atom-vue@4.0.0-rc.115');
has('effect: the atom client is built from the layer', effectCode, "createFlammeAtoms(flammeLayer({ url: '/graphql' }))");
has('effect: the router shares the atom client', effectCode, 'client: atoms.client');
has('effect: the plugin is installed before the mount', effectCode, 'app.use(flammeAtomsPlugin(atoms))');
has('effect: the DataLoader wiring is shown', effectCode, 'app.use(DataLoaderPlugin, dataLoader())');
has('effect: the page query is declared as a document', effectCode, 'query Info($id: Int! = 1)');
has('effect: the page atom is read with useAtomValue', effectCode, 'useAtomValue(() => queryData(page()))');
has('effect: the write path uses useAtom', effectCode, "useAtom(() => atoms.mutate(ToggleFavorite), { mode: 'promise' })");
has('effect: the atom client surface is listed', effectText, 'query(artifact, variables?, { policy, enabled })');
has('effect: the page atom is named', effectText, 'usePageAtom()');
has('effect: the page atom reads the route loader', effectText, 'the loader the route record carries');
has('effect: the request-count proof is stated', effectText, 'One request.');
has('effect: the read selectors are named', effectText, 'querySelect');
has('effect: the registry augmentation is shown', effectCode, 'interface FlammePageRegistry');
has('effect: what does not work yet is stated', effectText, 'SSR and hydration');
has('effect: the missing pagination arrows are stated', effectText, 'no cursor arrows');
has('errors: the atom client error has a row', decoded('errors.html'), 'FLM4013');
has('errors: the page-atom error has a row', decoded('errors.html'), 'FLM4014');

console.log('\n--- local-first.html (served) ---');
// The invariant is the page's whole design and the wiring is the part a reader copies, so both are
// asserted as the page serves them: the wiring from the code block, the prose from the article.
const localHtml = read('local-first.html');
const localText = tagFreeText('local-first.html');
const localCode = codeBlocks('local-first.html').map(decode).join('\n');
console.log(
  `     code blocks: ${count(localHtml, /class="code-block"/g)}, tables: ${count(localHtml, /<table[ >]/g)}`,
);
has(
  'local-first: the invariant sentence is served',
  localText,
  'the serialized cache is the confirmed state; the queue is the local intent',
);
has(
  'local-first: the mode is the documented default',
  localCode,
  'createFlamme({ fetch, keys, defaultKeys, local: true })',
);
has('local-first: the mode awaits ready before the first render', localCode, 'await flamme.ready');
has(
  'local-first: the explicit path still builds the store',
  localCode,
  'createLocalFirst({ adapter: browserAdapter() })',
);
has(
  'local-first: the explicit path installs the store plugin on the client',
  localCode,
  'plugins: [local.plugin]',
);
has('local-first: the explicit path binds the client to the store', localCode, 'local.connect(client)');
has('local-first: the explicit path restores before the first render', localCode, 'await local.restore()');
has('local-first: the store plugin is still exported for an explicit install', localCode, 'localFirstPlugin(local)');
has('local-first: the conflict policy is stated', localText, 'last write wins per field');
has(
  'local-first: local intent wins while pending, the server once it answers',
  localText,
  'the local intent is authoritative while an entry is pending and the server authoritative once it answers',
);

console.log('\n--- the local store is restore(), not hydrate() ---');
// The rename is site-wide. The retired spelling may appear once, in the sentence that documents the
// retirement; every code block on every page is asserted clean, because a copy from one of them is
// how a reader would get the old name back into an app.
let hydratedLocally = 0;
for (const page of PAGES) {
  const name = page.file.replace(/\.md$/, '.html');
  const code = codeBlocks(name).map(decode).join('\n');
  if (code.includes('local.hydrate()')) {
    hydratedLocally += 1;
    failed += 1;
    console.log(`FAIL ${name}: a code block still calls local.hydrate()`);
  }
}
ok('no code block on any page calls the retired local.hydrate()', hydratedLocally === 0);
has('local-first: the retirement is explained in prose', localText, 'typed never, and throws');
has('local-first: the mode is one option on the container', localText, 'a mode of the app container');
has('local-first: one plugin installs the client and the store', localCode, 'app.use(flamme.plugin)');
has('local-first: useMutation is local-first in the mode', localText, 'that call is local-first');
has('local-first: useSyncStatus is the status composable', localCode, 'useSyncStatus()');

console.log('\n--- compiler performance and the banner (served) ---');
// The measured numbers, not an estimate: the two corpora and what an edit costs on each. The banner
// inventory itself is asserted by the `.flamme/` example checks above; these are the sentences that
// state the convention and the four files that cannot carry it.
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

console.log('\n--- tutorial-pokedex.html (served) ---');
// The tutorial is the page a reader builds from, so the local-first property has to be stated before
// the first step rather than discovered at the end: durable data, offline answers, a queue that
// replays. The offline walkthrough is a section of the tour, not a subsection of "Running it".
const tutorialText = articleText('tutorial-pokedex.html');
const tutorialCode = codeBlocks('tutorial-pokedex.html').map(decode).join('\n');
has(
  'tutorial: the app is introduced as local-first',
  tutorialText,
  'The app is local-first, and that is part of the story rather than a step at the end',
);
has('tutorial: the durable read is stated up front', tutorialText, 'a reload paints from it');
has('tutorial: answering offline is stated up front', tutorialText, 'the app answers with the network off');
has(
  'tutorial: the queue and its replay are stated up front',
  tutorialText,
  'is queued and replayed when the connection returns',
);
has(
  'tutorial: the offline walkthrough is a section of its own',
  read('tutorial-pokedex.html'),
  'id="proving-it-offline"',
);
has('tutorial: the client turns on the container\'s local mode', tutorialCode, 'local: { adapter: browserAdapter(), key: LOCAL_SNAPSHOT_KEY }');
has('tutorial: the entry point awaits flamme.ready', tutorialCode, 'await flamme.ready;');
ok(
  'tutorial: the retired local.hydrate() spelling is gone',
  !tutorialCode.includes('local.hydrate()'),
  'the code blocks still name local.hydrate()',
);
has(
  'tutorial: the offline section names the app test that runs the same steps',
  tutorialText,
  'apps/pokedex/test/local-first.test.ts runs the same five steps',
);
// The tutorial is the app's own code, so it may not use the explicit path: that is what the local
// mode replaced, and a reader who copies the tour has no store to install by hand.
has('tutorial: the page uses the ordinary useMutation', tutorialCode, 'useMutation(toggleFavoriteDocument)');
ok(
  'tutorial: no code block uses the explicit local composables',
  !/useLocalFirst\(|useLocalMutation\(|localFirstPlugin\(/.test(tutorialCode),
  'the tour still shows the explicit path as the app code',
);
has('tutorial: the named document is part of the tour', tutorialCode, "+page.types.gql");
has('tutorial: the page reads its second document by handle', tutorialCode, "usePageQuery({ document: 'types' })");

console.log(`\n${failed === 0 ? 'ALL CHECKS PASSED' : `${failed} CHECK(S) FAILED`}`);
process.exitCode = failed === 0 ? 0 : 1;

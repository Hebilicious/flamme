#!/usr/bin/env node
/**
 * Targeted assertions for the pages the `@required` / `@when` / `@when_not` documentation added,
 * for the six build-time figures, and for the rule that no user-facing page names the
 * repository's build tooling.
 *
 * `verify.mjs` checks the shape of every page; this file checks that specific documented facts
 * reached the served HTML, so a section cannot be dropped by an edit that still builds. Run it
 * after `pnpm docs:site`, or on its own against an existing `dist/`.
 *
 * Usage:  node docs/site/checks.mjs
 */
import { readFileSync } from 'node:fs';

const read = (name) => readFileSync(`docs/site/dist/${name}`, 'utf8');
const declarations = read('limitations.html').replace(/<[^>]*>/g, '');
const d = read('directives.html');
const l = read('limitations.html');
const a = read('agents-and-ci.html');

let failed = 0;
const has = (label, text, needle) => {
  const ok = text.includes(needle);
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`);
};
const count = (text, re) => (text.match(re) ?? []).length;

console.log('--- directives.html (served) ---');
console.log(`     code blocks: ${count(d, /class="code-block"/g)} (all shiki: ${count(d, /<pre class="shiki /g)}), tables: ${count(d, /<table>/g)}, rows: ${count(d, /<tr>/g)}`);
has('@required detail section', d, 'id="required"');
has('@when and @when_not detail section', d, 'id="when-and-when_not"');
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
// with a substring: "when" occurs inside ordinary prose, so a substring test is not a test.
const unsupportedRows = [
  ...l.slice(l.indexOf('<table>'), l.indexOf('</table>')).matchAll(/<tr>([\s\S]*?)<\/tr>/g),
].map((match) => match[1].replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim());
const namesReservedDirective = (row, name) =>
  unsupportedRows.some((entry) => entry.startsWith(`${name} `) || entry.startsWith(`${name}(`));
has('@required/@when moved to the Landed table', l, '<code>@required</code>, <code>@when</code> / <code>@when_not</code>');
console.log(`     unsupported limitations: ${unsupportedRows.length - 1} rows`);
has('the unsupported table has no @required row', namesReservedDirective(unsupportedRows, '@required') ? '\u0000' : 'x', 'x');
has('the unsupported table has no @when row', namesReservedDirective(unsupportedRows, '@when') ? '\u0000' : 'x', 'x');
has('the unsupported table keeps the reserved-directives row', namesReservedDirective(unsupportedRows, 'Reserved directives') ? 'x' : '\u0000', 'x');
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
const routing = read('routing.html');
const gs = read('getting-started.html');
const fr = read('fragments.html');
console.log(`     code blocks: ${(routing.match(/class="code-block"/g) ?? []).length} (shiki: ${(routing.match(/<pre class="shiki /g) ?? []).length}), tables: ${(routing.match(/<table>/g) ?? []).length}`);
has('the page leads with the convention', routing, 'is the route table');
has('conventions table: index.vue', routing, '<code>index.vue</code>');
has('conventions table: [[id]].vue', routing, '<code>[[id]].vue</code>');
has('conventions table: catch-all is top level', routing, '<code>[...rest].vue</code>');
has('conventions table: +layout.vue', routing, '<code>+layout.vue</code>');
has('conventions table: +page.gql', routing, '<code>+page.gql</code>');
has('conventions table: 404.vue', routing, '<code>404.vue</code>');
has('usage snippet: createFlammeRouter', routing, 'createFlammeRouter');
has('usage snippet: usePageQuery with no argument', routing, 'usePageQuery()');
has('usage snippet: the shim import', routing, "@flamme/router/auto");
has('coercion table: Int', routing, '<code>Number(value)</code>');
has('coercion table: refused 1.5', routing, '<code>&quot;1.5&quot;</code> is refused');
has('coercion table: String stays a string', routing, '<code>&quot;7&quot;</code> → <code>&quot;7&quot;</code>');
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
has('the type-only form is kept', fr, 'defineProps&lt;{ species: SpriteInfo$key \| null }&gt;()');
has('the descriptor form is shown', fr, 'defineProps(SpriteInfoProp)');
has('the rename form is shown', fr, 'defineProps({ sprite: SpriteInfoProp.species })');
has('the module path is stated', fr, '$flamme/props');
has('the validator helper is named', fr, 'hasFragment');
has('the predicate is shown', fr, 'isSpriteInfoKey');
has('a plain object is rejected on purpose', fr, 'no marker, so <code>useFragment</code> would have no parent record');
has('@when accepted, @mask_disable rejected', fr, 'writes <strong>no</strong> marker');
has('the no-validator warning is present', fr, 'no validator can accept');

console.log('\n--- getting-started.html: routing and props (served) ---');
has('routing step exists', gs, 'id="8-routing-and-data-loading"');
has('the two-line setup is stated', gs, 'DataLoaderPlugin, dataLoader()');
has('the generated tree lists props.ts', gs, '<code>props.ts</code>');
has('the generated tree lists routes.ts', gs, '<code>routes.ts</code>');
has('the config table lists routing', gs, '<code>routing</code>');
has('the config table lists pagesDir', gs, '<code>pagesDir</code>');

console.log('\n--- agents-and-ci.html (served) ---');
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
  ['fragments.html', 'nested-fragments', ['INFO · QUERY', 'SPECIESPREVIEW.VUE', 'SPRITE.VUE', "SpeciesPreview: {"]],
  ['cache.html', 'runtime-flow', ['DocumentStore', 'subscribe(key, selection)', 'ON A MISS ONLY', 'RE-READ']],
  ['routing.html', 'route-loading', ['time', "push('/2')", 'the navigation guard runs the loader', 'usePageQuery()', 'src/pages/** is the route table']],
  ['agents-and-ci.html', 'scriptable-surfaces', ['generate(config, { check })', 'diagnostics[]', 'manifest.json', 'exit code']],
];
for (const [page, id, needles] of figures) {
  const text = read(page);
  const svg = text.slice(text.indexOf(`<title id="${id}-title">`));
  const figure = svg.slice(0, svg.indexOf('</svg>'));
  has(`${page}: ${id} renders inline SVG`, text, `<title id="${id}-title">`);
  has(`${page}: ${id} has a <desc> for screen readers`, figure, `<desc id="${id}-desc">`);
  has(`${page}: ${id} uses real text nodes`, figure, '<text ');
  has(`${page}: ${id} draws boxes`, figure, '<rect ');
  has(`${page}: ${id} draws an arrowhead`, figure, '<marker ');
  has(`${page}: ${id} has no literal colour (themed by CSS variables)`, /\b(?:fill|stroke)="#/.test(figure) ? '\u0000' : 'x', 'x');
  for (const needle of needles) has(`${page}: ${id} shows ${JSON.stringify(needle)}`, figure, needle);
}
// The masking boundary is the page's central idea: the masked field must be visibly cut, the
// $fragments entry must be present, and the child box must exist as its own group.
const masking = (() => {
  const text = read('fragments.html');
  const start = text.indexOf('<title id="fragment-masking-title">');
  return text.slice(start, text.indexOf('</svg>', start));
})();
has('masking: the cut element is dashed', masking, 'fig-box--danger fig-dash');
has('masking: the boundary is a dashed rule', masking, 'fig-link--soft fig-dash');
has('masking: the parent read names the child reference', masking, 'SpriteInfo: { parent:');
has('masking: the read is typed as a fragment key', masking, 'SpriteInfo$key');
has('masking: runtime undefined is stated', masking, '= undefined');

console.log('\n--- build tooling is not user-facing ---');
// The owner's rule: a reader of the docs must never be told to run this repository's task
// runner. agents-and-ci.html names moon once, inside the paragraph that says plainly it is this
// repository's internal tooling; every other page and every other paragraph must be clean.
const pages = [
  'index.html',
  'getting-started.html',
  'fragments.html',
  'cache.html',
  'directives.html',
  'tutorial-pokedex.html',
  'routing.html',
  'router.html',
  'ssr.html',
  'errors.html',
  'agents-and-ci.html',
  'api-reference.html',
  'limitations.html',
];
const articleOf = (text) => {
  const start = text.indexOf('<article class="prose">');
  return text
    .slice(start, text.indexOf('</article>', start))
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&middot;/g, '·')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
};
/** The one place moon may be named: the paragraph that says it is internal to this repository. */
const INTERNAL_NOTE = /This repository's own workflow[\s\S]*?on moon\./;
for (const page of pages) {
  let article = articleOf(read(page));
  if (page === 'agents-and-ci.html') article = article.replace(INTERNAL_NOTE, ' ');
  const hasTaskRun = /\bmoon\b|\bprototools\b|moon\.yml/i.test(article);
  has(`${page}: no moon/proto instruction in the prose`, hasTaskRun ? '\u0000' : 'x', 'x');
}
const internal = articleOf(a);
const withoutNote = internal.replace(INTERNAL_NOTE, '');
has('agents-and-ci: every moon mention is inside the labelled internal note', /\bmoon\b/i.test(withoutNote) ? '\u0000' : 'x', 'x');
has('agents-and-ci: the internal note is present', internal, "This repository's own workflow");

console.log(`\n${failed === 0 ? 'ALL CHECKS PASSED' : `${failed} CHECK(S) FAILED`}`);
process.exitCode = failed === 0 ? 0 : 1;

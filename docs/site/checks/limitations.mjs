/**
 * `limitations.html`: the two tables. The "what landed" table keeps the moved rows, and the
 * unsupported table is parsed row by row, so a stale row that claims a shipped feature does not
 * exist cannot survive an edit that still builds.
 */

export function run({ decoded, tagFreeText, rowsOf, has, ok, section }) {
  section('limitations.html (served)');
  const l = decoded('limitations.html');
  const declarations = tagFreeText('limitations.html');
  // The unsupported-limitations table's own rows, one per limitation. Parsed rather than matched
  // with a substring: "when" occurs inside ordinary prose, so a substring test is not a test. The
  // page carries two tables, so the unsupported one is found by its own header and only its rows are
  // inspected: the "what landed" table above it is where `@required` and `@when` are expected to be.
  const tables = [...l.matchAll(/<table[^>]*>([\s\S]*?)<\/table>/g)].map((match) => match[1]);
  const unsupported = tables.find((table) => table.includes('Behavior in v1')) ?? '';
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
  has('the pattern exemption is recorded as landed', declarations, 'so two routes may declare the same document file name');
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
  ok(
    'the catch-all-are-top-level limitation is gone',
    !declarations.includes('Catch-alls are top-level'),
    'the limitation page still claims a nested catch-all never matches',
  );
  has('unmarked-value limitation added', declarations, 'No validator for an unmarked value');
  has('filesystem routing recorded as landed', declarations, 'Filesystem routing');
  has('runtime prop descriptors recorded as landed', declarations, 'Runtime prop descriptors');
  has('the incremental-compilation gap is stated with its numbers', declarations, '112-147 ms');
  // The facts this page's "Landed" and "Behavioral gaps" rows now carry: a re-measured count, the
  // route-group diagnostics, the sixth comparison column, and no pointer into this repository's
  // internal notes (spec/, research/), which a reader of the published site cannot open.
  has('the Pokedex test count is current', declarations, 'Implemented, 160 tests.');
  has('the comparison list names Relay', declarations, 'Houdini, Relay, urql');
  has('the route-group diagnostics are named', declarations, 'FLM3005');
  has('the unused-file group diagnostic is named', declarations, 'FLM3008');
  has('the retired document option is named', declarations, 'FLM4015');
  ok(
    'the page carries no internal spec pointer',
    !declarations.includes('spec/spec.md'),
    'the page still points at spec/spec.md',
  );
  ok(
    'the page carries no internal research pointer',
    !declarations.includes('research/'),
    'the page still points at a research/ note',
  );
  // The codes this page now names that had no row before they were added: one assertion per code,
  // so a dropped row cannot survive a build that still renders.
  const errors = decoded('errors.html');
  has('errors: the plugin-failure row is present', errors, 'FLM2005');
  has('errors: the plugin failure names the plugin and the hook', errors, 'Compiler plugin');
  has('errors: the embedded-type warning has a row', errors, 'FLM1023');
  has('errors: the cursor-binding error has a row', errors, 'FLM1024');
  has('errors: the manifest error has a row', errors, 'FLM1025');
  has('errors: the defer/stream label error has a row', errors, 'FLM1026');
  has('errors: the deprecation warning has a row', errors, 'FLM1031');
  has('errors: @cache misuse is documented as FLM1011', errors, 'FLM1011');
  has(
    'errors: the @cache warning carries the real message',
    errors,
    'has no effect; the policy applies to queries only',
  );
  ok(
    'errors: FLM1015 stays the @key code',
    errors.includes('more than one @key directive'),
    'the FLM1015 row no longer describes the schema @key misuse',
  );
  // The route-group diagnostics this round corrected: the unrooted-group code is documented, its row
  // carries the root-index rule, and the retired layout document no longer points at a file the same
  // planner rejects.
  has('errors: the unrooted-group diagnostic has a row', errors, 'FLM3009');
  has(
    'errors: the unrooted-group row states the root-index rule',
    errors,
    'but no "index.vue" page renders there',
  );
  has(
    'errors: the unrooted-group row says the group plans no record',
    errors,
    'plans no record rather than being re-parented',
  );
  has(
    'errors: the retired layout document has its own message',
    errors,
    'not a second layout one',
  );
  has(
    'errors: the FLM4011 row exempts hand-written records',
    errors,
    'they compose onto an empty base instead of reporting',
  );
}

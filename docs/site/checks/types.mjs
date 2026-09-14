/**
 * `types.html`: the type surface of a compiled document and a fragment, the mapping onto the
 * reference tools, and the diagnostics table. The lines are asserted as served, so a section that
 * was dropped by an edit that still built fails here.
 */

export function run({ decoded, has, ok, section }) {
  section('types.html: the generated type surface (served)');
  const t = decoded('types.html');

  has('the page states where each type comes from', t, 'Where each type comes from');
  has('the per-document module is named', t, 'artifacts/<Name>.ts');
  has('the enum union file is named', t, 'graphql/enums.ts');
  has('the props module is named', t, 'props.ts');
  has('the barrel is named', t, 'DocumentMap');

  // The document surface: every name a compiled operation exports, plus the deferred predicates.
  for (const name of [
    'Info$result',
    'Info$unmasked',
    'Info$input',
    'Info$artifact',
    'is<Label>Ready',
    'has<Label>',
  ]) {
    has(`the document surface names ${name}`, t, name);
  }
  has('the handle type is shown', t, "Artifact<'query', Info$result, Info$input, never>");

  // The fragment surface, including the runtime validator that has no reference-tool analogue.
  for (const name of ['SpriteInfo$key', 'SpriteInfo$data', 'SpriteInfoProp', 'isSpriteInfoKey']) {
    has(`the fragment surface names ${name}`, t, name);
  }

  // The reference mapping: the surfaces the brief named, and the plain statement that the two
  // rejected ones were rejected for a reason.
  has('ResultOf is mapped', t, 'ResultOf<D>');
  has('VariablesOf is mapped', t, 'VariablesOf<D>');
  has('FragmentOf is mapped', t, 'FragmentOf<F>');
  has('parseDocument is mapped to none', t, 'parseDocument<In>');
  has('graphql.scalar is mapped to none', t, 'graphql.scalar(name, value)');
  has('Incremental is attributed to graphql-codegen', t, "not gql.tada's");
  has('the fragment brand is mapped', t, '$tada.fragmentRefs');
  has(
    '@include/@skip optionality is mapped',
    t,
    "Same rule, applied to the field's own property",
  );
  has('custom scalars are mapped', t, 'Custom scalars');
  has('unions and interfaces are mapped', t, 'Unions and interfaces');
  has('the definition-level opt-out is named', t, 'Definition-level <code>@_unmask</code>');
  has(
    'the @_unmask rejection gives the review reason',
    t,
    'The spread is where the decision is visible in review',
  );
  has(
    'the parseDocument rejection names the compiler-first reason',
    t,
    're-deriving types in the checker is what the compiler-first design avoids',
  );
  has('the @_optional gap is stated', t, 'A schema-non-null field cannot be made nullable');

  // The diagnostics table, and the conditions Flamme does not check.
  has('the diagnostics table exists', t, 'Document diagnostics');
  has('52001 is mapped to FLM1007', t, 'FLM1007');
  has('52004 is mapped to FLM1031', t, 'FLM1031');
  has('52005 is named as unchecked', t, '52005');
  has('the field-usage reason is stated', t, 'the compiler does not see a read');
  has('the per-file unused-fragment gap is stated', t, 'project-level reachability');

  // The checker section: vue-tsc is the authority, and the loop is linked.
  has('the checker section exists', t, 'How the checker sees the tree');
  has('vue-tsc is named as the type authority', t, '<code>vue-tsc</code> is the type authority');
  has('the two-command loop is linked', t, 'agents-and-ci');

  // The page and the agents-and-ci page have to agree on the deprecation contract.
  const a = decoded('agents-and-ci.html');
  ok(
    'agents-and-ci points at types for the diagnostics table',
    a.includes('/types'),
    'no link to /types',
  );
}

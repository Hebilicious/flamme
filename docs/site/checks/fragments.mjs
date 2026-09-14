/**
 * `fragments.html`: the two ways to declare the masked prop. The composition half of the page is
 * guarded by `composition.mjs`; the switch half by `syntax-switch.mjs`.
 */

export function run({ decoded, has, section }) {
  section('fragments.html: the two prop paths (served)');
  const fr = decoded('fragments.html');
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
  // A fragment module exports `$artifact`, `$key`, `$data`, the artifact type and the default
  // document; `$result`, `$input` and `$unmasked` are operation-only.
  has('the fragment artifact type is shown', fr, 'SpriteInfo$artifact');
  has('the default document export is shown', fr, 'export default document;');
  has(
    'the operation-only exports are named as such',
    fr,
    '<code>$result</code>, <code>$input</code> and <code>$unmasked</code> exist on operations only',
  );
  has('the fragment handle documents partial', fr, 'A <code>@defer</code>ed fragment reports this before its patch lands');
}

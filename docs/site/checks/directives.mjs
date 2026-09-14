/**
 * `directives.html`: the two detail sections a reader follows from the reference table, the
 * generated-type excerpt, the reserved-directive list with the compiler's own constant, and the
 * pass-through directives `ssr.md` links here for (`@defer`/`@stream`).
 */

export function run({ contentOf, codeBlocks, decoded, decode, count, rowsOf, has, ok, section }) {
  section('directives.html (served)');
  const d = decoded('directives.html');
  const dCode = codeBlocks('directives.html').map(decode).join('\n');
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
  // `@defer`/`@stream` are pass-through, declared with their real SDL signatures, and documented in
  // the reference table: `ssr.md` links here for them and would otherwise have no target.
  has(
    'the pass-through list names @defer and @stream',
    d,
    '<code>@include</code>, <code>@skip</code>, <code>@defer</code>, <code>@stream</code>',
  );
  has(
    '@defer is declared with its SDL signature',
    dCode,
    'directive @defer(if: Boolean = true, label: String) on FRAGMENT_SPREAD | INLINE_FRAGMENT',
  );
  has(
    '@stream is declared with its SDL signature',
    dCode,
    'directive @stream(if: Boolean = true, label: String, initialCount: Int = 0) on FIELD',
  );
  const rows = rowsOf(contentOf('directives.html'));
  const deferRow = rows.find((row) => row.startsWith('@defer ')) ?? '';
  const streamRow = rows.find((row) => row.startsWith('@stream ')) ?? '';
  has('reference row for @defer', deferRow, 'fragment spread, inline fragment');
  has('the @defer row names its arguments', deferRow, 'if: Boolean = true , label: String');
  has('reference row for @stream', streamRow, 'initialCount');
  // `@cache` misuse is the FLM1011 warning; FLM1015 belongs to the schema `@key` rules only.
  const cacheRow = rows.find((row) => row.startsWith('@cache ')) ?? '';
  has('the @cache row names FLM1011', cacheRow, 'FLM1011');
  ok(
    'the @cache row no longer claims FLM1015',
    !cacheRow.includes('FLM1015'),
    'the @cache reference row still names FLM1015',
  );
}

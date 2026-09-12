// Targeted assertions for the changed pages. The first two assertions in the previous run were
// broken checks, not broken pages: one matched text inside the new "Landed" row, the other assumed
// a quoting style the HTML entity encoder does not use. Both are fixed here.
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
const firstTable = l.slice(l.indexOf('<table>'), l.indexOf('</table>'));
has('@required/@when moved to the Landed table', l, '<code>@required</code>, <code>@when</code> / <code>@when_not</code>');
has('the unsupported table omits @required', firstTable.includes('required') ? '\u0000' : 'x', 'x');
has('the unsupported table omits @when', firstTable.includes('when') ? '\u0000' : 'x', 'x');
has('the unsupported table omits the old reserved row', firstTable.includes('both are') ? '\u0000' : 'x', 'x');
has('optimisticKey row rewritten', declarations, 'no longer in this group');
has('CLI command set updated', declarations, 'explain, refs and init');
has('persisted transport limitation kept', declarations, 'Persisted-query transport');
has('reserved directives row kept', declarations, 'Reserved directives');
has('remaining reserved set named in the page', declarations, '@optimisticKey');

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

console.log(`\n${failed === 0 ? 'ALL CHECKS PASSED' : `${failed} CHECK(S) FAILED`}`);
process.exitCode = failed === 0 ? 0 : 1;

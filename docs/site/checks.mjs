#!/usr/bin/env node
/**
 * Targeted assertions for the pages the `@required` / `@when` / `@when_not` documentation added.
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

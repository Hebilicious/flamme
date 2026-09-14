/**
 * `routing.html`: the file convention table, the coercion table, the generated module surface, the
 * request counts and the two named diagnostics.
 */

export function run({ decoded, count, has, section }) {
  section('routing.html (served)');
  const routing = decoded('routing.html');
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
}

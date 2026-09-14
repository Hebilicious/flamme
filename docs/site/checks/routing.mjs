/**
 * `routing.html`: the file convention table, the coercion table, the generated module surface, the
 * request counts and the two named diagnostics.
 *
 * `router.html`: the composition of hand-written records with the generated table. Its assertions
 * live here rather than in a module of their own because the two pages are one contract: the
 * conventions page owns the escape-hatch pointer, the explicit-API page owns the rules.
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
  has('conventions table: catch-all is a child of its directory record', routing, '<code>[...rest].vue</code>');
  has(
    'conventions table: the catch-all nests under its directory record',
    routing,
    'a child of the record that owns its directory',
  );
  has('catch-all section: the host rule', routing, 'the deepest record whose URL is a prefix');
  has(
    'catch-all section: the conventions-table pointer resolves',
    routing,
    'href="#_404-vue-and-notfound-vue"',
  );
  has('catch-all section: precedence is NOT_FOUND_FILES', routing, '<code>404.vue</code> wins');
  has('catch-all section: FLM3010 documented', routing, 'FLM3010');
  has(
    'catch-all section: the vue-router claim is corrected',
    routing,
    'vue-router matches a nested <code>:pathMatch(.*)*</code> child fine',
  );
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
  // One route beside the file tree: the hand-written record and its composition rules, which live on
  // the explicit-API page. A reader who needs a route the convention cannot express has to reach it
  // from here, and the pointer names the option and the collision diagnostic by name.
  has('escape hatch: the hand-written route pointer', routing, '<code>handwritten</code>');
  has('escape hatch: a matching name replaces a record', routing, 'a matching <code>name</code> replaces a record');
  has('escape hatch: path: \'\' is a pathless child', routing, '<code>path: \'\'</code> is a pathless');
  has('escape hatch: the collision diagnostic is named', routing, 'FLM4017');
  has(
    'escape hatch: the pointer links the composition section',
    routing,
    'router#hand-written-routes-beside-the-generated-table',
  );
  // The group placement rules: a top-level group nests under the root `index.vue` (the root layout's
  // `/` would otherwise be taken by the pathless record), and a group with no enclosing record is
  // FLM3009 instead of a silent root record at `path: ''`.
  has(
    'route group: a top-level group nests under the root index page',
    routing,
    'A top-level group nests under the root <code>index.vue</code>',
  );
  has('route group: the root layout is not a candidate', routing, 'is deliberately not a candidate');
  has('route group: FLM3009 documented', routing, 'FLM3009');
  has(
    'route group: an unrooted group is not re-parented',
    routing,
    're-parenting it to the URL root would silently drop its path',
  );
  has(
    'route group: a top-level group with no index is an edge case',
    routing,
    'A top-level route group with no root <code>index.vue</code>',
  );
  has(
    'route group: FLM3007 names the group the document moved to',
    routing,
    'naming the group the document belongs in',
  );
  has(
    'route group: a retired layout document gets its own message',
    routing,
    'not a second layout one',
  );

  section('router.html (served)');
  const router = decoded('router.html');
  console.log(
    `     code blocks: ${count(router, /class="code-block"/g)} (shiki: ${count(router, /<pre class="shiki /g)}), tables: ${count(router, /<table[ >]/g)}`,
  );
  has('composition: the option is named', router, '<code>handwritten</code>');
  has('composition: the compose helper is named', router, '<code>composeFlammeRoutes(');
  has('composition: a name match replaces the generated record', router, 'it <strong>replaces</strong> it');
  has('composition: a parent nests under a generated record', router, 'it nests under that record');
  has('composition: the unknown parent diagnostic', router, 'FLM4016');
  has('composition: the path collision diagnostic', router, 'FLM4017');
  has('composition: the duplicate name diagnostic', router, 'FLM4018');
  has('composition: the pathless child rule', router, 'pathless child');
  has('composition: the route-group shape is named', router, "path: ''");
  has('composition: the collision message names both records', router, 'already');
  has('composition: the collision message is worked through', router, 'take that record over deliberately');
  has('composition: the Pokedex record is the worked example', router, 'legacy-species');
  has('composition: a hand-written page uses createPageLoader', router, 'createPageLoader');
  has('composition: hand-written routes alone need no generated table', router, 'FLM4011');
  has('composition: the composed flat table is returned', router, 'readonly routes');
  has('composition: the replacement is used as written', router, 'nothing is inherited');
  // A group is the generator's pathless child, and the placement rule is part of the composition
  // contract: the root index hosts it, and an unrooted group is FLM3009.
  has(
    'composition: the group placement rule',
    router,
    'nests under the root <code>index.vue</code>',
  );
  has('composition: the unrooted group diagnostic', router, 'FLM3009');
  has('composition: the unrooted group names the file to add', router, 'naming the directory and the file to add');
}

/**
 * `parity.html`: the comparison matrix, the cells that flipped once the feature shipped, and the
 * three places that make the page discoverable.
 */

export function run({ decoded, articleText, contentOf, read, has, ok, section }) {
  section('the comparison page (served)');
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

  section('the parity cells that flipped (served)');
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

  section('the comparison table is discoverable');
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
}

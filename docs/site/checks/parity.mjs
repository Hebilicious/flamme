/**
 * `parity.html`: the comparison matrices, the marker discipline that keeps them readable, the
 * Relay column and the notes that carry the substance.
 *
 * The page is three tables of short markers, one row per capability and one column per tool, with
 * every cell linked to the note under its table. The assertions below parse the matrices rather
 * than matching prose inside them, because the design rule of the page is exactly that no prose
 * lives in a cell: a marker check fails the moment an edit puts a sentence back into one.
 */

/** The marker a tool cell may hold, and nothing else. */
const MARKERS = ['Yes', 'Partial', 'No', 'Unverified'];

/** The tool columns, in the order the page presents them. */
const COLUMNS = ['Flamme', 'Relay', 'Houdini', 'urql', 'Codegen preset', 'gql.tada'];

/** The longest a capability label may be, and the longest a tool marker may be. */
const LABEL_LIMIT = 48;
const MARKER_LIMIT = 12;

export function run({ decode, decoded, articleText, contentOf, read, has, ok, section }) {
  section('the comparison page (served)');
  const parityText = decoded('parity.html');
  const parityHtml = contentOf('parity.html');

  // The matrices as parsed cells: one entry per table, each row a list of `{ tag, text, html }`.
  // Cell text is decoded, so `Unverified` is compared as a reader sees it.
  const matrices = [...parityHtml.matchAll(/<table[^>]*>([\s\S]*?)<\/table>/g)].map((match) =>
    [...match[1].matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((row) =>
      [...row[1].matchAll(/<(th|td)[^>]*>([\s\S]*?)<\/\1>/g)].map((cell) => ({
        tag: cell[1],
        html: cell[2],
        text: decode(cell[2].replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim(),
      })),
    ),
  );

  section('the comparison matrices: shape');
  ok(`parity: the page carries three matrices (${matrices.length})`, matrices.length === 3);
  for (const column of COLUMNS) {
    has(`parity: every matrix has a ${column} column`, parityHtml, `<th>${column}</th>`);
  }
  const relayHeaders = (parityHtml.match(/<th>Relay<\/th>/g) ?? []).length;
  ok(
    `parity: the Relay column is in every matrix (${relayHeaders} of ${matrices.length})`,
    relayHeaders === matrices.length && relayHeaders > 0,
  );
  let widest = 0;
  let columnsOver = 0;
  matrices.forEach((matrix, index) => {
    for (const row of matrix) {
      widest = Math.max(widest, row.length);
      if (row.length > COLUMNS.length + 1) columnsOver += 1;
    }
    const header = matrix[0] ?? [];
    const expected = ['Capability', ...COLUMNS];
    ok(
      `parity: matrix ${index + 1} is one capability column plus ${COLUMNS.length} tool columns`,
      header.length === expected.length &&
        header.every((cell, column) => cell.tag === 'th' && cell.text === expected[column]),
      header.map((cell) => cell.text).join(' | '),
    );
  });
  ok(`parity: no matrix exceeds seven columns (widest ${widest})`, columnsOver === 0, `${columnsOver} rows over`);

  section('the comparison matrices: markers, not prose');
  // A tool cell holds one marker and one link. The marker text is the whole cell text, so an edit
  // that writes a sentence into a cell fails here rather than silently widening the table again.
  const stray = [];
  const loosePartial = [];
  const looseMarker = [];
  const looseLabel = [];
  let toolCells = 0;
  let partialCells = 0;
  const anchors = new Set();
  for (const matrix of matrices) {
    for (const [index, row] of matrix.entries()) {
      if (index === 0) continue;
      for (const [column, cell] of row.entries()) {
        if (column === 0) {
          if (
            cell.text.length > LABEL_LIMIT ||
            cell.text.split(' ').length > 6 ||
            /[.;:]/.test(cell.text)
          ) {
            looseLabel.push(`${cell.text.slice(0, 60)} (${cell.text.length} chars)`);
          }
          continue;
        }
        toolCells += 1;
        if (!MARKERS.includes(cell.text) || cell.text.length > MARKER_LIMIT) {
          stray.push(`${cell.text.slice(0, 40)} (${cell.text.length} chars)`);
          continue;
        }
        const link = /<a href="#([^"]+)"/.exec(cell.html);
        if (link === null) {
          looseMarker.push(cell.text);
          continue;
        }
        anchors.add(link[1]);
        if (cell.text === 'Partial') {
          partialCells += 1;
          if (!/<a href="#[^"]+">Partial<\/a>/.test(cell.html)) loosePartial.push(cell.html.slice(0, 60));
        }
      }
    }
  }
  ok(
    `parity: every tool cell is one short marker (${toolCells} cells, limit ${MARKER_LIMIT} chars)`,
    stray.length === 0,
    stray.join('; '),
  );
  ok('parity: no capability label is a sentence', looseLabel.length === 0, looseLabel.join('; '));
  ok(
    `parity: every Partial cell links to a note (${partialCells} partial cells)`,
    partialCells > 0 && loosePartial.length === 0,
    loosePartial.join('; '),
  );
  ok('parity: every tool cell links to a note', looseMarker.length === 0, looseMarker.join('; '));

  section('the comparison matrices: every link lands in a note');
  // A cell's link is the only navigation the table has, so each one has to resolve to a heading on
  // the page, and a row whose verdict is `Unverified` has to say what would settle it right there.
  const headingIds = new Set([...parityHtml.matchAll(/<h[23] id="([^"]+)"/g)].map((match) => match[1]));
  const missing = [...anchors].filter((anchor) => !headingIds.has(anchor));
  ok(
    `parity: every matrix link resolves to a note heading (${anchors.size} anchors)`,
    missing.length === 0,
    missing.join(', '),
  );
  const noteText = (slug) => {
    const start = parityHtml.indexOf(`id="${slug}"`);
    if (start === -1) return '';
    const rest = parityHtml.slice(start + slug.length);
    const next = rest.search(/<h[23] /);
    return decode((next === -1 ? rest : rest.slice(0, next)).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ');
  };
  const unverifiedAnchors = new Set();
  for (const matrix of matrices) {
    for (const [index, row] of matrix.entries()) {
      if (index === 0) continue;
      for (const [column, cell] of row.entries()) {
        if (column === 0 || cell.text !== 'Unverified') continue;
        const link = /<a href="#([^"]+)"/.exec(cell.html);
        if (link !== null) unverifiedAnchors.add(link[1]);
      }
    }
  }
  let unsettled = 0;
  for (const anchor of unverifiedAnchors) {
    if (!/would settle/.test(noteText(anchor))) unsettled += 1;
  }
  ok(
    `parity: every Unverified cell names what would settle it (${unverifiedAnchors.size} rows)`,
    unverifiedAnchors.size > 0 && unsettled === 0,
    `${unsettled} without the phrase`,
  );

  section('the comparison matrices: rows');
  for (const row of [
    'Compiler and codegen model',
    'Fragment masking',
    'Fragment colocation',
    'Unused or unreachable fragment diagnostics',
    'Type inference source',
    'Normalized cache',
    'Key configuration',
    'Lists and connections',
    'Query-level cursor pagination',
    'Fragment-level cursor pagination',
    'Offset pagination',
    'Optimistic updates and rollback',
    'Optimistic temporary ids',
    'Subscriptions',
    'Persisted queries',
    'SSR and hydration',
    'Router integration',
    'Framework support',
    'Editor tooling',
    'Client bundle size',
  ]) {
    has(`parity: the matrices have a ${row} row`, parityText, row);
  }
  has('parity: @defer and @stream rows are present', parityText, '<code>@defer</code> / <code>@stream</code>');

  section('the Relay column (served)');
  // The Relay facts the column is for, one assertion each: a dropped sentence in the notes fails
  // here rather than leaving a `Yes` or `Partial` cell unexplained.
  has(
    'relay: the compiler is named as a Rust compiler',
    parityText,
    'Rust compiler distributed as prebuilt per-platform binaries',
  );
  has('relay: one generated module per document', parityText, 'one generated module per document into <code>__generated__/</code>');
  has('relay: fragment masking is runtime-enforced', parityText, "reads the child's own reader AST from the store");
  has('relay: the normalized store is keyed on id', parityText, '<code>defaultGetDataID</code>');
  has('relay: no _id fallback is stated', parityText, 'there is no <code>_id</code> fallback');
  has('relay: fragment-level pagination is the only level', parityText, '<code>usePaginationFragment</code>');
  has('relay: the temp-id remap is named as absent', parityText, 'no automatic temp-id-to-server-id remap is documented or present');
  has('relay: the network layer owns multipart parsing', parityText, "parsing <code>multipart/mixed</code> is the network layer's job");
  has('relay: no WebSocket transport ships', parityText, 'no WebSocket transport does');
  has('relay: the persisted-query config is named', parityText, '<code>persistConfig</code>');
  has('relay: the experimental RSC entry is named', parityText, '<code>react-relay/rsc_EXPERIMENTAL</code>');
  has('relay: the official VS Code extension is named', parityText, '<code>meta.relay</code>');
  has('relay: the framework support is React and React Native', parityText, 'React Native');
  has('relay: the published bundle figure is stated', parityText, '70,453 B gzip');
  has('relay: the measured bundle figure is stated', parityText, '79,710 B gzip');

  section('the parity cells that flipped (served)');
  // Rows that moved from Partial/No to what the code now does. Each needle is the claim itself, so an
  // edit that drops the feature from the page fails here rather than silently un-documenting it.
  has(
    'parity: the lists row names the positions and the target',
    parityText,
    '<code>@append</code> / <code>@prepend</code> positions',
  );
  has('parity: the lists row names the target directive', parityText, '<code>@listTarget(name:)</code>');
  has(
    'parity: the optimistic row is a Yes with the generated-id remap',
    parityText,
    'remaps the record and every reference to the server id',
  );
  has(
    'parity: the subscription row ships the websocket transport',
    parityText,
    '<code>createWebSocketTransport</code>',
  );
  has('parity: the subscription row names resubscription', parityText, 'resubscription of every open subscription');
  has('parity: the SSR row names the awaited read', parityText, '<code>useAwaitedQuery</code>');
  has('parity: the router row names lazy components', parityText, 'lazy-import their page and layout components');
  has('parity: the router row names a second document on one route', parityText, 'route group declares a nested, pathless record');
  has('parity: the defer row says the loader resolves at its own first payload', parityText, 'resolves at its own first payload');
  has('parity: the defer row carries its limit on the SSR note', parityText, 'That limit is on the');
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
    '<code>@optimisticKey</code> marks the field that will hold a created record',
  );
  has(
    'parity: fragment-level pagination is a deliberate boundary, not an unexamined gap',
    parityText,
    'the boundary is deliberate',
  );
  has('parity: offset pagination is answered from the code', parityText, 'plans the four cursor arguments');
  has(
    'parity: pagination is split into query-level support and fragment-level absence',
    parityText,
    '<code>loadNextPage</code> and <code>loadPreviousPage</code> drive it',
  );

  section('the page has no internal-process content');
  // The page compares tools. It must not name this repository's internal reports or its spec, and it
  // must not describe a design decision as somebody's request.
  for (const needle of ['research/', 'spec/', 'the owner asked']) {
    ok(`parity: the page does not name ${needle}`, !parityText.includes(needle));
  }
  has('parity: the method section is sources and measurements', parityText, 'Sources and method');
  has('parity: the bundle method is stated', parityText, 'esbuild --bundle --minify --format=esm');
  has('parity: the gaps are ranked', parityText, 'Gaps worth closing, ranked');
  has('parity: the gaps carry cost estimates', parityText, 'Cost: a generated companion query, a per-slot');
  has('parity: the codegen/gql-tada answer is present', parityText, 'reuse or reimplementation');
  has('parity: the answer is that Flamme implements its own', parityText, 'Flamme implements fragment masking and type safety itself');
  has('parity: the required brand is credited to gql.tada', parityText, 'From gql.tada: the <strong>required</strong> brand');
  has('parity: type-level parsing is rejected with its reason', parityText, 'cannot produce a runtime selection tree');
  has('parity: identity masking is rejected with its reason', parityText, 'identity <code>useFragment</code>');
  has('parity: the measured Flamme bundle size is stated', parityText, '40,467 B gzip');
  has('parity: the stale Flamme bundle figure is marked superseded', parityText, 'is not reproducible against the current packages');
  has('parity: the codegen bundle figure is marked as build tooling', parityText, 'That tool never ships to an application');
  has('parity: the stale gql.tada figure is marked as not reproducible', parityText, '2,639 B gzip this page used to state');

  section('the comparison table is discoverable');
  // The two landing-page assertions are in `index.mjs`, with the rest of that page.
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

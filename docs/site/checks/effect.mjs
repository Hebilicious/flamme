/**
 * `effect.html`: the install line and the peer version, the nine-tag error taxonomy with its row
 * count, and the Vue half of the package from the atom client to the page atom.
 */

export function run({ read, contentOf, codeBlocks, decoded, tagFreeText, decode, count, rowsOf, has, ok, section }) {
  section('effect.html (served)');
  // The two facts a reader needs before the API: the install line (Effect is a peer on the rc line,
  // not the `latest` Effect 3) and the nine `Data.TaggedError`s the runtime taxonomy maps to.
  const effectHtml = read('effect.html');
  const effectText = tagFreeText('effect.html');
  const effectCode = codeBlocks('effect.html').map(decode).join('\n');
  console.log(
    `     code blocks: ${count(effectHtml, /class="code-block"/g)}, tables: ${count(effectHtml, /<table[ >]/g)}`,
  );
  has(
    'effect: the install line adds the package and its Effect peer',
    effectCode,
    'pnpm add @flamme/effect effect',
  );
  has('effect: the install line pins the rc line, not latest', effectCode, 'effect@4.0.0-rc.115');
  // The taxonomy is one table row per tag, each row naming the runtime class it maps from. The row
  // count is asserted, so a tag cannot be dropped or a tenth tag added silently.
  const effectTables = [...contentOf('effect.html').matchAll(/<table[^>]*>([\s\S]*?)<\/table>/g)].map(
    (match) => match[1],
  );
  const taxonomy = effectTables.find((table) => table.includes('FlammeTransportError')) ?? '';
  const taxonomyRows = rowsOf(taxonomy);
  const ERROR_TAGS = [
    'FlammeTransportError',
    'FlammeHttpError',
    'FlammeGraphQLHttpError',
    'FlammeGraphQLError',
    'FlammeCacheMissError',
    'FlammeDisposedError',
    'FlammeSubscriptionError',
    'FlammeRuntimeFailure',
    'FlammeUnknownError',
  ];
  ok(
    'effect: the error taxonomy table has one row per tagged error',
    taxonomy !== '' && taxonomyRows.length === ERROR_TAGS.length + 1,
    `${taxonomyRows.length === 0 ? 0 : taxonomyRows.length - 1} data rows`,
  );
  for (const tag of ERROR_TAGS) has(`effect: ${tag} is documented`, taxonomy, tag);
  ok(
    'effect: all nine tagged errors reach the page',
    ERROR_TAGS.every((tag) => effectText.includes(tag)),
  );
  // The Vue half of the package: one client for the router's loaders and the atoms, the atom client's
  // surface, and the page-query flow from `+page.gql` to the atom. The custom element is a plain
  // `<script setup>` example, so the checks read the served code blocks rather than the prose.
  has('effect: the atom bindings are installed at their rc version', effectCode, '@effect/atom-vue@4.0.0-rc.115');
  has('effect: the atom client is built from the layer', effectCode, "createFlammeAtoms(flammeLayer({ url: '/graphql' }))");
  has('effect: the router shares the atom client', effectCode, 'client: atoms.client');
  has('effect: the plugin is installed before the mount', effectCode, 'app.use(flammeAtomsPlugin(atoms))');
  has('effect: the DataLoader wiring is shown', effectCode, 'app.use(DataLoaderPlugin, dataLoader())');
  has('effect: the page query is declared as a document', effectCode, 'query Info($id: Int! = 1)');
  has('effect: the page atom is read with useAtomValue', effectCode, 'useAtomValue(() => queryData(page()))');
  has('effect: the write path uses useAtom', effectCode, "useAtom(() => atoms.mutate(ToggleFavorite), { mode: 'promise' })");
  has('effect: the atom client surface is listed', effectText, 'query(artifact, variables?, { policy, enabled })');
  has('effect: the page atom is named', effectText, 'usePageAtom()');
  has('effect: the page atom reads the route loader', effectText, 'the loader the route record carries');
  has('effect: the request-count proof is stated', effectText, 'One request.');
  has('effect: the read selectors are named', effectText, 'querySelect');
  has('effect: the registry augmentation is shown', effectCode, 'interface FlammePageRegistry');
  has('effect: what does not work yet is stated', effectText, 'SSR and hydration');
  has('effect: the missing pagination arrows are stated', effectText, 'no cursor arrows');
  has('errors: the atom client error has a row', decoded('errors.html'), 'FLM4013');
  has('errors: the page-atom error has a row', decoded('errors.html'), 'FLM4014');
}

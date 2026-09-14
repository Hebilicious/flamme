/**
 * `tutorial-pokedex.html`: the tour is the app's own code, so the local-first property is stated
 * before the first step and the explicit path never appears as the code a reader copies.
 */

export function run({ read, articleText, codeBlocks, decode, has, ok, section }) {
  section('tutorial-pokedex.html (served)');
  // The tutorial is the page a reader builds from, so the local-first property has to be stated before
  // the first step rather than discovered at the end: durable data, offline answers, a queue that
  // replays. The offline walkthrough is a section of the tour, not a subsection of "Running it".
  const tutorialText = articleText('tutorial-pokedex.html');
  const tutorialCode = codeBlocks('tutorial-pokedex.html').map(decode).join('\n');
  has(
    'tutorial: the app is introduced as local-first',
    tutorialText,
    'The app is local-first, and that is part of the story rather than a step at the end',
  );
  has('tutorial: the durable read is stated up front', tutorialText, 'a reload paints from it');
  has('tutorial: answering offline is stated up front', tutorialText, 'the app answers with the network off');
  has(
    'tutorial: the queue and its replay are stated up front',
    tutorialText,
    'is queued and replayed when the connection returns',
  );
  has(
    'tutorial: the offline walkthrough is a section of its own',
    read('tutorial-pokedex.html'),
    'id="proving-it-offline"',
  );
  has(
    "tutorial: the client turns on the container's local mode",
    tutorialCode,
    'local: {\n      adapter: options.adapter ?? browserAdapter(),',
  );
  has('tutorial: the entry point awaits flamme.ready', tutorialCode, 'await flamme.ready;');
  ok(
    'tutorial: the retired local.hydrate() spelling is gone',
    !tutorialCode.includes('local.hydrate()'),
    'the code blocks still name local.hydrate()',
  );
  has(
    'tutorial: the offline section names the app test that runs the same steps',
    tutorialText,
    'apps/pokedex/test/local-first.test.ts runs the same five steps',
  );
  // The tutorial is the app's own code, so it may not use the explicit path: that is what the local
  // mode replaced, and a reader who copies the tour has no store to install by hand.
  has('tutorial: the page uses the ordinary useMutation', tutorialCode, 'useMutation(toggleFavoriteDocument)');
  ok(
    'tutorial: no code block uses the explicit local composables',
    !/useLocalFirst\(|useLocalMutation\(|localFirstPlugin\(/.test(tutorialCode),
    'the tour still shows the explicit path as the app code',
  );
  // A page's second document is a route group now: a `(name)/+page.gql` with a `(name)/+page.vue`
  // beside it, read by the group's own record and rendered where the parent puts `<RouterView />`.
  // The retired `+page.<handle>.gql` spelling (FLM3007) and the `{ document }` option (FLM4015) are
  // gone from the tree, so the assertions name the surface that replaced them.
  has('tutorial: the second document is a route group', tutorialCode, '(types)/+page.gql');
  has(
    'tutorial: the group component reads its own record',
    tutorialCode,
    'usePageQuery<SpeciesTypes$result>()',
  );
  has(
    'tutorial: the parent renders the group through RouterView',
    tutorialCode,
    '<template #types><RouterView /></template>',
  );
  ok(
    'tutorial: the retired named-document spelling is gone from the code',
    !tutorialCode.includes("usePageQuery({ document: 'types' })") &&
      !tutorialCode.includes('+page.types.gql'),
    'the tour still shows the retired second-document spelling',
  );
  // The app has exactly one hand-written route: the legacy `/pokemon/:id` URL, composed through
  // `createFlammeRouter({ handwritten })` as a redirect onto the generated `[[id]]` page. The tour is
  // the app's own code, so the record is shown and the prose says there is one.
  has('tutorial: the hand-written legacy route is shown', tutorialCode, "path: '/pokemon/:id'");
  has(
    'tutorial: the hand-written route redirects onto the generated page',
    tutorialCode,
    "name: '[[id]]'",
  );
  has(
    'tutorial: the hand-written route composes through the handwritten option',
    tutorialCode,
    'handwritten: handwrittenRoutes',
  );
  has('tutorial: the one hand-written route is described', tutorialText, 'exactly one hand-written route');
}

/**
 * The local store is `restore()`, not `hydrate()`. The rename is site-wide: every code block on
 * every page is asserted clean, because a copy from one of them is how a reader would get the old
 * name back into an app.
 */

export function run({ PAGES, codeBlocks, tagFreeText, decode, has, ok, fail, section }) {
  section('the local store is restore(), not hydrate()');
  // The retired spelling may appear once, in the sentence that documents the retirement.
  const localText = tagFreeText('local-first.html');
  const localCode = codeBlocks('local-first.html').map(decode).join('\n');
  let hydratedLocally = 0;
  for (const page of PAGES) {
    const name = page.file.replace(/\.md$/, '.html');
    const code = codeBlocks(name).map(decode).join('\n');
    if (code.includes('local.hydrate()')) {
      hydratedLocally += 1;
      fail(`${name}: a code block still calls local.hydrate()`);
    }
  }
  ok('no code block on any page calls the retired local.hydrate()', hydratedLocally === 0);
  has('local-first: the retirement is explained in prose', localText, 'typed never, and throws');
  has('local-first: the mode is one option on the container', localText, 'a mode of the app container');
  has('local-first: one plugin installs the client and the store', localCode, 'app.use(flamme.plugin)');
  has('local-first: useMutation is local-first in the mode', localText, 'that call is local-first');
  has('local-first: useSyncStatus is the status composable', localCode, 'useSyncStatus()');
}

/**
 * `local-first.html`: the invariant sentence, the mode as the documented default, and the explicit
 * path a reader can still build by hand. The retired `local.hydrate()` spelling is guarded by
 * `restore.mjs`.
 */

export function run({ read, codeBlocks, tagFreeText, decode, count, has, section }) {
  section('local-first.html (served)');
  // The invariant is the page's whole design and the wiring is the part a reader copies, so both are
  // asserted as the page serves them: the wiring from the code block, the prose from the article.
  const localHtml = read('local-first.html');
  const localText = tagFreeText('local-first.html');
  const localCode = codeBlocks('local-first.html').map(decode).join('\n');
  console.log(
    `     code blocks: ${count(localHtml, /class="code-block"/g)}, tables: ${count(localHtml, /<table[ >]/g)}`,
  );
  has(
    'local-first: the invariant sentence is served',
    localText,
    'the serialized cache is the confirmed state; the queue is the local intent',
  );
  has(
    'local-first: the mode is the documented default',
    localCode,
    'createFlamme({ fetch, keys, defaultKeys, local: true })',
  );
  has('local-first: the mode awaits ready before the first render', localCode, 'await flamme.ready');
  has(
    'local-first: the explicit path still builds the store',
    localCode,
    'createLocalFirst({ adapter: browserAdapter() })',
  );
  has(
    'local-first: the explicit path installs the store plugin on the client',
    localCode,
    'plugins: [local.plugin]',
  );
  has('local-first: the explicit path binds the client to the store', localCode, 'local.connect(client)');
  has('local-first: the explicit path restores before the first render', localCode, 'await local.restore()');
  has('local-first: the store plugin is still exported for an explicit install', localCode, 'localFirstPlugin(local)');
  has('local-first: the conflict policy is stated', localText, 'last write wins per field');
  has(
    'local-first: local intent wins while pending, the server once it answers',
    localText,
    'the local intent is authoritative while an entry is pending and the server authoritative once it answers',
  );
}

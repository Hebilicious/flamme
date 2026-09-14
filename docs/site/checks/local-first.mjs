/**
 * `local-first.html`: the invariant sentence, the mode as opt-in through the container's `local`
 * option, and the explicit path a reader can still build by hand. The retired `local.hydrate()`
 * spelling is guarded by `restore.mjs`.
 */

export function run({ read, codeBlocks, tagFreeText, decode, count, has, ok, section }) {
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
  // The mode is opt-in, not a default: the page has to show the option and say that it is off until
  // the app sets it, or a reader concludes that local-first is what `createFlamme` always does.
  has(
    'local-first: the mode is turned on through the local option',
    localCode,
    'createFlamme({ fetch, keys, defaultKeys, local: true })',
  );
  has('local-first: the page says the mode is off until it is set', localText, 'The mode is off until you set it');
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
  // The page is a core concept, so the sidebar has to carry it there, between the cache page and
  // the directives page, under the label the page serves. What this reads is what a reader sees,
  // and `site.mjs` asserts only that the header and the sidebar never disagree.
  const shell = read('local-first.html');
  const sidebar = shell.slice(shell.indexOf('id="VPSidebarNav"'));
  const entries = [
    ...sidebar.matchAll(/<a class="[^"]*VPLink[^"]*"[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g),
  ].map((match) => ({
    href: match[1],
    label: decode(match[2].replace(/<[^>]*>/g, ' '))
      .replace(/\s+/g, ' ')
      .trim(),
  }));
  const at = entries.findIndex((item) => item.href === '/local-first');
  has('local-first: the sidebar entry is named Local-first', entries[at]?.label ?? '', 'Local-first');
  ok(
    'local-first: the sidebar places it among the core concepts',
    at > 0 && entries[at - 1]?.href === '/cache' && entries[at + 1]?.href === '/directives',
    `neighbours: ${entries[at - 1]?.href ?? 'none'}, ${entries[at + 1]?.href ?? 'none'}`,
  );
}

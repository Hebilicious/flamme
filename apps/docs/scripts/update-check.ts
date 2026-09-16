/**
 * The update path and the cache model, measured in a real browser.
 *
 * `scripts/offline-check.ts` proves a reload works with the network off. This script proves the rest:
 * that a deploy reaches a reader who is already on the page, that no reader is ever shown a document
 * assembled from two builds, that the generation a deploy replaced is still there for a page that has
 * not reloaded yet, that it is gone once it is no longer the previous one, and that an offline reload
 * still renders the build the worker is on.
 *
 * It works on a copy of `dist`, never the build itself, and it rebuilds that copy the way a build
 * would: it changes the prose, injects a marker into each of the four asset classes (a `<p>` in the
 * prerendered HTML and the title, a custom property in the stylesheet, a global assignment in the entry
 * chunk, and an entry in the search index), renames every chunk whose bytes changed with a fresh
 * content hash, and recomputes the precache version with the same `scripts/precache.ts` the build uses.
 * Then it drives the browser like a reader would and asserts what the reader sees.
 *
 * The steps, in order:
 *
 *   v1    load the built app, let the worker control it, and read the build's own markers
 *   ----  poison the cached document and the cached index: a current-generation cache entry must not
 *         be able to answer for a URL that can change under its own name
 *   v2    rebuild the served tree, then let the *page* find it: the tab the deploy happened under
 *         reloads itself, and all four asset classes must read as the new build
 *   grace a second tab, which never reloads, must still fetch its own (renamed) chunk: the generation
 *         the deploy replaced is kept for exactly that page
 *   v3    a second deploy: the grace moves on, and the first build's cache and chunks are gone
 *   off   with the network off, a reload must still render and run the new build from its own cache
 *
 * Run it after a build: `pnpm --filter @flamme/docs run update:check`. `DOCS_UPDATE_PORT` moves the
 * server.
 */

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';

import { appDir } from './build-content.ts';
import { manifestVersion, planPrecache, stampBuild, writePrecache } from './precache.ts';
import { createStaticServer } from './serve.ts';
import { GENERATION_PREFIX, META_CACHE_NAME } from './sw-policy.ts';

const run = promisify(execFile);

/**
 * Its own session and port, so a run never disturbs the other checks or a reader's browser.
 *
 * The session name carries the process id, so every run gets a browser profile that has never seen
 * this origin. A browser backs off from a service worker update check that failed - and between two
 * runs of this check the server is gone, so the checks it makes on its own do fail - and a backed-off
 * registration will not install a new worker even when `update()` is called explicitly. That backoff
 * lives in the profile, which is why the profile is per-run.
 */
const SESSION = `docs-update-${String(process.pid)}`;
const PORT = Number(process.env['DOCS_UPDATE_PORT'] ?? '4183');
const ORIGIN = `http://127.0.0.1:${String(PORT)}`;
/** The route every step stands on: one with prose, proofs and a place in the sidebar. */
const PAGE = '/proofs';
/** The first sentence of `content/proofs.md`, which the rebuild rewrites with the marker. */
const PROSE = 'Every actionable claim';
/** The tab that arrived first. It keeps its build tag, so the first deploy makes it reload itself. */
const TAB_FIRST = 0;
/** The tab that loses its build tag, so it stays on the old build: the page the grace is for. */
const TAB_LEFT = 1;

/** The builds this check stands in for. The marker is the phrase every asset class carries. */
const MARKER_TWO = 'the second build';
const MARKER_THREE = 'the third build';

/** Where each asset class carries the marker, so the check can read it back in the page. */
const PROBE_ATTRIBUTE = 'data-build-probe';
const PROBE_PROPERTY = '--flamme-build-probe';
const PROBE_GLOBAL = 'flammeBuildProbe';
/** A word no page of the documentation contains: only the rebuilt search index can answer for it. */
const PROBE_WORD = 'wombat';
const PROBE_SLUG = 'build-probe';

/** The text files a rebuild rewrites: the prerendered HTML, the chunks, the stylesheet, the index. */
const TEXT = new Set(['.html', '.js', '.mjs', '.json', '.css']);

/** How long the check waits for a deploy to take over before it changes route once. */
const UPDATE_WAIT_MS = 8000;
/**
 * How long one `playwright-cli` command may take.
 *
 * A page that is mid-navigation has no execution context, and a command sent to it waits for one that
 * may never come. A timeout turns that from a hang into a failure with the command that caused it;
 * every legitimately slow step here is a navigation on localhost.
 */
const CLI_TIMEOUT_MS = 60_000;

/** Runs one `playwright-cli` command in this script's session and returns its trimmed output. */
async function cli(args: readonly string[]): Promise<string> {
  try {
    const result = await run('playwright-cli', [`-s=${SESSION}`, '--raw', ...args], {
      env: process.env,
      maxBuffer: 32 * 1024 * 1024,
      timeout: CLI_TIMEOUT_MS,
    });
    return decode(result.stdout.trim());
  } catch (error) {
    throw new Error(`playwright-cli ${args.join(' ')} failed: ${failureOutput(error)}`, {
      cause: error,
    });
  }
}

/** `--raw` prints a string as JSON, so a quoted result arrives quoted. */
function decode(value: string): string {
  if (!value.startsWith('"') || !value.endsWith('"')) return value;
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === 'string' ? parsed : value;
  } catch {
    return value;
  }
}

/** What a failed `playwright-cli` printed, as a string, without stringifying an object. */
function failureOutput(error: unknown): string {
  if (typeof error !== 'object' || error === null) return 'the command failed';
  const stderr: unknown = Reflect.get(error, 'stderr');
  if (typeof stderr === 'string' && stderr.trim() !== '') return stderr.trim();
  const stdout: unknown = Reflect.get(error, 'stdout');
  if (typeof stdout === 'string' && stdout.trim() !== '') return stdout.trim();
  return 'the command failed with no output';
}

/**
 * A read that is allowed to fail.
 *
 * The page this check watches reloads itself when a deploy lands, so a read can arrive after its
 * document is gone ("Execution context was destroyed"). That is the update working, not a failure,
 * and it is exactly the moment the diagnostics are trying to describe.
 */
async function bestEffort(args: readonly string[]): Promise<string> {
  try {
    return await cli(args);
  } catch {
    return '(the page was reloading)';
  }
}

/** One assertion, printed with what was observed whether it held or not. */
function check(label: string, observed: string, expected: string): void {
  const ok = observed === expected;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}: ${JSON.stringify(observed)}`);
  if (!ok) {
    throw new Error(
      `${label}: expected ${JSON.stringify(expected)}, observed ${JSON.stringify(observed)}`,
    );
  }
}

/** The file name of a path, with no directory. */
function baseName(file: string): string {
  return file.slice(file.lastIndexOf('/') + 1);
}

/** The name a chunk would have if it were built from `value`: `name-<hash>.ext`, as vite writes it. */
function contentHashName(name: string, value: string): string {
  const dot = name.lastIndexOf('.');
  const extension = dot === -1 ? '' : name.slice(dot);
  const stem = (dot === -1 ? name : name.slice(0, dot)).replace(/-[^-]*$/, '');
  return `${stem}-${createHash('sha256').update(value).digest('base64url').slice(0, 8)}${extension}`;
}

/** Every file under `dir`, as paths relative to it. */
async function listFiles(dir: string, base: string = dir): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const found = await Promise.all(
    entries.map(async (entry): Promise<string[]> => {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) return listFiles(full, base);
      return entry.isFile() ? [relative(base, full)] : [];
    }),
  );
  return found.flat();
}

/** The entries of a search index, read without asserting the file's shape. */
function indexEntries(value: unknown): readonly Record<string, unknown>[] {
  const entries: unknown =
    typeof value === 'object' && value !== null ? Reflect.get(value, 'entries') : undefined;
  if (!Array.isArray(entries)) return [];
  return entries.filter(
    (entry: unknown): entry is Record<string, unknown> =>
      typeof entry === 'object' && entry !== null,
  );
}

/** What one {@link rebuild} produced, for the assertions that follow it. */
interface Rebuilt {
  /** The phrase every asset class now carries. */
  readonly marker: string;
  /** The entry chunk the rebuild wrote. */
  readonly entry: string;
  /** The entry chunk it replaced, whose name the previous build's markup still asks for. */
  readonly previous: string;
  /** How many chunks were renamed. */
  readonly renamed: number;
  /** How many pages were restamped with the new build tag. */
  readonly stamped: number;
  /** The version the served tree's worker now names. */
  readonly version: string;
}

/**
 * Rewrites the served tree the way a build would after a content change.
 *
 * Every asset class gets a marker a reader can be shown: the prerendered HTML carries a `<p>` and a
 * title suffix, the stylesheet a custom property the page computes, the entry chunk a global it
 * assigns, and the search index an entry whose text only the new build has. The prose changes too, so
 * the compiled content module is genuinely different bytes. Then every chunk that changed gets a name
 * hashed from its new bytes, exactly like `vite build`, with every reference following it: renaming is
 * not cosmetic, because a rebuild that left a changed chunk under its old URL would be testing the
 * browser's caches rather than the worker's.
 *
 * The names are computed to a fixed point, because a chunk's bytes contain the names of the chunks it
 * imports. Every step starts from the bytes on disk, so calling this twice produces the second build
 * after the first, not a compound of the two.
 */
async function rebuild(served: string, marker: string): Promise<Rebuilt> {
  const files = await listFiles(served);
  const assets = files.filter(
    (file) => file.startsWith('assets/') && /\.(js|mjs|css)$/.test(file),
  );
  const previousBytes = new Map<string, Buffer>(
    await Promise.all(
      files.map(async (file): Promise<[string, Buffer]> => [file, await readFile(join(served, file))]),
    ),
  );

  // The entry chunk is the one the prerendered shell loads, not the one whose name looks likeliest.
  const shell = previousBytes.get('index.html')?.toString('utf8') ?? '';
  const entryBase = /<script[^>]*src="\/assets\/([^"]+)"/.exec(shell)?.[1] ?? '';
  const entryFile = `assets/${entryBase}`;

  /** The bytes of one file with this build's marker in it and every renamed chunk pointed at. */
  const render = (file: string, names: ReadonlyMap<string, string>): string => {
    const original = previousBytes.get(file)?.toString('utf8') ?? '';
    const extension = extname(file);

    if (file === 'search-index.json') {
      const parsed: unknown = JSON.parse(original);
      const base: Record<string, unknown> =
        typeof parsed === 'object' && parsed !== null ? { ...parsed } : {};
      const others = indexEntries(parsed).filter((entry) => entry['slug'] !== PROBE_SLUG);
      const probe = {
        slug: PROBE_SLUG,
        path: '/',
        title: `${PROBE_WORD} build probe`,
        group: 'build',
        headings: [],
        text: `${PROBE_WORD} ${marker}`,
      };
      return JSON.stringify({ ...base, entries: [probe, ...others] });
    }

    let source = original;
    // The prose, so the compiled content is different bytes in every build. Idempotent: the phrase a
    // previous rebuild wrote is part of what the pattern matches.
    source = source.replaceAll(
      /Every actionable claim(?: of the [a-z]+ build)? in this documentation/g,
      `Every actionable claim of ${marker} in this documentation`,
    );
    if (extension === '.html') {
      source = source
        .replaceAll(/<p data-build-probe>[^<]*<\/p>/g, '')
        .replaceAll(/ \(the [a-z]+ build\)/g, '')
        .replaceAll('</title>', ` (${marker})</title>`)
        .replaceAll('</body>', `<p ${PROBE_ATTRIBUTE}>${marker}</p></body>`);
    }
    if (extension === '.css') {
      source = source
        .replaceAll(/--flamme-build-probe:[^;}]*;?/g, '')
        .concat(`\n:root{${PROBE_PROPERTY}: ${marker}}\n`);
    }
    if (file === entryFile) {
      // At the top of the module, before anything it imports: the marker is what proves the *new*
      // JavaScript executed, not merely that the new file was downloaded.
      source = source
        .replaceAll(/^globalThis\.flammeBuildProbe = [^\n]*\n/gm, '')
        .replace(/^/, `globalThis.${PROBE_GLOBAL} = ${JSON.stringify(marker)};\n`);
    }
    for (const [before, after] of names) source = source.replaceAll(before, after);
    return source;
  };

  // The fixed point: guess that every chunk keeps its name, hash what it would contain, follow the
  // names that come out, and repeat until the mapping stops moving.
  let names = new Map<string, string>(assets.map((file) => [baseName(file), baseName(file)]));
  for (let round = 0; round < 6; round += 1) {
    const next = new Map<string, string>();
    for (const file of assets) {
      const base = baseName(file);
      next.set(base, contentHashName(base, render(file, names)));
    }
    const stable =
      next.size === names.size && [...next].every(([before, after]) => names.get(before) === after);
    names = next;
    if (stable) break;
  }

  // Write every asset under its new name, every other text file with the new references, and remove
  // the assets that were renamed.
  await Promise.all(
    files
      .filter((file) => TEXT.has(extname(file)))
      .map(async (file): Promise<void> => {
        const base = baseName(file);
        const renamed = file.startsWith('assets/') ? names.get(base) : undefined;
        const target = renamed === undefined ? file : `assets/${renamed}`;
        await writeFile(join(served, target), render(file, names), 'utf8');
        if (renamed !== undefined && renamed !== base) await rm(join(served, file));
      }),
  );

  if (entryBase === '') {
    throw new Error('the build has no entry chunk: run a build first');
  }
  const previous = baseName(entryFile);
  const entry = names.get(previous) ?? previous;

  // The same three steps the build takes, in the same order: hash the tree with the build tag
  // normalised, stamp the version into every page, then write the worker that names it.
  const plan = await planPrecache(served);
  const stamped = await stampBuild(served, plan.version);
  await writePrecache(served, plan);
  return {
    marker,
    entry,
    previous,
    renamed: [...names].filter(([before, after]) => before !== after).length,
    stamped,
    version: plan.version,
  };
}

/** The version a built tree's manifest names. */
async function versionOfTree(root: string): Promise<string> {
  return (await manifestVersion(root)) ?? '(no version)';
}

/**
 * The generation caches the browser holds, sorted, as one string: the app's own caches only, so the
 * record the worker keeps its generation list in is not part of the observation.
 */
async function generations(): Promise<string> {
  return cli([
    'eval',
    `caches.keys().then((names) => names.filter((name) => name.startsWith(${JSON.stringify(GENERATION_PREFIX)}) && name !== ${JSON.stringify(META_CACHE_NAME)}).sort().join(','))`,
  ]);
}

/** The build the page's own markup carries, from the tag `scripts/prerender.ts` writes. */
async function pageBuild(attempt = 0): Promise<string> {
  try {
    return await cli([
      'eval',
      `(document.querySelector('meta[name="flamme-build"]') || { content: '(none)' }).content`,
    ]);
  } catch (error) {
    if (attempt >= 4) throw error;
    await new Promise((done) => setTimeout(done, 250));
    return pageBuild(attempt + 1);
  }
}

/** `yes` when the page's text contains `needle`, retried while a reload is in flight. */
async function pageContains(needle: string, attempt = 0): Promise<string> {
  try {
    return await cli([
      'eval',
      `document.body.innerText.includes(${JSON.stringify(needle)}) ? 'yes' : 'no'`,
    ]);
  } catch (error) {
    if (attempt >= 4) throw error;
    await new Promise((done) => setTimeout(done, 250));
    return pageContains(needle, attempt + 1);
  }
}

/**
 * Whether the search box, driven as a reader drives it, answers for the rebuild's own word.
 *
 * The index is fetched on the first keystroke, so the read is polled rather than taken once: the
 * answer for a word only the rebuilt index contains is the reader-visible half of the index class.
 */
async function searchFindsProbe(attempt = 0): Promise<string> {
  if (attempt === 0) await cli(['fill', '.search-input', PROBE_WORD]);
  await new Promise((done) => setTimeout(done, 200));
  const results = await bestEffort([
    'eval',
    `(document.querySelector('[data-testid=search-results]') || { innerText: '' }).innerText`,
  ]);
  if (results.includes(PROBE_WORD)) return 'probe';
  return attempt + 1 >= 20 ? '(no results)' : searchFindsProbe(attempt + 1);
}

/** One line of diagnostics about the page and its worker, for a step that did not arrive. */
async function diagnose(): Promise<void> {
  const states = `(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    return [
      registration.installing ? registration.installing.state : 'none',
      registration.waiting ? registration.waiting.state : 'none',
      registration.active ? registration.active.state : 'none',
    ].join('/');
  })()`;
  const handshake = `(async () => {
    const controller = navigator.serviceWorker.controller;
    if (controller === null) return 'no controller';
    return await new Promise((resolve) => {
      const channel = new MessageChannel();
      const timer = setTimeout(() => { resolve('nothing'); }, 3000);
      channel.port1.onmessage = (event) => { clearTimeout(timer); resolve(JSON.stringify(event.data)); };
      try { controller.postMessage({ type: 'flamme-docs:version' }, [channel.port2]); }
      catch (error) { clearTimeout(timer); resolve('threw ' + String(error)); }
    });
  })()`;
  console.log(
    `      observed: worker states installing/waiting/active ${await bestEffort(['eval', states])}\n` +
      `        a handshake with the controller answers ${await bestEffort(['eval', handshake])}\n` +
      `        the caches are ${await bestEffort(['eval', 'caches.keys().then((names) => names.join(","))'])}\n` +
      `        their sizes are ${await bestEffort(['eval', `(async () => {
        const names = await caches.keys();
        const sizes = await Promise.all(names.map(async (name) => {
          const cache = await caches.open(name);
          return name + '=' + String((await cache.keys()).length);
        }));
        return sizes.join(' ');
      })()`])}\n` +
      `        the reload guard says ${await bestEffort(['eval', "String(sessionStorage.getItem('flamme-docs-reloaded-from'))"])}\n` +
      `        the tabs are:\n${await bestEffort(['tab-list'])}`,
  );
}

/**
 * The build the page's controller answers with, over the same message channel `src/sw.ts` uses.
 *
 * This is the other half of the invariant the markers state: the page's own build tag and the version
 * its controller serves have to be the same string, so a page that reads as the new build while a
 * previous worker is still active is a failure rather than a pass.
 */
async function controllerVersion(): Promise<string> {
  return cli([
    'eval',
    `(async () => {
      const controller = navigator.serviceWorker.controller;
      if (controller === null) return '(no controller)';
      return await new Promise((resolve) => {
        const channel = new MessageChannel();
        const timer = setTimeout(() => { resolve('(silent)'); }, 2000);
        channel.port1.onmessage = (event) => { clearTimeout(timer); resolve(String(event.data.version)); };
        try { controller.postMessage({ type: 'flamme-docs:version' }, [channel.port2]); }
        catch (error) { clearTimeout(timer); resolve('(threw)'); }
      });
    })()`,
  ]);
}

/** Waits until the page reports `version` for `marker`, or the deadline passes. */
async function waitForBuild(
  version: string,
  marker: string,
  started: number,
  timeoutMs: number,
): Promise<{ readonly seen: boolean; readonly ms: number; readonly observed: string }> {
  const markers = await bestEffort(['eval', markersExpression(version, marker)]);
  const ms = Date.now() - started;
  // The markers are the page's own build. The controller has to be serving that same build, which is
  // a message round trip of its own: a page can read as the new build from the network while the
  // worker that owns its cache is still the previous one.
  const observed = markers.startsWith('match')
    ? `${markers} controller=${await controllerVersion()}`
    : markers;
  if (markers.startsWith('match') && observed.endsWith(`controller=${version}`)) {
    return { seen: true, ms, observed };
  }
  if (ms >= timeoutMs) return { seen: false, ms, observed };
  await new Promise((done) => setTimeout(done, 200));
  return waitForBuild(version, marker, started, timeoutMs);
}

/** The in-page test `waitForBuild` polls: every asset class, and the page's own build tag. */
function markersExpression(version: string, marker: string): string {
  return `(() => {
    const html = (document.querySelector('[${PROBE_ATTRIBUTE}]') || { textContent: '' }).textContent.trim();
    const css = getComputedStyle(document.documentElement).getPropertyValue('${PROBE_PROPERTY}').trim();
    const js = String(globalThis.${PROBE_GLOBAL});
    const tag = (document.querySelector('meta[name="flamme-build"]') || { content: '' }).content;
    const all = html === ${JSON.stringify(marker)} && css === ${JSON.stringify(marker)} && js === ${JSON.stringify(marker)} && tag === ${JSON.stringify(version)};
    return (all ? 'match ' : 'wait ') + JSON.stringify({ html, css, js, tag });
  })()`;
}

async function main(): Promise<void> {
  const dist = resolve(appDir, 'dist');
  if (!existsSync(resolve(dist, 'sw.js'))) {
    throw new Error('no build: run `pnpm --filter @flamme/docs run build` first');
  }
  const served = await mkdtemp(join(tmpdir(), 'flamme-docs-update-'));
  await cp(dist, served, { recursive: true });
  const server = createStaticServer(served);
  await new Promise<void>((ready, failed) => {
    server.once('error', failed);
    server.listen(PORT, '127.0.0.1', ready);
  });
  try {
    try {
      await cli(['close']);
    } catch {
      // No session open; nothing to close.
    }

    // ---- v1: a reader arrives ----------------------------------------------------------------
    await cli(['open', `${ORIGIN}${PAGE}`]);
    // A reader arriving at this origin for the first time. The reload guard `src/sw.ts` keeps lives in
    // session storage, and a previous run of this check is not part of the update path.
    await cli(['eval', 'sessionStorage.clear()']);
    check('v1: the content is rendered', await pageContains(PROSE), 'yes');
    check(
      'v1: the worker is active',
      await cli([
        'eval',
        "navigator.serviceWorker.ready.then((registration) => registration.active ? registration.active.state : 'none')",
      ]),
      'activated',
    );
    // One reload makes this page a client of the worker, which is the state a deploy is about.
    await cli(['reload']);
    check(
      'v1: the worker controls the page',
      await cli(['eval', "navigator.serviceWorker.controller ? 'yes' : 'no'"]),
      'yes',
    );
    const first = await versionOfTree(served);
    check('v1: the page carries the first build tag', await pageBuild(), first);
    check('v1: the worker serves the build the page carries', await controllerVersion(), first);
    check(
      'v1: the browser holds exactly the first generation',
      await generations(),
      `${GENERATION_PREFIX}${first}`,
    );
    check('v1: the page runs no rebuild marker', await cli(['eval', `String(globalThis.${PROBE_GLOBAL})`]), 'undefined');
    check('v1: the search box cannot find the rebuild word', await searchFindsProbe(), '(no results)');

    // ---- a cached non-hashed response cannot answer for a URL that can change ------------------
    // The poison is a document and an index the *current generation's own cache* holds. A worker that
    // answered from the cache first would serve them; revalidating means the network's copy wins.
    await cli([
      'eval',
      `(async () => {
        const cache = await caches.open(${JSON.stringify(`${GENERATION_PREFIX}${first}`)});
        await cache.put(${JSON.stringify(PAGE)}, new Response('<html><head><title>POISONED DOCUMENT</title></head><body>POISONED DOCUMENT</body></html>', { headers: { 'content-type': 'text/html' } }));
        await cache.put('/search-index.json', new Response('{"version":1,"entries":[{"slug":"poison","path":"/","title":"POISONED INDEX","group":"","headings":[],"text":"POISONED INDEX"}]}', { headers: { 'content-type': 'application/json' } }));
        return 'poisoned';
      })()`,
    ]);
    await cli(['goto', `${ORIGIN}${PAGE}`]);
    check(
      'cache: a cached document cannot answer for a page',
      await cli(['eval', "document.title.includes('POISONED') ? 'poison' : 'revalidated'"]),
      'revalidated',
    );
    check('cache: the page still renders', await pageContains(PROSE), 'yes');
    check(
      'cache: a cached index cannot answer for the search index',
      await cli([
        'eval',
        `fetch('/search-index.json').then((response) => response.text()).then((text) => text.includes('POISONED') ? 'poison' : 'revalidated')`,
      ]),
      'revalidated',
    );
    await cli([
      'eval',
      `(async () => {
        const cache = await caches.open(${JSON.stringify(`${GENERATION_PREFIX}${first}`)});
        await cache.delete(${JSON.stringify(PAGE)});
        await cache.delete('/search-index.json');
        return 'clean';
      })()`,
    ]);

    // ---- the page the deploy will be observed from, and the page it will leave behind ---------
    // The second tab loses its build tag on purpose. `src/sw.ts` compares that tag with the version its
    // controller answers and reloads on a mismatch, so a page without one never moves: it is the page
    // a reader left open, and the one the grace generation exists for. The first tab keeps its tag, so
    // the deploy that lands has to move it, and the reload guard it writes is the observation.
    await cli(['tab-new', `${ORIGIN}${PAGE}`]);
    await cli(['eval', 'sessionStorage.clear()']);
    await cli(['reload']);
    check('tab two: the worker controls it', await cli(['eval', "navigator.serviceWorker.controller ? 'yes' : 'no'"]), 'yes');
    await cli([
      'eval',
      "(() => { const tag = document.querySelector('meta[name=\"flamme-build\"]'); if (tag) tag.remove(); return 'detached'; })()",
    ]);

    // ---- v2: the deploy ----------------------------------------------------------------------
    const second = await rebuild(served, MARKER_TWO);
    const secondOnDisk = await versionOfTree(served);
    console.log(
      `      observed: rebuilt the served tree: version ${first} -> ${secondOnDisk}, ` +
        `${String(second.renamed)} chunk(s) renamed (${second.previous} -> ${second.entry}), ` +
        `${String(second.stamped)} page(s) restamped`,
    );
    check('v2: every page carries the new build tag', String(second.stamped > 0), 'true');
    check('v2: the version changed', String(first !== secondOnDisk), 'true');
    check(
      'v2: the first build\'s entry chunk is no longer served',
      String(existsSync(resolve(served, 'assets', second.previous))),
      'false',
    );
    check('v2: the left-behind tab has no build tag, so nothing makes it reload', await pageBuild(), '(none)');
    check(
      'v2: the deploy has not reached the left-behind tab',
      await cli(['eval', `String(globalThis.${PROBE_GLOBAL})`]),
      'undefined',
    );

    // The deploy lands the way it lands for a reader: the page makes a route change, which is the
    // app's own update check (`checkForUpdate` after every navigation, `src/navigation.ts`), the
    // browser installs the worker it finds, and that worker claims both tabs. This tab never reloads,
    // because it has no build tag to compare.
    await cli(['eval', "document.querySelector('[data-testid=site-nav] a[href=\"/cache\"]').click()"]);
    // The first tab kept its tag: the takeover finds its markup a build behind its controller.
    await cli(['tab-select', String(TAB_FIRST)]);
    let seen = await waitForBuild(secondOnDisk, MARKER_TWO, Date.now(), UPDATE_WAIT_MS);
    let path = 'the takeover alone';
    if (!seen.seen) {
      // The one thing a reader does anyway, and the documented path again: a browser is free not to
      // look for a new worker on its own. What must never happen is a page that needs the reader to
      // accept something.
      path = `one route change after the takeover (${seen.observed})`;
      await diagnose();
      await bestEffort([
        'eval',
        "document.querySelector('[data-testid=site-nav] a[href=\"/cache\"]').click()",
      ]);
      seen = await waitForBuild(secondOnDisk, MARKER_TWO, Date.now(), 20000);
    }
    console.log(
      `      observed: the new build arrived in the first tab after ${String(seen.ms)} ms, through ${path}: ${seen.observed}`,
    );
    if (!seen.seen) {
      await diagnose();
    }
    console.log(
      `      observed: the page reads ${await bestEffort(['eval', markersExpression(secondOnDisk, MARKER_TWO)])}`,
    );
    check('v2: the HTML marker is on the page', (await cli(['eval', `(document.querySelector('[${PROBE_ATTRIBUTE}]') || { textContent: '(none)' }).textContent.trim()`])), MARKER_TWO);
    check('v2: the title carries the new build', String((await cli(['eval', 'document.title'])).includes(`(${MARKER_TWO})`)), 'true');
    check('v2: the stylesheet the page applied is the new one', await cli(['eval', `getComputedStyle(document.documentElement).getPropertyValue('${PROBE_PROPERTY}').trim()`]), MARKER_TWO);
    check('v2: the JavaScript the page ran is the new one', await cli(['eval', `String(globalThis.${PROBE_GLOBAL})`]), MARKER_TWO);
    check(
      'v2: the search index the page fetches is the new one',
      await cli([
        'eval',
        `fetch('/search-index.json').then((response) => response.text()).then((text) => text.includes(${JSON.stringify(MARKER_TWO)}) ? 'new' : 'old')`,
      ]),
      'new',
    );
    check('v2: the search box finds the new index', await searchFindsProbe(), 'probe');
    check('v2: the document carries the new build tag', await pageBuild(), secondOnDisk);
    check(
      'v2: the handshake reloaded the first tab away from the first build',
      (await cli(['eval', "String(sessionStorage.getItem('flamme-docs-reloaded-from'))"]))
        .includes(first)
        ? 'yes'
        : 'no',
      'yes',
    );
    check(
      'v2: no update prompt is on the page',
      await cli(['eval', "document.querySelectorAll('[data-testid=update-prompt]').length"]),
      '0',
    );
    check(
      'v2: the new worker is active, with nothing waiting',
      await cli([
        'eval',
        "navigator.serviceWorker.ready.then((registration) => [registration.active ? registration.active.state : 'none', registration.waiting === null ? 'no-waiting' : 'waiting'].join('/'))",
      ]),
      'activated/no-waiting',
    );
    const loaded = await cli([
      'eval',
      "performance.getEntriesByType('resource').map((entry) => entry.name.split('/').pop()).join(',')",
    ]);
    check('v2: the page loaded the new entry chunk', loaded.includes(second.entry) ? 'yes' : 'no', 'yes');
    check(
      'v2: the page did not load the previous build\'s chunk',
      loaded.includes(second.previous) ? 'yes' : 'no',
      'no',
    );

    // ---- the grace: a page that has not reloaded keeps its own chunks -------------------------
    await cli(['tab-select', String(TAB_LEFT)]);
    check('grace: the left-behind tab is still running the first build', await cli(['eval', `String(globalThis.${PROBE_GLOBAL})`]), 'undefined');
    check(
      'grace: the first generation is still cached',
      await generations(),
      [`${GENERATION_PREFIX}${first}`, `${GENERATION_PREFIX}${secondOnDisk}`].toSorted().join(','),
    );
    check(
      'grace: the left-behind tab can still fetch the chunk its markup names',
      await cli([
        'eval',
        `fetch('/assets/${second.previous}').then((response) => response.text().then((text) => response.ok && !text.includes(${JSON.stringify(PROBE_GLOBAL)}) ? 'grace' : 'gone')).catch(() => 'gone')`,
      ]),
      'grace',
    );
    await cli(['reload']);
    check('grace: a reload lands the left-behind tab on the new build', await pageBuild(), secondOnDisk);
    check('grace: and it now runs the new JavaScript', await cli(['eval', `String(globalThis.${PROBE_GLOBAL})`]), MARKER_TWO);

    // ---- v3: the bound on the grace ----------------------------------------------------------
    const third = await rebuild(served, MARKER_THREE);
    const thirdOnDisk = await versionOfTree(served);
    console.log(
      `      observed: second rebuild: version ${secondOnDisk} -> ${thirdOnDisk}, ` +
        `${String(third.renamed)} chunk(s) renamed (${third.previous} -> ${third.entry})`,
    );
    await cli(['reload']);
    let thirdSeen = await waitForBuild(thirdOnDisk, MARKER_THREE, Date.now(), UPDATE_WAIT_MS);
    if (!thirdSeen.seen) {
      console.log(`      observed: the third build did not arrive: ${thirdSeen.observed}`);
      await diagnose();
      await bestEffort([
        'eval',
        "document.querySelector('[data-testid=site-nav] a[href=\"/cache\"]').click()",
      ]);
      thirdSeen = await waitForBuild(thirdOnDisk, MARKER_THREE, Date.now(), 20000);
    }
    console.log(
      `      observed: the third build arrived after ${String(thirdSeen.ms)} ms: ${thirdSeen.observed}`,
    );
    check('v3: the page is on the third build', await pageBuild(), thirdOnDisk);
    check('v3: the worker serves the build the page carries', await controllerVersion(), thirdOnDisk);
    check(
      'v3: two generations, and the first one is gone',
      await generations(),
      [`${GENERATION_PREFIX}${secondOnDisk}`, `${GENERATION_PREFIX}${thirdOnDisk}`]
        .toSorted()
        .join(','),
    );
    check(
      'v3: the second build\'s entry chunk is no longer served',
      String(existsSync(resolve(served, 'assets', third.previous))),
      'false',
    );
    check(
      'v3: the first build\'s chunk is gone with it',
      await cli([
        'eval',
        `fetch('/assets/${second.previous}', { cache: 'no-store' }).then((response) => response.ok ? 'served' : 'gone').catch(() => 'gone')`,
      ]),
      'gone',
    );
    check(
      'v3: the second build\'s chunk is still in the grace',
      await cli([
        'eval',
        `fetch('/assets/${third.previous}').then((response) => response.ok ? 'grace' : 'gone').catch(() => 'gone')`,
      ]),
      'grace',
    );

    // ---- offline: the current generation still renders ---------------------------------------
    await cli(['network-state-set', 'offline']);
    await cli(['reload']);
    check('offline: the current build renders after a reload', await pageBuild(), thirdOnDisk);
    check('offline: the HTML marker is on the page', await cli(['eval', `(document.querySelector('[${PROBE_ATTRIBUTE}]') || { textContent: '(none)' }).textContent.trim()`]), MARKER_THREE);
    check('offline: the sidebar is rendered', await pageContains('Proofs'), 'yes');
    await cli(['goto', `${ORIGIN}/cache`]);
    check(
      'offline: a page that is not the entry comes from the precache',
      await cli(['eval', "document.querySelector('[data-check=\"warm-cache-paints\"]') ? 'yes' : 'no'"]),
      'yes',
    );
    await cli(['click', '[data-check="warm-cache-paints"]']);
    check(
      'offline: its proof runs',
      await cli([
        'eval',
        [
          'new Promise((resolve) => {',
          '  const started = Date.now();',
          '  const tick = () => {',
          '    const text = document.querySelector(\'[data-check="warm-cache-paints"]\')',
          "      ?.closest('.proof')?.querySelector('[data-testid=proof-result]')?.innerText;",
          "    if (text) resolve(text.startsWith('Passed') ? 'passed' : text);",
          "    else if (Date.now() - started > 10000) resolve('(no result)');",
          '    else setTimeout(tick, 50);',
          '  };',
          '  tick();',
          '})',
        ].join('\n'),
      ]),
      'passed',
    );
    await cli(['network-state-set', 'online']);
    check(
      'offline: no console errors',
      /Errors: (\d+)/.exec(await cli(['console']))?.[1] ?? 'unknown',
      '0',
    );

    console.log(
      'update-check: a deploy reaches an open page with no prompt and no click, every asset class\n' +
        '  reads as the new build, a page that has not reloaded keeps its own chunks for one\n' +
        '  generation, and an offline reload still renders from the current one',
    );
  } finally {
    server.close();
    await rm(served, { recursive: true, force: true });
    try {
      await cli(['close']);
    } catch {
      // A closed session is not a failure of the check.
    }
  }
}

await main();

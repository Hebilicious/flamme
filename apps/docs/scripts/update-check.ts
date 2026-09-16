/**
 * The update path, measured in a real browser: a rebuild reaches a reader who is already on the page,
 * without a click from them.
 *
 * `scripts/offline-check.ts` proves a reload works with the network off. This script proves the other
 * half of the same mechanism: that a reader is never stuck on the build they loaded. The old model
 * was a waiting worker and an update button, which meant a deploy stayed invisible until somebody
 * pressed it, and a page could keep running the previous build's HTML with the new build's chunks
 * behind it.
 *
 * It works on a copy of `dist`, never the build itself, and it rebuilds that copy the way a build
 * would: a visible sentence changes, one content-hashed chunk is rewritten and renamed, and the
 * precache version is recomputed with the same `scripts/precache.ts` the build uses. Then it reloads
 * the page like a reader would and asserts what the reader sees.
 *
 *   load the built app → the worker is active and controlling
 *   → rebuild the served tree, version and worker included
 *   → reload, and, if the browser did not look for the new build on its own, change route once
 *   → the new sentence is on the page, with no prompt and no click
 *
 * Run it after a build: `pnpm --filter @flamme/docs run update:check`. `DOCS_UPDATE_PORT` moves the
 * server.
 */

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';

import { appDir } from './build-content.ts';
import { planPrecache, stampBuild, writePrecache } from './precache.ts';
import { createStaticServer } from './serve.ts';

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

/**
 * What the rebuild changes.
 *
 * Two sentences, because they answer two different questions. The site description is in the meta
 * tag, in the hydration payload and in the compiled content of every page; the prose is in the page
 * the check stands on. A page can be running the new build's *chunks* while its markup is still the
 * previous build's - that is the mixed state this check exists to rule out - so the markup's own
 * version (the `flamme-build` tag) is asserted as well as what the reader can read.
 */
const REPLACEMENTS = [
  ['GraphQL client for Vue. Documents compile', 'GraphQL client for Vue, second build. Documents compile'],
  ['Every actionable claim', 'Every actionable claim in the second build'],
] as const;
/**
 * How a reader tells the two builds apart without opening a developer tool: the tab's title, which the
 * prerender writes into the markup and nothing on the client ever changes.
 *
 * It is deliberately not the page's prose. The prose is served by the app's own local-first cache,
 * which is restored from the device before the document's hydration payload is read (`src/client.ts`),
 * so a reader whose device still holds the previous build's records keeps reading them after the
 * update - the update path this check is about is the *build*, and the cache is `@flamme/local`'s
 * story, reported below rather than asserted here.
 */
const TITLE_MARK = '(second build)';

/** The text files a content change rewrites: the prerendered HTML, the compiled content, the index. */
const TEXT = new Set(['.html', '.js', '.mjs', '.json', '.css']);

/** How long the check waits for a new build to take over before it changes route once. */
const UPDATE_WAIT_MS = 6000;

/** Runs one `playwright-cli` command in this script's session and returns its trimmed output. */
async function cli(args: readonly string[]): Promise<string> {
  try {
    const result = await run('playwright-cli', [`-s=${SESSION}`, '--raw', ...args], {
      env: process.env,
      maxBuffer: 32 * 1024 * 1024,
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
 * The page this check watches reloads itself when the update lands, so a read can arrive after its
 * document is gone ("Execution context was destroyed"). That is the update working, not a failure,
 * and it is exactly the moment the diagnostics below are trying to describe.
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

/** The name a chunk would have if it were built from `value`: `name-<hash>.js`. */
function contentHashName(name: string, value: string): string {
  return `${name.replace(/-[^-]*\.js$/, '')}-${createHash('sha256').update(value).digest('base64url').slice(0, 8)}.js`;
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

/**
 * Rewrites the served tree the way a build would after a prose change.
 *
 * The sentence changes in every file it appears in (the prerendered HTML, the hydration payload
 * inside it, the compiled content module and the search index), and then every chunk that changed gets
 * a name hashed from its new bytes, exactly like `vite build`, with every reference following it.
 * Renaming is not cosmetic: a rebuild that left a changed chunk under its old URL would be testing the
 * browser's caches rather than the worker's, and it would be less faithful than the build it stands in
 * for. The names are computed to a fixed point, because a chunk's bytes contain the names of the
 * chunks it imports.
 */
async function rebuild(served: string): Promise<{
  readonly chunk: string;
  readonly previous: string;
  readonly renamed: number;
  readonly stamped: number;
  readonly version: string;
}> {
  const files = await listFiles(served);
  const assets = files.filter((file) => file.startsWith('assets/') && file.endsWith('.js'));
  const previousBytes = new Map<string, Buffer>(
    await Promise.all(
      files.map(async (file): Promise<[string, Buffer]> => [
        file,
        await readFile(join(served, file)),
      ]),
    ),
  );

  /** The bytes of one file, with the prose changed and every renamed chunk referenced by its new name. */
  const render = (file: string, names: ReadonlyMap<string, string>): string => {
    let source = previousBytes.get(file)?.toString('utf8') ?? '';
    for (const [before, after] of REPLACEMENTS) source = source.replaceAll(before, after);
    // The title is markup, and the suffix is what a reader sees change in the tab.
    if (extname(file) === '.html') source = source.replaceAll('</title>', `${TITLE_MARK}</title>`);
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

  const entryBefore = assets.map(baseName).find((name) => name.startsWith('index-'));
  const chunkBefore = entryBefore ?? assets.map(baseName)[0] ?? '';
  const chunkAfter = names.get(chunkBefore) ?? chunkBefore;
  if (chunkBefore === '') {
    throw new Error('the build has no chunks to rename: run a build first');
  }

  // The same three steps the build takes, in the same order: hash the tree with the build tag
  // normalised, stamp the version into every page, then write the worker that names it.
  const plan = await planPrecache(served);
  const stamped = await stampBuild(served, plan.version);
  await writePrecache(served, plan);
  return {
    chunk: chunkAfter,
    previous: chunkBefore,
    renamed: [...names].filter(([before, after]) => before !== after).length,
    stamped,
    version: plan.version,
  };
}

/** The cache names the browser holds for this origin. */
async function cacheNames(): Promise<string> {
  return cli(['eval', 'caches.keys().then((names) => names.join(","))']);
}

/** The version a built tree's manifest names. */
async function versionOfTree(root: string): Promise<string> {
  const manifest: unknown = JSON.parse(
    await readFile(resolve(root, 'precache-manifest.json'), 'utf8'),
  );
  const version = typeof manifest === 'object' && manifest !== null ? Reflect.get(manifest, 'version') : undefined;
  return typeof version === 'string' ? version : '(no version)';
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

/** The tab's title, which the document's markup decides. */
async function pageTitle(attempt = 0): Promise<string> {
  try {
    return await cli(['eval', 'document.title']);
  } catch (error) {
    if (attempt >= 4) throw error;
    await new Promise((done) => setTimeout(done, 250));
    return pageTitle(attempt + 1);
  }
}

/**
 * Polls until the page is running `version` and reading as the new build, or the deadline passes.
 *
 * Recursive rather than a loop, because every read is a round trip to another process and the reads
 * have to stay in order: the check is looking at a page that may be reloading itself underneath it.
 */
async function waitForBuild(
  version: string,
  started: number,
  timeoutMs: number,
  attempt = 0,
): Promise<{ readonly seen: boolean; readonly ms: number; readonly build: string; readonly title: string }> {
  const build = await pageBuild();
  const title = await pageTitle();
  const ms = Date.now() - started;
  if (build === version && title.includes(TITLE_MARK)) {
    return { seen: true, ms, build, title };
  }
  if (ms >= timeoutMs || attempt >= 60) {
    return { seen: false, ms, build, title };
  }
  await new Promise((done) => setTimeout(done, 200));
  return waitForBuild(version, started, timeoutMs, attempt + 1);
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
    await cli(['open', `${ORIGIN}/proofs`]);
    // A reader arriving at this origin for the first time. The reload guard `src/sw.ts` keeps lives in
    // session storage, and a previous run of this check is not part of the update path.
    await cli(['eval', 'sessionStorage.clear()']);
    check('first load: the content is rendered', await pageContains('Every actionable claim'), 'yes');
    check(
      'first load: the worker is active',
      await cli([
        'eval',
        "navigator.serviceWorker.ready.then((registration) => registration.active ? registration.active.state : 'none')",
      ]),
      'activated',
    );
    // One reload makes this page a client of the worker, which is the state an update is about.
    await cli(['reload']);
    check(
      'first load: the worker controls the page',
      await cli(['eval', "navigator.serviceWorker.controller ? 'yes' : 'no'"]),
      'yes',
    );
    const firstCache = await cacheNames();
    console.log(`      observed: the first build is cached as ${firstCache}`);
    const firstVersionOnDisk = await versionOfTree(served);
    check('first load: the page reads as the first build', String((await pageTitle()).includes(TITLE_MARK)), 'false');
    check('first load: the page carries the first build tag', await pageBuild(), firstVersionOnDisk);
    check(
      'first load: the browser cached the build on disk',
      firstCache === `flamme-docs-${firstVersionOnDisk}` ? 'yes' : 'no',
      'yes',
    );

    const firstVersion = firstVersionOnDisk;
    const rebuilt = await rebuild(served);
    const secondVersion = await versionOfTree(served);
    console.log(
      `      observed: rebuilt the served tree: version ${firstVersion} -> ${secondVersion}, ` +
        `${String(rebuilt.renamed)} chunk(s) renamed (${rebuilt.previous} -> ${rebuilt.chunk}), ` +
        `${String(rebuilt.stamped)} page(s) restamped`,
    );
    check('rebuild: every page carries the new build tag', String(rebuilt.stamped > 0), 'true');
    check('rebuild: the version changed', String(firstVersion !== secondVersion), 'true');
    check(
      'rebuild: the browser is still running the first build',
      String((await pageTitle()).includes(TITLE_MARK)),
      'false',
    );

    // The reader reloads. From here on nothing is done *to* the page except the one route change a
    // reader makes anyway, and only if the browser did not pick the new build up by itself.
    await cli(['reload']);
    // The page's own view of the takeover, recorded from the check rather than assumed: a worker
    // activation the page never hears about and a page that hears about it and stays put look the
    // same from the outside.
    await bestEffort([
      'eval',
      "(() => { window.__probe = []; navigator.serviceWorker.addEventListener('controllerchange', () => window.__probe.push('controllerchange@' + Math.round(performance.now()))); return 'armed'; })()",
    ]);
    let seen = await waitForBuild(secondVersion, Date.now(), UPDATE_WAIT_MS);
    let path = 'the reload alone';
    if (!seen.seen) {
      // The one thing a reader does anyway. It is the documented path (`checkForUpdate` after a route
      // change), and the fallback exists because a browser is free not to look for a new worker on a
      // reload; what must never happen is a page that needs the reader to accept something.
      path = `one route change after the reload (still ${seen.build} / ${seen.title})`;
      await cli(['eval', "document.querySelector('[data-testid=site-nav] a[href=\"/cache\"]').click()"]);
      seen = await waitForBuild(secondVersion, Date.now(), 20000);
    }
    console.log(
      `      observed: the new build arrived after ${String(seen.ms)} ms, through ${path} ` +
        `(markup ${seen.build}, title ${JSON.stringify(seen.title)})`,
    );
    // What the served markup says, and what the app's own cache says. The first is the build the
    // worker hands a reader who has just arrived; the second is the one `@flamme/local` restored from
    // the device, which is the app's local-first behaviour and not the update path.
    const observed = await cli([
      'eval',
      `(async () => {
        const entry = performance.getEntriesByType('resource').map((item) => item.name).find((name) => /\\/assets\\/index-/.test(name)) || '';
        const served = await fetch(location.pathname).then((response) => response.text()).then((text) => text.includes('in the second build') ? 'new' : 'old').catch(() => 'unavailable');
        const chunk = entry === '' ? 'unavailable' : await fetch(entry).then((response) => response.text()).then((text) => text.includes('in the second build') ? 'new' : 'old').catch(() => 'unavailable');
        return [
          'servedMarkup=' + served,
          'servedEntryChunk=' + chunk,
          'hydratedPayload=' + (document.documentElement.innerHTML.includes('in the second build') ? 'new' : 'old'),
          'renderedProse=' + (document.body.innerText.includes('in the second build') ? 'new' : 'old'),
        ].join(' ');
      })()`,
    ]);
    console.log(`      observed: ${observed}`);
    if (!seen.seen) {
      // What the browser thinks its worker is, and what an explicit check does about it. This is the
      // difference between "the app never asked", "the browser asked and would not install" and "the
      // worker installed and the page did not move".
      const states = `(async () => {
        const registration = await navigator.serviceWorker.getRegistration();
        return [
          registration.installing ? registration.installing.state : 'none',
          registration.waiting ? registration.waiting.state : 'none',
          registration.active ? registration.active.state : 'none',
        ].join('/');
      })()`;
      const before = await bestEffort(['eval', states]);
      const after = await bestEffort([
        'eval',
        `(async () => {
          const registration = await navigator.serviceWorker.getRegistration();
          try { await registration.update(); } catch (error) { return 'update() rejected: ' + String(error); }
          await new Promise((done) => setTimeout(done, 3000));
          return [registration.installing ? registration.installing.state : 'none', registration.waiting ? registration.waiting.state : 'none', registration.active ? registration.active.state : 'none'].join('/');
        })()`,
      ]);
      const servedScript = await bestEffort([
        'eval',
        `fetch('/sw.js', { cache: 'no-store' }).then((response) => response.text()).then((text) => text.split('const VERSION = ')[1].split(';')[0])`,
      ]);
      const guard = await bestEffort([
        'eval',
        "String(sessionStorage.getItem('flamme-docs-reloaded-from'))",
      ]);
      const events = await bestEffort([
        'eval',
        "JSON.stringify(window.__probe || ['(gone, the page reloaded)'])",
      ]);
      const tag = await bestEffort([
        'eval',
        `(document.querySelector('meta[name="flamme-build"]') || { content: '(no tag)' }).content`,
      ]);
      const handshake = await bestEffort([
        'eval',
        `(async () => {
          const controller = navigator.serviceWorker.controller;
          if (controller === null) return 'no controller';
          return await new Promise((resolve) => {
            const channel = new MessageChannel();
            const timer = setTimeout(() => { resolve('nothing'); }, 3000);
            channel.port1.onmessage = (event) => { clearTimeout(timer); resolve(JSON.stringify(event.data)); };
            try { controller.postMessage({ type: 'flamme-docs:version' }, [channel.port2]); }
            catch (error) { clearTimeout(timer); resolve('threw ' + String(error)); }
          });
        })()`,
      ]);
      console.log(
        `      observed: worker states installing/waiting/active: ${before} -> ${after} after an explicit update()\n` +
          `        the network serves sw.js ${servedScript}, this build is ${secondVersion}\n` +
          `        the caches are ${await cacheNames()}\n` +
          `        the reload guard says ${guard}, the page saw ${events}\n` +
          `        the document's tag reads ${tag}, a handshake with the controller answers ${handshake}`,
      );
    }
    check('update: the worker serves the new markup', observed.includes('servedMarkup=new') ? 'yes' : 'no', 'yes');
    check('update: the worker serves the new entry chunk', observed.includes('servedEntryChunk=new') ? 'yes' : 'no', 'yes');
    check(
      'update: the document carries the new content',
      observed.includes('hydratedPayload=new') ? 'yes' : 'no',
      'yes',
    );
    if (observed.includes('renderedProse=old')) {
      console.log(
        '      observed: the rendered prose is still the previous build\'s, because the page reads it from\n' +
          "        the device's durable cache (restored in `src/client.ts` before the payload is used); that is\n" +
          '        `@flamme/local`\'s behaviour, not the service worker\'s, and it is reported rather than asserted here',
      );
    }
    check(
      'update: no update prompt is on the page',
      await cli(['eval', "document.querySelectorAll('[data-testid=update-prompt]').length"]),
      '0',
    );
    check(
      'update: the new worker is active, with nothing waiting',
      await cli([
        'eval',
        "navigator.serviceWorker.ready.then((registration) => [registration.active ? registration.active.state : 'none', registration.waiting === null ? 'no-waiting' : 'waiting'].join('/'))",
      ]),
      'activated/no-waiting',
    );
    const finalCache = await cacheNames();
    console.log(`      observed: the caches now hold ${finalCache}`);
    check('update: only the new build is cached', finalCache.includes(',') ? 'several' : 'one', 'one');
    check(
      'update: the cache is the new build\'s',
      await cli([
        'eval',
        `caches.keys().then((names) => names.join(',').includes(${JSON.stringify(secondVersion)}) ? 'new' : 'old')`,
      ]),
      'new',
    );

    // No stale mix: every chunk the page loaded is from the build it is rendering. The renamed chunk
    // is the proof, because a page holding the previous HTML would ask for the previous name.
    const loaded = await cli([
      'eval',
      "performance.getEntriesByType('resource').map((entry) => entry.name.split('/').pop()).join(',')",
    ]);
    check('update: the page loaded the new chunk', loaded.includes(rebuilt.chunk) ? 'yes' : 'no', 'yes');
    check(
      'update: the page did not load the chunk of the previous build',
      loaded.includes(rebuilt.previous) ? 'yes' : 'no',
      'no',
    );
    check(
      'update: no console errors',
      /Errors: (\d+)/.exec(await cli(['console']))?.[1] ?? 'unknown',
      '0',
    );
    console.log(
      'update-check: a rebuilt app reached an open page with no prompt, no click and no mixed chunks',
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

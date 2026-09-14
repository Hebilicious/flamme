/**
 * The prerender pass: the last step of `scripts/build.ts`, and the reason the first load is static
 * HTML.
 *
 * It imports the SSR bundle (`dist-ssr/entry-server.js`), renders every route the content declares,
 * and writes one file per route into `dist` - `dist/index.html` for `/`, `dist/<slug>/index.html` for
 * every other page. Each page carries the app's markup for `#app` plus the client's own
 * `serialize()` output as `globalThis.flammeHydrate`, which is what `createDocsClient({ hydrate })`
 * reads in the browser to make hydration exact.
 *
 * It finishes with the two files the service worker needs: `precache-manifest.json` (the version and
 * every file) and `sw.js` (`scripts/service-worker.ts`, rendered with that version). The version is a
 * hash of the precached bytes, so a changed byte is a new cache and the old one is deleted on
 * activation.
 */

import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { appDir, searchIndexPath } from './build-content.ts';
import { renderServiceWorker } from './service-worker.ts';

/** What {@link render} produced, as this script reads it. */
interface RenderResult {
  readonly html: string;
  readonly cache: unknown;
  readonly title: string;
  readonly description: string;
}

/** The shape `src/entry-server.ts` exports, as this script needs it. */
interface ServerEntry {
  render(url: string): Promise<RenderResult>;
  readonly routes: readonly string[];
}

/** `true` for the SSR entry's exports, checked rather than asserted: the bundle is another program. */
function isServerEntry(value: unknown): value is ServerEntry {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const render: unknown = Reflect.get(value, 'render');
  const routes: unknown = Reflect.get(value, 'routes');
  return typeof render === 'function' && Array.isArray(routes) && routes.every((route) => typeof route === 'string');
}

/** Where the routes and the precached files are written. */
const DIST = resolve(appDir, 'dist');
/** Where `vite build --ssr` puts the render entry. */
const SSR_ENTRY = resolve(appDir, 'dist-ssr/entry-server.js');

/** What the pass did, for the build log and the tests. */
export interface PrerenderResult {
  readonly routes: readonly string[];
  readonly files: readonly string[];
  readonly version: string;
}

function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/** The static HTML one route gets: its head, its markup, and its cache payload. */
function inject(template: string, result: RenderResult): string {
  // `</script>` inside the payload would end the script element early, so every `<` is escaped.
  const payload = JSON.stringify(result.cache).replaceAll('<', '\\u003c');
  return template
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${escapeHtml(result.title)}</title>`)
    .replace(
      /(<meta name="description" content=")[^"]*(")/,
      `$1${escapeHtml(result.description)}$2`,
    )
    .replace('<!--app-html-->', result.html)
    .replace(
      '</head>',
      `  <script>globalThis.flammeHydrate = ${payload}\u003c/script>\n  </head>`,
    );
}

/** Every file under `dir`, as POSIX paths relative to it, sorted. */
async function listFiles(dir: string, base: string = dir): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const found = await Promise.all(
    entries.map(async (entry): Promise<string[]> => {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        return listFiles(full, base);
      }
      return entry.isFile() ? [relative(base, full).split(sep).join('/')] : [];
    }),
  );
  return found.flat().toSorted((left, right) => left.localeCompare(right));
}

/**
 * The URLs to precache: every file the build produced, minus the service worker, its manifest and the
 * source maps (a reader never needs a map offline, and they are the largest files in the build).
 * `x/index.html` is reachable as both `/x` and `/x/`, so both spellings are cached.
 */
function precacheUrls(files: readonly string[]): string[] {
  const urls = new Set<string>();
  for (const file of files) {
    if (file === 'sw.js' || file === 'precache-manifest.json' || file.endsWith('.map')) continue;
    if (file === 'index.html') {
      urls.add('/');
      urls.add('/index.html');
      continue;
    }
    if (file.endsWith('/index.html')) {
      const dir = file.slice(0, -'index.html'.length).replace(/\/$/, '');
      urls.add(`/${dir}`);
      urls.add(`/${dir}/`);
      continue;
    }
    urls.add(`/${file}`);
  }
  return [...urls].toSorted((left, right) => left.localeCompare(right));
}

/** The file a cached URL is served from: a directory route is its `index.html`, anything else itself. */
function fileFor(url: string): string {
  const path = url.replace(/^\//, '').replace(/\/$/, '');
  if (path === '') return 'index.html';
  return extname(path) === '' ? `${path}/index.html` : path;
}

/** The cache version: a hash of every precached file's path and bytes. */
async function versionOf(dist: string, urls: readonly string[]): Promise<string> {
  const hash = createHash('sha256');
  const parts = await Promise.all(
    urls.map(async (url) => [url, await readFile(resolve(dist, fileFor(url)))] as const),
  );
  for (const [url, bytes] of parts) {
    hash.update(url);
    hash.update(bytes);
  }
  return hash.digest('hex').slice(0, 16);
}

/** Renders one route and writes its file. Each call has its own client and cache (§8.11). */
async function writeRoute(entry: ServerEntry, template: string, route: string): Promise<void> {
  const result = await entry.render(route);
  const html = inject(template, result);
  const file =
    route === '/' ? resolve(DIST, 'index.html') : resolve(DIST, route.slice(1), 'index.html');
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, html, 'utf8');
}

/** Renders every route and writes the service worker's two files. */
export async function prerender(): Promise<PrerenderResult> {
  const loaded: unknown = await import(pathToFileURL(SSR_ENTRY).href);
  if (!isServerEntry(loaded)) {
    throw new Error(`${SSR_ENTRY} does not export render() and routes[]`);
  }
  const template = await readFile(resolve(DIST, 'index.html'), 'utf8');
  const routes = loaded.routes;
  await Promise.all(routes.map((route) => writeRoute(loaded, template, route)));

  // The search index is written into the build here rather than by the content step, so it is part of
  // the same tree as the routes: the service worker precaches it from the manifest below, and a reader
  // who is offline can still search.
  await writeFile(
    resolve(DIST, 'search-index.json'),
    await readFile(searchIndexPath, 'utf8'),
    'utf8',
  );

  const files = await listFiles(DIST);
  const urls = precacheUrls(files);
  const version = await versionOf(DIST, urls);
  await writeFile(
    resolve(DIST, 'precache-manifest.json'),
    `${JSON.stringify({ version, files: urls }, null, 2)}\n`,
    'utf8',
  );
  await writeFile(resolve(DIST, 'sw.js'), renderServiceWorker({ version }), 'utf8');

  return { routes, files: urls, version };
}

/** The CLI: `node --experimental-strip-types scripts/prerender.ts`. */
async function main(): Promise<void> {
  const result = await prerender();
  console.log(
    `prerender: ${result.routes.length} routes, ${result.files.length} precached files, cache version ${result.version}`,
  );
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}

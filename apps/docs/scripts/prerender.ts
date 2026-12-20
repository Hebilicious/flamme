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

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { appDir, searchIndexPath } from './build-content.ts';
import { planPrecache, stampBuild, writePrecache } from './precache.ts';

/** What {@link render} produced, as this script reads it. */
interface RenderResult {
  readonly html: string;
  readonly cache: unknown;
  readonly title: string;
  readonly description: string;
  readonly canonical: string;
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
  return (
    typeof render === 'function' &&
    Array.isArray(routes) &&
    routes.every((route) => typeof route === 'string')
  );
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

function escapeAttr(value: string): string {
  return escapeHtml(value).replaceAll('"', '&quot;');
}

/** The static HTML one route gets: its head, its markup, and its route-scoped cache payload. */
export function inject(template: string, result: RenderResult, route: string): string {
  const payload = JSON.stringify(result.cache).replaceAll('<', '\\u003c');
  const routeLiteral = JSON.stringify(route).replaceAll('<', '\\u003c');
  const canonicalTag = `<link rel="canonical" href="${escapeAttr(result.canonical)}" />`;
  const withHead = template
    .replace(/<title>[\s\S]*?<\/title>/, () => `<title>${escapeHtml(result.title)}</title>`)
    .replace(
      /(<meta name="description" content=")[^"]*(")/,
      (_, prefix: string, suffix: string) => `${prefix}${escapeAttr(result.description)}${suffix}`,
    );
  const withCanonical = /<link rel="canonical" href="[^"]*"\s*\/?>/.test(withHead)
    ? withHead.replace(/<link rel="canonical" href="[^"]*"\s*\/?>/, () => canonicalTag)
    : withHead.replace('</head>', () => `  ${canonicalTag}\n  </head>`);
  return withCanonical
    .replace('<!--app-html-->', () => result.html)
    .replace(
      '</head>',
      () =>
        `  <script>globalThis.flammeHydrateRoute = ${routeLiteral}; globalThis.flammeHydrate = ${payload}\u003c/script>\n  </head>`,
    );
}

/** Renders one route and writes its file. Each call has its own client and cache (§8.11). */
async function writeRoute(entry: ServerEntry, template: string, route: string): Promise<void> {
  const result = await entry.render(route);
  const html = inject(template, result, route);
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

  await writeFile(
    resolve(DIST, 'search-index.json'),
    await readFile(searchIndexPath, 'utf8'),
    'utf8',
  );

  const plan = await planPrecache(DIST);
  await stampBuild(DIST, plan.version);
  await writePrecache(DIST, plan);

  return { routes, files: plan.urls, version: plan.version };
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

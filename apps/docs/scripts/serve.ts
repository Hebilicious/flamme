/**
 * The static server the built app is served from, in one file and with no dependency.
 *
 * `vite preview` would do for a page, but the offline check needs two things it does not guarantee:
 * a directory route (`/proofs`) resolving to `dist/proofs/index.html` rather than to the landing
 * page, and a `text/javascript` content type on the module scripts, without which the service worker
 * never registers. It also sends `Cache-Control: no-store`, so a rebuilt app is never served from the
 * browser's own HTTP cache during a check.
 *
 * It is not a production server. It is the smallest thing that serves the build the way a static host
 * would, and `scripts/offline-check.ts` starts it on a fixed port.
 */

import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** `apps/docs/scripts`. */
const here = dirname(fileURLToPath(import.meta.url));

/** The content types the build actually contains. */
const CONTENT_TYPES = new Map<string, string>([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.woff2', 'font/woff2'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.map', 'application/json; charset=utf-8'],
]);

/** `true` when the file exists and is a file. */
async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

/** Serves one request from `root`, with a directory index and an app-shell fallback for navigations. */
async function respond(root: string, request: IncomingMessage, response: ServerResponse): Promise<void> {
  const url = new URL(request.url ?? '/', 'http://localhost');
  const pathname = decodeURIComponent(url.pathname);
  // `normalize` collapses `..` before the join, so a request cannot escape the build directory.
  const target = join(root, normalize(pathname).replace(/^(\.\.[/\\])+/, ''));
  let file = (await isFile(target)) ? target : null;
  if (file === null && (await isFile(join(target, 'index.html')))) {
    file = join(target, 'index.html');
  }
  if (file === null && !extname(pathname)) {
    // A route the build never wrote still gets the shell; the router resolves it client-side.
    const shell = join(root, 'index.html');
    file = (await isFile(shell)) ? shell : null;
  }
  if (file === null) {
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    response.end(`not found: ${pathname}\n`);
    return;
  }
  response.writeHead(200, {
    'content-type': CONTENT_TYPES.get(extname(file)) ?? 'application/octet-stream',
    'cache-control': 'no-store',
  });
  createReadStream(file).pipe(response);
}

/** A server for `root`, unstarted. */
export function createStaticServer(root: string = resolve(here, '../dist')): Server {
  return createServer((request, response) => {
    void respond(root, request, response).catch((error: unknown) => {
      response.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      response.end(`server error: ${error instanceof Error ? error.message : String(error)}\n`);
    });
  });
}

/** The CLI: `node --experimental-strip-types scripts/serve.ts [root] [port]`. */
async function main(): Promise<void> {
  const root = resolve(process.argv[2] ?? resolve(here, '../dist'));
  const port = Number(process.argv[3] ?? '4179');
  const server = createStaticServer(root);
  await new Promise<void>((resolveListen) => {
    server.listen(port, '127.0.0.1', resolveListen);
  });
  console.log(`serve: http://127.0.0.1:${port} from ${root}`);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}

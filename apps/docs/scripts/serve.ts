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
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { markdownPathFor, prefersMarkdown } from '../src/markdown-negotiation.ts';

/** `apps/docs/scripts`. */
const here = dirname(fileURLToPath(import.meta.url));

/** Signature of the bundled Web-Standard GraphQL HTTP handler in `dist-ssr/entry-server.js`. */
type GraphqlHandler = (request: Request) => Promise<Response>;

const loadedHandlers = new Map<string, Promise<GraphqlHandler | null>>();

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
  ['.md', 'text/markdown; charset=utf-8'],
  ['.xml', 'application/xml; charset=utf-8'],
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

/** Loads the bundled GraphQL HTTP handler from the sibling `dist-ssr` build, when present. */
function loadGraphqlHandler(root: string): Promise<GraphqlHandler | null> {
  const cached = loadedHandlers.get(root);
  if (cached !== undefined) return cached;
  const loader = (async (): Promise<GraphqlHandler | null> => {
    const candidates = [
      resolve(root, '../dist-ssr/entry-server.js'),
      resolve(here, '../dist-ssr/entry-server.js'),
    ];
    for (const candidate of candidates) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- checking two fallback paths in order
      if (!(await isFile(candidate))) continue;
      // oxlint-disable-next-line eslint/no-await-in-loop -- loading the first existing bundle
      const mod: unknown = await import(pathToFileURL(candidate).href);
      if (typeof mod === 'object' && mod !== null) {
        const fn: unknown = Reflect.get(mod, 'handleGraphqlRequest');
        if (typeof fn === 'function') {
          return (request: Request): Promise<Response> => Promise.resolve(fn(request));
        }
      }
    }
    return null;
  })();
  loadedHandlers.set(root, loader);
  return loader;
}

/** Reads the full request body from a Node HTTP request. */
async function readRequestBody(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

/** Handles `/api/graphql` and `/api/graphql/sse` via the bundled GraphQL HTTP handler. */
async function respondGraphql(
  root: string,
  url: URL,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const handler = await loadGraphqlHandler(root);
  if (handler === null) {
    const body = JSON.stringify({ errors: [{ message: 'GraphQL SSR bundle not built' }] });
    response.writeHead(503, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': String(Buffer.byteLength(body)),
      'cache-control': 'no-store',
    });
    response.end(body);
    return;
  }
  const method = request.method ?? 'GET';
  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers)) {
    if (typeof value === 'string') {
      headers.set(key, value);
    } else if (Array.isArray(value)) {
      headers.set(key, value.join(', '));
    }
  }
  const hasBody = method !== 'GET' && method !== 'HEAD';
  const rawBody = hasBody ? await readRequestBody(request) : undefined;
  const webRequest = new Request(url.href, {
    method,
    headers,
    ...(rawBody === undefined ? {} : { body: new Uint8Array(rawBody) }),
  });
  const webResponse = await handler(webRequest);
  const bytes = Buffer.from(await webResponse.arrayBuffer());
  const outHeaders: Record<string, string> = {
    'content-length': String(bytes.byteLength),
  };
  webResponse.headers.forEach((value, key) => {
    if (key.toLowerCase() !== 'content-length') {
      outHeaders[key] = value;
    }
  });
  response.writeHead(webResponse.status, outHeaders);
  response.end(bytes);
}

/** Resolves `pathname` inside `root`, returning `null` if the path escapes `root`. */
function resolveWithin(root: string, pathname: string): string | null {
  const base = resolve(root);
  const candidate = resolve(base, `.${pathname}`);
  if (candidate !== base && !candidate.startsWith(`${base}${sep}`)) {
    return null;
  }
  return candidate;
}

/** Serves one request from `root`, with GraphQL endpoints, Markdown negotiation, and real 404s. */
async function respond(
  root: string,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const url = new URL(request.url ?? '/', 'http://localhost');
  let pathname: string;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    response.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('bad request\n');
    return;
  }
  if (pathname === '/api/graphql' || pathname === '/api/graphql/sse') {
    await respondGraphql(root, url, request, response);
    return;
  }
  const method = (request.method ?? 'GET').toUpperCase();
  const markdownPath = markdownPathFor(pathname);
  const varyHeaders: Record<string, string> = markdownPath === null ? {} : { vary: 'Accept' };
  const acceptHeader = request.headers.accept;

  if (
    markdownPath !== null &&
    (method === 'GET' || method === 'HEAD') &&
    prefersMarkdown(acceptHeader)
  ) {
    const mdTarget = resolveWithin(root, markdownPath);
    if (mdTarget !== null && (await isFile(mdTarget))) {
      response.writeHead(200, {
        'content-type': 'text/markdown; charset=utf-8',
        'cache-control': 'no-store',
        vary: 'Accept',
      });
      if (method === 'HEAD') {
        response.end();
      } else {
        createReadStream(mdTarget).pipe(response);
      }
      return;
    }
    response.writeHead(404, {
      'content-type': 'text/plain; charset=utf-8',
      vary: 'Accept',
    });
    response.end(method === 'HEAD' ? undefined : `not found: ${pathname}\n`);
    return;
  }

  const target = resolveWithin(root, pathname);
  let file = target !== null && (await isFile(target)) ? target : null;
  if (file === null && target !== null && (await isFile(join(target, 'index.html')))) {
    file = join(target, 'index.html');
  }
  if (file === null) {
    response.writeHead(404, {
      'content-type': 'text/plain; charset=utf-8',
      ...varyHeaders,
    });
    response.end(method === 'HEAD' ? undefined : `not found: ${pathname}\n`);
    return;
  }
  response.writeHead(200, {
    'content-type': CONTENT_TYPES.get(extname(file)) ?? 'application/octet-stream',
    'cache-control': 'no-store',
    ...varyHeaders,
  });
  if (method === 'HEAD') {
    response.end();
    return;
  }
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

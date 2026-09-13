/**
 * A static server for the built documentation.
 *
 * `vitepress preview` is deliberately not used: it is sirv, which caches the
 * directory listing at startup, so after a rebuild the HTML references chunk
 * hashes the running server has never heard of and every page 404s its own
 * JavaScript. That failure looks exactly like broken client-side features (the
 * appearance switch, the syntax switch, the sidebar highlight) because nothing
 * hydrates. This reads the filesystem on every request instead, which costs a
 * stat per request and removes the whole class of problem.
 *
 * Clean URLs are supported the way VitePress emits them: `/getting-started`
 * serves `getting-started.html`.
 */
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';

const root = resolve(process.argv[2] ?? 'docs/site/dist');
const port = Number(process.argv[3] ?? 4178);

const TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

/** The file this request should read, or undefined when nothing matches. */
async function resolveFile(url) {
  const path = decodeURIComponent(new URL(url, 'http://localhost').pathname);
  const relative = normalize(path).replace(/^(\.\.[/\\])+/, '').replace(/^[/\\]+/, '');
  const candidates = [relative, `${relative}.html`, join(relative, 'index.html')];

  for (const candidate of candidates) {
    if (candidate === '') {
      continue;
    }
    const file = join(root, candidate);
    if (!file.startsWith(root)) {
      continue;
    }
    try {
      const info = await stat(file);
      if (info.isFile()) {
        return file;
      }
    } catch {
      // Try the next candidate.
    }
  }

  return undefined;
}

createServer((request, response) => {
  void (async () => {
    const file = await resolveFile(request.url ?? '/');
    if (file === undefined) {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('Not found\n');
      return;
    }
    response.writeHead(200, {
      'cache-control': 'no-store',
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
    });
    createReadStream(file).pipe(response);
  })();
}).listen(port, '127.0.0.1', () => {
  process.stdout.write(`docs: http://127.0.0.1:${port}/ (from ${root})\n`);
});

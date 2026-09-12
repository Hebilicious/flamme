#!/usr/bin/env node
/**
 * Minimal static file server for the generated documentation site.
 *
 * Usage:  node docs/site/serve.mjs [port] [host]     (default: 4178 127.0.0.1)
 *
 * Serves `docs/site/dist` only. Directory requests fall back to `index.html`
 * and extensionless requests fall back to `<path>.html`, so both
 * `/getting-started` and `/getting-started.html` work.
 */

import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, 'dist');
const port = Number(process.argv[2] ?? 4178);
const host = process.argv[3] ?? '127.0.0.1';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

const isFile = async (path) => {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
};

const resolveRequest = async (pathname) => {
  const base = resolve(join(root, normalize(pathname)));
  if (base !== root && !base.startsWith(root + sep)) return null;

  const candidates = [];
  if (pathname.endsWith('/')) candidates.push(join(base, 'index.html'));
  else candidates.push(base, `${base}.html`, join(base, 'index.html'));

  for (const candidate of candidates) {
    if (await isFile(candidate)) return candidate;
  }
  return null;
};

const server = createServer(async (req, res) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, `http://${host}:${port}`).pathname);
  } catch {
    res.writeHead(400).end('Bad request');
    return;
  }

  const file = await resolveRequest(pathname);
  if (!file) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end(`404 Not Found: ${pathname}\n`);
    return;
  }

  res.writeHead(200, {
    'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
    'cache-control': 'no-store',
  });
  createReadStream(file).pipe(res);
});

server.listen(port, host, () => {
  console.log(`Flamme docs site: http://${host}:${port}/  (serving ${root})`);
});

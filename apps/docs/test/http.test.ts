import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { WORKER_RUN_FIRST } from '../cloudflare.config.ts';
import { createStaticServer } from '../scripts/serve.ts';
import { markdownPathFor, prefersMarkdown } from '../src/markdown-negotiation.js';
import worker, { type AssetsFetcher } from '../src/worker.js';

function createMockAssets(
  entries: Readonly<Record<string, { body: string; contentType: string }>>,
): AssetsFetcher {
  return {
    fetch(input: RequestInfo | URL): Promise<Response> {
      const url = new URL(
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
      );
      const entry = entries[url.pathname];
      if (entry === undefined) {
        return Promise.resolve(
          new Response(
            null,
            url.pathname.endsWith('.md')
              ? { status: 404, headers: { 'content-type': 'text/markdown; charset=utf-8' } }
              : { status: 404 },
          ),
        );
      }
      return Promise.resolve(
        new Response(entry.body, {
          status: 200,
          headers: { 'content-type': entry.contentType },
        }),
      );
    },
  };
}

function patternToRegExp(pattern: string): RegExp {
  const escaped = pattern.replaceAll(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*');
  return new RegExp(`^${escaped}$`);
}

function parseCloudflareHeaders(source: string): Array<{ pattern: RegExp; headers: string[] }> {
  const rules: Array<{ pattern: RegExp; headers: string[] }> = [];
  let current: { pattern: RegExp; headers: string[] } | null = null;
  for (const rawLine of source.split('\n')) {
    const trimmed = rawLine.trim();
    if (trimmed === '' || trimmed.startsWith('#')) {
      continue;
    }
    if (!rawLine.startsWith(' ') && !rawLine.startsWith('\t')) {
      current = { pattern: patternToRegExp(trimmed), headers: [] };
      rules.push(current);
    } else if (current !== null) {
      current.headers.push(trimmed);
    }
  }
  return rules;
}

function runsWorkerFirst(pathname: string, patterns: readonly string[]): boolean {
  let matchedPositive = false;
  for (const raw of patterns) {
    if (raw.startsWith('!')) {
      if (patternToRegExp(raw.slice(1)).test(pathname)) {
        return false;
      }
    } else if (patternToRegExp(raw).test(pathname)) {
      matchedPositive = true;
    }
  }
  return matchedPositive;
}

describe('markdown content negotiation', () => {
  it('detects when Accept explicitly prefers text/markdown over text/html', () => {
    expect(prefersMarkdown('text/markdown')).toBe(true);
    expect(prefersMarkdown('text/x-markdown')).toBe(true);
    expect(prefersMarkdown('text/markdown, text/html;q=0.9')).toBe(true);
    expect(prefersMarkdown('text/markdown, */*;q=0.8')).toBe(true);
    expect(prefersMarkdown('text/html, text/markdown;q=1.0')).toBe(true);
    expect(prefersMarkdown('text/html, text/markdown;q=0.5')).toBe(false);
    expect(prefersMarkdown('text/markdown;q=0')).toBe(false);
    expect(prefersMarkdown('text/html,application/xhtml+xml,*/*;q=0.8')).toBe(false);
    expect(prefersMarkdown('*/*')).toBe(false);
    expect(prefersMarkdown(null)).toBe(false);
  });

  it('maps negotiable doc routes to their static .md asset paths', () => {
    expect(markdownPathFor('/')).toBe('/index.md');
    expect(markdownPathFor('/getting-started')).toBe('/getting-started.md');
    expect(markdownPathFor('/getting-started/')).toBe('/getting-started.md');
    expect(markdownPathFor('/errors/FLM1062')).toBe('/errors/FLM1062.md');
    expect(markdownPathFor('/errors/FLM1062/')).toBe('/errors/FLM1062.md');
    expect(markdownPathFor('/api-reference/runtime')).toBe('/api-reference/runtime.md');
    expect(markdownPathFor('/api-reference/runtime/')).toBe('/api-reference/runtime.md');
    expect(markdownPathFor('/getting-started.md')).toBeNull();
    expect(markdownPathFor('/assets/index.js')).toBeNull();
    expect(markdownPathFor('/api/graphql')).toBeNull();
    expect(markdownPathFor('/a/b/c')).toBeNull();
  });
});

describe('Cloudflare Worker fetch handler', () => {
  const assets = createMockAssets({
    '/': { body: '<html>home</html>', contentType: 'text/html; charset=utf-8' },
    '/index.md': { body: '# Overview\n', contentType: 'text/markdown; charset=utf-8' },
    '/getting-started': { body: '<html>gs</html>', contentType: 'text/html; charset=utf-8' },
    '/getting-started.md': {
      body: '# Getting started\n',
      contentType: 'text/markdown; charset=utf-8',
    },
    '/errors/FLM1062': { body: '<html>FLM1062</html>', contentType: 'text/html; charset=utf-8' },
    '/errors/FLM1062.md': {
      body: '# FLM1062\n',
      contentType: 'text/markdown; charset=utf-8, text/markdown; charset=utf-8',
    },
    '/api-reference/runtime.md': {
      body: '# @flamme-graphql/runtime\n',
      contentType: 'text/markdown',
    },
  });

  it('configures public/_headers with a single Content-Type rule per .md route and routes .md through the Worker', () => {
    const headersPath = resolve(import.meta.dirname, '../public/_headers');
    const rules = parseCloudflareHeaders(readFileSync(headersPath, 'utf8'));
    for (const path of ['/getting-started.md', '/errors/FLM1001.md', '/api-reference/runtime.md']) {
      const contentTypes = rules
        .filter((rule) => rule.pattern.test(path))
        .flatMap((rule) => rule.headers)
        .filter((header) => /^content-type:/i.test(header));
      expect(contentTypes, `Content-Type rules for ${path}`).toEqual([
        'Content-Type: text/markdown; charset=utf-8',
      ]);
      expect(runsWorkerFirst(path, WORKER_RUN_FIRST), `runWorkerFirst for ${path}`).toBe(true);
    }
    expect(runsWorkerFirst('/does-not-exist.md', WORKER_RUN_FIRST)).toBe(true);
    expect(runsWorkerFirst('/errors/FLM9999.md', WORKER_RUN_FIRST)).toBe(true);
    expect(runsWorkerFirst('/assets/app.js', WORKER_RUN_FIRST)).toBe(false);
  });

  it('serves direct .md endpoints with a single UTF-8 markdown Content-Type', async () => {
    const paths = ['/getting-started.md', '/errors/FLM1062.md', '/api-reference/runtime.md'];
    await Promise.all(
      paths.map(async (path) => {
        const res = await worker.fetch(
          new Request(`https://flamme.hebilicious.workers.dev${path}`),
          {
            ASSETS: assets,
          },
        );
        expect(res.status, `status for ${path}`).toBe(200);
        expect(res.headers.get('content-type'), `content-type for ${path}`).toBe(
          'text/markdown; charset=utf-8',
        );
        expect(res.headers.get('vary'), `vary for ${path}`).toBeNull();
      }),
    );
  });

  it('serves HTML by default and Markdown when Accept: text/markdown is sent', async () => {
    const htmlRes = await worker.fetch(
      new Request('https://flamme.hebilicious.workers.dev/getting-started', {
        headers: { accept: 'text/html,application/xhtml+xml,*/*;q=0.8' },
      }),
      { ASSETS: assets },
    );
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers.get('content-type')).toContain('text/html');
    expect(htmlRes.headers.get('vary')).toContain('Accept');
    expect(await htmlRes.text()).toBe('<html>gs</html>');

    const mdRes = await worker.fetch(
      new Request('https://flamme.hebilicious.workers.dev/getting-started', {
        headers: { accept: 'text/markdown' },
      }),
      { ASSETS: assets },
    );
    expect(mdRes.status).toBe(200);
    expect(mdRes.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(mdRes.headers.get('vary')).toContain('Accept');
    expect(await mdRes.text()).toBe('# Getting started\n');

    const rootMdRes = await worker.fetch(
      new Request('https://flamme.hebilicious.workers.dev/', {
        headers: { accept: 'text/markdown' },
      }),
      { ASSETS: assets },
    );
    expect(rootMdRes.status).toBe(200);
    expect(await rootMdRes.text()).toBe('# Overview\n');

    const errMdRes = await worker.fetch(
      new Request('https://flamme.hebilicious.workers.dev/errors/FLM1062', {
        headers: { accept: 'text/markdown' },
      }),
      { ASSETS: assets },
    );
    expect(errMdRes.status).toBe(200);
    expect(await errMdRes.text()).toBe('# FLM1062\n');
  });

  it('returns real HTTP 404 for unknown routes instead of soft-200 HTML', async () => {
    const paths = [
      '/does-not-exist',
      '/does-not-exist.md',
      '/errors/FLM9999',
      '/errors/FLM9999.md',
      '/api-reference/missing.md',
      '/a/b/c',
    ];
    await Promise.all(
      paths.map(async (path) => {
        const htmlRes = await worker.fetch(
          new Request(`https://flamme.hebilicious.workers.dev${path}`, {
            headers: { accept: 'text/html' },
          }),
          { ASSETS: assets },
        );
        expect(htmlRes.status, `HTML 404 for ${path}`).toBe(404);
        expect(htmlRes.headers.get('content-type'), `404 content-type for ${path}`).toBe(
          'text/plain; charset=utf-8',
        );
        const htmlBody = await htmlRes.text();
        expect(htmlBody, `non-empty 404 body for ${path}`).toBe('Not found\n');

        const mdRes = await worker.fetch(
          new Request(`https://flamme.hebilicious.workers.dev${path}`, {
            headers: { accept: 'text/markdown' },
          }),
          { ASSETS: assets },
        );
        expect(mdRes.status, `Markdown 404 for ${path}`).toBe(404);
        expect(mdRes.headers.get('content-type'), `Markdown 404 content-type for ${path}`).toBe(
          'text/plain; charset=utf-8',
        );
        expect(await mdRes.text(), `Markdown 404 body for ${path}`).toBe('Not found\n');
      }),
    );
  });
});

describe('local static server (scripts/serve.ts)', () => {
  const tmpBase = resolve(import.meta.dirname, '../../../.tmp');
  let root = '';
  let origin = '';
  let closeServer: (() => Promise<void>) | null = null;

  beforeAll(async () => {
    mkdirSync(tmpBase, { recursive: true });
    root = mkdtempSync(join(tmpBase, 'docs-serve-'));
    mkdirSync(join(root, 'getting-started'), { recursive: true });
    mkdirSync(join(root, 'errors/FLM1062'), { recursive: true });
    writeFileSync(join(root, 'index.html'), '<!doctype html><h1>Home</h1>', 'utf8');
    writeFileSync(join(root, 'index.md'), '# Overview\n', 'utf8');
    writeFileSync(join(root, 'getting-started/index.html'), '<!doctype html><h1>GS</h1>', 'utf8');
    writeFileSync(join(root, 'getting-started.md'), '# Getting started\n', 'utf8');
    writeFileSync(
      join(root, 'errors/FLM1062/index.html'),
      '<!doctype html><h1>FLM1062</h1>',
      'utf8',
    );
    writeFileSync(join(root, 'errors/FLM1062.md'), '# FLM1062\n', 'utf8');
    writeFileSync(join(root, 'llms.txt'), '# Flamme\n', 'utf8');
    writeFileSync(join(root, 'llms-full.txt'), '# Flamme Full\n', 'utf8');
    writeFileSync(join(root, 'robots.txt'), 'User-agent: *\nAllow: /\n', 'utf8');
    writeFileSync(join(root, 'sitemap.xml'), '<urlset></urlset>\n', 'utf8');

    const server = createStaticServer(root);
    await new Promise<void>((resolveListen) => {
      server.listen(0, '127.0.0.1', resolveListen);
    });
    const address = server.address();
    if (address === null || typeof address === 'string') {
      throw new Error('Expected TCP address info from test server');
    }
    origin = `http://127.0.0.1:${String(address.port)}`;
    closeServer = () =>
      new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      });
  });

  afterAll(async () => {
    if (closeServer !== null) {
      await closeServer();
    }
    if (root !== '') {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('serves prerendered HTML, Markdown endpoints, crawler files, and Accept negotiation', async () => {
    const home = await fetch(`${origin}/`);
    expect(home.status).toBe(200);
    expect(home.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(await home.text()).toContain('<h1>Home</h1>');

    const gsMd = await fetch(`${origin}/getting-started.md`);
    expect(gsMd.status).toBe(200);
    expect(gsMd.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(await gsMd.text()).toBe('# Getting started\n');

    const negGs = await fetch(`${origin}/getting-started`, {
      headers: { accept: 'text/markdown' },
    });
    expect(negGs.status).toBe(200);
    expect(negGs.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(negGs.headers.get('vary')).toBe('Accept');
    expect(await negGs.text()).toBe('# Getting started\n');

    const negRoot = await fetch(`${origin}/`, { headers: { accept: 'text/markdown' } });
    expect(negRoot.status).toBe(200);
    expect(await negRoot.text()).toBe('# Overview\n');

    const negError = await fetch(`${origin}/errors/FLM1062`, {
      headers: { accept: 'text/markdown' },
    });
    expect(negError.status).toBe(200);
    expect(await negError.text()).toBe('# FLM1062\n');

    const llmsFull = await fetch(`${origin}/llms-full.txt`);
    expect(llmsFull.status).toBe(200);
    expect(llmsFull.headers.get('content-type')).toBe('text/plain; charset=utf-8');

    const robots = await fetch(`${origin}/robots.txt`);
    expect(robots.status).toBe(200);
    expect(robots.headers.get('content-type')).toBe('text/plain; charset=utf-8');

    const sitemap = await fetch(`${origin}/sitemap.xml`);
    expect(sitemap.status).toBe(200);
    expect(sitemap.headers.get('content-type')).toBe('application/xml; charset=utf-8');
  });

  it('returns real HTTP 404 for unknown routes', async () => {
    const paths = ['/does-not-exist', '/does-not-exist.md', '/errors/FLM9999', '/a/b/c'];
    await Promise.all(
      paths.map(async (path) => {
        const response = await fetch(`${origin}${path}`);
        expect(response.status, `expected 404 for ${path}`).toBe(404);
        expect(await response.text()).not.toContain('<!doctype');
      }),
    );
  });
});

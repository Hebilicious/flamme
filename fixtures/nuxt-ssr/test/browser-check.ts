/**
 * The browser evidence for the fixture, measured on the **built** app in a real browser, which the
 * test suite (Node, no browser) cannot give:
 *
 * 1. **hydration costs nothing**: a server-rendered page whose loader ran on the server sends no
 *    request for its own document, its composed document or the layout's query once the browser has
 *    hydrated it (the `NuxtLink` prefetches of other pages are counted apart);
 * 2. **the request starts before the page chunk**: every JavaScript chunk requested after the page
 *    loaded is held back, so a navigation to a page whose chunk is not loaded yet waits for it; the
 *    navigation's GraphQL request is sent before that chunk arrives;
 * 3. **a superseded navigation aborts its request**: a navigation whose request is held is
 *    replaced by another one, and the browser reports the first request aborted.
 *
 * It starts `.output/server/index.mjs` itself and drives `playwright-cli` in its own session, like
 * `apps/pokedex/test/browser-checks.ts`. Run it after `moon run nuxt-ssr:build`:
 *
 * ```sh
 * moon run nuxt-ssr:browser-check
 * ```
 */
import { execFile, spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const SESSION = 'nuxt-ssr-check';
const PORT = 4561;
const ORIGIN = `http://127.0.0.1:${String(PORT)}`;
const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Runs one `playwright-cli` command in this script's session and returns its output. */
async function cli(args: readonly string[]): Promise<string> {
  const result = await run('playwright-cli', [`-s=${SESSION}`, '--raw', ...args], {
    maxBuffer: 16 * 1024 * 1024,
  });
  return result.stdout.trim();
}

/** Runs a Playwright snippet against the session's page and returns what it returned, parsed. */
async function inPage(code: string): Promise<unknown> {
  const file = join(mkdtempSync(join(tmpdir(), 'nuxt-ssr-check-')), 'snippet.js');
  writeFileSync(file, code, 'utf8');
  const output = await cli(['run-code', `--filename=${file}`]);
  const parsed: unknown = JSON.parse(output);
  return typeof parsed === 'string' ? JSON.parse(parsed) : parsed;
}

/** One assertion, printed with what was observed. */
function check(label: string, observed: unknown, expected: unknown): void {
  const ok = JSON.stringify(observed) === JSON.stringify(expected);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}: ${JSON.stringify(observed)}`);
  if (!ok) {
    process.exitCode = 1;
  }
}

/** Polls the server until it answers. */
async function serving(deadline: number): Promise<void> {
  const ready = await fetch(`${ORIGIN}/api/stock/1`).then(
    (response) => response.ok,
    () => false,
  );
  if (ready) {
    return;
  }
  if (Date.now() > deadline) {
    throw new Error('the built fixture server did not start');
  }
  await new Promise((resolve) => setTimeout(resolve, 100));
  await serving(deadline);
}

const HYDRATION = `async (page) => {
  const operations = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/graphql')) operations.push(JSON.parse(request.postData() ?? '{}').operationName);
  });
  await page.goto('${ORIGIN}/product/5');
  await page.waitForLoadState('networkidle');
  return JSON.stringify(operations);
}`;

const COLD_NAVIGATION = `async (page) => {
  let loaded = false;
  const events = [];
  await page.route('**/_nuxt/*.js', async (route) => {
    if (loaded) {
      events.push({ kind: 'chunk-held', at: Date.now(), url: route.request().url() });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      events.push({ kind: 'chunk-released', at: Date.now(), url: route.request().url() });
    }
    await route.continue();
  });
  page.on('request', (request) => {
    if (request.url().endsWith('/graphql')) {
      const body = JSON.parse(request.postData() ?? '{}');
      events.push({ kind: 'graphql', at: Date.now(), operation: body.operationName, variables: body.variables });
    }
  });
  await page.goto('${ORIGIN}/mixed/1', { waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelector('#__nuxt')?.__vue_app__ !== undefined);
  loaded = true;
  const start = Date.now();
  await page.evaluate(() => document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$router.push('/category/3'));
  await page.waitForSelector('[data-test=category-count]');
  await page.unroute('**/_nuxt/*.js');
  const request = events.find((event) => event.kind === 'graphql' && event.variables?.category === 3);
  const released = events.filter((event) => event.kind === 'chunk-released' && event.at >= start);
  return JSON.stringify({
    requestAt: request === undefined ? null : request.at - start,
    firstChunkReleasedAt: released.length === 0 ? null : Math.min(...released.map((event) => event.at)) - start,
    text: await page.textContent('[data-test=category-count]'),
  });
}`;

const SUPERSEDED = `async (page) => {
  const failures = [];
  await page.route('**/graphql', async (route) => {
    const body = JSON.parse(route.request().postData() ?? '{}');
    if (body.variables?.id === 11) await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue().catch(() => undefined);
  });
  page.on('requestfailed', (request) => {
    if (request.url().endsWith('/graphql')) {
      failures.push({ variables: JSON.parse(request.postData() ?? '{}').variables, error: request.failure()?.errorText ?? '' });
    }
  });
  await page.goto('${ORIGIN}/product/1');
  await page.waitForFunction(() => document.querySelector('#__nuxt')?.__vue_app__ !== undefined);
  await page.evaluate(() => {
    const router = document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$router;
    void router.push('/product/11');
    setTimeout(() => void router.push('/product/12'), 200);
  });
  await page.waitForFunction(() => document.querySelector('[data-test=product-name]')?.textContent === 'Ladle');
  await page.waitForTimeout(2000);
  await page.unroute('**/graphql');
  return JSON.stringify({ failures, name: await page.textContent('[data-test=product-name]') });
}`;

function streamingDeferSnippet(
  path: string,
  expectedName: string,
  expectedDescription: string,
): string {
  return `async (page) => {
  const operations = [];
  const pageErrors = [];
  const onRequest = (request) => {
    if (request.url().endsWith('/graphql')) {
      operations.push(JSON.parse(request.postData() ?? '{}').operationName);
    }
  };
  const onPageError = (error) => {
    pageErrors.push(error.message);
  };
  page.on('request', onRequest);
  page.on('pageerror', onPageError);

  await fetch('${ORIGIN}/api/defer-gate?mode=hold', { method: 'POST' });
  try {
    const navigation = page.goto('${ORIGIN}${path}', { waitUntil: 'commit' });
    await page.waitForFunction(
      ([name]) =>
        document.querySelector('[data-test=product-name]')?.textContent?.trim() === name &&
        document.querySelector('[data-test=defer-fallback]')?.textContent?.trim() === 'Loading description...',
      [${JSON.stringify(expectedName)}],
    );
    const beforeRelease = await page.evaluate(() => {
      window.__flammeSsrArticle = document.querySelector('[data-test=deferred-product]');
      return {
        name: document.querySelector('[data-test=product-name]')?.textContent?.trim() ?? null,
        fallback: document.querySelector('[data-test=defer-fallback]')?.textContent?.trim() ?? null,
        hasDescription: document.querySelector('[data-test=description]') !== null,
      };
    });

    await fetch('${ORIGIN}/api/defer-gate?mode=release', { method: 'POST' });
    await navigation;
    await page.waitForFunction(
      ([desc]) =>
        document.querySelector('#__nuxt')?.__vue_app__ !== undefined &&
        document.querySelector('[data-test=description]')?.textContent?.trim() === desc,
      [${JSON.stringify(expectedDescription)}],
    );
    const afterRelease = await page.evaluate(() => ({
      description: document.querySelector('[data-test=description]')?.textContent?.trim() ?? null,
      preservedArticleNode:
        window.__flammeSsrArticle !== null &&
        window.__flammeSsrArticle === document.querySelector('[data-test=deferred-product]'),
    }));
    return JSON.stringify({ beforeRelease, ...afterRelease, operations, pageErrors });
  } finally {
    await fetch('${ORIGIN}/api/defer-gate?mode=release', { method: 'POST' }).catch(() => undefined);
    page.off('request', onRequest);
    page.off('pageerror', onPageError);
  }
}`;
}

function streamingStreamListSnippet(
  path: string,
  firstItem: { readonly id: number; readonly name: string },
  trailingItem: { readonly id: number; readonly name: string },
  expectedCount: number,
): string {
  return `async (page) => {
  const operations = [];
  const pageErrors = [];
  const onRequest = (request) => {
    if (request.url().endsWith('/graphql')) {
      operations.push(JSON.parse(request.postData() ?? '{}').operationName);
    }
  };
  const onPageError = (error) => {
    pageErrors.push(error.message);
  };
  page.on('request', onRequest);
  page.on('pageerror', onPageError);

  await fetch('${ORIGIN}/api/defer-gate?mode=hold', { method: 'POST' });
  try {
    const navigation = page.goto('${ORIGIN}${path}', { waitUntil: 'commit' });
    await page.waitForFunction(
      ([firstId, firstName]) =>
        document.querySelector(\`[data-test=stream-item-\${firstId}]\`)?.textContent?.trim() === firstName &&
        document.querySelector('[data-test=stream-pending]')?.textContent?.trim() === 'Loading more items...',
      [${JSON.stringify(firstItem.id)}, ${JSON.stringify(firstItem.name)}],
    );
    const beforeRelease = await page.evaluate(
      ([firstId, trailingId]) => {
        window.__flammeSsrStreamSection = document.querySelector('[data-test=streamed-category]');
        return {
          firstItem:
            document.querySelector(\`[data-test=stream-item-\${firstId}]\`)?.textContent?.trim() ??
            null,
          pending:
            document.querySelector('[data-test=stream-pending]')?.textContent?.trim() ?? null,
          itemCount: document.querySelectorAll('[data-test=streamed-list] li').length,
          hasTrailing:
            document.querySelector(\`[data-test=stream-item-\${trailingId}]\`) !== null,
        };
      },
      [${JSON.stringify(firstItem.id)}, ${JSON.stringify(trailingItem.id)}],
    );

    await fetch('${ORIGIN}/api/defer-gate?mode=release', { method: 'POST' });
    await navigation;
    await page.waitForFunction(
      ([trailingId, trailingName, count]) =>
        document.querySelector('#__nuxt')?.__vue_app__ !== undefined &&
        document.querySelector('[data-test=stream-done]')?.textContent?.trim() === 'All items loaded' &&
        document.querySelector(\`[data-test=stream-item-\${trailingId}]\`)?.textContent?.trim() === trailingName &&
        document.querySelectorAll('[data-test=streamed-list] li').length === count,
      [${JSON.stringify(trailingItem.id)}, ${JSON.stringify(trailingItem.name)}, ${JSON.stringify(expectedCount)}],
    );
    const afterRelease = await page.evaluate(
      ([trailingId]) => ({
        doneText: document.querySelector('[data-test=stream-done]')?.textContent?.trim() ?? null,
        trailingItem:
          document.querySelector(\`[data-test=stream-item-\${trailingId}]\`)?.textContent?.trim() ??
          null,
        itemCount: document.querySelectorAll('[data-test=streamed-list] li').length,
        preservedSectionNode:
          window.__flammeSsrStreamSection !== null &&
          window.__flammeSsrStreamSection ===
            document.querySelector('[data-test=streamed-category]'),
      }),
      [${JSON.stringify(trailingItem.id)}],
    );
    return JSON.stringify({ beforeRelease, ...afterRelease, operations, pageErrors });
  } finally {
    await fetch('${ORIGIN}/api/defer-gate?mode=release', { method: 'POST' }).catch(() => undefined);
    page.off('request', onRequest);
    page.off('pageerror', onPageError);
  }
}`;
}

const server = spawn(process.execPath, [join(APP_DIR, '.output/server/index.mjs')], {
  env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', NITRO_HOST: '127.0.0.1' },
  stdio: 'ignore',
});

try {
  await serving(Date.now() + 30_000);
  await cli(['open', 'about:blank']);

  const operations = await inPage(HYDRATION);
  const own = Array.isArray(operations)
    ? operations.filter(
        (operation) =>
          typeof operation === 'string' &&
          (operation.startsWith('Routeproduct') ||
            operation === 'ProductPage' ||
            operation === 'CatalogSize'),
      )
    : ['unreadable'];
  check('hydrating /product/5 sends no request for its own or the layout’s documents', own, []);
  console.log(`     the NuxtLink prefetches it sent instead: ${JSON.stringify(operations)}`);

  const cold = await inPage(COLD_NAVIGATION);
  const requestAt =
    typeof cold === 'object' && cold !== null ? Reflect.get(cold, 'requestAt') : null;
  const chunkAt =
    typeof cold === 'object' && cold !== null ? Reflect.get(cold, 'firstChunkReleasedAt') : null;
  console.log(`     the cold navigation: ${JSON.stringify(cold)}`);
  check(
    'the navigation’s request is sent before the held page chunk arrives',
    typeof requestAt === 'number' && typeof chunkAt === 'number' && requestAt < chunkAt,
    true,
  );

  const superseded = await inPage(SUPERSEDED);
  console.log(`     the superseded navigation: ${JSON.stringify(superseded)}`);
  const failures =
    typeof superseded === 'object' && superseded !== null
      ? Reflect.get(superseded, 'failures')
      : [];
  check(
    'the superseded navigation’s request is aborted',
    Array.isArray(failures) &&
      failures.some((failure: unknown) => JSON.stringify(failure).includes('"id":11')),
    true,
  );

  const deferRoutes: readonly (readonly [string, string, string, string])[] = [
    ['buffered SSR', '/deferred/5', 'Ruler', 'Ruler from the desk shelf.'],
    ['experimental.ssrStreaming', '/deferred/1', 'Lamp', 'Lamp from the desk shelf.'],
  ];
  for (const [mode, path, expectedName, expectedDescription] of deferRoutes) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- sequential browser navigations sharing the page
    const streamed = await inPage(streamingDeferSnippet(path, expectedName, expectedDescription));
    console.log(`     streaming @defer (${mode} ${path}): ${JSON.stringify(streamed)}`);
    const beforeRelease =
      typeof streamed === 'object' && streamed !== null
        ? Reflect.get(streamed, 'beforeRelease')
        : null;
    const streamedDescription =
      typeof streamed === 'object' && streamed !== null
        ? Reflect.get(streamed, 'description')
        : null;
    const streamedOps =
      typeof streamed === 'object' && streamed !== null
        ? Reflect.get(streamed, 'operations')
        : null;
    const streamedPageErrors =
      typeof streamed === 'object' && streamed !== null
        ? Reflect.get(streamed, 'pageErrors')
        : null;
    const preservedArticleNode =
      typeof streamed === 'object' && streamed !== null
        ? Reflect.get(streamed, 'preservedArticleNode')
        : null;
    const deferredOps = Array.isArray(streamedOps)
      ? streamedOps.filter(
          (operation) =>
            typeof operation === 'string' &&
            (operation.startsWith('Routedeferred') ||
              operation === 'DeferredProductPage' ||
              operation === 'CatalogSize'),
        )
      : ['unreadable'];
    check(
      `streaming @defer (${mode}) paints the Vapor shell and fallback before the deferred patch resolves`,
      beforeRelease,
      { name: expectedName, fallback: 'Loading description...', hasDescription: false },
    );
    check(
      `streaming @defer (${mode}) hydrates in place and swaps in the streamed description with 0 duplicate requests`,
      {
        description: streamedDescription,
        preservedArticleNode,
        ownOperations: deferredOps,
        pageErrors: streamedPageErrors,
      },
      {
        description: expectedDescription,
        preservedArticleNode: true,
        ownOperations: [],
        pageErrors: [],
      },
    );
  }

  const streamRoutes: readonly (readonly [
    string,
    string,
    { readonly id: number; readonly name: string },
    { readonly id: number; readonly name: string },
    number,
  ])[] = [
    ['buffered SSR', '/streamed/1', { id: 1, name: 'Lamp' }, { id: 5, name: 'Ruler' }, 9],
    [
      'experimental.ssrStreaming',
      '/streamed/2',
      { id: 10, name: 'Kettle' },
      { id: 16, name: 'Teapot' },
      7,
    ],
  ];
  for (const [mode, path, firstItem, trailingItem, expectedCount] of streamRoutes) {
    const startedAt = Date.now();
    // oxlint-disable-next-line eslint/no-await-in-loop -- sequential browser navigations sharing the page
    const streamed = await inPage(
      streamingStreamListSnippet(path, firstItem, trailingItem, expectedCount),
    );
    const elapsedMs = Date.now() - startedAt;
    console.log(
      `     streaming @stream (${mode} ${path}) [${String(elapsedMs)}ms]: ${JSON.stringify(streamed)}`,
    );
    const beforeRelease =
      typeof streamed === 'object' && streamed !== null
        ? Reflect.get(streamed, 'beforeRelease')
        : null;
    const doneText =
      typeof streamed === 'object' && streamed !== null ? Reflect.get(streamed, 'doneText') : null;
    const trailingName =
      typeof streamed === 'object' && streamed !== null
        ? Reflect.get(streamed, 'trailingItem')
        : null;
    const itemCount =
      typeof streamed === 'object' && streamed !== null ? Reflect.get(streamed, 'itemCount') : null;
    const preservedSectionNode =
      typeof streamed === 'object' && streamed !== null
        ? Reflect.get(streamed, 'preservedSectionNode')
        : null;
    const streamedOps =
      typeof streamed === 'object' && streamed !== null
        ? Reflect.get(streamed, 'operations')
        : null;
    const streamedPageErrors =
      typeof streamed === 'object' && streamed !== null
        ? Reflect.get(streamed, 'pageErrors')
        : null;
    const ownOps = Array.isArray(streamedOps)
      ? streamedOps.filter(
          (operation) =>
            typeof operation === 'string' &&
            (operation.startsWith('Routestreamed') ||
              operation === 'StreamedCategoryPage' ||
              operation === 'CatalogSize'),
        )
      : ['unreadable'];
    check(
      `streaming @stream (${mode}) paints initialCount items and pending indicator before remaining chunks resolve`,
      beforeRelease,
      {
        firstItem: firstItem.name,
        pending: 'Loading more items...',
        itemCount: 1,
        hasTrailing: false,
      },
    );
    check(
      `streaming @stream (${mode}) hydrates in place and appends streamed items with 0 duplicate requests`,
      {
        doneText,
        trailingItem: trailingName,
        itemCount,
        preservedSectionNode,
        ownOperations: ownOps,
        pageErrors: streamedPageErrors,
      },
      {
        doneText: 'All items loaded',
        trailingItem: trailingItem.name,
        itemCount: expectedCount,
        preservedSectionNode: true,
        ownOperations: [],
        pageErrors: [],
      },
    );
  }
} finally {
  await cli(['close']).catch(() => '');
  server.kill();
}

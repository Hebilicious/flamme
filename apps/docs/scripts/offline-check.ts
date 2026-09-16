/**
 * The browser evidence: a reload with the network off, driven with `playwright-cli`.
 *
 * The claim this script checks is the one no unit test can: the built app, served over HTTP, still
 * renders after the browser has been taken offline, because the service worker answers the navigation
 * and every asset from `flamme-docs-<version>`. The steps are the ones a reader would type:
 *
 *   open the built app → wait for the worker → reload (so the page is controlled)
 *   → take the browser offline → reload → assert the content → run a proof offline → back online
 *
 * It also pins the *generation*: the page a reader gets offline is the build the manifest on disk
 * names, from the cache named after it, and the search index - a URL that can change under its own
 * name - is served from that cache too. `scripts/update-check.ts` is the other half: what happens when
 * the build on disk changes.
 *
 * `playwright-cli` is driven with `execFile` rather than `execFileSync`: the static server runs in
 * *this* process, and a synchronous child would block the event loop that serves the browser's
 * requests, which reads as a navigation timeout rather than as the deadlock it is.
 *
 * `--raw` makes `eval` print the value alone, so every assertion is a string comparison. The script
 * exits non-zero on the first failed assertion and prints what it observed on every one.
 */

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

import { appDir } from './build-content.ts';
import { manifestVersion } from './precache.ts';
import { createStaticServer } from './serve.ts';
import { GENERATION_PREFIX, META_CACHE_NAME } from './sw-policy.ts';

const run = promisify(execFile);

/** The session name, so a run never disturbs another browser the reader has open. */
const SESSION = 'docs-offline';
/** `scripts/serve.ts`'s default port; `DOCS_CHECK_PORT` moves it for a machine already serving one. */
const PORT = Number(process.env['DOCS_CHECK_PORT'] ?? '4179');
const ORIGIN = `http://127.0.0.1:${String(PORT)}`;
const PAGE = '/proofs';

/** The line the page must contain: the first sentence of `content/proofs.md`. */
const CONTENT = 'Every actionable claim in this documentation';

/** Runs one `playwright-cli` command in this script's session and returns its trimmed output. */
async function cli(args: readonly string[]): Promise<string> {
  try {
    const result = await run('playwright-cli', [`-s=${SESSION}`, '--raw', ...args], {
      env: process.env,
      maxBuffer: 32 * 1024 * 1024,
    });
    return decode(result.stdout.trim());
  } catch (error) {
    throw new Error(
      `playwright-cli ${args.join(' ')} failed (${exitCodeOf(error)}): ${failureOutput(error)}`,
      { cause: error },
    );
  }
}

/**
 * `--raw` prints a value as JSON, so a string result arrives quoted (`"yes"`) and a number arrives
 * bare (`3`). Decoding the quoted form is what lets every assertion below be a plain comparison.
 */
function decode(value: string): string {
  if (!value.startsWith('"') || !value.endsWith('"')) {
    return value;
  }
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === 'string' ? parsed : value;
  } catch {
    return value;
  }
}

/** The exit code a failed `execFile` carries, or `?` when it carries none. */
function exitCodeOf(error: unknown): string {
  const code: unknown = typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : undefined;
  return typeof code === 'number' ? String(code) : '?';
}

/** What a failed `playwright-cli` printed: stderr when it has any, stdout otherwise. */
function failureOutput(error: unknown): string {
  if (typeof error !== 'object' || error === null) {
    return String(error);
  }
  const stderr: unknown = Reflect.get(error, 'stderr');
  const stdout: unknown = Reflect.get(error, 'stdout');
  const err = typeof stderr === 'string' ? stderr.trim() : '';
  const out = typeof stdout === 'string' ? stdout.trim() : '';
  return err === '' ? out : err;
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

/**
 * `yes` when the page's text contains `needle`, evaluated in the page.
 *
 * The first read after `open` can land while the page is reloading itself: a first service-worker
 * install claims the page, the `controllerchange` handler calls `location.reload()`, and an eval that
 * was in flight is answered with "Execution context was destroyed" or a page that has no body yet.
 * That is a race between two loads of the same page, not a failed claim, so the read is retried a few
 * times; a real failure fails every attempt and is thrown unchanged.
 */
async function pageContains(needle: string, attempt = 0): Promise<string> {
  try {
    return await cli([
      'eval',
      `document.body.innerText.includes(${JSON.stringify(needle)}) ? 'yes' : 'no'`,
    ]);
  } catch (error) {
    if (attempt >= 4) {
      throw error;
    }
    await new Promise((done) => setTimeout(done, 250));
    return pageContains(needle, attempt + 1);
  }
}

/**
 * Runs one proof on the page the browser is standing on and waits for its verdict.
 *
 * The button is read first, so "the proof is on this page" and "the check passed" are two separate
 * observations. A check that reports asynchronously (a streamed frame, a WebCrypto digest) is what the
 * poll is for: it reads the card's own result element until it appears.
 */
async function runProofInBrowser(checkName: string): Promise<string> {
  check(
    `offline: the ${checkName} proof is on the page`,
    await cli(['eval', `document.querySelector('[data-check="${checkName}"]') ? 'yes' : 'no'`]),
    'yes',
  );
  await cli(['click', `[data-check="${checkName}"]`]);
  return cli([
    'eval',
    [
      'new Promise((resolve) => {',
      '  const started = Date.now();',
      '  const tick = () => {',
      `    const text = document.querySelector('[data-check="${checkName}"]')`,
      "      ?.closest('.proof')?.querySelector('[data-testid=proof-result]')?.innerText;",
      "    if (text) resolve(text);",
      "    else if (Date.now() - started > 10000) resolve('(no result)');",
      '    else setTimeout(tick, 50);',
      '  };',
      '  tick();',
      '})',
    ].join('\n'),
  ]);
}

/** Reports one browser run of a proof, as PASS or FAIL plus what it observed. */
function checkProofInBrowser(checkName: string, result: string): void {
  check(
    `offline: the ${checkName} proof passes in the browser`,
    result.startsWith('Passed') ? 'yes' : 'no',
    'yes',
  );
  console.log(`      observed: ${result.replaceAll('\n', ' ')}`);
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

/** The generation caches the browser holds, sorted, as one string. */
async function generations(): Promise<string> {
  return cli([
    'eval',
    `caches.keys().then((names) => names.filter((name) => name.startsWith(${JSON.stringify(GENERATION_PREFIX)}) && name !== ${JSON.stringify(META_CACHE_NAME)}).sort().join(','))`,
  ]);
}

async function main(): Promise<void> {
  if (!existsSync(resolve(appDir, 'dist/sw.js'))) {
    throw new Error('no build: run `pnpm --filter @flamme/docs run build` first');
  }
  const server = createStaticServer();
  await new Promise<void>((ready, failed) => {
    server.once('error', failed);
    server.listen(PORT, '127.0.0.1', ready);
  });
  try {
    // A fresh session every run: a service worker from an earlier build would otherwise answer the
    // first navigation from a cache whose asset names no longer exist, and the run would test that
    // stale worker instead of the one this build wrote.
    try {
      await cli(['close']);
    } catch {
      // No session open; nothing to close.
    }
    await cli(['open', `${ORIGIN}${PAGE}`]);
    check('online: the content is rendered', await pageContains(CONTENT), 'yes');

    check(
      'service worker: active',
      await cli([
        'eval',
        "navigator.serviceWorker.ready.then((registration) => registration.active ? registration.active.state : 'none')",
      ]),
      'activated',
    );

    // The first load is uncontrolled until the worker claims it; one reload makes the page a client
    // of the worker, which is the state the offline reload is about.
    await cli(['reload']);
    check(
      'service worker: controls the page',
      await cli(['eval', "navigator.serviceWorker.controller ? 'yes' : 'no'"]),
      'yes',
    );
    check('online: the content is still rendered', await pageContains(CONTENT), 'yes');

    // The build the page reports, against the build the served tree names: a page of any other
    // generation would mean the worker answered from somewhere it should not have.
    const version = await manifestVersion(resolve(appDir, 'dist'));
    check('build: the served tree names a version', version === null ? '(none)' : 'yes', 'yes');
    check('build: the page carries the build on disk', await pageBuild(), version ?? '(none)');
    check(
      'build: the browser holds exactly that generation',
      await generations(),
      `${GENERATION_PREFIX}${String(version)}`,
    );

    await cli(['network-state-set', 'offline']);
    await cli(['reload']);
    check('offline: the content is rendered after a reload', await pageContains(CONTENT), 'yes');
    check('offline: the build is the current generation', await pageBuild(), version ?? '(none)');
    check(
      'offline: the search index is answered from that generation\'s cache',
      await cli([
        'eval',
        `fetch('/search-index.json').then((response) => response.text()).then((text) => text.includes('"entries"') ? 'cached' : 'missing').catch(() => 'missing')`,
      ]),
      'cached',
    );
    check('offline: the sidebar is rendered', await pageContains('Proofs'), 'yes');
    check(
      'offline: the proofs page renders its proof',
      await cli(['eval', "document.querySelectorAll('[data-testid=proof-claim]').length > 0 ? 'yes' : 'no'"]),
      'yes',
    );

    // The harness itself, offline. The proof lives on the page that makes its claim, so the browser
    // navigates there (a route the precache answers) and presses the button with the network off.
    await cli(['goto', `${ORIGIN}/cache`]);
    check('offline: a page that is not the entry gets its proof', await cli(['eval', "document.querySelector('[data-check=\"warm-cache-paints\"]') ? 'yes' : 'no'"]), 'yes');
    checkProofInBrowser('warm-cache-paints', await runProofInBrowser('warm-cache-paints'));

    // Two proofs that exercise something CI cannot: WebCrypto on the page's own origin, and a
    // synthetic `text/event-stream` body read through the platform's `ReadableStream`.
    await cli(['goto', `${ORIGIN}/persisted-queries`]);
    checkProofInBrowser(
      'persisted-query-sends-id-first',
      await runProofInBrowser('persisted-query-sends-id-first'),
    );
    await cli(['goto', `${ORIGIN}/parity`]);
    checkProofInBrowser(
      'subscription-runs-over-graphql-sse',
      await runProofInBrowser('subscription-runs-over-graphql-sse'),
    );

    // The list and pagination surface, in a real browser: both checks drive the compiled proof project
    // the app bundles, so this is the same code path CI runs, without the recompile CI adds.
    await cli(['goto', `${ORIGIN}/directives`]);
    checkProofInBrowser(
      'when-filter-mismatch-keeps-list',
      await runProofInBrowser('when-filter-mismatch-keeps-list'),
    );
    await cli(['goto', `${ORIGIN}/fragments`]);
    checkProofInBrowser(
      'fragment-page-joins-the-read',
      await runProofInBrowser('fragment-page-joins-the-read'),
    );
    // Composition, in a real browser: the check builds the app's own router over the generated table
    // and counts the requests one navigation makes, which is the same code path CI runs.
    await cli(['goto', `${ORIGIN}/routing`]);
    checkProofInBrowser(
      'composition-one-request',
      await runProofInBrowser('composition-one-request'),
    );

    // A full navigation while still offline: the worker answers this route from the precache.
    await cli(['goto', `${ORIGIN}/offline`]);
    check(
      'offline: another route is served from the precache',
      await pageContains('service worker'),
      'yes',
    );

    // The offline reload is also the hydration path: a mismatch would be a console error.
    check(
      'offline: no console errors after hydration',
      /Errors: (\d+)/.exec(await cli(['console']))?.[1] ?? 'unknown',
      '0',
    );

    await cli(['network-state-set', 'online']);
    console.log(
      'offline-check: the built app reloads and navigates from the service worker with the network off',
    );
  } finally {
    server.close();
    try {
      await cli(['close']);
    } catch {
      // A closed session is not a failure of the check.
    }
  }
}

await main();

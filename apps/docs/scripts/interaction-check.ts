/**
 * The browser evidence for the app's *client* behaviour: navigation, transitions, sidebar order and
 * layout shift.
 *
 * `scripts/offline-check.ts` proves the network is optional. This script proves the document is: a
 * click on a link in the rendered content is a route change, not a load. It drives the built app with
 * `playwright-cli`, the same way `offline-check.ts` does, and prints what it observed on every
 * assertion.
 *
 * What it measures, and why each measurement is the one that decides the claim:
 *
 *   - **CLS**, from the browser's own `layout-shift` entries, for a cold load of `/` (throttled and
 *     not) and for one client navigation. A hidden `window` marker, one `performance` timeline and an
 *     unchanged navigation entry count are the three ways to tell a route change from a document
 *     load, and the sidebar's `scrollTop` plus its node identity are what "the shell does not move"
 *     means for a reader who is halfway down the list.
 *   - **The transition, or its absence**: the script wraps `document.startViewTransition` before the
 *     click, so "the route change did not snapshot the page" is a counted call and not an assumption
 *     about the browser, and it wrappers `Element.prototype.animate` so "the only thing a route change
 *     animates is the content area, for a fifth of a second" is a recorded call rather than a claim
 *     about a stylesheet.
 *   - **The sidebar order**: the rendered sections and links, compared with the front matter, which is
 *     the same oracle `test/sidebar-order.test.ts` uses in-process.
 *   - **The chrome's participation in a transition**: none. Every element that scrolls, and every
 *     element at all, is checked for a `view-transition-name`, because a name is what puts an element
 *     into a snapshot, and a snapshot of a scroll container is a bitmap of the wrong scroll offset.
 *
 * The page answers in flat, delimited strings rather than JSON, because the values are read one field
 * at a time and a string is what `playwright-cli eval` already returns.
 *
 * Run it after a build: `pnpm --filter @flamme/docs run interaction:check`.
 */

import { execFile } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

import { appDir, compareReadingOrder } from './build-content.ts';
import { createStaticServer } from './serve.ts';

const run = promisify(execFile);

/** Its own session and port, so a run never disturbs the offline check or a reader's browser. */
const SESSION = 'docs-interaction';
const PORT = 4180;
const ORIGIN = `http://127.0.0.1:${String(PORT)}`;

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

/** One assertion, printed with what was observed whether it held or not. */
function check(label: string, observed: string, expected: string): void {
  const ok = observed === expected;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}: ${JSON.stringify(observed)}`);
  if (!ok) {
    throw new Error(`${label}: expected ${JSON.stringify(expected)}, observed ${JSON.stringify(observed)}`);
  }
}

/** One field of a delimited answer from the page. */
function field(parts: readonly string[], index: number): string {
  return parts[index] ?? '';
}

/** One numeric field of a delimited answer from the page. */
function numberField(parts: readonly string[], index: number): number {
  const value = Number(field(parts, index));
  return Number.isFinite(value) ? value : 0;
}

/** A number as a string with fixed decimals, for a check that compares figures. */
function figure(value: number): string {
  return value.toFixed(4);
}

/** The order the front matter asks for, as sections of page paths in order. */
function frontMatterOrder(): readonly { readonly group: string; readonly paths: readonly string[] }[] {
  const dir = resolve(appDir, 'content');
  const pages = readdirSync(dir)
    .filter((file) => file.endsWith('.md'))
    .map((file) => {
      const source = readFileSync(resolve(dir, file), 'utf8');
      const block = /^---\n([\s\S]*?)\n---/.exec(source)?.[1] ?? '';
      const read = (key: string): string =>
        new RegExp(`^${key}:\\s*"?([^"\\n]*)"?$`, 'm').exec(block)?.[1]?.trim() ?? '';
      const order = Number(read('order'));
      const slug = read('slug');
      return {
        slug,
        title: read('title'),
        group: read('group'),
        order: Number.isFinite(order) ? order : 99,
        path: slug === 'index' ? '/' : `/${slug}`,
      };
    })
    .toSorted(compareReadingOrder);

  const sections: { group: string; paths: string[] }[] = [];
  for (const page of pages) {
    const last = sections.at(-1);
    if (last === undefined || last.group !== page.group) {
      sections.push({ group: page.group, paths: [page.path] });
    } else {
      last.paths.push(page.path);
    }
  }
  return sections;
}

/**
 * The `run-code` body that arms the layout-shift observer, measures both cold loads, and leaves the
 * page at `/`. It answers `throttledCls,throttledShifts,coldCls,coldShifts`.
 */
const ARM_AND_MEASURE = `async (page) => {
  await page.addInitScript(() => {
    window.__cls = 0;
    window.__shifts = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.hadRecentInput) continue;
        window.__cls += entry.value;
        window.__shifts += 1;
      }
    }).observe({ type: 'layout-shift', buffered: true });
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 150,
    downloadThroughput: 200000,
    uploadThroughput: 100000,
  });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.goto(${JSON.stringify(`${ORIGIN}/`)});
  await page.waitForTimeout(3500);
  const throttled = await page.evaluate(() => [window.__cls, window.__shifts]);
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await page.goto(${JSON.stringify(`${ORIGIN}/`)});
  await page.waitForTimeout(1500);
  const cold = await page.evaluate(() => [window.__cls, window.__shifts]);
  return [throttled[0], throttled[1], cold[0], cold[1]].join(',');
}`;

/**
 * The `eval` that arms the click's own observations and reads the sidebar the page rendered. It
 * answers: the sections as `group=path,path` lines, then
 * `navScroll|startViewTransition|clsBefore|namedScrollers|namedElements|scrollers`. The counts
 * exclude the root element, which carries the browser's own name from the UA stylesheet; every
 * element the app renders has to be its own business and none of the transition's.
 */
const ARM_CLICK = `(() => {
  window.__marker = 'kept';
  window.__transitions = 0;
  const original = document.startViewTransition ? document.startViewTransition.bind(document) : null;
  if (original) {
    document.startViewTransition = (callback) => {
      window.__transitions += 1;
      return original(callback);
    };
  }
  window.__animations = [];
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (keyframes, options) {
    window.__animations.push([
      this.id || this.className || this.tagName,
      typeof options === 'object' && options !== null ? options.duration : null,
    ]);
    return animate.call(this, keyframes, options);
  };
  const nav = document.querySelector('[data-testid=site-nav]');
  window.__navNode = nav;
  nav.scrollTop = 150;
  window.__clsBefore = window.__cls;
  window.__timeline = performance.timeOrigin;
  const scrollers = [...document.querySelectorAll('*')].filter((element) => (
    element.scrollHeight > element.clientHeight + 1 &&
    /(auto|scroll)/.test(getComputedStyle(element).overflowY)
  ));
  window.__namedScrollers = scrollers.filter((element) => getComputedStyle(element).viewTransitionName !== 'none').length;
  window.__namedElements = [...document.querySelectorAll('*')].filter((element) => element !== document.documentElement && getComputedStyle(element).viewTransitionName !== 'none').length;
  const sections = [...nav.querySelectorAll('section')].map((section) => (
    section.querySelector('.section-title').textContent.trim() + '=' +
    [...section.querySelectorAll('a')].map((anchor) => anchor.getAttribute('href')).join(',')
  ));
  return sections.join('\\n') + '\\n' + [
    nav.scrollTop,
    typeof document.startViewTransition,
    window.__clsBefore,
    window.__namedScrollers,
    window.__namedElements,
    scrollers.length,
  ].join('|');
})()`;

/** The `eval` that reads the state a click starts from, so every observation below is a delta. */
const ARM_CLICK_COUNTERS = `(() => {
  window.__transitionsBefore = window.__transitions || 0;
  window.__animationsBefore = (window.__animations || []).length;
  window.__clsBefore = window.__cls;
  const nav = document.querySelector('[data-testid=site-nav]');
  window.__navScrollBefore = nav ? nav.scrollTop : 0;
  return 'armed';
})()`;

/** The `eval` that reports what one click did, from the page's own state. */
const OBSERVE_CLICK = `(() => {
  const nav = document.querySelector('[data-testid=site-nav]');
  return [
    location.pathname,
    location.hash,
    window.__marker || 'gone',
    (window.__transitions || 0) - (window.__transitionsBefore || 0),
    nav ? nav.scrollTop : -1,
    window.__navScrollBefore || 0,
    nav !== null && nav === window.__navNode,
    performance.timeOrigin === window.__timeline,
    performance.getEntriesByType('navigation').length,
    window.__cls.toFixed(5),
    (window.__cls - window.__clsBefore).toFixed(5),
    (window.__animations || []).length - (window.__animationsBefore || 0),
    (window.__animations || []).slice(-1).map((entry) => entry.join(':')).join(''),
    nav !== null && getComputedStyle(nav).viewTransitionName === 'none',
  ].join('|');
})()`;

/** One click, one observation, one pass/fail for each claim the click is evidence for. */
async function clickAndObserve(
  label: string,
  target: string,
  expected: { readonly path: string; readonly hash?: string },
): Promise<void> {
  await cli(['eval', ARM_CLICK_COUNTERS]);
  await cli(['click', target]);
  // A route change resolves in a microtask; the fragment scroll is smooth and takes a moment.
  await new Promise((done) => setTimeout(done, 800));
  const parts = (await cli(['eval', OBSERVE_CLICK])).split('|');
  check(`${label}: the URL changed`, field(parts, 0), expected.path);
  if (expected.hash !== undefined) {
    check(`${label}: the fragment is in the URL`, field(parts, 1), expected.hash);
  }
  check(`${label}: the document did not reload (window marker survived)`, field(parts, 2), 'kept');
  // A view transition paints the page from bitmaps. The sidebar and the page scroll, so a snapshot of
  // either one is a bitmap of one scroll offset shown while the live element has moved on.
  check(`${label}: no view transition for this click`, field(parts, 3), '0');
  check(`${label}: the sidebar kept its scroll position`, field(parts, 4), field(parts, 5));
  check(`${label}: the sidebar had scrolled before the click`, String(numberField(parts, 5) > 0), 'true');
  check(`${label}: the sidebar is the same node`, field(parts, 6), 'true');
  check(`${label}: the performance timeline is the first document's`, field(parts, 7), 'true');
  check(`${label}: one navigation entry`, field(parts, 8), '1');
  const delta = numberField(parts, 10);
  console.log(`      observed: cls ${field(parts, 9)} (+${figure(delta)})`);
  check(`${label}: no layout shift`, delta < 0.02 ? 'yes' : 'no', 'yes');
  // The animation is a decoration on one element and nothing else: one `animate()` call, on the
  // content area, and short enough that the new page is being read before it ends.
  check(`${label}: one animation for this click`, field(parts, 11), '1');
  check(`${label}: the animation is the content fade`, field(parts, 12), 'content:110');
  check(`${label}: the sidebar carries no view transition name`, field(parts, 13), 'true');
}

async function main(): Promise<void> {
  if (!existsSync(resolve(appDir, 'dist/index.html'))) {
    throw new Error('no build: run `pnpm --filter @flamme/docs run build` first');
  }
  const server = createStaticServer();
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
    await cli(['open', 'about:blank']);

    const measured = (await cli(['run-code', ARM_AND_MEASURE])).split(',');
    const throttledCls = numberField(measured, 0);
    const coldCls = numberField(measured, 2);
    console.log(
      `      observed: cold load of / at 4x CPU throttling and 1.6 Mbps: cls ${figure(throttledCls)} ` +
        `over ${field(measured, 1)} shift(s)`,
    );
    console.log(
      `      observed: cold load of / unthrottled: cls ${figure(coldCls)} over ${field(measured, 3)} shift(s)`,
    );
    check('cls: the cold load of / stays under 0.1', coldCls < 0.1 ? 'yes' : 'no', 'yes');
    check('cls: the throttled cold load of / stays under 0.1', throttledCls < 0.1 ? 'yes' : 'no', 'yes');

    // A short viewport, so the sticky sidebar has its own scrollbar and the scroll check is real.
    await cli(['resize', '1100', '500']);
    const armed = (await cli(['eval', ARM_CLICK])).split('\n');
    const counters = (armed.pop() ?? '').split('|');
    const rendered = armed.map((line) => {
      const [group = '', paths = ''] = line.split('=');
      return { group, paths: paths.split(',') };
    });
    const expected = frontMatterOrder();
    check('navigation: the browser has the View Transitions API', field(counters, 1), 'function');
    check('sidebar: the list scrolls before the click', String(numberField(counters, 0) > 0), 'true');
    check(
      'navigation: no scroll container is named for a view transition',
      field(counters, 3),
      '0',
    );
    check('navigation: no element the app renders is named for a view transition', field(counters, 4), '0');
    check(
      'navigation: the sidebar and the page are the scroll containers the check assumes',
      String(numberField(counters, 5) >= 1),
      'true',
    );
    check(
      'sidebar: the rendered groups are the front matter order',
      JSON.stringify(rendered.map((section) => section.group)),
      JSON.stringify(expected.map((section) => section.group)),
    );
    check(
      'sidebar: the rendered links are the front matter order',
      JSON.stringify(rendered.flatMap((section) => section.paths)),
      JSON.stringify(expected.flatMap((section) => section.paths)),
    );

    // Four links, four kinds: one inside the rendered markdown, one in the sidebar, the brand, and one
    // that also names a fragment on the page it lands on.
    await clickAndObserve('navigation (content link)', '[data-testid=page-body] a[href="/local-first"]', {
      path: '/local-first',
    });
    await clickAndObserve('navigation (sidebar link)', '[data-testid=site-nav] a[href="/cache"]', {
      path: '/cache',
    });
    await clickAndObserve('navigation (brand link home)', '[data-testid=site-brand]', { path: '/' });
    await clickAndObserve(
      'navigation (claim link with a fragment)',
      '[data-testid=landing-claims] a[href="/routing#proof-one-composed-request-per-navigation"]',
      { path: '/routing', hash: '#proof-one-composed-request-per-navigation' },
    );

    // The fragment link has to land on the claim, below the sticky top bar.
    const landed = (
      await cli([
        'eval',
        `(() => {
          const proof = document.getElementById('proof-one-composed-request-per-navigation');
          const top = proof ? Math.round(proof.getBoundingClientRect().top) : -1;
          return [top, top >= 0 && top < window.innerHeight].join('|');
        })()`,
      ])
    ).split('|');
    check('navigation: the fragment link scrolled to its claim', field(landed, 1), 'true');
    console.log(
      `      observed: the claim sits ${field(landed, 0)} px below the top of the viewport`,
    );

    check(
      'console: no errors after four client navigations',
      /Errors: (\d+)/.exec(await cli(['console']))?.[1] ?? 'unknown',
      '0',
    );
    console.log(
      'interaction-check: four links routed in one document, one content fade each, no snapshot, no reload and no shift',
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

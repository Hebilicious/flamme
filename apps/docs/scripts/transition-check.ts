/**
 * The route change, measured in a real browser: what moves, what does not, and how long a reader
 * waits.
 *
 * `scripts/interaction-check.ts` proves the navigation is a route change rather than a load;
 * `scripts/offline-check.ts` proves the network is optional; this script proves the *transition* is
 * only the content area fading. It drives the built app with `playwright-cli`, the same way the other
 * two do, and prints every figure it measured whether the assertion held or not.
 *
 * Why pixels. A view transition paints the page from bitmaps, and the app used to name the sidebar,
 * the top bar and the footer so they would "hold still". Naming a scroll container does not hold it
 * still: the browser snapshots it at one scroll offset, and the default cross-fade of the old and the
 * new bitmap paints both lists on top of each other. The way to see that is to look at what the reader
 * looked at, so this script captures the sidebar's box from the browser's own screencast, frame by
 * frame, and asks of every frame the same question: is this the sidebar as it was before the click, or
 * as it is after it? A frame that is neither is a frame where the reader saw something that never
 * existed on the page.
 *
 * What it measures:
 *
 *   - **Names**: every element in the document is read for `view-transition-name`, and every element
 *     that actually scrolls is reported separately, because that is the set that must never be named.
 *     A `view-transition-name` on a scroll container is the bug this check exists for.
 *   - **The chrome during three route changes**: the sidebar scrolled to the bottom (the worst case
 *     for a snapshot taken at the wrong offset), the window at the top. Every screencast frame in the
 *     window of a route change is compared with the sidebar's pixels before and after that change;
 *     frames matching neither are "ghost frames". The sidebar's `scrollTop` and its bounding box are
 *     sampled on every animation frame, and any change is a failure.
 *   - **The wait**: for a prefetched link and for a link whose chunk is deliberately cold, throttled
 *     and not, the time from the click to the new content being in the DOM, the time from the click to
 *     the first paint after that ("interactive"), and the browser's own interaction-to-next-paint for
 *     the click. The gap between "in the DOM" and "interactive" is what "the animation does not block
 *     the page" means, so it is asserted to be a frame or two rather than reported and forgotten.
 *
 * Run it after a build: `pnpm --filter @flamme/docs run transition:check`. `DOCS_CHECK_ROOT` points it
 * at another built tree (a before/after comparison), `DOCS_CHECK_PORT` moves the server, and
 * `DOCS_TRANSITION_REPORT=1` prints the figures without asserting them, which is how the two trees are
 * compared.
 */

import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

import { appDir } from './build-content.ts';
import { createStaticServer } from './serve.ts';

const run = promisify(execFile);

/** Its own session and port, so a run never disturbs the other checks or a reader's browser. */
const SESSION = 'docs-transition';
/**
 * The latency phase runs in a second session. The first one has, by then, registered and unregistered
 * service workers on this origin, and a worker that is still registered answers every asset from its
 * precache without the network: a chunk could not be cold, and the phase would measure the cache.
 */
const LATENCY_SESSION = 'docs-transition-latency';
const PORT = Number(process.env['DOCS_CHECK_PORT'] ?? '4182');
const ROOT = process.env['DOCS_CHECK_ROOT'] ?? resolve(appDir, 'dist');
const ORIGIN = `http://127.0.0.1:${String(PORT)}`;
/** Report the figures and assert nothing: the before/after mode. */
const REPORT_ONLY = process.env['DOCS_TRANSITION_REPORT'] === '1';

/**
 * The chunk the `[slug]` record's component is bundled into, as the built tree names it.
 *
 * `+page.vue` is the record's component, so a slug page and the landing page both build to
 * `_page-<hash>.js` and the slug route can no longer be recognised by a file-name pattern (the flat
 * `[slug].vue` used to give `_slug_-<hash>.js`). The generated route table knows which component each
 * record renders, so the name is read off the built routes module instead of guessed.
 */
function slugChunk(): string {
  const assets = resolve(ROOT, 'assets');
  if (!existsSync(assets)) {
    throw new Error(`no build at ${ROOT}: run \`pnpm --filter @flamme/docs run build\` first`);
  }
  const routes = readdirSync(assets).find(
    (name) => name.startsWith('routes-') && name.endsWith('.js'),
  );
  if (routes === undefined) {
    throw new Error(`no generated routes module in ${assets}: build the app first`);
  }
  const built = readFileSync(resolve(assets, routes), 'utf8');
  const found = /name:`\[slug\]`[\s\S]{0,400}?import\(`\.\/(_page-[^`]+)`\)/.exec(built)?.[1];
  if (found === undefined) {
    throw new Error(`no component chunk for the "[slug]" record in ${routes}`);
  }
  return found;
}

/** The slug route's chunk, read once: the latency phase interpolates it into the browser script. */
const SLUG_CHUNK = slugChunk();

/** Runs one `playwright-cli` command in `session` and returns its trimmed output. */
async function cli(args: readonly string[], session: string = SESSION): Promise<string> {
  try {
    const result = await run('playwright-cli', [`-s=${session}`, '--raw', ...args], {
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
  const verdict = REPORT_ONLY ? (ok ? 'PASS' : 'WOULD FAIL') : ok ? 'PASS' : 'FAIL';
  console.log(`${verdict} ${label}: ${JSON.stringify(observed)}`);
  if (!ok && !REPORT_ONLY) {
    throw new Error(
      `${label}: expected ${JSON.stringify(expected)}, observed ${JSON.stringify(observed)}`,
    );
  }
}

/**
 * The report a phase printed, read back as the shape this script asked for.
 *
 * The phases run in another process, so the value is a string until it is parsed; the fields are read
 * through `Reflect` rather than asserted, and a phase that answered with something else fails here
 * with the text it answered with.
 */
function parsePhase(text: string): PhaseResult {
  const parsed: unknown = JSON.parse(text);
  const names = Reflect.get(Object(parsed), 'names');
  const rounds = Reflect.get(Object(parsed), 'rounds');
  if (typeof parsed !== 'object' || parsed === null || !Array.isArray(rounds)) {
    throw new Error(`the chrome phase answered ${text.slice(0, 200)}`);
  }
  return {
    names: {
      rootName: String(Reflect.get(Object(names), 'rootName') ?? ''),
      namedScrollContainers: toStrings(Reflect.get(Object(names), 'namedScrollContainers')),
      namedElements: toStrings(Reflect.get(Object(names), 'namedElements')),
      scrollContainers: toStrings(Reflect.get(Object(names), 'scrollContainers')),
    },
    frames: Number(Reflect.get(Object(parsed), 'frames') ?? 0),
    rounds: rounds.map((round: unknown): NavigationRound => ({
      href: String(Reflect.get(Object(round), 'href') ?? ''),
      scrollTop: Number(Reflect.get(Object(round), 'scrollTop') ?? 0),
      scrollMin: Number(Reflect.get(Object(round), 'scrollMin') ?? 0),
      scrollMax: Number(Reflect.get(Object(round), 'scrollMax') ?? 0),
      topMin: Number(Reflect.get(Object(round), 'topMin') ?? 0),
      topMax: Number(Reflect.get(Object(round), 'topMax') ?? 0),
      samples: Number(Reflect.get(Object(round), 'samples') ?? 0),
      transitions: Number(Reflect.get(Object(round), 'transitions') ?? 0),
      frames: Number(Reflect.get(Object(round), 'frames') ?? 0),
      ghostFrames: Number(Reflect.get(Object(round), 'ghostFrames') ?? 0),
      ghostWorst: Number(Reflect.get(Object(round), 'ghostWorst') ?? 0),
      details: toArray(Reflect.get(Object(round), 'details')).map((detail: unknown) => ({
        at: Number(Reflect.get(Object(detail), 'at') ?? 0),
        size: String(Reflect.get(Object(detail), 'size') ?? ''),
        againstBefore: Number(Reflect.get(Object(detail), 'againstBefore') ?? 0),
        againstAfter: Number(Reflect.get(Object(detail), 'againstAfter') ?? 0),
      })),
    })),
  };
}

/** The latency phase's report, read back the same way. */
function parseLatency(text: string): { readonly cases: LatencyCase[] } {
  const parsed: unknown = JSON.parse(text);
  const cases: unknown = Reflect.get(Object(parsed), 'cases');
  if (!Array.isArray(cases)) throw new Error(`the latency phase answered ${text.slice(0, 200)}`);
  return {
    cases: cases.map((item: unknown): LatencyCase => ({
      label: String(Reflect.get(Object(item), 'label') ?? ''),
      prefetched: Reflect.get(Object(item), 'prefetched') === true,
      href: String(Reflect.get(Object(item), 'href') ?? ''),
      chunk: String(Reflect.get(Object(item), 'chunk') ?? ''),
      domMs: Number(Reflect.get(Object(item), 'domMs') ?? 0),
      interactiveMs: Number(Reflect.get(Object(item), 'interactiveMs') ?? 0),
      inpMs: Number(Reflect.get(Object(item), 'inpMs') ?? 0),
      handlerMs: Number(Reflect.get(Object(item), 'handlerMs') ?? 0),
      chunkCompleteBeforeClick: Reflect.get(Object(item), 'chunkCompleteBeforeClick') === true,
      controlled: String(Reflect.get(Object(item), 'controlled') ?? ''),
      clicked: Reflect.get(Object(item), 'clicked') === true,
      clicks: Number(Reflect.get(Object(item), 'clicks') ?? 0),
      transitions: Number(Reflect.get(Object(item), 'transitions') ?? 0),
      held: Number(Reflect.get(Object(item), 'held') ?? 0),
    })),
  };
}

/** One array of strings out of a parsed report. */
function toStrings(value: unknown): string[] {
  return toArray(value).map((item: unknown) => String(item));
}

/** One array out of a parsed report, whatever it holds. */
function toArray(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

/** A number for the log, with the unit the figure was measured in. */
function figure(value: number, unit = 'ms'): string {
  return `${value.toFixed(1)}${unit}`;
}

/** A share of the sidebar's box, for a log line about a frame that matched neither state. */
function percentage(fraction: number): string {
  return `${(fraction * 100).toFixed(2)}% of the box`;
}

/** One run of the navigation probe, as the page reported it. */
interface NavigationRound {
  readonly href: string;
  readonly scrollTop: number;
  readonly scrollMin: number;
  readonly scrollMax: number;
  readonly topMin: number;
  readonly topMax: number;
  /** How many frames the screencast delivered between the click and a moment after the change. */
  readonly frames: number;
  /** How many animation frames the scroll and box sampler took. */
  readonly samples: number;
  /** How many view transitions the page started, wrapped before the click. */
  readonly transitions: number;
  readonly ghostFrames: number;
  readonly ghostWorst: number;
  /** The frames that matched neither state, with how far they were from each. */
  readonly details: readonly {
    readonly at: number;
    readonly size: string;
    readonly againstBefore: number;
    readonly againstAfter: number;
  }[];
}

/** One run of the latency probe, as the page reported it. */
interface LatencyCase {
  readonly label: string;
  readonly prefetched: boolean;
  readonly href: string;
  readonly domMs: number;
  readonly interactiveMs: number;
  readonly inpMs: number;
  readonly handlerMs: number;
  readonly chunk: string;
  readonly chunkCompleteBeforeClick: boolean;
  readonly controlled: string;
  readonly clicked: boolean;
  readonly clicks: number;
  readonly transitions: number;
  readonly held: number;
}

/** What one `run-code` phase reported. */
interface PhaseResult {
  readonly names: {
    /** The root element's own name, which the browser's stylesheet sets and no transition uses. */
    readonly rootName: string;
    readonly namedScrollContainers: readonly string[];
    readonly namedElements: readonly string[];
    readonly scrollContainers: readonly string[];
  };
  /** How many frames the screencast delivered over the whole phase. */
  readonly frames: number;
  readonly rounds: readonly NavigationRound[];
}

/**
 * Phase one: the names in the document, and the chrome's pixels across three route changes.
 *
 * The screencast is the browser's own view of the page, so a frame is literally what was on screen,
 * and the references this phase compares against are frames for the same reason: `page.screenshot`
 * resets the emulated viewport, which changes the layout the frames are of, and the comparison would
 * then be between two different pages.
 */
const CHROME_PHASE = `async (page) => {
  const ORIGIN = ${JSON.stringify(ORIGIN)};
  const TARGETS = ['/cache', '/proofs', '/local-first'];
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 520, deviceScaleFactor: 1, mobile: false });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });

  // A clean slate: the worker is offline:check's subject, and a cached copy of the previous build
  // would make this script measure the wrong tree.
  await page.goto(ORIGIN + '/proofs', { waitUntil: 'load' });
  await page.evaluate(async () => {
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(registrations.map((registration) => registration.unregister()));
    const names = await caches.keys();
    await Promise.all(names.map((name) => caches.delete(name)));
  });
  await page.goto(ORIGIN + '/proofs', { waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelector('[data-testid=site-nav] a[href="/cache"]') !== null);
  await page.waitForTimeout(600);

  const names = await page.evaluate(() => {
    const describe = (element) => element.tagName.toLowerCase() + (element.id ? '#' + element.id : '') + (element.className && typeof element.className === 'string' ? '.' + element.className.trim().split(/\\s+/).join('.') : '');
    const all = [...document.querySelectorAll('*')];
    const scrollers = all.filter((element) => element.scrollHeight > element.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(element).overflowY));
    const named = all.filter((element) => element !== document.documentElement && getComputedStyle(element).viewTransitionName !== 'none');
    return {
      rootName: getComputedStyle(document.documentElement).viewTransitionName,
      namedScrollContainers: scrollers.filter((element) => getComputedStyle(element).viewTransitionName !== 'none').map(describe),
      namedElements: named.map(describe),
      scrollContainers: scrollers.map(describe),
    };
  });

  const rect = await page.evaluate(() => {
    window.scrollTo(0, 0);
    const nav = document.querySelector('[data-testid=site-nav]');
    const box = nav.getBoundingClientRect();
    return { x: Math.floor(box.x), y: Math.floor(box.y), width: Math.round(box.width), height: Math.round(box.height) };
  });

  await cdp.send('Page.enable');
  const frames = [];
  cdp.on('Page.screencastFrame', (frame) => {
    frames.push({
      at: Date.now(),
      data: frame.data,
      size: frame.metadata ? frame.metadata.deviceWidth + 'x' + frame.metadata.deviceHeight : 'unknown',
    });
    void cdp.send('Page.screencastFrameAck', { sessionId: frame.sessionId });
  });
  await cdp.send('Page.startScreencast', { format: 'png', maxWidth: 1100, maxHeight: 520, everyNthFrame: 1 });
  await page.waitForTimeout(500);

  const rounds = [];
  for (const href of TARGETS) {
    // The worst case for a snapshot: the list is scrolled as far from the top as it goes.
    await page.evaluate(() => {
      const nav = document.querySelector('[data-testid=site-nav]');
      nav.scrollTop = nav.scrollHeight;
    });
    await page.waitForTimeout(350);
    const before = frames.length - 1;
    const armed = await page.evaluate((target) => {
      const state = { epoch: Date.now() - performance.now(), samples: [], clickAt: 0, settledAt: 0, done: false, transitions: 0 };
      window.__probe = state;
      const original = document.startViewTransition ? document.startViewTransition.bind(document) : null;
      if (original) {
        document.startViewTransition = (callback) => { state.transitions += 1; return original(callback); };
      }
      const nav = document.querySelector('[data-testid=site-nav]');
      const tick = () => {
        const box = nav.getBoundingClientRect();
        state.samples.push([nav.scrollTop, Math.round(box.top), Math.round(box.height)]);
        if (!state.done || performance.now() - state.settledAt < 400) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      document.querySelector('[data-testid=site-nav] a[href="' + target + '"]').click();
      state.clickAt = performance.now();
      const done = () => {
        requestAnimationFrame(() => requestAnimationFrame(() => { state.settledAt = performance.now(); state.done = true; }));
      };
      const started = performance.now();
      const wait = () => {
        if (location.pathname === target) done();
        else if (performance.now() - started > 10000) done();
        else setTimeout(wait, 16);
      };
      wait();
      return { epoch: state.epoch, clickAt: state.clickAt };
    }, href);
    await page.waitForFunction(() => window.__probe && window.__probe.done, null, { timeout: 20000 });
    await page.waitForTimeout(300);
    const observed = await page.evaluate(() => {
      const state = window.__probe;
      const samples = state.samples;
      return {
        scrollTop: samples.at(-1)[0],
        scrollMin: Math.min(...samples.map((sample) => sample[0])),
        scrollMax: Math.max(...samples.map((sample) => sample[0])),
        topMin: Math.min(...samples.map((sample) => sample[1])),
        topMax: Math.max(...samples.map((sample) => sample[1])),
        transitions: state.transitions,
        samples: samples.length,
        from: state.epoch + state.clickAt - 120,
        to: state.epoch + state.settledAt + 300,
      };
    });
    // The frame after the change, in the same size class as the one before it: a screencast can
    // deliver a frame of another size (a resize, a torn capture), and those are not comparisons.
    let after = frames.length - 1;
    while (after > before && frames[after].size !== frames[before].size) after -= 1;
    rounds.push({ href, before, after, clickTop: observed.scrollTop, observed });
  }

  await cdp.send('Page.stopScreencast');

  // Frame by frame: does the sidebar's box show the state before the click, the state after it, or
  // something that is neither (a cross-fade of the two, which is what a snapshot produces)?
  const pixels = await page.evaluate(async ({ frames: list, rounds: runs, rect }) => {
    const bytesOf = (base64) => {
      const raw = atob(base64);
      const out = new Uint8Array(raw.length);
      for (let index = 0; index < raw.length; index += 1) out[index] = raw.charCodeAt(index);
      return out;
    };
    const bitmapOf = async (base64) => createImageBitmap(new Blob([bytesOf(base64)], { type: 'image/png' }));
    const pixelsOf = (bitmap, crop) => {
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d');
      context.drawImage(bitmap, 0, 0);
      const x = Math.max(0, Math.min(crop.x, bitmap.width - 1));
      const y = Math.max(0, Math.min(crop.y, bitmap.height - 1));
      const width = Math.max(1, Math.min(crop.width, bitmap.width - x));
      const height = Math.max(1, Math.min(crop.height, bitmap.height - y));
      return context.getImageData(x, y, width, height).data;
    };
    const changedFraction = (a, b) => {
      if (a.length !== b.length) return 1;
      let changed = 0;
      for (let index = 0; index < a.length; index += 4) {
        const delta = Math.abs(a[index] - b[index]) + Math.abs(a[index + 1] - b[index + 1]) + Math.abs(a[index + 2] - b[index + 2]);
        if (delta > 24) changed += 1;
      }
      return changed / (a.length / 4);
    };
    const out = [];
    for (const round of runs) {
      const size = list[round.before].size;
      const referenceBefore = pixelsOf(await bitmapOf(list[round.before].data), rect);
      const referenceAfter = pixelsOf(await bitmapOf(list[round.after].data), rect);
      const window = list
        .slice(round.before + 1)
        .filter((frame) => frame.size === size && frame.at <= list[round.after].at + 250);
      let ghostFrames = 0;
      let ghostWorst = 0;
      const details = [];
      for (const frame of window) {
        const bitmap = await bitmapOf(frame.data);
        const shot = pixelsOf(bitmap, rect);
        const againstBefore = changedFraction(referenceBefore, shot);
        const againstAfter = changedFraction(referenceAfter, shot);
        const best = Math.min(againstBefore, againstAfter);
        if (best > 0.002) {
          ghostFrames += 1;
          ghostWorst = Math.max(ghostWorst, best);
          details.push({ at: frame.at, size: bitmap.width + 'x' + bitmap.height, againstBefore: Number(againstBefore.toFixed(4)), againstAfter: Number(againstAfter.toFixed(4)) });
        }
      }
      out.push({ frames: window.length, ghostFrames, ghostWorst: Number(ghostWorst.toFixed(4)), details });
    }
    return out;
  }, {
    frames: frames.map((frame) => ({ at: frame.at, data: frame.data, size: frame.size })),
    rounds: rounds.map((round) => ({ before: round.before, after: round.after })),
    rect,
  });

  const sidebar = await page.evaluate(() => {
    const nav = document.querySelector('[data-testid=site-nav]');
    return { scrollTop: nav.scrollTop, scrollHeight: nav.scrollHeight, clientHeight: nav.clientHeight };
  });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  return JSON.stringify({
    names,
    sidebar,
    frames: frames.length,
    rounds: rounds.map((round, index) => ({
      href: round.href,
      scrollTop: round.observed.scrollTop,
      scrollMin: round.observed.scrollMin,
      scrollMax: round.observed.scrollMax,
      topMin: round.observed.topMin,
      topMax: round.observed.topMax,
      samples: round.observed.samples,
      transitions: round.observed.transitions,
      frames: pixels[index].frames,
      ghostFrames: pixels[index].ghostFrames,
      ghostWorst: pixels[index].ghostWorst,
      details: pixels[index].details,
    })),
  });
}`;

/**
 * Phase two: how long a reader waits, for a link whose chunk is already in the browser and for one
 * whose chunk is not.
 *
 * The service worker is removed for this phase. It answers every asset from its precache, so a chunk
 * could never be cold behind it, and "unprefetched" would be a measurement of the cache. With it gone,
 * a route's chunk is a normal lazy import: the prefetched case has it before the click, and the cold
 * case holds its fetch until the click has happened.
 */
const LATENCY_PHASE = `async (page) => {
  const ORIGIN = ${JSON.stringify(ORIGIN)};
  const TARGET = '/cache';
  // The chunk every slug route needs and the landing page does not: the one chunk that can be kept
  // cold while the page the reader starts on is fully loaded. Both records' components are +page.vue,
  // so the name comes from the built route table rather than from a file-name pattern.
  const CHUNK_NAME = ${JSON.stringify(SLUG_CHUNK)};
  const CHUNK = '**/assets/' + CHUNK_NAME;
  // A worker registered on this origin would answer every asset from its precache, so a chunk could
  // never be cold behind it. Unregister first, then take the API away from the pages that follow:
  // the app registers a worker on every load, and this phase is about the network. The offline path
  // is \`offline:check.ts\`.
  await page.goto(ORIGIN + '/', { waitUntil: 'load' });
  await page.evaluate(async () => {
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(registrations.map((registration) => registration.unregister()));
    const names = await caches.keys();
    await Promise.all(names.map((name) => caches.delete(name)));
  });
  await page.addInitScript(() => {
    try {
      delete Navigator.prototype.serviceWorker;
    } catch {
      // A browser that will not let the property go keeps the worker; the assertions below fail
      // rather than silently measuring a cached chunk.
    }
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 520, deviceScaleFactor: 1, mobile: false });

  /** Puts the target link where a reader can click it, and reports whether it is really there. */
  const reveal = async (selector) => {
    await page.evaluate((target) => {
      const anchor = document.querySelector('[data-testid=site-nav] a[href="' + target + '"]');
      const nav = document.querySelector('[data-testid=site-nav]');
      if (anchor && anchor.getBoundingClientRect().bottom > nav.getBoundingClientRect().bottom - 8) {
        nav.scrollTop = anchor.offsetTop - 40;
      }
    }, TARGET);
    await page.waitForTimeout(250);
    return page.locator(selector).boundingBox();
  };

  const cases = [];
  for (const throttled of [false, true]) {
    for (const prefetched of [true, false]) {
      const label = (prefetched ? 'prefetched' : 'unprefetched') + (throttled ? ' + 4x cpu' : '');
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttled ? 4 : 1 });

      // Hold the route's chunk from before the page loads. The viewport prefetch fires on load either
      // way; the gate is what makes "unprefetched" mean "the browser does not have it when the reader
      // clicks", which is what a cold chunk on a slow connection looks like.
      let release = () => {};
      const gate = new Promise((resolve) => { release = resolve; });
      const held = [];
      const guard = async (route) => { held.push(route.request().url()); await gate; await route.continue(); };
      if (!prefetched) await page.route(CHUNK, guard);

      await page.goto(ORIGIN + '/', { waitUntil: 'load' });
      await page.waitForFunction((target) => document.querySelector('[data-testid=site-nav] a[href="' + target + '"]') !== null, TARGET);
      await page.waitForTimeout(700);
      const selector = '[data-testid=site-nav] a[href="' + TARGET + '"]';
      if (prefetched) {
        await page.hover(selector);
        await page.waitForTimeout(500);
      }
      const box = await reveal(selector);
      if (box === null) throw new Error('the target link has no box: ' + label);

      await page.evaluate((target) => {
        const state = { clickAt: 0, domAt: 0, interactiveAt: 0, events: [], transitions: 0 };
        window.__latency = state;
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            if (entry.entryType !== 'event' || !entry.interactionId) continue;
            state.events.push([entry.name, entry.duration, entry.processingStart - entry.startTime]);
          }
        }).observe({ type: 'event', buffered: true, durationThreshold: 0 });
        const original = document.startViewTransition ? document.startViewTransition.bind(document) : null;
        if (original) document.startViewTransition = (callback) => { state.transitions += 1; return original(callback); };
        document.addEventListener('click', () => { state.clickAt = performance.now(); }, { capture: true, once: true });
        const started = performance.now();
        const wait = () => {
          if (state.domAt === 0 && location.pathname === target && document.querySelector('[data-testid=page-body]') !== null) {
            state.domAt = performance.now();
            requestAnimationFrame(() => requestAnimationFrame(() => { state.interactiveAt = performance.now(); }));
          }
          if (state.interactiveAt === 0 && performance.now() - started < 15000) setTimeout(wait, 4);
        };
        wait();
      }, TARGET);

      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      release();
      await page.waitForFunction(() => window.__latency && window.__latency.interactiveAt > 0, null, { timeout: 30000 });
      await page.waitForTimeout(150);
      const observed = await page.evaluate(() => {
        const state = window.__latency;
        const chunks = performance.getEntriesByType('resource').filter((entry) => entry.name.endsWith(${JSON.stringify(SLUG_CHUNK)}));
        const chunk = chunks.sort((left, right) => right.responseEnd - left.responseEnd)[0];
        const click = state.events.filter((entry) => entry[0] === 'click').sort((left, right) => right[1] - left[1])[0];
        return {
          path: location.pathname,
          clickAt: state.clickAt,
          domAt: state.domAt,
          interactiveAt: state.interactiveAt,
          transitions: state.transitions,
          chunkEnd: chunk ? chunk.responseEnd : 0,
          chunkName: chunk ? chunk.name.split('/').at(-1) : '(none)',
          inp: click ? click[1] : 0,
          handler: click ? click[2] : 0,
          clicks: state.events.filter((entry) => entry[0] === 'click').length,
          controlled: navigator.serviceWorker ? (navigator.serviceWorker.controller ? 'yes' : 'no') : 'gone',
        };
      });
      if (!prefetched) await page.unroute(CHUNK);
      cases.push({
        label,
        prefetched,
        href: observed.path,
        chunk: observed.chunkName,
        domMs: Number((observed.domAt - observed.clickAt).toFixed(1)),
        interactiveMs: Number((observed.interactiveAt - observed.clickAt).toFixed(1)),
        inpMs: Number(observed.inp.toFixed(1)),
        handlerMs: Number(observed.handler.toFixed(1)),
        chunkCompleteBeforeClick: observed.chunkEnd > 0 && observed.chunkEnd < observed.clickAt,
        controlled: observed.controlled,
        clicked: observed.clickAt > 0,
        clicks: observed.clicks,
        transitions: observed.transitions,
        held: held.length,
      });
    }
  }
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  return JSON.stringify({ cases });
}`;

async function main(): Promise<void> {
  if (!existsSync(resolve(ROOT, 'index.html'))) {
    throw new Error(`no build at ${ROOT}: run \`pnpm --filter @flamme/docs run build\` first`);
  }
  const server = createStaticServer(ROOT);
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

    const phase: PhaseResult = parsePhase(await cli(['run-code', CHROME_PHASE]));
    console.log(`      observed: serving ${ROOT} at ${ORIGIN}`);
    console.log(
      `      observed: scroll containers in the document: ${phase.names.scrollContainers.join(', ')}`,
    );
    console.log(
      `      observed: the root element's own view transition name: ${phase.names.rootName} (the browser's; no transition is ever started)`,
    );
    check(
      'names: no element the app renders is named for a view transition',
      JSON.stringify(phase.names.namedElements),
      '[]',
    );
    check(
      'names: no scroll container is named for a view transition',
      JSON.stringify(phase.names.namedScrollContainers),
      '[]',
    );
    check(
      'names: the sidebar is one of the scroll containers the check is about',
      String(phase.names.scrollContainers.some((element) => element.includes('sidebar'))),
      'true',
    );

    for (const round of phase.rounds) {
      console.log(
        `      observed: ${round.href}: ${String(round.frames)} frame(s) during the change, ` +
          `${String(round.ghostFrames)} showing a sidebar state that never existed ` +
          `(worst ${figure(round.ghostWorst * 100, '% of the box')}), ` +
          `${String(round.samples)} scroll samples, scrollTop ${String(round.scrollMin)}..${String(round.scrollMax)}`,
      );
      for (const detail of round.details) {
        console.log(
          `      observed: ${round.href}: a frame matching neither state: ${detail.size}, ` +
            `${percentage(detail.againstBefore)} different from before the change, ` +
            `${percentage(detail.againstAfter)} from after it`,
        );
      }
      check(`${round.href}: no view transition was started`, String(round.transitions), '0');
      check(
        `${round.href}: the sidebar kept its scroll offset through the change`,
        `${String(round.scrollMin)}..${String(round.scrollMax)}`,
        `${String(round.scrollTop)}..${String(round.scrollTop)}`,
      );
      check(
        `${round.href}: the sidebar had scrolled before the click`,
        String(round.scrollMin > 0),
        'true',
      );
      check(
        `${round.href}: the sidebar's box did not move`,
        `${String(round.topMin)}..${String(round.topMax)}`,
        `${String(round.topMin)}..${String(round.topMin)}`,
      );
      check(
        `${round.href}: the sidebar showed no state that never existed`,
        String(round.ghostFrames),
        '0',
      );
    }

    try {
      await cli(['close'], LATENCY_SESSION);
    } catch {
      // No session open; nothing to close.
    }
    await cli(['open', 'about:blank'], LATENCY_SESSION);
    const latency = parseLatency(await cli(['run-code', LATENCY_PHASE], LATENCY_SESSION));
    for (const item of latency.cases) {
      console.log(
        `      observed: ${item.label}: click to DOM ${figure(item.domMs)}, click to interactive ` +
          `${figure(item.interactiveMs)}, interaction to next paint ${figure(item.inpMs)} ` +
          `(handler ${figure(item.handlerMs)}), ${item.chunk} was ${item.chunkCompleteBeforeClick ? 'warm' : 'cold'} ` +
          `before the click, ${String(item.held)} request(s) held` +
          (item.clicks > 0 ? '' : ' (the browser reported no event-timing entry for the click)'),
      );
      check(`${item.label}: the click routed in the page`, item.href, '/cache');
      check(
        `${item.label}: the page is not controlled by a service worker`,
        item.controlled,
        'gone',
      );
      // The browser's own interaction timing is not always reported for a synthetic-but-trusted
      // click in headless Chrome, so it is reported when it is there and never asserted on; the
      // click-to-interactive figure above is measured from the page's own DOM events either way.
      check(`${item.label}: the click reached the page`, String(item.clicked), 'true');
      check(`${item.label}: no view transition was started`, String(item.transitions), '0');
      check(
        `${item.label}: the route chunk was ${item.prefetched ? 'warm' : 'cold'} before the click`,
        String(item.chunkCompleteBeforeClick),
        String(item.prefetched),
      );
      // The fade starts after the route's content is in the DOM, so interactivity is a frame or two
      // behind the DOM update whatever the animation does. That is what "the transition does not
      // block the page" measures.
      const gap = item.interactiveMs - item.domMs;
      check(
        `${item.label}: the new page is interactive as soon as it is in the DOM`,
        String(gap >= 0 && gap < 120),
        'true',
      );
      if (!item.prefetched) {
        check(
          `${item.label}: the cold chunk was held until the click`,
          String(item.held > 0),
          'true',
        );
      }
    }
    console.log(
      'transition-check: three route changes with the sidebar at the bottom, no snapshot and no ghost frames',
    );
  } finally {
    server.close();
    try {
      await cli(['close'], SESSION);
    } catch {
      // A closed session is not a failure of the check.
    }
    try {
      await cli(['close'], LATENCY_SESSION);
    } catch {
      // A closed session is not a failure of the check.
    }
  }
}

await main();

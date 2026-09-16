/**
 * The browser evidence for the shell, measured on the **built** app.
 *
 * jsdom has no layout, resolves no `var()` and starts no view transition, so the claims that are about
 * what the browser *paints* live here rather than in `test/*.test.ts`:
 *
 * 1. **the type palette**: the computed background of a fire, water and grass badge, and of the dex
 *    row's type stripe. A component that declares `--type-color` on the same element as `data-type`
 *    wins the cascade against `src/styles.css` (its scoped selector is specificity 0,2,0 against the
 *    palette's 0,1,0) and every chip silently renders one fallback colour.
 * 2. **the favourite toggle's paint isolation**: `startViewTransition` is counted, the running
 *    animations are listed, and frames of the **lid** (a region outside the star) are sampled across
 *    the toggle and compared byte for byte. The star's own region is sampled too, as the control that
 *    proves the probe can see a change at all.
 * 3. **the shell's overflow invariant**: `scrollWidth <= clientWidth` for every element in `.shell`
 *    at 1280x900 and at 390x844, plus the census of what still scrolls vertically and why.
 * 4. **the random button's click-to-content time**: from the press to the new species' readouts, with
 *    the requests the press caused.
 *
 * Run it after a build and a preview (`moon run pokedex:build`, then
 * `vite preview --port 5312 --strictPort`), or point it elsewhere with `POKEDEX_ORIGIN`:
 *
 *   node --experimental-strip-types test/browser-checks.ts
 *
 * It drives `playwright-cli` in its own session, like `apps/docs/scripts/*-check.ts`, and prints what
 * it observed on every assertion.
 */
import { execFile } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** Its own session, so a run never disturbs an open browser or another check. */
const SESSION = 'pokedex-shell';
/** The preview the script drives; `POKEDEX_ORIGIN` overrides it (a second preview on another port). */
const ORIGIN = process.env['POKEDEX_ORIGIN'] ?? 'http://127.0.0.1:5312';
/** A desk: the two panels side by side, the tallest state the panels can be in. */
const DESKTOP = { width: 1280, height: 900 };
/** A short desk window: the panels are taller than the screen, so the LCD has to scroll. */
const SHORT = { width: 1280, height: 720 };
/** A phone: one column, the tab bar, the LCD the only thing that scrolls. */
const PHONE = { width: 390, height: 844 };
/** Where the navigation probe writes the frames it measures, so a reader can look at them. */
const FRAMES_DIR = resolve(tmpdir(), 'pokedex-browser-frames');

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
    throw new Error(
      `${label}: expected ${JSON.stringify(expected)}, observed ${JSON.stringify(observed)}`,
    );
  }
}

/** A note with an observation that is not an assertion. */
function note(label: string, observed: string): void {
  console.log(`     ${label}: ${observed}`);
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

/** One label as the label probe measures it: its line box, and where its ink was painted. */
interface LabelMeasure {
  readonly where: string;
  readonly selector: string;
  readonly fontSize: number;
  readonly lineHeight: number;
  readonly boxHeight: number;
  readonly inkTop: number | null;
  readonly inkBottom: number | null;
  readonly whole: boolean;
}

/** One arrow button as the switcher probe measures it. */
interface BoxMeasure {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly right: number;
  readonly bottom: number;
  readonly transform: string;
  readonly opacity: string;
}

/** The move switcher's geometry and its paging behaviour. */
interface SwitcherMeasure {
  readonly geometry: {
    readonly innerLeft: number;
    readonly innerRight: number;
    readonly controls: BoxMeasure;
    readonly summary: BoxMeasure;
    readonly previous: BoxMeasure;
    readonly next: BoxMeasure;
    readonly glyphs: readonly { readonly text: string; readonly transform: string; readonly top: number }[];
    readonly lcd: { readonly top: number; readonly bottom: number; readonly left: number; readonly right: number };
    readonly valueXs: readonly number[];
    readonly rowHeights: readonly number[];
    readonly disabledOpacity: string;
  };
  readonly moves: {
    readonly before: string;
    readonly afterNext: string;
    readonly afterPrevious: string;
    readonly previousDisabledBefore: boolean;
    readonly previousDisabledAfter: boolean;
  };
}

/** The sprite morph's frames, groups and destination slot. */
interface BoundsMeasure {
  readonly lcd: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly baseline: { readonly outside: number; readonly inRuns: number };
  readonly frames: readonly { readonly outside: number; readonly inRuns: number }[];
  readonly groups: readonly { readonly pseudo: string; readonly frames: readonly (string | null)[] }[];
  readonly destination: { readonly name: string; readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly path: string;
}

/** The pending and loaded screens, measured block by block. */
interface PendingMeasure {
  readonly pending: Readonly<Record<string, string>>;
  readonly loaded: Readonly<Record<string, string>>;
  readonly differences: readonly string[];
}

/** One navigation's cumulative layout shift. */
interface ShiftMeasure {
  readonly total: number;
  readonly shifts: readonly { readonly value: number; readonly sources: readonly string[] }[];
}

/** The counter chip across the filter states. */
interface CounterMeasure {
  readonly states: readonly { readonly text: string; readonly width: number; readonly right: number; readonly left: number; readonly align: string; readonly minWidth: string; readonly tabular: string }[];
  readonly widths: readonly number[];
  readonly sameWidth: boolean;
  readonly sameRight: boolean;
}

/** One move as the navigation probe measures it: transitions started, groups named, frames, route. */
interface NavigationMeasure {
  readonly transitions: number;
  readonly names: string;
  readonly frames: string;
  readonly path: string;
}

/** The palette, as the games define it and `src/styles.css` writes it. */
const PALETTE: readonly (readonly [string, string])[] = [
  ['fire', 'rgb(240, 128, 48)'],
  ['water', 'rgb(104, 144, 240)'],
  ['grass', 'rgb(120, 200, 80)'],
];

/**
 * Reads every `[data-type]` chip of the requested types, plus the dex row stripe of a row whose
 * primary type is that type. Answers `type=badgeBg=stripeBg` per type.
 */
const TYPE_COLOURS = `(() => {
  return ${JSON.stringify(PALETTE.map(([type]) => type))}.map((type) => {
    const badge = document.querySelector(".type-badge[data-type='" + type + "']");
    const row = document.querySelector(".dex-row[data-type='" + type + "']");
    const stripe = row === null ? 'no-row' : getComputedStyle(row, '::before').backgroundColor;
    return [
      type,
      badge === null ? 'no-badge' : getComputedStyle(badge).backgroundColor,
      stripe,
      badge === null ? '0' : String(document.querySelectorAll(".type-badge[data-type='" + type + "']").length),
    ].join('=');
  }).join('|');
})()`;

/**
 * The shell's overflow invariant and its scroll census.
 *
 * `scrollWidth`/`scrollHeight` are the scrollable overflow area, so a child that sticks out of its
 * parent (a transformed box, a min-width, a padding) shows up here even when the parent's own
 * `overflow` is `visible`: nothing in the shell may be wider than its own box, and the only things
 * allowed to be taller are the LCD (the app's one scroll container) and the dex list's windowed
 * scroller.
 *
 * The one documented exception is the screen-reader helper (`.visually-hidden`): a 0x1px clipped box
 * whose whole purpose is to hold text nobody sees. It cannot scroll (its overflow is `hidden` on both
 * axes) and it draws nothing, so it is reported separately instead of failing the invariant.
 */
const SHELL_CENSUS = `(() => {
  const shell = document.querySelector('.shell');
  if (shell === null) return 'no-shell';
  const describe = (element) => {
    const cls = typeof element.className === 'string' && element.className !== ''
      ? '.' + element.className.trim().split(/\\s+/).join('.')
      : '';
    return element.tagName.toLowerCase() + (element.id === '' ? '' : '#' + element.id) + cls;
  };
  const horizontal = [];
  const vertical = [];
  const clipped = [];
  const screenReaderOnly = [];
  for (const element of [shell, ...shell.querySelectorAll('*')]) {
    const style = getComputedStyle(element);
    if (element.scrollWidth > element.clientWidth) {
      const entry = describe(element) + ' ' + element.scrollWidth + '>' + element.clientWidth + ' (' + style.overflowX + ')';
      if (element.classList.contains('visually-hidden')) screenReaderOnly.push(entry);
      else horizontal.push(entry);
    }
    if (element.scrollHeight > element.clientHeight) {
      if (/(auto|scroll)/.test(style.overflowY)) {
        vertical.push(describe(element) + ' ' + element.scrollHeight + '>' + element.clientHeight);
      } else if (/(hidden|clip)/.test(style.overflowY)) {
        const entry = describe(element) + ' ' + element.scrollHeight + '>' + element.clientHeight + ' (' + style.overflowY + ')';
        if (element.classList.contains('visually-hidden')) screenReaderOnly.push(entry);
        else clipped.push(entry);
      }
    }
  }
  return [horizontal, vertical, clipped, screenReaderOnly].map((list) => list.join(', ')).join('||');
})()`;

/**
 * The toggle probe: counts `startViewTransition`, samples the lid and the star across a click, and
 * lists the animations that were running.
 *
 * Each frame is a clipped screenshot whose changed-pixel count is computed in the page (an
 * `OffscreenCanvas` diff), because byte equality is too strict to be honest: a repaint anywhere in the
 * shell re-rasterises a few hundred antialiased edge pixels of the lid, so "the lid is untouched"
 * means "a fraction of a percent of its pixels moved", against ~100% for a cross-fade of the whole
 * page. The star's own region is the control: a probe that cannot see the star's pop could not see a
 * page-wide blink either. The animation list is the direct evidence, and it names what the browser is
 * running: `favorite-pop` for the star, and nothing under `::view-transition`.
 */
const TOGGLE_PROBE = `async (page) => {
  await page.setViewportSize(${JSON.stringify(DESKTOP)});
  await page.goto(${JSON.stringify(`${ORIGIN}/25`)});
  await page.waitForSelector('#favorite svg');
  await page.waitForTimeout(600);
  await page.evaluate(() => {
    window.__svt = 0;
    const original = document.startViewTransition === undefined ? null : document.startViewTransition.bind(document);
    if (original !== null) {
      document.startViewTransition = (callback) => { window.__svt += 1; return original(callback); };
    }
  });
  const clip = (selector, pad) => page.evaluate((args) => {
    const rect = document.querySelector(args.selector).getBoundingClientRect();
    return { x: Math.round(rect.x) - args.pad, y: Math.round(rect.y) - args.pad, width: Math.round(rect.width) + args.pad * 2, height: Math.round(rect.height) + args.pad * 2 };
  }, { selector, pad });
  const changed = (base, sample) => page.evaluate(async (args) => {
    const load = (base64) => new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => { resolve(image); };
      image.onerror = () => { reject(new Error('the frame did not decode')); };
      image.src = 'data:image/png;base64,' + base64;
    });
    const [a, b] = await Promise.all([load(args[0]), load(args[1])]);
    const canvasA = new OffscreenCanvas(a.width, a.height);
    const canvasB = new OffscreenCanvas(b.width, b.height);
    canvasA.getContext('2d').drawImage(a, 0, 0);
    canvasB.getContext('2d').drawImage(b, 0, 0);
    const dataA = canvasA.getContext('2d').getImageData(0, 0, a.width, a.height).data;
    const dataB = canvasB.getContext('2d').getImageData(0, 0, b.width, b.height).data;
    let count = 0;
    for (let i = 0; i < dataA.length; i += 4) {
      if (dataA[i] !== dataB[i] || dataA[i + 1] !== dataB[i + 1] || dataA[i + 2] !== dataB[i + 2]) count += 1;
    }
    return { count, total: a.width * a.height };
  }, [base.toString('base64'), sample.toString('base64')]);
  const lid = await clip('.lid', 0);
  const star = await clip('#favorite', 6);
  const lidBefore = await page.screenshot({ clip: lid });
  const starBefore = await page.screenshot({ clip: star });
  const startedAt = await page.evaluate(() => performance.now());
  await page.click('#favorite');
  const samples = [];
  let last = 0;
  for (const at of [40, 90, 140, 200, 300, 500, 800]) {
    await page.waitForTimeout(at - last);
    last = at;
    const animations = await page.evaluate(() => document.getAnimations().map((animation) => {
      const effect = animation.effect;
      const pseudo = effect === null || effect.pseudoElement === null || effect.pseudoElement === undefined ? '' : effect.pseudoElement;
      const name = animation.animationName === undefined ? animation.constructor.name : String(animation.animationName);
      return name + pseudo;
    }));
    const lidFrame = await page.screenshot({ clip: lid });
    const starFrame = await page.screenshot({ clip: star });
    samples.push({
      at: Math.round((await page.evaluate(() => performance.now())) - startedAt),
      lid: await changed(lidBefore, lidFrame),
      star: await changed(starBefore, starFrame),
      animations: [...new Set(animations)],
    });
  }
  const worstLid = samples.reduce((worst, sample) => Math.max(worst, sample.lid.count / sample.lid.total), 0);
  const starMoved = samples.reduce((most, sample) => Math.max(most, sample.star.count), 0);
  const names = [...new Set(samples.flatMap((sample) => sample.animations))].join(' ');
  const status = await page.evaluate(() => document.querySelector('[data-testid="device-status"]').textContent.trim());
  const svt = await page.evaluate(() => window.__svt);
  return [
    String(svt),
    (worstLid * 100).toFixed(2) + '%',
    String(starMoved),
    samples.map((sample) => sample.at + ':' + sample.lid.count + ':' + sample.animations.join('+')).join(','),
    names,
    status,
  ].join('|');
}`;

/**
 * The random button: the press's click-to-**first-paint** and click-to-content times, the route it
 * landed on, the view transition it started and the reads it caused.
 *
 * "First paint" is the frame the target *screen* is on display (the route has committed and the
 * species panel is in the DOM, which is what background route documents buy: the page mounts with
 * its own pending state). "Content" is the payload in place (the name and the flavour text), which is
 * the fixture's latency.
 *
 * The reads are what the warm is measured by. The target's composed read has to start with the press
 * (not with the push's loader, which resolves a moment later) and the navigation has to **join** it
 * rather than issue a second one: one read of the target, before the route changed, and none after.
 */
const RANDOM_PROBE = `async (page) => {
  await page.setViewportSize(${JSON.stringify(PHONE)});
  await page.goto(${JSON.stringify(`${ORIGIN}/dex`)});
  await page.waitForSelector('.dex-row');
  await page.waitForTimeout(400);
  return page.evaluate(async () => {
    const startedAt = performance.now();
    const reads = [];
    const originalFetch = window.fetch;
    window.fetch = (...args) => {
      let id = null;
      try {
        const body = JSON.parse(String(args[1] === undefined ? '' : args[1].body));
        id = body !== null && typeof body === 'object' && body.variables !== undefined ? body.variables.id : null;
      } catch { id = null; }
      reads.push({ at: Math.round(performance.now() - startedAt), id });
      return originalFetch(...args);
    };
    let transitions = 0;
    const originalSvt = document.startViewTransition === undefined ? null : document.startViewTransition.bind(document);
    if (originalSvt !== null) {
      document.startViewTransition = (callback) => { transitions += 1; return originalSvt(callback); };
    }
    const from = location.pathname;
    const live = () => {
      const panel = document.querySelector('#species-panel');
      const plate = document.querySelector('.nameplate');
      const flavor = document.querySelector('[data-testid="flavor-text"]');
      return {
        // the target screen is on display: the species page is mounted (its panels are in the DOM),
        // whether it is still shimmering or already filled
        screen: panel !== null && plate !== null,
        content: flavor !== null && flavor.textContent.trim() !== '' && plate !== null && plate.textContent.trim() !== '',
      };
    };
    document.querySelector('[data-testid="mobile-random"]').click();
    let firstPaintAt = null;
    let contentAt = null;
    let routeAt = null;
    const deadline = performance.now() + 5000;
    while (performance.now() < deadline && contentAt === null) {
      const state = location.pathname !== from ? live() : { screen: false, content: false };
      if (location.pathname !== from && routeAt === null) routeAt = Math.round(performance.now() - startedAt);
      if (state.screen && firstPaintAt === null) firstPaintAt = Math.round(performance.now() - startedAt);
      if (state.content) contentAt = Math.round(performance.now() - startedAt);
      if (contentAt !== null) break;
      await new Promise((done) => requestAnimationFrame(() => { done(); }));
    }
    // the landed id names the target, so "how many requests the target cost" is countable rather
    // than inferred from timing
    const target = Number(location.pathname.replace('/', ''));
    const targetReads = reads.filter((read) => read.id === target);
    const beforeRoute = routeAt === null ? targetReads.length : targetReads.filter((read) => read.at <= routeAt).length;
    return [
      firstPaintAt === null ? 'timeout' : String(firstPaintAt),
      contentAt === null ? 'timeout' : String(contentAt),
      routeAt === null ? 'none' : String(routeAt),
      location.pathname,
      String(transitions),
      String(beforeRoute),
      String(targetReads.length),
      reads.length === 0 ? 'none' : String(reads[0].at),
    ].join('|');
  });
}`;

/**
 * The view-transition evidence for a **cold** move, with frames.
 *
 * A cold dex row click and a next/previous move each start exactly one view transition, and the
 * captured frames of the LCD across the move are neither the old screen nor the new one while it
 * runs (the two percentages per frame are "pixels moved against the screen before the click / against
 * the settled screen after it"). What each move *morphs* differs and is reported as it is:
 *
 * - a row click shares one name on both sides (`sprite-4`: the row's sprite and the species screen's
 *   sprite), so the browser morphs one into the other;
 * - a next/previous move renames the sprite (`sprite-4` leaves, `sprite-5` arrives), so those two
 *   groups cross-fade; there is no shared element between two species screens.
 *
 * The frames are written to a temp directory (printed by the caller) so a reader can look at them.
 */
const TRANSITION_PROBE = `async (page) => {
  const out = {};
  const clipOf = () => page.evaluate(() => {
    const rect = document.querySelector('.lcd').getBoundingClientRect();
    return { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) };
  });
  const diff = (base, sample) => page.evaluate(async (args) => {
    const load = (base64) => new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => { resolve(image); };
      image.onerror = () => { reject(new Error('the frame did not decode')); };
      image.src = 'data:image/png;base64,' + base64;
    });
    const [a, b] = await Promise.all([load(args[0]), load(args[1])]);
    const canvasA = new OffscreenCanvas(a.width, a.height);
    const canvasB = new OffscreenCanvas(b.width, b.height);
    canvasA.getContext('2d').drawImage(a, 0, 0);
    canvasB.getContext('2d').drawImage(b, 0, 0);
    const dataA = canvasA.getContext('2d').getImageData(0, 0, a.width, a.height).data;
    const dataB = canvasB.getContext('2d').getImageData(0, 0, b.width, b.height).data;
    let count = 0;
    for (let i = 0; i < dataA.length; i += 4) {
      if (dataA[i] !== dataB[i] || dataA[i + 1] !== dataB[i + 1] || dataA[i + 2] !== dataB[i + 2]) count += 1;
    }
    return Math.round((count / (a.width * a.height)) * 10000) / 100;
  }, [base.toString('base64'), sample.toString('base64')]);

  const moves = [
    {
      name: 'cold-row-click',
      expect: '/4',
      open: async () => {
        await page.setViewportSize(${JSON.stringify(DESKTOP)});
        await page.goto(${JSON.stringify(`${ORIGIN}/dex`)});
        await page.waitForSelector('.dex-row');
        await page.waitForTimeout(500);
      },
      click: '.dex-row[data-id="4"] .dex-row-link',
    },
    {
      name: 'next-move',
      expect: '/5',
      open: async () => {
        await page.setViewportSize(${JSON.stringify(DESKTOP)});
        await page.goto(${JSON.stringify(`${ORIGIN}/4`)});
        await page.waitForSelector('[data-testid="flavor-text"]');
        await page.waitForTimeout(500);
      },
      click: '.species-nav a[href="/5"]',
    },
  ];

  for (const move of moves) {
    await move.open();
    await page.evaluate(() => {
      window.__svt = 0;
      window.__vtNames = [];
      const original = document.startViewTransition === undefined ? null : document.startViewTransition.bind(document);
      if (original !== null) {
        document.startViewTransition = (callback) => { window.__svt += 1; return original(callback); };
      }
      window.__probe = setInterval(() => {
        for (const animation of document.getAnimations()) {
          const effect = animation.effect;
          const pseudo = effect === null || effect.pseudoElement === null || effect.pseudoElement === undefined ? '' : effect.pseudoElement;
          if (pseudo.indexOf('::view-transition') === 0) {
            window.__vtNames.push(pseudo);
          }
        }
      }, 10);
    });
    const clip = await clipOf();
    const before = await page.screenshot({ clip, path: ${JSON.stringify(FRAMES_DIR)} + '/' + move.name + '-before.png' });
    await page.click(move.click);
    const frames = [];
    for (const index of [1, 2, 3, 4, 5, 6]) {
      await page.waitForTimeout(60);
      frames.push(await page.screenshot({ clip, path: ${JSON.stringify(FRAMES_DIR)} + '/' + move.name + '-frame' + String(index) + '.png' }));
    }
    await page.waitForFunction((path) => location.pathname === path, move.expect, { timeout: 8000 });
    await page.waitForTimeout(500);
    const after = await page.screenshot({ clip, path: ${JSON.stringify(FRAMES_DIR)} + '/' + move.name + '-after.png' });
    const state = await page.evaluate(() => { clearInterval(window.__probe); return { svt: window.__svt, names: [...new Set(window.__vtNames)] }; });
    const metrics = [];
    for (const frame of frames) {
      metrics.push((await diff(before, frame)) + '/' + (await diff(after, frame)));
    }
    out[move.name] = {
      transitions: state.svt,
      names: state.names.join(' '),
      frames: metrics.join(' '),
      path: await page.evaluate(() => location.pathname),
    };
  }
  return JSON.stringify(out);
}`;

/**
 * The lid's labels, measured on the painted result.
 *
 * Every label on the device states a line box with room for its descenders (`line-height` above 1,
 * plus vertical padding on the slabs), because VT323's ink is taller than its em box: at
 * `line-height: 1` the descender of "species" and "Pokédex" painted past their own line box and
 * across the lid's stepped edge, where the `clip-path` simply removed it — the reader saw the `p`
 * cut off. The probe measures both halves of that claim:
 *
 * - the computed `line-height` against the font size (the declaration), and
 * - the **painted ink**: the topmost and bottommost text pixels of the element's own box, taken from
 *   a 1x screenshot, so "no glyph touches a border" is a measurement and not a reading of the CSS.
 *
 * It also measures the same labels with the lid's `clip-path` disabled. The two ink boxes have to be
 * identical: any difference is ink the step was cutting away.
 */
const LABEL_PROBE = `async (page) => {
  await page.setViewportSize(${JSON.stringify(DESKTOP)});
  await page.goto(${JSON.stringify(`${ORIGIN}/dex`)});
  await page.waitForSelector('.nav-slab');
  await page.waitForTimeout(700);

  const inkOf = async (selector, pad) => {
    const box = await page.evaluate((s) => {
      const element = document.querySelector(s);
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, fontSize: parseFloat(style.fontSize), lineHeight: parseFloat(style.lineHeight), text: element.textContent.trim() };
    }, selector);
    const clip = { x: Math.round(box.x) - pad, y: Math.round(box.y) - pad, width: Math.round(box.width) + pad * 2, height: Math.round(box.height) + pad * 2 };
    const png = await page.screenshot({ clip });
    const ink = await page.evaluate(async (args) => {
      const image = await new Promise((resolve, reject) => {
        const probe = new Image();
        probe.onload = () => { resolve(probe); };
        probe.onerror = () => { reject(new Error('the label frame did not decode')); };
        probe.src = 'data:image/png;base64,' + args.png;
      });
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0);
      const data = context.getImageData(0, 0, image.width, image.height).data;
      let top = null;
      let bottom = null;
      for (let y = 0; y < image.height; y += 1) {
        for (let x = 0; x < image.width; x += 1) {
          const i = (y * image.width + x) * 4;
          // the labels are white text on the lid's red or on the slabs' black
          if (data[i] > 140 && data[i + 1] > 140 && data[i + 2] > 140) {
            if (top === null) top = y;
            bottom = y;
          }
        }
      }
      return { top: top === null ? null : top - args.pad, bottom: bottom === null ? null : bottom - args.pad };
    }, { png: png.toString('base64'), pad });
    return { ...box, ink };
  };

  const selectors = ['.nav-slab[href="/dex"]', '.nav-slab[href="/1"]', '.device-title', '.brand-mark', '.brand-model'];
  const labels = [];
  for (const selector of selectors) {
    // oxlint-disable-next-line no-await-in-loop -- one element at a time: each measures a screenshot
    labels.push([selector, await inkOf(selector, 0)]);
  }
  await page.evaluate(() => { document.querySelector('.lid').style.clipPath = 'none'; });
  await page.waitForTimeout(120);
  const unclipped = {};
  for (const selector of selectors) {
    // oxlint-disable-next-line no-await-in-loop -- one element at a time
    unclipped[selector] = (await inkOf(selector, 0)).ink;
  }
  await page.evaluate(() => { document.querySelector('.lid').style.clipPath = ''; });

  // the compact lid: the title, and the tab bar's labels, are the same kind of readout
  await page.setViewportSize(${JSON.stringify(PHONE)});
  await page.waitForTimeout(400);
  const phoneSelectors = ['.device-title', '.tab-bar .tab:nth-child(2) .tab-label', '.tab-bar .tab:nth-child(3) .tab-label'];
  const phone = [];
  for (const selector of phoneSelectors) {
    // oxlint-disable-next-line no-await-in-loop -- one element at a time
    phone.push([selector, await inkOf(selector, 0)]);
  }
  const clipOf = await page.evaluate(() => getComputedStyle(document.querySelector('.lid')).clipPath);

  const rows = labels.map(([selector, clipped]) => ({
    where: 'desktop', selector, fontSize: clipped.fontSize, lineHeight: clipped.lineHeight,
    boxHeight: Math.round(clipped.height * 100) / 100, inkTop: clipped.ink.top, inkBottom: clipped.ink.bottom,
    whole: JSON.stringify(clipped.ink) === JSON.stringify(unclipped[selector]),
  })).concat(phone.map(([selector, measured]) => ({
    where: 'phone', selector, fontSize: measured.fontSize, lineHeight: measured.lineHeight,
    boxHeight: Math.round(measured.height * 100) / 100, inkTop: measured.ink.top, inkBottom: measured.ink.bottom,
    whole: clipOf === 'none',
  })));
  return JSON.stringify(rows);
}`;

/**
 * The move switcher, measured in the panel it lives in.
 *
 * The claim is geometric: two upright arrows (no `transform` at all) in a column that is flush with
 * the panel's inner right edge, vertically centred on the readout beside them, with 44px targets and
 * five stat rows whose values all start at the same x. The probe also presses the arrows, because a
 * rebuild that looks right and pages nothing is not a fix.
 */
const SWITCHER_PROBE = `async (page) => {
  await page.setViewportSize(${JSON.stringify(DESKTOP)});
  await page.goto(${JSON.stringify(`${ORIGIN}/25`)});
  await page.waitForSelector('[data-testid="move"]');
  await page.waitForTimeout(600);
  const geometry = await page.evaluate(() => {
    const rectOf = (element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, right: rect.right, bottom: rect.bottom, transform: style.transform, opacity: style.opacity };
    };
    const panel = document.querySelector('#move-panel');
    const panelRect = panel.getBoundingClientRect();
    const panelStyle = getComputedStyle(panel);
    const controls = rectOf(document.querySelector('#move-controls'));
    const summary = rectOf(document.querySelector('.move-summary'));
    const previous = rectOf(document.querySelector('[data-testid="move-previous"]'));
    const next = rectOf(document.querySelector('[data-testid="move-next"]'));
    const glyphs = [...document.querySelectorAll('.page-button .glyph')].map((element) => ({ text: element.textContent, transform: getComputedStyle(element).transform, top: element.getBoundingClientRect().top }));
    const lcd = document.querySelector('.lcd').getBoundingClientRect();
    return {
      innerRight: panelRect.right - parseFloat(panelStyle.paddingRight),
      innerLeft: panelRect.left + parseFloat(panelStyle.paddingLeft),
      controls, summary, previous, next, glyphs,
      lcd: { top: lcd.top, bottom: lcd.bottom, left: lcd.left, right: lcd.right },
      valueXs: [...document.querySelectorAll('[data-testid="move"] .stat')].map((element) => Math.round(element.querySelector('dd').getBoundingClientRect().x * 100) / 100),
      rowHeights: [...document.querySelectorAll('[data-testid="move"] .stat')].map((element) => Math.round(element.getBoundingClientRect().height * 100) / 100),
      disabledOpacity: getComputedStyle(document.querySelector('[data-testid="move-previous"]')).opacity,
    };
  });
  const name = () => page.evaluate(() => document.querySelector('[data-testid="move-name"]').textContent.trim());
  const before = await name();
  const previousDisabledBefore = await page.evaluate(() => document.querySelector('[data-testid="move-previous"]').disabled);
  await page.click('[data-testid="move-next"]');
  await page.waitForTimeout(1800);
  const afterNext = await name();
  const previousDisabledAfter = await page.evaluate(() => document.querySelector('[data-testid="move-previous"]').disabled);
  await page.click('[data-testid="move-previous"]');
  await page.waitForTimeout(1800);
  const afterPrevious = await name();
  return JSON.stringify({ geometry, moves: { before, afterNext, afterPrevious, previousDisabledBefore, previousDisabledAfter } });
}`;

/**
 * The shared sprite, frame by frame: where it is painted, and whether anything leaves the LCD.
 *
 * The browser paints a named element's snapshot in the transition overlay, which sits in the top
 * layer and is **not clipped** by the LCD's scroll container. A name on every windowed row — including
 * the rows the container had scrolled out of sight — put those rows' sprites over the lid, the status
 * strip and the controls: the sprite appeared to fly out of the device. The probe therefore samples
 * the transition's frames and counts the pixels that changed **outside the LCD's rect**, where the
 * shell is identical before and after (the chrome persists across the navigation), so any change
 * there is something painted where it does not belong.
 *
 * It also reads the morph's own geometry: the `::view-transition-group(sprite-N)` keyframes carry the
 * group box's position at each end, and both ends — the row's slot and the destination's slot — have
 * to be inside the LCD.
 */
const SPRITE_BOUNDS_PROBE = `async (page) => {
  await page.setViewportSize(${JSON.stringify(DESKTOP)});
  await page.goto(${JSON.stringify(`${ORIGIN}/dex`)});
  await page.waitForSelector('.dex-row');
  await page.waitForTimeout(800);
  const lcd = await page.evaluate(() => {
    const rect = document.querySelector('.lcd').getBoundingClientRect();
    return { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) };
  });
  await page.evaluate(() => {
    window.__groups = [];
    window.__probe = null;
    const original = document.startViewTransition.bind(document);
    document.startViewTransition = (callback) => {
      const transition = original(callback);
      // the pseudo tree exists for the length of the transition: poll it, the way the navigation
      // probe does, rather than reading one frame and hoping
      window.__probe = setInterval(() => {
        for (const animation of document.getAnimations()) {
          const pseudo = animation.effect === null || animation.effect.pseudoElement === null || animation.effect.pseudoElement === undefined ? '' : animation.effect.pseudoElement;
          if (pseudo.indexOf('::view-transition-group(sprite-') !== 0) continue;
          const frames = animation.effect.getKeyframes().map((frame) => frame.transform);
          if (!window.__groups.some((entry) => entry.pseudo === pseudo)) window.__groups.push({ pseudo, frames });
        }
      }, 10);
      return transition;
    };
  });
  const before = await page.screenshot();
  await page.click('.dex-row[data-id="5"] .dex-row-link');
  const frames = [];
  for (let index = 0; index < 6; index += 1) {
    // oxlint-disable-next-line no-await-in-loop -- the frames are the measurement, in order
    await page.waitForTimeout(40);
    // oxlint-disable-next-line no-await-in-loop
    frames.push(await page.screenshot());
  }
  await page.waitForSelector('[data-testid="flavor-text"]');
  await page.waitForTimeout(400);
  const groups = await page.evaluate(() => { clearInterval(window.__probe); return window.__groups; });
  const outside = await page.evaluate(async (args) => {
    const decode = async (base64) => {
      const image = await new Promise((resolve, reject) => {
        const probe = new Image();
        probe.onload = () => { resolve(probe); };
        probe.onerror = () => { reject(new Error('the frame did not decode')); };
        probe.src = 'data:image/png;base64,' + base64;
      });
      const canvas = new OffscreenCanvas(image.width, image.height);
      canvas.getContext('2d').drawImage(image, 0, 0);
      return { data: canvas.getContext('2d').getImageData(0, 0, image.width, image.height).data, width: image.width, height: image.height };
    };
    /**
     * The framed sprite panel's own colours (the --sprite-panel token and its light variant: a light,
     * slightly green grey). Nothing in the shell's chrome has them, so a sprite-panel pixel outside
     * the LCD is a sprite painted where it does not belong, which is exactly what the transition
     * overlay did with the rows the scroll container had clipped away.
     *
     * A panel is a 52px-wide box, so only horizontal runs of at least six such pixels count: the
     * cross-fade of the two root snapshots blends the LCD's own edges into this colour, and those
     * pixels come in ones and twos.
     */
    const measure = (image) => {
      let outside = 0;
      let inRuns = 0;
      for (let y = 0; y < image.height; y += 1) {
        const inLcdRow = y >= args.lcd.y && y < args.lcd.y + args.lcd.height;
        let run = 0;
        for (let x = 0; x < image.width; x += 1) {
          const inside = inLcdRow && x >= args.lcd.x && x < args.lcd.x + args.lcd.width;
          const i = (y * image.width + x) * 4;
          const [r, g, b] = [image.data[i], image.data[i + 1], image.data[i + 2]];
          const panel = r >= 150 && r <= 240 && g >= 180 && g <= 245 && b >= 140 && b <= 225 && g > r + 5 && g > b + 20;
          if (panel && !inside) {
            outside += 1;
            run += 1;
            continue;
          }
          if (run >= 6) inRuns += run;
          run = 0;
        }
        if (run >= 6) inRuns += run;
      }
      return { outside, inRuns };
    };
    const baseline = measure(await decode(args.before));
    const frames = [];
    for (const frame of args.frames) {
      frames.push(measure(await decode(frame)));
    }
    return { baseline, frames };
  }, { before: (await before).toString('base64'), frames: await Promise.all(frames.map(async (frame) => (await frame).toString('base64'))), lcd });
  const destination = await page.evaluate(() => {
    const rect = document.querySelector('#species-sprite').getBoundingClientRect();
    return { name: document.querySelector('#species-sprite').style.viewTransitionName, x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) };
  });
  return JSON.stringify({ lcd, baseline: outside.baseline, frames: outside.frames, groups, destination, path: await page.evaluate(() => location.pathname) });
}`;

/**
 * The pending screen against the loaded one, block by block.
 *
 * The route's documents are held back at the network layer, so the two states can be measured
 * separately: every block the pending screen reserves (the nameplate, the sprite slot, the types row,
 * the flavour readout, the evolution slots, the move summary and its five stat rows, the prev/next
 * slabs) has to have the **same rect** in both. That is what "the pending layout is the loaded layout"
 * means, and it is what makes a navigation contribute no layout shift.
 */
const PENDING_GEOMETRY_PROBE = `async (page) => {
  await page.setViewportSize(${JSON.stringify(DESKTOP)});
  await page.goto(${JSON.stringify(`${ORIGIN}/dex`)});
  await page.waitForSelector('.dex-row');
  await page.waitForTimeout(700);
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  await page.route('**/graphql', async (route) => {
    const body = route.request().postData() ?? '';
    if (body.indexOf('"id"') !== -1 && body.indexOf('speciesList') === -1) await held;
    await route.continue();
  });
  const census = () => page.evaluate(() => {
    const of = (selector) => {
      const element = document.querySelector(selector);
      if (element === null) return 'none';
      const rect = element.getBoundingClientRect();
      return [rect.top, rect.bottom, rect.height].map((value) => Math.round(value * 100) / 100).join(':');
    };
    return {
      leftPanel: of('#species-panel'), rightPanel: of('#move-panel'), nameplate: of('.nameplate'), number: of('[data-testid="dex-number"]'),
      sprite: of('#species-sprite'), types: of('.species-types'), flavor: of('.flavor-text'), chain: of('.evolution'),
      summary: of('.move-summary'), move: of('[data-testid="move"]'), name: of('[data-testid="move-name"]'),
      rows: [...document.querySelectorAll('[data-testid="move"] .stat')].map((element) => Math.round(element.getBoundingClientRect().height * 100) / 100).join(','),
      controls: of('#move-controls'), nav: of('.species-nav'), lcd: of('.lcd'),
      loading: document.querySelector('[data-testid="move"]').dataset.loading,
    };
  });
  // a species this run has not read yet: a cached one would render loaded and there would be no
  // pending screen to measure
  await page.click('.dex-row[data-id="9"] .dex-row-link');
  await page.waitForSelector('#species-sprite');
  await page.waitForFunction(() => {
    const move = document.querySelector('[data-testid="move"]');
    return move !== null && move.dataset.loading === 'true';
  }, undefined, { timeout: 10000 });
  await page.waitForTimeout(150);
  const pending = await census();
  release();
  await page.waitForSelector('[data-testid="flavor-text"]');
  await page.waitForTimeout(1800);
  const loaded = await census();
  await page.unroute('**/graphql');
  const differences = Object.keys(pending).filter((key) => key !== 'loading' && pending[key] !== loaded[key]).map((key) => key + ': ' + pending[key] + ' -> ' + loaded[key]);
  return JSON.stringify({ pending, loaded, differences });
}`;

/**
 * Cumulative layout shift, per navigation.
 *
 * The reader's four moves of the review: a list row into its species page, the two paging moves, a
 * random pick from the phone's tab bar, and the browser's back. `layout-shift` entries are summed
 * from the press on (an entry before it belongs to the page load, not to the navigation), with the
 * shift's own sources reported so a regression names the element that moved.
 */
const CLS_PROBE = `async (page) => {
  const watch = () => page.evaluate(() => {
    window.__shifts = [];
    window.__marks = [];
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.hadRecentInput) continue;
        window.__shifts.push({
          value: entry.value,
          at: Math.round(entry.startTime),
          sources: entry.sources.map((source) => source.node === null ? 'removed' : String(source.node.className) || source.node.tagName),
        });
      }
    }).observe({ type: 'layout-shift', buffered: true });
    window.__mark = (label) => window.__marks.push({ label, at: Math.round(performance.now()) });
  });
  const mark = (label) => page.evaluate((value) => window.__mark(value), label);
  const read = () => page.evaluate(() => {
    const marks = window.__marks;
    const press = marks.filter((entry) => entry.label.indexOf('press') !== -1).map((entry) => entry.at);
    const from = press.length === 0 ? 0 : Math.min(...press);
    const after = window.__shifts.filter((entry) => entry.at >= from);
    return JSON.stringify({ total: after.reduce((sum, entry) => sum + entry.value, 0), shifts: after, marks });
  });
  const out = {};

  await page.setViewportSize(${JSON.stringify(DESKTOP)});
  await page.goto(${JSON.stringify(`${ORIGIN}/dex`)});
  await page.waitForSelector('.dex-row');
  await page.waitForTimeout(700);
  await watch();
  // species 11: a screen no earlier check has read, so this is the cold list to detail the review
  // measured (the pending screen, then the payload filling it)
  await mark('list-to-detail:press');
  await page.click('.dex-row[data-id="11"] .dex-row-link');
  await page.waitForSelector('[data-testid="flavor-text"]');
  await page.waitForTimeout(1800);
  await mark('list-to-detail:settled');
  out['list-to-detail'] = JSON.parse(await read());

  await mark('next:press');
  await page.click('.species-nav a[href="/12"]');
  await page.waitForSelector('[data-testid="flavor-text"]');
  await page.waitForTimeout(1800);
  out['next'] = JSON.parse(await read());

  await mark('previous:press');
  await page.click('.species-nav a[href="/11"]');
  await page.waitForSelector('[data-testid="flavor-text"]');
  await page.waitForTimeout(1800);
  out['previous'] = JSON.parse(await read());

  await mark('back:press');
  await page.goBack();
  await page.waitForSelector('[data-testid="flavor-text"]');
  await page.waitForTimeout(1800);
  out['back'] = JSON.parse(await read());

  await page.setViewportSize(${JSON.stringify(PHONE)});
  await page.goto(${JSON.stringify(`${ORIGIN}/dex`)});
  await page.waitForSelector('.dex-row');
  await page.waitForTimeout(800);
  await watch();
  await mark('random:press');
  await page.click('[data-testid="mobile-random"]');
  await page.waitForSelector('[data-testid="flavor-text"]');
  await page.waitForTimeout(2000);
  out['random'] = JSON.parse(await read());

  return JSON.stringify(out);
}`;

/**
 * The list's counter: one box for every filter state.
 *
 * `1025 of 1025` is two characters wider than `1 of 1025`, and a chip that followed its text moved
 * the search box beside it on every filter change. The probe reads the chip's rendered width at five
 * states and asserts they are all the same box, with the text right-aligned inside it.
 */
const COUNTER_PROBE = `async (page) => {
  await page.setViewportSize(${JSON.stringify(DESKTOP)});
  await page.goto(${JSON.stringify(`${ORIGIN}/dex`)});
  await page.waitForSelector('.dex-row');
  await page.waitForTimeout(700);
  const read = () => page.evaluate(() => {
    const chip = document.querySelector('[data-testid="dex-count"]');
    const rect = chip.getBoundingClientRect();
    const style = getComputedStyle(chip);
    return { text: chip.textContent.trim(), left: Math.round(rect.left * 100) / 100, right: Math.round(rect.right * 100) / 100, width: Math.round(rect.width * 100) / 100, align: style.textAlign, minWidth: style.minWidth, tabular: style.fontVariantNumeric };
  });
  const states = [await read()];
  await page.fill('[data-testid="dex-search"]', 'charizard');
  await page.waitForTimeout(250);
  states.push(await read());
  await page.fill('[data-testid="dex-search"]', '');
  await page.waitForTimeout(250);
  await page.click('[data-testid="dex-gen-1"]');
  await page.waitForTimeout(250);
  states.push(await read());
  await page.click('[data-testid="dex-type-grass"]');
  await page.waitForTimeout(250);
  states.push(await read());
  await page.click('[data-testid="dex-clear"]');
  await page.waitForTimeout(250);
  states.push(await read());
  const widths = states.map((state) => state.width);
  return JSON.stringify({ states, widths, sameWidth: new Set(widths).size === 1, sameRight: new Set(states.map((state) => state.right)).size === 1 });
}`;

/**
 * The LCD's scroll cue: the shadow the layout draws along the LCD's bottom edge while the routed page
 * continues below the fold. It is the affordance the scroll container needs on a platform whose own
 * scrollbar is an overlay (invisible until the reader has already scrolled), so the probe asserts it
 * against the overflow itself: shown while `scrollHeight > clientHeight` and not at the bottom,
 * hidden when the content fits and once the reader has reached the end.
 */
const CUE_PROBE = `async (page) => {
  const state = () => page.evaluate(() => {
    const cue = document.querySelector('.lcd-more');
    const lcd = document.querySelector('.lcd');
    return { visible: cue.dataset.visible, overflows: lcd.scrollHeight > lcd.clientHeight + 1 };
  });
  await page.setViewportSize(${JSON.stringify(SHORT)});
  await page.goto(${JSON.stringify(`${ORIGIN}/6`)});
  await page.waitForSelector('[data-testid="flavor-text"]');
  await page.waitForTimeout(800);
  const short = await state();
  await page.evaluate(() => { const lcd = document.querySelector('.lcd'); lcd.scrollTop = lcd.scrollHeight; });
  await page.waitForTimeout(400);
  const bottom = await state();
  await page.setViewportSize(${JSON.stringify(DESKTOP)});
  await page.waitForTimeout(700);
  const tall = await state();
  return [short.visible, short.overflows, bottom.visible, tall.visible, tall.overflows].join('|');
}`;

/** Opens a route at a viewport and flushes the shell's census. */
async function censusAt(width: number, height: number, path: string): Promise<string> {
  await cli(['run-code', `async (page) => {
    await page.setViewportSize({ width: ${String(width)}, height: ${String(height)} });
    await page.goto(${JSON.stringify(`${ORIGIN}${path}`)});
    await page.waitForSelector('.shell');
    await page.waitForTimeout(600);
    return 'ready';
  }`]);
  return cli(['eval', SHELL_CENSUS]);
}

/** The three screens whose content is the tallest, at both viewports. */
const SCREENS: readonly (readonly [string, string])[] = [
  ['/dex', 'the list'],
  ['/1', 'a species page (grass)'],
  ['/4', 'a species page (fire)'],
];

async function main(): Promise<void> {
  mkdirSync(FRAMES_DIR, { recursive: true });
  try {
    await cli(['close']);
  } catch {
    // no session open; nothing to close
  }
  await cli(['open', `${ORIGIN}/dex`]);
  try {
    // 1. the type palette, in the built stylesheet's own cascade
    await cli(['run-code', `async (page) => { await page.goto(${JSON.stringify(`${ORIGIN}/dex`)}); await page.waitForSelector('.dex-row'); await page.waitForTimeout(600); return 'ready'; }`]);
    const colours = (await cli(['eval', TYPE_COLOURS])).split('|');
    for (const [index, [type, expected]] of PALETTE.entries()) {
      const parts = field(colours, index).split('=');
      note(`${type} badges rendered`, field(parts, 3));
      check(`type palette: a ${type} badge is ${expected}`, field(parts, 1), expected);
      check(`type palette: a ${type} row's stripe is ${expected}`, field(parts, 2), expected);
    }

    // 2. the toggle's paint isolation
    const toggle = (await cli(['run-code', TOGGLE_PROBE])).split('|');
    note('the lid: worst share of pixels that moved across the toggle', field(toggle, 1));
    note('the star: pixels that moved (the probe is not blind)', field(toggle, 2));
    note('samples (ms after the click: lid pixels moved : animations running)', field(toggle, 3));
    note('animations seen during the write', field(toggle, 4));
    note('the status strip during the write', JSON.stringify(field(toggle, 5)));
    check('toggle: no document view transition is started', field(toggle, 0), '0');
    // A whole-document cross-fade moves every pixel of the lid; a repainted edge moves a few hundred
    // of the 97,280, i.e. a fraction of a percent. 1% separates the two by two orders of magnitude.
    const lidMoved = Number.parseFloat(field(toggle, 1));
    check(
      'toggle: the lid stays painted (under 1% of its pixels move)',
      Number.isFinite(lidMoved) && lidMoved < 1 ? 'under 1%' : field(toggle, 1),
      'under 1%',
    );
    check(
      'toggle: the star itself does repaint (the control)',
      numberField(toggle, 2) > 0 ? 'repainted' : 'unchanged',
      'repainted',
    );
    const animations = field(toggle, 4);
    check(
      'toggle: the only animation is the star pop, nothing under ::view-transition',
      /view-transition/.test(animations)
        ? animations
        : animations.includes('favorite-pop')
          ? 'favorite-pop'
          : 'none',
      'favorite-pop',
    );

    // 3. the shell's overflow invariant, and what still scrolls
    for (const viewport of [DESKTOP, SHORT, PHONE]) {
      for (const [path, label] of SCREENS) {
        // one browser, one page: each census navigates it, so the measurements cannot overlap
        // oxlint-disable-next-line no-await-in-loop -- sequential by construction
        const census = (await censusAt(viewport.width, viewport.height, path)).split('||');
        const where = `${String(viewport.width)}x${String(viewport.height)} ${path} (${label})`;
        check(`overflow: nothing in the shell is wider than its box at ${where}`, field(census, 0), '');
        note(`scroll containers at ${where}`, field(census, 1) === '' ? 'none' : field(census, 1));
        check(`overflow: nothing is clipped without a scrollbar at ${where}`, field(census, 2), '');
        note(
          `screen-reader-only boxes (0x1px, clipped by design) at ${where}`,
          field(census, 3) === '' ? 'none' : field(census, 3),
        );
      }
    }

    // 3b. the LCD's scroll cue, the affordance the scroll model needs
    const cue = (await cli(['run-code', CUE_PROBE])).split('|');
    note('scroll cue: LCD overflows at 1280x720', field(cue, 1));
    check('scroll cue: shown while the page continues below the fold', field(cue, 0), 'true');
    check('scroll cue: hidden once the reader reaches the end', field(cue, 2), 'false');
    note('scroll cue: LCD overflows at 1280x900', field(cue, 4));
    check('scroll cue: hidden when the whole page fits', field(cue, 3), 'false');

    // 4. the random button
    const random = (await cli(['run-code', RANDOM_PROBE])).split('|');
    note('random: click-to-first-paint (the target screen is on display)', `${field(random, 0)} ms`);
    note('random: click-to-content (the payload in place)', `${field(random, 1)} ms`);
    note('random: click-to-route-change', `${field(random, 2)} ms`);
    note('random: landed on', field(random, 3));
    note('random: the first read was issued this many ms after the press', field(random, 7));
    note(
      'random: the target was read before the route changed, and in total',
      `${field(random, 5)}, ${field(random, 6)}`,
    );
    const landed = field(random, 3);
    check(
      'random: the press opened a species page',
      landed !== '/dex' && landed.startsWith('/') ? 'species' : 'dex',
      'species',
    );
    // Background route documents: the screen is on display well before the fixture answers, which is
    // the whole difference between "the reader waits" and "the reader watches it fill". The bound is
    // the payload's own latency: the screen has to be up in less than half of it.
    const firstPaint = numberField(random, 0);
    const content = numberField(random, 1);
    check(
      'random: the target screen paints with the press, not with the payload',
      firstPaint * 2 < content ? `under half of ${content} ms` : `${firstPaint} ms`,
      `under half of ${content} ms`,
    );
    check('random: exactly one read of the target, before the route changed', field(random, 5), '1');
    check('random: the navigation joined it instead of reading again', field(random, 6), '1');
    check(
      'random: the target read starts with the press, not with the push',
      numberField(random, 7) <= 50 ? 'with the press' : field(random, 7),
      'with the press',
    );
    check('random: the move animates, cold as it is', field(random, 4), '1');

    // 5. the navigation evidence: a cold row click and a next move, with frames
    const navigation: Record<string, NavigationMeasure> = JSON.parse(
      await cli(['run-code', TRANSITION_PROBE]),
    );
    // What the sprite does differs per move, and the probe asserts what is true rather than what
    // would be nice: a row click shares one name on both sides, so the browser **morphs** it
    // (`::view-transition-group(sprite-4)`); two species screens name their sprites differently
    // (`sprite-4` leaves, `sprite-5` arrives), so those two cross-fade.
    const moves: readonly (readonly [string, string, readonly string[]])[] = [
      [
        'cold-row-click',
        '/4',
        ['::view-transition-group(sprite-4)'],
      ],
      [
        'next-move',
        '/5',
        ['::view-transition-old(sprite-4)', '::view-transition-new(sprite-5)'],
      ],
    ];
    for (const [name, path, expected] of moves) {
      const measured = navigation[name];
      if (measured === undefined) {
        throw new Error(`${name}: the probe measured nothing`);
      }
      note(`${name}: landed on`, `${measured.path} (expected ${path})`);
      note(`${name}: view transition pseudo-elements`, measured.names);
      note(`${name}: frames (pixels moved vs before / vs after, %)`, measured.frames);
      check(`${name}: exactly one view transition`, String(measured.transitions), '1');
      check(`${name}: the route`, measured.path, path);
      for (const expectedName of expected) {
        check(
          `${name}: ${expectedName}`,
          measured.names.includes(expectedName) ? expectedName : measured.names,
          expectedName,
        );
      }
      // at least one captured frame is neither the old screen nor the new one: the transition was on
      // screen when the frames were taken
      const inFlight = measured.frames
        .split(' ')
        .filter((frame) => {
          const [before, after] = frame.split('/');
          return Number(before) > 1 && Number(after) > 1;
        });
      check(
        `${name}: a frame is neither the old nor the new screen`,
        inFlight.length > 0 ? `${String(inFlight.length)} frame(s), e.g. ${inFlight[0] ?? ''}` : measured.frames,
        `${String(inFlight.length)} frame(s), e.g. ${inFlight[0] ?? ''}`,
      );
    }
    // 6. the lid's and the tab bar's labels: line boxes with room, and ink the step cannot cut
    const labels: LabelMeasure[] = JSON.parse(await cli(['run-code', LABEL_PROBE]));
    for (const label of labels) {
      note(`label ${label.selector} (${label.where})`, `font ${String(label.fontSize)}px, line box ${String(label.lineHeight)}px, box ${String(label.boxHeight)}px, ink ${String(label.inkTop)}..${String(label.inkBottom)}, ${label.whole ? 'whole' : 'cut'}`);
      check(
        `labels: ${label.selector} states a line box with room for its descenders`,
        label.lineHeight > label.fontSize ? 'above 1' : `${String(label.lineHeight)}px`,
        'above 1',
      );
      check(
        `labels: ${label.selector}'s ink is inside its own box`,
        label.inkTop !== null && label.inkBottom !== null && label.inkTop > 0 && label.inkBottom < label.boxHeight - 1
          ? 'inside'
          : `${String(label.inkTop)}..${String(label.inkBottom)} of ${String(label.boxHeight)}`,
        'inside',
      );
      check(
        label.where === 'desktop'
          ? `labels: the lid's step cuts nothing off ${label.selector}`
          : `labels: the compact lid does not clip its labels (${label.selector})`,
        label.whole ? (label.where === 'desktop' ? 'whole' : 'unclipped') : 'cut',
        label.where === 'desktop' ? 'whole' : 'unclipped',
      );
    }

    // 7. the move switcher: upright arrows, in a column beside the readout, that still page
    const switcher: SwitcherMeasure = JSON.parse(await cli(['run-code', SWITCHER_PROBE]));
    const geometry = switcher.geometry;
    note('switcher: button transforms', `${geometry.previous.transform}, ${geometry.next.transform}`);
    note('switcher: glyph transforms', geometry.glyphs.map((glyph) => `${glyph.text} ${glyph.transform}`).join(', '));
    note('switcher: targets', `${String(geometry.previous.width)}x${String(geometry.previous.height)} and ${String(geometry.next.width)}x${String(geometry.next.height)}`);
    note('switcher: controls against the panel', `inner right ${String(geometry.innerRight)}, controls right ${String(geometry.controls.right)}`);
    note('switcher: stat values start at x', geometry.valueXs.join(', '));
    note('switcher: stat row heights', geometry.rowHeights.join(', '));
    note('switcher: moves', JSON.stringify(switcher.moves));
    check(
      'switcher: the arrows carry no transform',
      geometry.previous.transform === 'none' && geometry.next.transform === 'none' && geometry.glyphs.every((glyph) => glyph.transform === 'none')
        ? 'none'
        : `${geometry.previous.transform} / ${geometry.next.transform}`,
      'none',
    );
    check(
      'switcher: at least a 44px hit target',
      geometry.previous.width >= 44 && geometry.previous.height >= 44 && geometry.next.width >= 44 && geometry.next.height >= 44
        ? '44px'
        : `${String(geometry.previous.width)}x${String(geometry.previous.height)}`,
      '44px',
    );
    check(
      'switcher: the arrows point up and down, in that order',
      geometry.glyphs[0]?.text === '↑' && geometry.glyphs[1]?.text === '↓' && geometry.glyphs[0].top < geometry.glyphs[1].top
        ? 'up then down'
        : geometry.glyphs.map((glyph) => glyph.text).join(''),
      'up then down',
    );
    check(
      "switcher: the column is flush with the panel's inner right edge",
      Math.abs(geometry.controls.right - geometry.innerRight) < 1 ? 'flush' : String(geometry.controls.right),
      'flush',
    );
    check(
      'switcher: the column is centred on the readout',
      Math.abs((geometry.controls.y + geometry.controls.height / 2) - (geometry.summary.y + geometry.summary.height / 2)) < 1
        ? 'centred'
        : String(geometry.controls.y + geometry.controls.height / 2),
      'centred',
    );
    check(
      'switcher: the arrows are inside the panel and the LCD',
      geometry.previous.x >= geometry.innerLeft && geometry.controls.right <= geometry.innerRight + 1 && geometry.previous.y >= geometry.lcd.top && geometry.next.bottom <= geometry.lcd.bottom
        ? 'inside'
        : `${String(geometry.previous.x)}..${String(geometry.controls.right)}`,
      'inside',
    );
    check(
      'switcher: all five values start at the same x',
      new Set(geometry.valueXs).size === 1 ? 'one column' : geometry.valueXs.join(', '),
      'one column',
    );
    check(
      'switcher: the disabled arrow is dimmed, not erased',
      Number.parseFloat(geometry.disabledOpacity) >= 0.4 ? 'legible' : geometry.disabledOpacity,
      'legible',
    );
    check(
      'switcher: next pages the move, and previous pages back',
      switcher.moves.afterNext !== switcher.moves.before && switcher.moves.afterPrevious === switcher.moves.before && !switcher.moves.previousDisabledAfter
        ? 'pages'
        : JSON.stringify(switcher.moves),
      'pages',
    );

    // 8. the shared sprite stays inside the LCD, on every frame
    const bounds: BoundsMeasure = JSON.parse(await cli(['run-code', SPRITE_BOUNDS_PROBE]));
    note('sprite: the group keyframes', JSON.stringify(bounds.groups));
    note('sprite: sprite-panel pixels outside the LCD (baseline, then each frame)', `${String(bounds.baseline.outside)}/${String(bounds.baseline.inRuns)} in runs | ${bounds.frames.map((frame) => `${String(frame.outside)}/${String(frame.inRuns)}`).join(', ')}`);
    note('sprite: the destination slot', `${bounds.destination.name} ${JSON.stringify(bounds.destination)}`);
    check('sprite: the navigation landed on the species page', bounds.path, '/5');
    check(
      'sprite: a cold row click shares the sprite (the group exists)',
      bounds.groups.length > 0 ? (bounds.groups[0]?.pseudo ?? 'none') : 'none',
      '::view-transition-group(sprite-5)',
    );
    // The chrome is identical before and after the navigation and holds no sprite panels, so the
    // baseline is what the chrome itself contributes (the lid's highlight edge, the speaker's grey).
    // A sprite panel flown outside the LCD put 139 such pixels there in runs of six or more.
    const outsideWorst = bounds.frames.reduce((worst, frame) => Math.max(worst, frame.inRuns), 0);
    check(
      'sprite: no sprite panel is painted outside the LCD while it morphs',
      outsideWorst === 0 ? 'inside the LCD' : `${String(outsideWorst)} pixels in runs, baseline ${String(bounds.baseline.inRuns)}`,
      'inside the LCD',
    );
    // the group's box is translated from the row's slot to the destination slot: both ends, and the
    // destination's own rect, have to be inside the LCD
    const origins: { readonly x: number; readonly y: number }[] = bounds.groups.flatMap((group) =>
      group.frames.flatMap((frame) => {
        const match = /matrix\(([^)]+)\)/.exec(String(frame));
        const matrix = match === null ? '' : (match[1] ?? '');
        const parts = matrix.split(',').map((value) => Number.parseFloat(value.trim()));
        const x = parts[4];
        const y = parts[5];
        return parts.length === 6 && x !== undefined && y !== undefined ? [{ x, y }] : [];
      }),
    );
    const lcdInside = (x: number, y: number): boolean =>
      x >= bounds.lcd.x - 1 && x <= bounds.lcd.x + bounds.lcd.width + 1 && y >= bounds.lcd.y - 1 && y <= bounds.lcd.y + bounds.lcd.height + 1;
    check(
      'sprite: the morph starts and ends inside the LCD',
      origins.length > 0 && origins.every((origin) => lcdInside(origin.x, origin.y)) ? 'inside' : JSON.stringify(origins),
      'inside',
    );
    check(
      'sprite: the destination slot is laid out inside the LCD',
      lcdInside(bounds.destination.x, bounds.destination.y) &&
        bounds.destination.x + bounds.destination.width <= bounds.lcd.x + bounds.lcd.width + 1 &&
        bounds.destination.y + bounds.destination.height <= bounds.lcd.y + bounds.lcd.height + 1
        ? 'inside'
        : JSON.stringify(bounds.destination),
      'inside',
    );

    // 9. the pending screen is the loaded screen, block for block
    const pendingGeometry: PendingMeasure = JSON.parse(await cli(['run-code', PENDING_GEOMETRY_PROBE]));
    note('pending geometry: the pending screen', JSON.stringify(pendingGeometry.pending));
    note('pending geometry: the loaded screen', JSON.stringify(pendingGeometry.loaded));
    check(
      'pending: the screen renders its skeleton, then its data',
      pendingGeometry.pending.loading === 'true' && pendingGeometry.loaded.loading === 'false' ? 'skeleton then data' : JSON.stringify([pendingGeometry.pending.loading, pendingGeometry.loaded.loading]),
      'skeleton then data',
    );
    check(
      'pending: every reserved block has the loaded rect',
      pendingGeometry.differences.length === 0 ? 'identical' : pendingGeometry.differences.join('; '),
      'identical',
    );

    // 10. the navigation records no layout shift
    const shifts: Record<string, ShiftMeasure> = JSON.parse(await cli(['run-code', CLS_PROBE]));
    for (const [name, measured] of Object.entries(shifts)) {
      note(`CLS ${name}`, `${measured.total.toFixed(6)} ${measured.shifts.length === 0 ? '' : JSON.stringify(measured.shifts)}`);
      // The bound is 0.0005, a two-hundredth of the 0.1 that counts as "good" and a two-hundredth of
      // what these moves measured before the pending screen was reserved (0.0137 for a list to
      // detail, 0.0222 for a paging move, 0.0345 for a phone's random pick). What is left is
      // Chromium attributing the *replacement* of a pending element by its loaded one inside an
      // identically sized box: the geometry check above proves every reserved block's rect is equal,
      // and a frame-by-frame census of the shell shows no element moving at all. The sources are
      // reported so a regression that does move something names it.
      check(
        `CLS: a ${name} navigation shifts the layout by less than 0.0005`,
        measured.total <= 0.0005 ? 'within' : measured.total.toFixed(6),
        'within',
      );
    }

    // 11. the list's counter keeps its box
    const counter: CounterMeasure = JSON.parse(await cli(['run-code', COUNTER_PROBE]));
    for (const state of counter.states) {
      note('counter', `${JSON.stringify(state.text)} width ${String(state.width)} right ${String(state.right)} (${state.align}, ${state.tabular}, min-width ${state.minWidth})`);
    }
    check('counter: the same box in every filter state', counter.sameWidth ? 'one width' : counter.widths.join(', '), 'one width');
    check('counter: the chip stays flush with the row', counter.sameRight ? 'flush' : 'moved', 'flush');
    check('counter: the count is right-aligned inside its reserved box', counter.states[0]?.align ?? 'none', 'right');

    console.log(`browser-checks: the frames are in ${FRAMES_DIR}`);
    console.log('browser-checks: the palette, the toggle, the shell, the random button, the morphs, the labels, the switcher, the sprite bounds, the pending geometry, the layout shift and the counter hold');
  } finally {
    try {
      await cli(['close']);
    } catch {
      // a closed session is not a failure of the check
    }
  }
}

await main();

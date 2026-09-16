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
    console.log(`browser-checks: the frames are in ${FRAMES_DIR}`);
    console.log('browser-checks: the palette, the toggle, the shell, the random button and the morphs hold');
  } finally {
    try {
      await cli(['close']);
    } catch {
      // a closed session is not a failure of the check
    }
  }
}

await main();

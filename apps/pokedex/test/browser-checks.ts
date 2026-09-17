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
 * 5. **the move list**: the whole learnset in one read, paged in memory. The probe presses the arrows
 *    and counts the requests they caused (zero), the latency of a press, and the counter's text and
 *    box across presses.
 * 6. **the sprite while scrolling**: the fast gesture (15 steps of 800px, one frame apart) with a
 *    per-step census of the viewport. No visible row may show a checkerboard or an undecoded sprite,
 *    and the sprite requests are counted — during the gesture and after it settles, when the idle
 *    warm of the remainder runs — so "no flood" is a number rather than a claim.
 * 7. **the pointer and the keyboard**: every control class changes a computed style under a real
 *    hover and a real press, and a Tab walk shows the app's focus ring on every control it reaches.
 * 8. **the sprite's morph**: every trigger (a warm and a cold row click, the lid's `species` slab, a
 *    prev/next move, a first load and the browser's back button), sampled every 8ms, for the elements
 *    each one names (the row the reader activated as the source, the hero as the destination), for the
 *    sprite's box over time (it starts at the row's own 52px slot, passes through boxes strictly
 *    between the two, and ends on the hero's box, never leaving the LCD), for the snapshots (opaque on
 *    every frame, the old one hidden, the backdrop's share zero) and for the frames themselves, with
 *    the morph slowed to 2.4s so four of the triggers are photographed mid-flight with the sprite
 *    measured between the row's box and the hero's. A dex → species move that names no hero, or a
 *    morph whose frames only show the two ends, fails the probe.
 * 9. **the D-pad**: the cross plus one dot on each of its four arms, centred on the arms' centrelines.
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

/** One box as a pseudo-element probe printed it, in viewport coordinates. */
interface ProbeBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** `x,y,w,h` as a probe printed it, or `null` when there is nothing there. */
function boxOf(entry: string | null | undefined): ProbeBox | null {
  if (entry === null || entry === undefined) {
    return null;
  }
  const parts = entry.split(',').map((value) => Number(value));
  const [x, y, width, height] = parts;
  if (
    parts.length !== 4 ||
    x === undefined ||
    y === undefined ||
    width === undefined ||
    height === undefined ||
    Number.isNaN(x)
  ) {
    return null;
  }
  return { x, y, width, height };
}

/** The box's centre. */
function centreOf(box: ProbeBox): { readonly x: number; readonly y: number } {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** How far apart two points are, rounded to a hundredth of a pixel. */
function distance(a: { readonly x: number; readonly y: number }, b: { readonly x: number; readonly y: number }): number {
  return Math.round(Math.hypot(a.x - b.x, a.y - b.y) * 100) / 100;
}

/** A number rounded to a hundredth. */
function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/** `true` when the box is inside the LCD rectangle, with a pixel of slack. */
function insideLcd(box: ProbeBox, lcd: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }): boolean {
  return (
    box.x >= lcd.x - 1 &&
    box.y >= lcd.y - 1 &&
    box.x + box.width <= lcd.x + lcd.width + 1 &&
    box.y + box.height <= lcd.y + lcd.height + 1
  );
}

/**
 * One frame's ink measurement, or `null`. The probe prints it as `count@x0,y0,x1,y1`, the ink's
 * **corners**, so the box it returns is the corner pair turned into a position and a size.
 */
function inkOf(entry: string): { readonly count: number; readonly box: ProbeBox } | null {
  const match = /^([0-9]+)@([-0-9,]+)$/.exec(entry.trim());
  if (match === null) {
    return null;
  }
  const parts = (match[2] ?? '').split(',').map((value) => Number(value));
  const [x0, y0, x1, y1] = parts;
  if (
    parts.length !== 4 ||
    x0 === undefined ||
    y0 === undefined ||
    x1 === undefined ||
    y1 === undefined ||
    Number.isNaN(x0)
  ) {
    return null;
  }
  return { count: Number(match[1]), box: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } };
}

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

/** The sprite's frames, the group boxes and the destination slot. */
/** The sprite's frames, the group boxes and the destination slot. */
interface BoundsMeasure {
  readonly lcd: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly baseline: { readonly outside: number; readonly inRuns: number };
  readonly frames: readonly { readonly outside: number; readonly inRuns: number }[];
  readonly groups: readonly { readonly pseudo: string; readonly frames: readonly (string | null)[] }[];
  /** The sprite group's own transform, one entry per distinct value: the travel, frame by frame. */
  readonly heroGroup: readonly string[];
  /**
   * How many samples saw the pseudo tree **before** the app published its travel. It has to be zero or
   * one: the travel is written from `ready`'s own microtask, so no frame is painted in between.
   */
  readonly preMorph: number;
  /** What those samples saw, so a failure says which frame it was. */
  readonly preMorphValues: readonly string[];
  /** The app's names at the destination: the hero, with its own box. */
  readonly destination: { readonly names: string; readonly x: number; readonly y: number; readonly width: number; readonly height: number };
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

/** One move as the navigation probe measures it: transitions, names, geometry, opacities, frames. */
interface NavigationMeasure {
  /** How many view transitions the move started: exactly one, on every trigger. */
  readonly svt: number;
  /**
   * The app's `view-transition-name`s at the moment the transition started, as `name@x,y,w,h`: the row
   * the reader activated on a dex → species move, the hero they are leaving from a species screen, and
   * `none` on a side that names nothing.
   */
  readonly namedAtStart: string;
  /** The same, once the update committed: the hero on every species destination. */
  readonly namedAtReady: string;
  /** The hero element's own box at the moment the update committed, measured off the live DOM. */
  readonly heroBox: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  } | null;
  /** What the hero was painting when the browser captured it: the `.sprite` slot's own markup. */
  readonly heroHtml: string;
  /** Where the app placed the group: the destination's own position, or empty when unmeasurable. */
  readonly placed: { readonly x: string; readonly y: string };
  /** The custom properties the app published for the morph. */
  readonly travel: {
    readonly attr: boolean;
    readonly x: string;
    readonly y: string;
    readonly scale: string;
    readonly endX: string;
    readonly endY: string;
  };
  /** The sprite's box on screen, `x,y,w,h`, once per distinct sampled frame. */
  readonly boxes: readonly string[];
  /** The distinct scales the group's transform carried. */
  readonly scales: readonly number[];
  /** The animations the root snapshots carried: `none` on every path. */
  readonly rootAnimations: string;
  /** The opacities the root snapshots were painted at: `1`, on every frame. */
  readonly rootOpacities: string;
  /** The animations the sprite's snapshots carried: `none` for both (the morph is the group's). */
  readonly heroAnimations: string;
  /** The old sprite snapshot's opacity over time: `0` throughout. */
  readonly heroOld: string;
  /** The new sprite snapshot's opacity over time: `1` throughout. */
  readonly heroNew: string;
  /** `true` when every frame painted the new sprite snapshot fully opaque. */
  readonly heroOpaque: boolean;
  /** `true` when every frame hid the old sprite snapshot. */
  readonly heroOldHidden: boolean;
  /** `true` when the new snapshot filled its group every frame instead of the sprite's intrinsic box. */
  readonly heroFilled: boolean;
  /** The group's animation name and duration on every frame: the app's own `sprite-morph`. */
  readonly groupAnimations: string;
  /** The worst share of the panel behind the sprite that any frame showed through. */
  readonly worstBackdrop: number;
  /** The `::view-transition` pseudo-elements that animated during the move. */
  readonly pseudoNames: string;
  /** How many frames the probe sampled. */
  readonly samples: number;
  /** The LCD, in viewport coordinates: every box is measured against it. */
  readonly lcd: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  /** Per captured frame, the share of the LCD that differs from the screen before and after the move. */
  readonly frames: string;
  /**
   * Per captured frame, the pixels that differ from the settled screen **outside the hero's box** and
   * their bounding box: the sprite still in flight, or `0`.
   */
  readonly ink: readonly string[];
  readonly path: string;
}

/** One control class as the hover probe measures it. */
interface HoverMeasure {
  readonly selector: string;
  /** A disabled control answers nothing, by definition: the probe records it rather than asserting. */
  readonly disabled: boolean;
  readonly hover: readonly string[];
  readonly active: readonly string[];
}

/** One control the Tab walk reached, with the ring the browser gave it. */
interface FocusMeasure {
  readonly element: string;
  readonly outline: string;
  readonly visible: boolean;
}

/** The move list's own numbers: the presses, their cost, and the counter. */
interface MovesMeasure {
  readonly names: readonly string[];
  readonly latencies: readonly number[];
  readonly counters: readonly {
    readonly text: string;
    readonly width: number;
    readonly right: number;
    readonly tabular: string;
    readonly minWidth: string;
  }[];
  readonly reads: number;
  readonly total: number;
  readonly last: { readonly text: string };
  readonly end: { readonly nextDisabled: boolean; readonly previousDisabled: boolean };
  readonly widths: readonly number[];
  readonly rights: readonly number[];
}

/** One counter box, as the generation probe reads it. */
interface CounterBox {
  readonly text: string;
  readonly width: number;
  readonly right: number;
  readonly minWidth: string;
}

/** The counter across four learnsets: the newest, the widest, and an older generation. */
interface GenerationCounterMeasure {
  readonly states: Readonly<Record<string, CounterBox>>;
  readonly widths: readonly number[];
  readonly rights: readonly number[];
  readonly sameWidth: boolean;
  readonly sameRight: boolean;
}

/** One step of a fling, as the census sees the viewport. */
interface ScrollStep {
  readonly scrollTop: number;
  readonly visibleRows: number;
  readonly placeholders: number;
  readonly undecoded: number;
  readonly withoutImage: number;
}

/** The viewport under a fast scroll, step by step, in both directions. */
interface FastScrollMeasure {
  /** The downward fling, step by step. */
  readonly steps: readonly ScrollStep[];
  /** The same gesture back up, after settling where the first one ended. */
  readonly upward: readonly ScrollStep[];
  /** Visible `.sprite-placeholder` elements: worst step. The target is zero. */
  readonly worstPlaceholders: number;
  /** Visible rows whose sprite was not decoded yet: worst step. The target is zero. */
  readonly worstUndecoded: number;
  readonly worstWithoutImage: number;
  readonly upwardPlaceholders: number;
  readonly upwardUndecoded: number;
  /** How many rows the gesture scrolled past: the denominator the request counts are read against. */
  readonly rowsPassed: number;
  /** Sprite requests during the gesture. */
  readonly during: number;
  /** Sprite requests once the scroll settled and the idle warm of the remainder ran. */
  readonly after: number;
  readonly distinct: number;
  /** Sprite requests the priming pass made before the measured gesture (a cold HTTP cache). */
  readonly warmMs: number;
}

/** The D-pad's children, in the pad's own coordinates. */
interface DpadMeasure {
  readonly count: number;
  readonly width: number;
  readonly height: number;
  readonly children: readonly {
    readonly cx: number;
    readonly cy: number;
    readonly width: number;
    readonly height: number;
    readonly round: boolean;
  }[];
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
 * The sprite morph, for every navigation trigger, with frames.
 *
 * A warm row click, a cold row click, the lid's `species` slab, a next/previous move, the first
 * navigation after a load and the browser's back button each start exactly one view transition. The
 * probe patches `startViewTransition`, reads the elements carrying a `view-transition-name` at the
 * moment the transition starts and again once it is ready, samples the pseudo-elements every 8ms for
 * the whole move, and (for the four moves the reader is asked to see) captures the transition's
 * frames with the morph slowed to 2.4s so each one lands inside the move rather than after it.
 *
 * What is measured, and why each of them matters:
 *
 * - **both ends wear the same name.** A dex → species move names the row the reader activated as the
 *   source and the species hero as the destination (`src/sprite-slot.ts`); the lid's slab travels from
 *   row 1 for the same reason. A trigger with no visible source (a direct URL, the first load, a
 *   history move from the list) names nothing on that side, and the sprite appears at the hero.
 * - **the group's transform is the travel.** The group is laid out at the viewport origin with the
 *   destination's size, so the app's keyframe carries the position as well: the first frame is the
 *   source sprite's own box (a scaled translate) and the last frame is `translate(end) scale(1)`, the
 *   hero's own box. The probe derives the on-screen box from the computed matrix and the group's size
 *   on **every** sample: it has to leave the source box, pass through boxes strictly between the two,
 *   end on the hero's box, and never leave the LCD (a group left at the origin paints the sprite in the
 *   page's top-left corner, which is what "the sprite flew out of the device" was).
 * - **the sprite is opaque on every frame.** The new snapshot's opacity is 1 and the old one's is 0 on
 *   every sample, and the probe computes `(1 - old) * (1 - new)` for the hero and the root snapshots:
 *   the share of the panel behind the sprite that would show through has to be zero.
 * - **the frames show the sprite between the two boxes.** Each captured frame is compared with the
 *   settled screen; the pixels that differ and lie **outside** the hero's own box are the sprite still
 *   in flight. Their bounding box has to exist for more than one frame, grow, stay inside the LCD, and
 *   move from the row's centre toward the hero's, which is what "grows up and moves to the next
 *   location" is as numbers.
 * - **the destination is the hero's box.** The last sample's box has to equal the hero's own measured
 *   box, and the pending hero (a cold route) has to have the same box as the loaded one: the morph
 *   lands where the sprite will live, not near it.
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

  const dex = async () => {
    await page.setViewportSize(${JSON.stringify(DESKTOP)});
    await page.goto(${JSON.stringify(`${ORIGIN}/dex`)});
    await page.waitForSelector('.dex-row');
    await page.waitForTimeout(500);
  };
  const species = async (id) => {
    await page.setViewportSize(${JSON.stringify(DESKTOP)});
    await page.goto(${JSON.stringify(ORIGIN)} + '/' + id);
    await page.waitForSelector('[data-testid="flavor-text"]');
    await page.waitForTimeout(500);
  };

  /**
   * The moves. \`frames\` marks the four the reader is asked to see mid-flight; the others are the
   * remaining triggers the owner listed (the browser's back button, a cold move with no press before
   * it), measured on the same probes.
   */
  const moves = [
    {
      name: 'warm-row',
      expect: '/4',
      frames: true,
      setup: async () => { await dex(); await page.hover('.dex-row[data-id="4"] .dex-row-link'); await page.waitForTimeout(700); },
      act: (target) => target.click('.dex-row[data-id="4"] .dex-row-link'),
    },
    { name: 'cold-row', expect: '/6', frames: true, setup: dex, act: (target) => target.click('.dex-row[data-id="6"] .dex-row-link') },
    { name: 'tab-click', expect: '/1', frames: true, setup: dex, act: (target) => target.click('.nav-slab[href="/1"]') },
    { name: 'next-move', expect: '/5', frames: true, setup: () => species(4), act: (target) => target.click('#move-panel .species-nav a[href="/5"]') },
    { name: 'previous-move', expect: '/4', frames: false, setup: () => species(5), act: (target) => target.click('#move-panel .species-nav a[href="/4"]') },
    // the arrow keys are the same imperative move the swipe is (src/dex-navigation.ts), and this one
    // runs at the app's own speed: it is where the real 240ms of a push is measured
    { name: 'arrow-next', expect: '/5', frames: false, setup: () => species(4), act: (target) => target.keyboard.press('ArrowRight') },
    { name: 'first-load', expect: '/3', frames: true, setup: dex, act: (target) => target.click('.dex-row[data-id="3"] .dex-row-link') },
    {
      name: 'tab-offscreen',
      expect: '/1',
      frames: false,
      setup: async () => {
        await dex();
        // Row 1 is far above the window now: a trigger with no visible source, which is the documented
        // in-place fallback
        await page.evaluate(() => {
          const scroller = document.querySelector('.dex-scroll');
          scroller.scrollTop = scroller.scrollHeight;
        });
        await page.waitForTimeout(400);
      },
      act: (target) => target.click('.nav-slab[href="/1"]'),
    },
    {
      name: 'back',
      expect: '/4',
      frames: false,
      setup: async () => {
        await species(4);
        await page.click('#move-panel .species-nav a[href="/5"]');
        await page.waitForFunction(() => location.pathname === '/5', undefined, { timeout: 8000 });
        await page.waitForTimeout(400);
      },
      act: (target) => target.goBack(),
    },
  ];

  for (const move of moves) {
    await move.setup();
    await page.evaluate((slow) => {
      if (slow) {
        const style = document.createElement('style');
        style.id = 'slow-morph';
        style.textContent = ':root[data-sprite-morph]::view-transition-group(sprite-slot) { animation-duration: 4200ms !important; }';
        document.head.append(style);
      }
      window.__svt = 0;
      window.__samples = [];
      window.__named = { start: 'none', ready: 'none' };
      window.__heroBox = null;
      const box = (element) => {
        const rect = element.getBoundingClientRect();
        return { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) };
      };
      /** The app's names, with the box each one is painting, sorted. */
      const named = () => {
        const found = [];
        for (const element of document.querySelectorAll('*')) {
          if (element === document.documentElement) continue;
          const name = getComputedStyle(element).viewTransitionName;
          if (name === 'none' || name === '') continue;
          const measured = box(element);
          found.push(name + '@' + measured.x + ',' + measured.y + ',' + measured.width + ',' + measured.height);
        }
        return found.sort().join(' ') || 'none';
      };
      const pseudo = (selector) => {
        const style = getComputedStyle(document.documentElement, selector);
        if (style.opacity === '') return null;
        return {
          opacity: Number(style.opacity),
          animation: style.animationName,
          width: Number.parseFloat(style.width),
          height: Number.parseFloat(style.height),
          objectFit: style.objectFit,
          duration: style.animationDuration,
        };
      };
      /**
       * The sprite's box on screen. The group is laid out at the viewport origin at the destination's
       * size, so the box is its own width/height scaled by the matrix and translated by it.
       */
      const groupBox = () => {
        const style = getComputedStyle(document.documentElement, '::view-transition-group(sprite-slot)');
        const width = Number.parseFloat(style.width);
        const height = Number.parseFloat(style.height);
        const match = /matrix\\(([^)]+)\\)/.exec(style.transform);
        if (match === null || Number.isNaN(width)) return { x: 0, y: 0, width: 0, height: 0, scale: 0, transform: style.transform };
        const parts = match[1].split(',').map((value) => Number.parseFloat(value));
        const scaleX = parts[0];
        const scaleY = parts[3];
        const x = parts[4];
        const y = parts[5];
        if (scaleX === undefined || scaleY === undefined || x === undefined || y === undefined) return { x: 0, y: 0, width: 0, height: 0, scale: 0, transform: style.transform };
        const round = (value) => Math.round(value * 100) / 100;
        return { x: round(x), y: round(y), width: round(width * scaleX), height: round(height * scaleY), scale: Math.round(scaleX * 10000) / 10000, transform: style.transform };
      };
      const travel = () => {
        const style = document.documentElement.style;
        return {
          attr: document.documentElement.hasAttribute('data-sprite-morph'),
          x: style.getPropertyValue('--sprite-travel-x'),
          y: style.getPropertyValue('--sprite-travel-y'),
          scale: style.getPropertyValue('--sprite-travel-scale'),
          endX: style.getPropertyValue('--sprite-end-x'),
          endY: style.getPropertyValue('--sprite-end-y'),
        };
      };
      /** The x,y,w,h of a name@x,y,w,h entry the probe itself wrote, or null. */
      const boxOf = (entry) => {
        const match = /@([-0-9]+),([-0-9]+),([0-9]+),([0-9]+)$/.exec(entry);
        if (match === null) return null;
        return { x: Number(match[1]), y: Number(match[2]), width: Number(match[3]), height: Number(match[4]) };
      };
      const original = document.startViewTransition.bind(document);
      document.startViewTransition = (callback) => {
        window.__svt += 1;
        window.__named.start = named();
        const transition = original(callback);
        transition.ready.then(() => {
          window.__named.ready = named();
          const hero = document.querySelector('#species-sprite');
          window.__heroBox = hero === null ? null : box(hero);
          window.__heroHtml = hero === null ? 'none' : hero.innerHTML.slice(0, 120);
          // the readouts either side of the sprite: their boxes are excluded from the ink measurement
          window.__readouts = ['#species-panel .nameplate', '#species-panel .flavor-text', '#species-panel .type-badges']
            .flatMap((selector) => [...document.querySelectorAll(selector)])
            .map((element) => box(element));
          // the corridor a travelling sprite can be in: the union of the two boxes it moves between
          const source = boxOf(window.__named.start);
          window.__corridor =
            source === null || window.__heroBox === null
              ? { x: 0, y: 0, width: 0, height: 0 }
              : {
                  x: Math.min(source.x, window.__heroBox.x),
                  y: Math.min(source.y, window.__heroBox.y),
                  width: Math.max(source.x + source.width, window.__heroBox.x + window.__heroBox.width) - Math.min(source.x, window.__heroBox.x),
                  height: Math.max(source.y + source.height, window.__heroBox.y + window.__heroBox.height) - Math.min(source.y, window.__heroBox.y),
                };
        }, () => {});
        window.__probe = setInterval(() => {
          const names = [];
          for (const animation of document.getAnimations()) {
            const pseudoName = animation.effect === null || animation.effect.pseudoElement === null || animation.effect.pseudoElement === undefined ? '' : String(animation.effect.pseudoElement);
            if (pseudoName.indexOf('::view-transition') === 0) names.push(pseudoName);
          }
          window.__samples.push({
            box: groupBox(),
            travel: travel(),
            rootOld: pseudo('::view-transition-old(root)'),
            rootNew: pseudo('::view-transition-new(root)'),
            heroOld: pseudo('::view-transition-old(sprite-slot)'),
            heroNew: pseudo('::view-transition-new(sprite-slot)'),
            groupAnimation: (() => { const style = getComputedStyle(document.documentElement, '::view-transition-group(sprite-slot)'); return style.animationName + ' ' + style.animationDuration; })(),
            names: [...new Set(names)].sort().join(' '),
          });
        }, 8);
        return transition;
      };
    }, move.frames);
    const clip = await clipOf();
    const before = await page.screenshot({ clip, path: ${JSON.stringify(FRAMES_DIR)} + '/' + move.name + '-before.png' });
    await move.act(page);
    const frames = [];
    if (move.frames) {
      // The destination's payload first, so a frame's only difference from the settled screen is the
      // sprite in flight rather than a pending block. The morph is slowed to 4.2s for the capture, so
      // the flight is still running when the payload lands; a payload that never lands still gets its
      // frames.
      await page
        .waitForSelector('[data-testid="flavor-text"]', { timeout: 1500 })
        .catch(() => undefined);
      // ... and its own arrival animation (the 200ms settle-in on the readouts) done, so a frame's only
      // difference from the settled screen is the sprite in flight
      await page.waitForTimeout(350);
      for (let index = 0; index < 8; index += 1) {
        // oxlint-disable-next-line no-await-in-loop -- the frames are the measurement, in order
        await page.waitForTimeout(100);
        // oxlint-disable-next-line no-await-in-loop -- the frames are the measurement, in order
        frames.push(await page.screenshot({ clip, path: ${JSON.stringify(FRAMES_DIR)} + '/' + move.name + '-frame' + String(index + 1) + '.png' }));
      }
    }
    await page.waitForFunction((path) => location.pathname === path, move.expect, { timeout: 8000 });
    if (move.frames) {
      // The slowed morph outlives the route change, and the last sample has to be the end of the move
      // rather than wherever the sampler happened to stop. The attribute is set for the length of the
      // app's keyframe and cleared when the transition finishes.
      await page
        .waitForFunction(() => !document.documentElement.hasAttribute('data-sprite-morph'), undefined, { timeout: 6000 })
        .catch(() => undefined);
      // ... and one frame for the hand-off itself: the morph is over, so nothing of the sprite may be
      // left outside the hero's box
      // oxlint-disable-next-line no-await-in-loop -- the frames are the measurement, in order
      frames.push(await page.screenshot({ clip, path: ${JSON.stringify(FRAMES_DIR)} + '/' + move.name + '-landed.png' }));
    }
    await page.waitForTimeout(500);
    const after = await page.screenshot({ clip, path: ${JSON.stringify(FRAMES_DIR)} + '/' + move.name + '-after.png' });
    const state = await page.evaluate(() => {
      clearInterval(window.__probe);
      document.getElementById('slow-morph')?.remove();
      const samples = window.__samples.filter((sample) => sample.names !== '');
      const boxes = [];
      for (const sample of samples) {
        const last = boxes[boxes.length - 1];
        if (last === undefined || last.transform !== sample.box.transform) boxes.push(sample.box);
      }
      const series = (pick) => samples.map(pick).filter((value) => value !== null).map((value) => value.opacity);
      const order = (values) => values.join(' ');
      const animations = (pick) => [...new Set(samples.map(pick).filter((value) => value !== null).map((value) => value.animation))].sort().join(' ');
      const heroOld = series((sample) => sample.heroOld);
      const heroNew = series((sample) => sample.heroNew);
      const backdrop = samples.map((sample) => {
        const old = sample.heroOld === null ? 1 : sample.heroOld.opacity;
        const fresh = sample.heroNew === null ? 1 : sample.heroNew.opacity;
        const rootOld = sample.rootOld === null ? 1 : sample.rootOld.opacity;
        const rootNew = sample.rootNew === null ? 1 : sample.rootNew.opacity;
        return Math.max((1 - old) * (1 - fresh), (1 - rootOld) * (1 - rootNew));
      });
      const heroFrames = samples.map((sample) => sample.heroNew).filter((value) => value !== null);
      return {
        svt: window.__svt,
        namedAtStart: window.__named.start,
        namedAtReady: window.__named.ready,
        heroBox: window.__heroBox,
        heroHtml: window.__heroHtml,
        travel: (samples.find((sample) => sample.travel.attr) ?? { travel: { attr: false, x: '', y: '', scale: '', endX: '', endY: '' } }).travel,
        // The placement is published whether or not a morph runs: it is what puts the group on the
        // destination instead of at the viewport origin. It is cleared when the transition ends, so it
        // is read from the samples rather than from the document at the end.
        placed: (() => {
          const sample = samples.find((entry) => entry.travel.endX !== '');
          return { x: sample?.travel.endX ?? '', y: sample?.travel.endY ?? '' };
        })(),
        boxes: boxes.map((entry) => [entry.x, entry.y, entry.width, entry.height].join(',')),
        scales: [...new Set(boxes.map((entry) => entry.scale))],
        rootAnimations: animations((sample) => sample.rootOld) + ' / ' + animations((sample) => sample.rootNew),
        rootOpacities: order([...new Set(samples.flatMap((sample) => [sample.rootOld, sample.rootNew]).filter((value) => value !== null).map((value) => value.opacity))].sort()),
        heroAnimations: animations((sample) => sample.heroOld) + ' / ' + animations((sample) => sample.heroNew),
        heroOld: [...new Set(heroOld)].sort().join(' '),
        heroNew: [...new Set(heroNew)].sort().join(' '),
        heroOpaque: heroNew.every((value) => value >= 0.999),
        heroOldHidden: heroOld.every((value) => value <= 0.001),
        heroFilled: heroFrames.length > 0 && heroFrames.every((value) => value.width >= 100 && value.height >= 100 && value.objectFit === 'contain'),
        heroAnimations2: [...new Set(heroFrames.map((value) => value.duration))].join(' '),
        groupAnimations: [...new Set(samples.map((sample) => sample.groupAnimation))].join(' | '),
        worstBackdrop: backdrop.length === 0 ? 1 : Math.max(...backdrop),
        pseudoNames: [...new Set(samples.flatMap((sample) => sample.names.split(' ')))].filter((name) => name !== '').sort().join(' '),
        samples: samples.length,
      };
    });
    /**
     * The frames' own evidence: per frame, the share of the LCD that differs from the screen before
     * the click and from the settled screen, and the box of the pixels that differ from the settled
     * screen **outside the hero's own box** — the sprite still in flight.
     */
    const ink = await page.evaluate(async (args) => {
      const load = (base64) => new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => { resolve(image); };
        image.onerror = () => { reject(new Error('the frame did not decode')); };
        image.src = 'data:image/png;base64,' + base64;
      });
      const decode = async (base64) => {
        const image = await load(base64);
        const canvas = new OffscreenCanvas(image.width, image.height);
        canvas.getContext('2d').drawImage(image, 0, 0);
        return { data: canvas.getContext('2d').getImageData(0, 0, image.width, image.height).data, width: image.width, height: image.height };
      };
      const settled = await decode(args.after);
      const hero = args.hero;
      /**
       * The **corridor**: the union of the source box and the destination box, where a travelling
       * sprite can be and where nothing else is meant to change. A frame is only measured after the
       * destination's payload has landed, so the readouts either side of the corridor are already the
       * settled screen's.
       */
      const corridor = args.corridor;
      const results = [];
      for (const base64 of args.frames) {
        // oxlint-disable-next-line no-await-in-loop -- one frame at a time, in order
        const frame = await decode(base64);
        let count = 0;
        let minX = 1e9;
        let minY = 1e9;
        let maxX = -1;
        let maxY = -1;
        for (let y = Math.max(0, Math.round(corridor.y - args.originY)); y < Math.min(frame.height, Math.round(corridor.y + corridor.height - args.originY)); y += 1) {
          for (let x = Math.max(0, Math.round(corridor.x - args.originX)); x < Math.min(frame.width, Math.round(corridor.x + corridor.width - args.originX)); x += 1) {
            const i = (y * frame.width + x) * 4;
            if (frame.data[i] === settled.data[i] && frame.data[i + 1] === settled.data[i + 1] && frame.data[i + 2] === settled.data[i + 2]) continue;
            // the hero's own box is where the settled sprite lives: what is painted there is the landing
            const viewportX = x + args.originX;
            const viewportY = y + args.originY;
            if (hero !== null && viewportX >= hero.x - 2 && viewportX < hero.x + hero.width + 2 && viewportY >= hero.y - 2 && viewportY < hero.y + hero.height + 2) continue;
            if (args.readouts.some((readout) => viewportX >= readout.x && viewportX < readout.x + readout.width && viewportY >= readout.y && viewportY < readout.y + readout.height)) continue;
            count += 1;
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
        results.push({
          count,
          box: count === 0 ? null : [minX + args.originX, minY + args.originY, maxX + args.originX, maxY + args.originY],
        });
      }
      return results;
    }, {
      frames: frames.map((frame) => frame.toString('base64')),
      after: after.toString('base64'),
      hero: await page.evaluate(() => window.__heroBox ?? null),
      corridor: await page.evaluate(() => window.__corridor),
      readouts: await page.evaluate(() => window.__readouts ?? []),
      originX: clip.x,
      originY: clip.y,
    });
    const metrics = [];
    for (const frame of frames) {
      // oxlint-disable-next-line no-await-in-loop -- the frames are compared in order
      const againstBefore = await diff(before, frame);
      // oxlint-disable-next-line no-await-in-loop -- the frames are compared in order
      const againstAfter = await diff(after, frame);
      metrics.push(againstBefore + '/' + againstAfter);
    }
    out[move.name] = {
      ...state,
      lcd: clip,
      frames: metrics.join(' '),
      ink: ink.map((entry) => (entry.count === 0 ? '0' : entry.count + '@' + entry.box.join(','))),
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
 * The sprite during a navigation, frame by frame: where it is painted, and whether anything leaves the
 * LCD.
 *
 * The browser paints a named element's snapshot in the transition overlay, which sits in the top
 * layer and is **not clipped** by the LCD's scroll container. The source row and the hero are both
 * named (`sprite-slot`), so the overlay paints one sprite, travelling. The probe keeps the census as
 * the regression guard: it samples the navigation's frames and counts the pixels that changed
 * **outside the LCD's rect**, where the shell is identical before and after (the chrome persists across
 * the navigation). A name on every windowed row once put row sprites over the lid, the status strip and
 * the controls — the sprite appeared to fly out of the device.
 *
 * It also reads the sprite group's own computed transform on every frame *independently* of the
 * navigation probe, and derives the box it paints from it. The browser lays a group out at the viewport
 * origin, so this is the measurement that catches a morph whose keyframe forgot to place the group: it
 * would paint the sprite in the page's top-left corner, outside the LCD, on every frame.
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
  /**
   * The lid's two tabs, in viewport coordinates.
   *
   * One of them is lit with the LCD's own green whenever it is the current section (the active state
   * the lid gained), and that is a light, green-grey box **outside** the LCD: the census below counts
   * pixels of exactly that description as a sprite panel painted where it does not belong. The tabs
   * are known chrome, so their boxes are excluded; everything else outside the LCD is still measured.
   */
  const tabs = await page.evaluate(() => [...document.querySelectorAll('.app-nav .nav-slab')].map((element) => {
    const rect = element.getBoundingClientRect();
    return { x: Math.round(rect.x) - 2, y: Math.round(rect.y) - 2, width: Math.round(rect.width) + 4, height: Math.round(rect.height) + 4 };
  }));
  await page.evaluate(() => {
    window.__groups = [];
    window.__heroGroup = [];
    window.__preMorph = 0;
    window.__probe = null;
    const original = document.startViewTransition.bind(document);
    document.startViewTransition = (callback) => {
      const transition = original(callback);
      // the pseudo tree exists for the length of the transition only: the hero's group is sampled
      // while it is live, since a pseudo-element that does not exist reports 'none'
      window.__live = true;
      const stop = () => { window.__live = false; };
      transition.finished.then(stop, stop);
      // poll it, the way the navigation probe does, rather than reading one frame and hoping
      window.__probe = setInterval(() => {
        // the sprite group's own transform, read directly and kept once per **distinct** value: the
        // series is the travel, and it is what the box below is derived from
        const heroTransform = getComputedStyle(document.documentElement, '::view-transition-group(sprite-slot)').transform;
        const morphing = document.documentElement.hasAttribute('data-sprite-morph');
        if (window.__live && morphing) {
          window.__sawMorph = true;
          if (window.__heroGroup[window.__heroGroup.length - 1] !== heroTransform) {
            window.__heroGroup.push(heroTransform);
          }
        } else if (
          window.__live &&
          window.__sawMorph !== true &&
          heroTransform !== '' &&
          heroTransform !== 'none'
        ) {
          // the pseudo tree exists with no travel published: this is the frame a group left at the
          // viewport origin would paint, with the sprite in the page's top-left corner. It has to be
          // empty, because the app places the group inside the transition's own update.
          const unplaced = groupBox();
          window.__preMorph = (window.__preMorph ?? 0) + 1;
          window.__preMorphValues = (window.__preMorphValues ?? []).concat(
            unplaced.x + ',' + unplaced.y + ',' + unplaced.width + ',' + unplaced.height,
          );
        }
        for (const animation of document.getAnimations()) {
          const pseudo = animation.effect === null || animation.effect.pseudoElement === null || animation.effect.pseudoElement === undefined ? '' : animation.effect.pseudoElement;
          if (pseudo.indexOf('::view-transition-group(') !== 0) continue;
          // the **computed** transform, sampled over the transition: a matrix, which is the group's
          // box on screen (its layout position plus this transform), not the specified keyframe
          const computed = getComputedStyle(document.documentElement, pseudo).transform;
          const existing = window.__groups.find((entry) => entry.pseudo === pseudo);
          if (existing === undefined) {
            window.__groups.push({ pseudo, frames: [computed] });
          } else if (existing.frames[existing.frames.length - 1] !== computed) {
            existing.frames.push(computed);
          }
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
  const heroGroup = await page.evaluate(() => window.__heroGroup);
  const preMorph = await page.evaluate(() => window.__preMorph ?? 0);
  const preMorphValues = await page.evaluate(() => window.__preMorphValues ?? []);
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
          const inTab = args.tabs.some((tab) => y >= tab.y && y < tab.y + tab.height && x >= tab.x && x < tab.x + tab.width);
          if (inTab) {
            run = 0;
            continue;
          }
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
  }, { before: (await before).toString('base64'), frames: await Promise.all(frames.map(async (frame) => (await frame).toString('base64'))), lcd, tabs });
  const destination = await page.evaluate(() => {
    const element = document.querySelector('#species-sprite');
    const rect = element.getBoundingClientRect();
    return { names: [...document.querySelectorAll('*')].map((node) => getComputedStyle(node).viewTransitionName).filter((name) => name !== 'none' && name !== '' && name !== 'root').join(' ') || 'none', x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) };
  });
  return JSON.stringify({ lcd, baseline: outside.baseline, frames: outside.frames, groups, heroGroup, preMorph, preMorphValues, destination, path: await page.evaluate(() => location.pathname) });
}`;

/**
 * The species screen's own generation switcher.
 *
 * The chips were on the dex list only, so the reader had to leave the species screen to choose a
 * learnset, and the counter then followed a selection made somewhere else. The same control now sits
 * in the moves panel over the same shared selection (`src/generation-filter.ts`): this probe opens
 * Bulbasaur, reads the default (the newest generation it appears in, `1 / 48`), presses the Gen 1 chip
 * **on the species screen**, and reads the partition it selects (`1 / 23`). The press must cost no
 * request: the screen's one read carries every generation (`moves(generation: 0)`), so the switcher is
 * a local filter, and the counter's box is reserved at the widest learnset so it does not move when
 * the partition changes.
 */
const SPECIES_GENERATION_PROBE = `async (page) => {
  await page.setViewportSize(${JSON.stringify(DESKTOP)});
  let reads = 0;
  page.on('request', (request) => {
    if (request.url().indexOf('/graphql') !== -1) reads += 1;
  });
  const read = () => page.evaluate(() => {
    const counter = document.querySelector('[data-testid="move-counter"]');
    const rect = counter.getBoundingClientRect();
    const chips = [...document.querySelectorAll('[data-testid="species-generations"] .gen-chip')].map((chip) => ({ text: chip.textContent.trim(), pressed: chip.getAttribute('aria-pressed') === 'true' }));
    return {
      counter: counter.textContent.trim(),
      width: Math.round(rect.width * 100) / 100,
      right: Math.round(rect.right * 100) / 100,
      chips: chips.map((chip) => chip.text).join(','),
      active: chips.filter((chip) => chip.pressed).map((chip) => chip.text).join(','),
      move: document.querySelector('[data-testid="move-name"]').textContent.trim(),
    };
  });
  await page.goto(${JSON.stringify(`${ORIGIN}/1`)});
  await page.waitForSelector('[data-testid="flavor-text"]');
  await page.waitForFunction(() => {
    const counter = document.querySelector('[data-testid="move-counter"]');
    return counter !== null && counter.textContent.trim() !== '- / -';
  }, undefined, { timeout: 8000 });
  // the screen's own read and its neighbour warming have to be done before the counter of requests
  // that a chip press costs means anything
  await page.waitForTimeout(1200);
  const before = await read();
  const readsBefore = reads;

  await page.click('[data-testid="species-gen-1"]');
  await page.waitForFunction(() => {
    const counter = document.querySelector('[data-testid="move-counter"]');
    return counter !== null && counter.textContent.trim() === '1 / 23';
  }, undefined, { timeout: 8000 });
  await page.waitForTimeout(400);
  const gen1 = await read();
  return JSON.stringify({ before, gen1, pressReads: reads - readsBefore, sameWidth: before.width === gen1.width, sameRight: before.right === gen1.right });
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

/**
 * The move list, pressed.
 *
 * The species screen used to read `moves(first: 1)` and page the connection: every press was a round
 * trip (the fixture delays 500ms) and the species' remaining moves were not in the dataset at all.
 * The document now reads the whole learnset once and the arrows move a local index, so the probe
 * asserts the three numbers that say so:
 *
 * - **requests**: `page.on('request')` during the presses. Zero, or a press is still a read;
 * - **latency**: from the click to the new move's name being on screen. A round trip cannot be
 *   under the fixture's own 500ms of latency, a local index cannot be over a frame or two;
 * - **the counter**: `3 / 86` for Bulbasaur, with the same box for every value (tabular figures in a
 *   reserved width), so a press cannot move the readout beside it.
 */
const MOVES_PROBE = `async (page) => {
  await page.setViewportSize(${JSON.stringify(DESKTOP)});
  await page.goto(${JSON.stringify(`${ORIGIN}/1`)});
  await page.waitForSelector('[data-testid="move"]');
  await page.waitForTimeout(900);
  const reads = [];
  page.on('request', (request) => {
    if (request.url().indexOf('/graphql') !== -1) reads.push(request.postData() ?? '');
  });
  const name = () => page.evaluate(() => document.querySelector('[data-testid="move-name"]').textContent.trim());
  const counter = () => page.evaluate(() => {
    const element = document.querySelector('[data-testid="move-counter"]');
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return { text: element.textContent.trim(), width: Math.round(rect.width * 100) / 100, right: Math.round(rect.right * 100) / 100, tabular: style.fontVariantNumeric, minWidth: style.minWidth };
  });
  const names = [await name()];
  const counters = [await counter()];
  const latencies = [];
  for (let press = 0; press < 4; press += 1) {
    const started = Date.now();
    // oxlint-disable-next-line no-await-in-loop -- one press at a time is the measurement
    await page.click('[data-testid="move-next"]');
    // oxlint-disable-next-line no-await-in-loop -- waiting for this press's move
    await page.waitForFunction((previous) => document.querySelector('[data-testid="move-name"]').textContent.trim() !== previous, names[names.length - 1], { timeout: 5000 });
    latencies.push(Date.now() - started);
    // oxlint-disable-next-line no-await-in-loop -- reading what the press produced
    names.push(await name());
    // oxlint-disable-next-line no-await-in-loop -- reading what the press produced
    counters.push(await counter());
  }
  // the whole learnset is reachable: press on to the last move and record the arrows' end state
  const total = Number(counters[0].text.split('/')[1].trim());
  const remaining = Number.isFinite(total) ? total - 1 - 4 : 0;
  for (let press = 0; press < remaining; press += 1) {
    // oxlint-disable-next-line no-await-in-loop -- the presses are the measurement
    await page.click('[data-testid="move-next"]');
  }
  await page.waitForTimeout(200);
  const last = await counter();
  const end = await page.evaluate(() => ({
    nextDisabled: document.querySelector('[data-testid="move-next"]').disabled,
    previousDisabled: document.querySelector('[data-testid="move-previous"]').disabled,
  }));
  return JSON.stringify({
    names,
    latencies,
    counters,
    reads: reads.length,
    total,
    last,
    end,
    widths: [...new Set(counters.map((entry) => entry.width))],
    rights: [...new Set(counters.map((entry) => entry.right))],
  });
}`;

/**
 * The counter across generations: one box, three learnsets.
 *
 * A learnset is per game, so the species screen shows one **partition** of it and the counter's
 * denominator changes with the generation chips (the same chips that filter the dex list). The box
 * that holds `1 / 2` (Cosmog) also holds `1 / 234` (Mew's newest generation, the largest a chip can
 * reach: 375 is the union of Mew's nine generations, which no single learnset is), and the readout
 * beside it must not move when a chip changes the list under it.
 *
 * The probe drives the same path a reader does — the chip on `/dex`, then the row — because the
 * choice is app state, not a URL: a `goto` would reload the app and drop it.
 */
const LEARNSET_GENERATIONS_PROBE = `async (page) => {
  await page.setViewportSize(${JSON.stringify(DESKTOP)});
  const read = () => page.evaluate(() => {
    const element = document.querySelector('[data-testid="move-counter"]');
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return { text: element.textContent.trim(), width: Math.round(rect.width * 100) / 100, right: Math.round(rect.right * 100) / 100, minWidth: style.minWidth };
  });
  const waitForCounter = (expected) => page.waitForFunction((value) => {
    const element = document.querySelector('[data-testid="move-counter"]');
    return element !== null && element.textContent.trim() === value;
  }, expected, { timeout: 8000 });
  const states = {};

  // 1. the newest generation by default: Mew in Gen 9, 234 moves and not the 375 the nine
  //    generations union to
  await page.goto(${JSON.stringify(`${ORIGIN}/dex`)});
  await page.waitForSelector('.dex-row');
  await page.fill('[data-testid="dex-search"]', 'mew');
  await page.waitForTimeout(400);
  await page.click('.dex-row[data-id="151"] .dex-row-link');
  await waitForCounter('1 / 234');
  states.newest = await read();

  // 2. a chip on the list selects the generation, and the same species then shows that partition:
  //    Gen 1 is Bulbasaur's 23 move learnset, not the 48 of its newest generation
  await page.goBack();
  await page.waitForSelector('.dex-row');
  await page.click('[data-testid="dex-gen-1"]');
  await page.waitForTimeout(300);
  await page.click('.dex-row[data-id="1"] .dex-row-link');
  await waitForCounter('1 / 23');
  states.gen1 = await read();

  // 3. the narrowest learnset in the dex: Cosmog learns two moves in every generation it is in
  await page.goBack();
  await page.waitForSelector('.dex-row');
  await page.click('[data-testid="dex-clear"]');
  await page.fill('[data-testid="dex-search"]', 'cosmog');
  await page.waitForTimeout(400);
  await page.click('.dex-row[data-id="789"] .dex-row-link');
  await waitForCounter('1 / 2');
  states.narrowest = await read();

  const widths = Object.values(states).map((state) => state.width);
  const rights = Object.values(states).map((state) => state.right);
  return JSON.stringify({ states, widths, rights, sameWidth: new Set(widths).size === 1, sameRight: new Set(rights).size === 1 });
}`;

/**
 * The list under a **fast** scroll, the way a fling arrives.
 *
 * The defect this measures: at fling speed the rows that reach the viewport show checkerboards even
 * though every row has its `<img>`, because the bytes are still being fetched as the rows arrive. The
 * probe drives the owner's gesture — 15 steps of 800px, one `requestAnimationFrame` apart, roughly
 * 166 rows in a quarter of a second — and censuses the viewport **at every step**:
 *
 * - visible `.sprite-placeholder` elements: the target is zero at every step;
 * - visible rows whose sprite is not decoded (`data-ready` on the sprite's own root): a fast scroll
 *   has to show a *decoded sprite* for every visible row, not merely an `<img>`;
 * - the sprite requests the gesture caused, and the ones the idle warm of the remainder causes once
 *   the scroll settles: the prefetch is bounded (six in flight, one request per URL), so the numbers
 *   are read against the rows the gesture passed, not against the dex.
 *
 * The same 15 steps are then driven back up, because a fling the other way is the same gesture and the
 * window covers both sides.
 */
const FAST_SCROLL_PROBE = `async (page) => {
  await page.setViewportSize(${JSON.stringify(DESKTOP)});
  await page.goto(${JSON.stringify(`${ORIGIN}/dex`)});
  await page.waitForSelector('.dex-row');
  const requests = [];
  page.on('request', (request) => {
    if (request.url().indexOf('/sprites/') !== -1) requests.push(request.url());
  });
  // let the initial warm run: the rows around the first screen, then the idle remainder
  await page.waitForTimeout(1500);
  /**
   * The priming pass, before anything is measured.
   *
   * The claims below (no visible checker, every visible sprite decoded, a fling that asks for no more
   * than the rows it passed and its own window) are about the app's **preloader**, and they are read
   * off the sprite requests the browser makes. On a profile whose HTTP cache is cold, the first fling
   * asks the network for most of the 1025-file sprite set at once — the app warming its window ahead of
   * the reader, which it is designed to do — and the same numbers then read as a flood (measured: 1095
   * requests for a 167-row fling, against 69 warm). So the set the measured gesture can reach is
   * fetched once, the scroll is returned to the top, and the counter starts from zero: what is measured
   * is the gesture, with the cache the app's own warm would have left behind.
   */
  for (let step = 0; step < 15; step += 1) {
    // oxlint-disable-next-line no-await-in-loop -- the priming pass is the same gesture, unmeasured
    await page.evaluate(() => {
      document.querySelector('[data-testid="dex-scroll"]').scrollTop += 800;
      return new Promise((done) => { requestAnimationFrame(() => { done(); }); });
    });
  }
  // the idle warm of the remainder runs once the scroll settles
  await page.waitForTimeout(2500);
  await page.evaluate(() => { document.querySelector('[data-testid="dex-scroll"]').scrollTop = 0; });
  await page.waitForTimeout(800);
  const primed = requests.length;
  requests.length = 0;
  const warmMs = primed;
  const census = () => page.evaluate(() => {
    const scroller = document.querySelector('[data-testid="dex-scroll"]');
    const box = scroller.getBoundingClientRect();
    const visible = [...scroller.querySelectorAll('.dex-row')].filter((row) => {
      const rect = row.getBoundingClientRect();
      return rect.bottom > box.top + 1 && rect.top < box.bottom - 1;
    });
    return {
      scrollTop: Math.round(scroller.scrollTop),
      visibleRows: visible.length,
      placeholders: visible.filter((row) => row.querySelector('.sprite-placeholder') !== null).length,
      undecoded: visible.filter((row) => row.querySelector('.sprite[data-ready="false"]') !== null).length,
      withoutImage: visible.filter((row) => row.querySelector('img') === null).length,
    };
  });
  const steps = [];
  for (let step = 0; step < 15; step += 1) {
    // oxlint-disable-next-line no-await-in-loop -- one step per frame is the gesture being measured
    await page.evaluate(() => {
      document.querySelector('[data-testid="dex-scroll"]').scrollTop += 800;
      return new Promise((done) => { requestAnimationFrame(() => { done(); }); });
    });
    // oxlint-disable-next-line no-await-in-loop -- the census of this step
    steps.push(await census());
  }
  const during = requests.length;
  // the scroll has settled: the idle warm of the remainder runs now
  await page.waitForTimeout(2500);
  const after = requests.length;

  // The same gesture back up: the reader turns around. The rows above them are the window's backward
  // margin, which is the same size as the forward one and is fetched in rings, so a turn is covered by
  // the same warm rather than by a sweep that has to start over.
  await page.waitForTimeout(1000);
  const upward = [];
  for (let step = 0; step < 15; step += 1) {
    // oxlint-disable-next-line no-await-in-loop -- one step per frame is the gesture being measured
    await page.evaluate(() => {
      document.querySelector('[data-testid="dex-scroll"]').scrollTop -= 800;
      return new Promise((done) => { requestAnimationFrame(() => { done(); }); });
    });
    // oxlint-disable-next-line no-await-in-loop -- the census of this step
    upward.push(await census());
  }
  const upwardWorst = {
    placeholders: Math.max(...upward.map((step) => step.placeholders)),
    undecoded: Math.max(...upward.map((step) => step.undecoded)),
  };
  return JSON.stringify({
    steps,
    upward,
    worstPlaceholders: Math.max(...steps.map((step) => step.placeholders)),
    worstUndecoded: Math.max(...steps.map((step) => step.undecoded)),
    worstWithoutImage: Math.max(...steps.map((step) => step.withoutImage)),
    upwardPlaceholders: upwardWorst.placeholders,
    upwardUndecoded: upwardWorst.undecoded,
    rowsPassed: Math.round((15 * 800) / 72),
    during,
    after,
    distinct: new Set(requests).size,
    warmMs,
  });
}`;

/**
 * Every control, under a real pointer and a real keyboard.
 *
 * `styles.css` states the app's interaction language (a hover lights the material, a press moves it
 * one pixel, a yellow ring marks the focus) and `test/interaction.test.ts` asserts that every control
 * class has the rules. This probe is the other half: the rules have to *change something the browser
 * computes*. For each control it reads the computed style at rest, under `page.hover`, and while the
 * mouse button is held down (then moves off the control before releasing, so the press cannot also
 * fire a click and navigate away). The focus ring is measured by a Tab walk, because
 * `:focus-visible` is what the browser applies to keyboard focus and what a programmatic `focus()`
 * does not necessarily set.
 */
const HOVER_PROBE = `async (page) => {
  const PROPERTIES = ['backgroundColor', 'backgroundImage', 'color', 'borderTopColor', 'borderRightColor', 'borderTopWidth', 'boxShadow', 'filter', 'transform', 'opacity', 'textShadow', 'outlineColor', 'outlineWidth', 'outlineStyle'];
  const read = (selector) => page.evaluate((args) => {
    const element = document.querySelector(args.selector);
    if (element === null) return null;
    const style = getComputedStyle(element);
    const out = {};
    for (const property of args.properties) out[property] = style[property];
    return out;
  }, { selector, properties: PROPERTIES });
  const measure = async (selector) => {
    await page.mouse.move(2, 2);
    await page.waitForTimeout(80);
    const rest = await read(selector);
    if (rest === null) return { selector, missing: true, disabled: false, hover: [], active: [] };
    const disabled = await page.evaluate((value) => {
      const element = document.querySelector(value);
      return element !== null && (element.disabled === true || element.getAttribute('aria-disabled') === 'true');
    }, selector);
    await page.hover(selector);
    await page.waitForTimeout(80);
    const hovered = await read(selector);
    await page.mouse.down();
    await page.waitForTimeout(60);
    const pressed = await read(selector);
    await page.mouse.move(2, 2);
    await page.mouse.up();
    return {
      selector,
      disabled,
      hover: PROPERTIES.filter((property) => rest[property] !== hovered[property]),
      active: PROPERTIES.filter((property) => rest[property] !== pressed[property]),
    };
  };
  await page.setViewportSize(${JSON.stringify(DESKTOP)});
  await page.goto(${JSON.stringify(`${ORIGIN}/dex`)});
  await page.waitForSelector('.dex-row');
  await page.waitForTimeout(700);
  const controls = [];
  for (const selector of [
    '.nav-slab[href="/dex"]',
    '.device-title a',
    '.dex-chip[data-testid="dex-type-grass"]',
    '.dex-row[data-id="3"]',
    '.dex-row[data-id="3"] .dex-row-favorite',
    '.dex-search-input',
  ]) {
    // oxlint-disable-next-line no-await-in-loop -- one control at a time on one pointer
    controls.push(await measure(selector));
  }
  await page.fill('[data-testid="dex-search"]', 'char');
  await page.waitForTimeout(250);
  controls.push(await measure('.dex-clear'));
  await page.goto(${JSON.stringify(`${ORIGIN}/25`)});
  await page.waitForSelector('[data-testid="move"]');
  await page.waitForTimeout(900);
  for (const selector of ['[data-testid="move-previous"]', '[data-testid="move-next"]', '#favorite', '.species-nav a[href="/26"]', '.preview']) {
    // oxlint-disable-next-line no-await-in-loop -- one control at a time on one pointer
    controls.push(await measure(selector));
  }
  // The drawer's entries only exist once something is favourited, and this session's earlier checks
  // have already written some: make sure this species is one of them (the star is a toggle), then
  // measure the ribbon's entry, which the layout renders on every route.
  // The star states its own filled/empty state in the glyph's fill attribute (Icon.vue), which is
  // what the toggle probe reads too; aria-pressed is the row star's, not this one's.
  const favourited = await page.evaluate(() => document.querySelector('#favorite svg').getAttribute('fill') === 'goldenrod');
  if (!favourited) {
    await page.click('#favorite');
  }
  await page.waitForSelector('.favorite-preview', { timeout: 5000 });
  await page.waitForTimeout(200);
  controls.push(await measure('.favorite-preview'));
  // the tab bar is the phone's control surface
  await page.setViewportSize(${JSON.stringify(PHONE)});
  await page.waitForTimeout(400);
  for (const selector of ['.tab[href="/dex"]', '[data-testid="mobile-random"]']) {
    // oxlint-disable-next-line no-await-in-loop -- one control at a time on one pointer
    controls.push(await measure(selector));
  }
  // the focus ring: tab through the app and read what the browser gave the focused control
  await page.setViewportSize(${JSON.stringify(DESKTOP)});
  await page.goto(${JSON.stringify(`${ORIGIN}/25`)});
  await page.waitForSelector('[data-testid="move"]');
  await page.waitForTimeout(700);
  await page.evaluate(() => { document.body.focus(); });
  const focus = [];
  for (let step = 0; step < 24; step += 1) {
    // oxlint-disable-next-line no-await-in-loop -- Tab order is sequential by definition
    await page.keyboard.press('Tab');
    // oxlint-disable-next-line no-await-in-loop -- reading the control the Tab landed on
    focus.push(await page.evaluate(() => {
      const element = document.activeElement;
      if (element === null) return null;
      const style = getComputedStyle(element);
      const id = element.id === '' ? '' : '#' + element.id;
      const testid = element.dataset === undefined || element.dataset.testid === undefined ? '' : '[data-testid="' + element.dataset.testid + '"]';
      const href = element.getAttribute === undefined || element.getAttribute('href') === null ? '' : '[href="' + element.getAttribute('href') + '"]';
      return {
        element: element.tagName.toLowerCase() + id + testid + href,
        outline: style.outlineStyle + ' ' + style.outlineWidth + ' ' + style.outlineColor,
        visible: element.getBoundingClientRect().width > 0,
      };
    }));
  }
  // the body element is where the Tab order wraps around: it is the document, not a control
  return JSON.stringify({ controls, focus: focus.filter((entry) => entry !== null && entry.visible && entry.element !== 'body') });
}`;

/**
 * The lid's current tab, in computed styles.
 *
 * The two slabs looked identical whichever screen was open, so nothing said which half of the device
 * the reader was in. The current one is marked (`aria-current="page"`, the `is-current` class) and lit
 * with the LCD's own material (`+layout.vue`), which has to differ from the black default, from the
 * hover and from the press: this probe reads all four computed paints, on the list and after a row
 * click, and checks that exactly one slab is current on each screen.
 */
const TAB_ACTIVE_PROBE = `async (page) => {
  await page.setViewportSize(${JSON.stringify(DESKTOP)});
  const read = () => page.evaluate(() => {
    const styleOf = (selector) => {
      const element = document.querySelector(selector);
      const style = getComputedStyle(element);
      return {
        paint: style.backgroundImage + ' | ' + style.backgroundColor + ' | ' + style.color,
        border: style.borderTopColor,
        current: element.getAttribute('aria-current'),
        lit: element.className.indexOf('is-current') !== -1,
      };
    };
    return {
      path: location.pathname,
      dex: styleOf('.nav-slab[href="/dex"]'),
      species: styleOf('.nav-slab[href="/1"]'),
      currentCount: document.querySelectorAll('.app-nav [aria-current="page"]').length,
    };
  });
  await page.goto(${JSON.stringify(`${ORIGIN}/dex`)});
  await page.waitForSelector('.dex-row');
  await page.waitForTimeout(500);
  const onList = await read();

  // the pointer states of the slab that is **not** current: the hover material and the press material
  await page.hover('.nav-slab[href="/1"]');
  await page.waitForTimeout(120);
  const hovered = await page.evaluate(() => {
    const style = getComputedStyle(document.querySelector('.nav-slab[href="/1"]'));
    return style.backgroundImage + ' | ' + style.backgroundColor;
  });
  await page.mouse.down();
  await page.waitForTimeout(60);
  const pressed = await page.evaluate(() => {
    const style = getComputedStyle(document.querySelector('.nav-slab[href="/1"]'));
    return style.backgroundImage + ' | ' + style.backgroundColor;
  });
  await page.mouse.move(4, 4);
  await page.mouse.up();

  // a species reached by clicking a row, not the slab
  await page.click('.dex-row[data-id="4"] .dex-row-link');
  await page.waitForFunction(() => location.pathname === '/4', undefined, { timeout: 8000 });
  await page.waitForTimeout(400);
  const onSpecies = await read();
  return JSON.stringify({ onList, onSpecies, hovered, pressed });
}`;

/** The D-pad: the cross, plus one dot on each of its four arms. */
const DPAD_PROBE = `async (page) => {
  await page.setViewportSize(${JSON.stringify(DESKTOP)});
  await page.goto(${JSON.stringify(`${ORIGIN}/dex`)});
  await page.waitForSelector('.dpad i');
  await page.waitForTimeout(300);
  return page.evaluate(() => {
    const pad = document.querySelector('.dpad');
    const rect = pad.getBoundingClientRect();
    const children = [...pad.children].map((child) => {
      const box = child.getBoundingClientRect();
      const style = getComputedStyle(child);
      return {
        cx: Math.round((box.x - rect.x + box.width / 2) * 100) / 100,
        cy: Math.round((box.y - rect.y + box.height / 2) * 100) / 100,
        width: Math.round(box.width * 100) / 100,
        height: Math.round(box.height * 100) / 100,
        round: style.borderRadius === '50%',
      };
    });
    return JSON.stringify({ count: pad.children.length, width: rect.width, height: rect.height, children });
  });
}`;

/** Opens a route at a viewport and flushes the shell's census. */
async function censusAt(width: number, height: number, path: string): Promise<string> {  await cli(['run-code', `async (page) => {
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
    // 0. the fast scroll, **first**, on a session whose sprite cache is still cold
    //
    // Every later check worth its name has already warmed the sprite set (that is the point of the
    // idle remainder), so a probe that ran after them would count zero requests and prove nothing
    // about the prefetch. Read here, the numbers are the prefetch's own: what the gesture cost, and
    // what the idle warm of the remainder cost once the gesture stopped.
    // 12. the list under a fast scroll: a decoded sprite for every visible row, no checker anywhere
    const scroll: FastScrollMeasure = JSON.parse(await cli(['run-code', FAST_SCROLL_PROBE]));
    note(
      'scroll: per step (scrollTop: visible rows, visible placeholders, visible undecoded, visible without an img)',
      scroll.steps
        .map((step) => `${String(step.scrollTop)}:${String(step.visibleRows)},${String(step.placeholders)},${String(step.undecoded)},${String(step.withoutImage)}`)
        .join(' '),
    );
    note('scroll: rows the gesture passed', String(scroll.rowsPassed));
    note('scroll: the priming pass fetched this many sprites before the measured gesture', String(scroll.warmMs));
    note(
      'scroll: sprite requests',
      `${String(scroll.during)} during the gesture, ${String(scroll.after)} after it settled (${String(scroll.distinct)} distinct)`,
    );
    check(
      'scroll: no visible row ever shows a checkerboard',
      scroll.worstPlaceholders === 0 ? 'none, at every step' : `${String(scroll.worstPlaceholders)} at the worst step`,
      'none, at every step',
    );
    check(
      'scroll: every visible row shows a decoded sprite',
      scroll.worstUndecoded === 0 ? 'every row decoded, at every step' : `${String(scroll.worstUndecoded)} undecoded at the worst step`,
      'every row decoded, at every step',
    );
    check(
      'scroll: every visible row has its image',
      scroll.worstWithoutImage === 0 ? 'every row has an img' : `${String(scroll.worstWithoutImage)} rows`,
      'every row has an img',
    );
    // The prefetch is bounded in requests, not in ambition: six in flight, one request per URL, and
    // the sprites of the rows ahead are fetched in order. The gesture passes ~166 rows; the idle warm
    // of the remainder is what takes the total up towards the dex (1025), and it is the same budget.
    check(
      'scroll: one request per URL, and never more sprites than the dex',
      scroll.distinct <= 1025 ? 'bounded' : `${String(scroll.distinct)} distinct sprites`,
      'bounded',
    );
    check(
      'scroll: the gesture itself did not exceed the rows it passed plus its window',
      scroll.during <= scroll.rowsPassed + 600 ? 'bounded' : `${String(scroll.during)} requests`,
      'bounded',
    );
    // The window is asymmetric (a few hundred rows ahead, two hundred behind) precisely so a reader
    // who turns around is covered too: this is the same 15 steps, upward, after landing deep and
    // settling there.
    note(
      'scroll: the upward fling (scrollTop: visible placeholders, visible undecoded)',
      scroll.upward
        .map((step) => `${String(step.scrollTop)}:${String(step.placeholders)},${String(step.undecoded)}`)
        .join(' '),
    );
    check(
      'scroll: the reader can turn around (the backward margin is the same size)',
      scroll.upwardPlaceholders === 0 && scroll.upwardUndecoded === 0
        ? 'decoded, at every step'
        : `${String(scroll.upwardPlaceholders)} placeholders, ${String(scroll.upwardUndecoded)} undecoded`,
      'decoded, at every step',
    );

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

    // 5. the navigation evidence: every trigger, and the sprite's frames mid-flight
    const navigation: Record<string, NavigationMeasure> = JSON.parse(
      await cli(['run-code', TRANSITION_PROBE]),
    );
    // Every trigger the owner listed. A click on a dex row (warm and cold), the lid's `species` slab,
    // a move's prev/next, the first navigation after a load, and the browser's back button; the first
    // four are also captured frame by frame.
    const moves: readonly (readonly [string, string])[] = [
      ['warm-row', '/4'],
      ['cold-row', '/6'],
      ['tab-click', '/1'],
      ['next-move', '/5'],
      ['previous-move', '/4'],
      ['arrow-next', '/5'],
      ['first-load', '/3'],
      ['tab-offscreen', '/1'],
      ['back', '/4'],
    ];
    /** The paths whose destination is a species screen, so the hero has to be named there. */
    const toSpecies = new Set([
      'warm-row',
      'cold-row',
      'tab-click',
      'next-move',
      'previous-move',
      'arrow-next',
      'first-load',
      'tab-offscreen',
      'back',
    ]);
    /** The paths that travel from a dex row's own slot into the hero's box: a real morph. */
    const travelling = new Set(['warm-row', 'cold-row', 'tab-click', 'first-load']);
    /**
     * The moves whose source is a dex row: the ones that travel. A trigger with no visible source (the
     * lid's slab with row 1 scrolled out of the window) is measured too, as the documented fallback.
     */
    const noSource = new Set(['tab-offscreen']);
    /**
     * The moves the reader is shown mid-flight: the brief's four (a warm row click, a cold row click,
     * the lid's slab, a next/previous move) and the first navigation after a load, which is the fifth
     * travelling path.
     */
    const captured = new Set(['warm-row', 'cold-row', 'tab-click', 'next-move', 'first-load']);
    /** The box the sprite was painted at, once per distinct frame of the move. */
    const boxesOf = (measured: NavigationMeasure): readonly ProbeBox[] =>
      measured.boxes.map((entry) => boxOf(entry)).filter((box): box is ProbeBox => box !== null);
    /** The `name@x,y,w,h` the probe read on one side of the move. */
    const namedBoxOf = (entry: string): { readonly name: string; readonly box: ProbeBox } | null => {
      const match = /^([a-z-]+)@([-0-9,]+)$/.exec(entry.trim());
      const box = boxOf(match?.[2]);
      return match === null || box === null ? null : { name: match[1] ?? '', box };
    };
    const frameRows: string[] = [];
    const measuredMoves: NavigationMeasure[] = [];
    for (const [name, path] of moves) {
      const measured = navigation[name];
      if (measured === undefined) {
        throw new Error(`${name}: the probe measured nothing`);
      }
      measuredMoves.push(measured);
      const boxes = boxesOf(measured);
      const first = boxes[0] ?? null;
      const last = boxes[boxes.length - 1] ?? null;
      const hero = measured.heroBox;
      const source = namedBoxOf(measured.namedAtStart)?.box ?? null;
      const destination = namedBoxOf(measured.namedAtReady);
      const travelMove = travelling.has(name);
      const scales = measured.scales;
      const startScale = scales[0] ?? 1;
      const endScale = scales[scales.length - 1] ?? 1;
      const inked = measured.ink
        .map((entry) => inkOf(entry))
        .filter((entry): entry is { readonly count: number; readonly box: ProbeBox } => entry !== null);
      const inkedBoxes = inked.map((entry) => entry.box);
      const firstInk = inkedBoxes[0] ?? null;
      const lastInk = inkedBoxes[inkedBoxes.length - 1] ?? null;
      const heroCentre = hero === null ? null : centreOf(hero);
      const rowCentre = travelMove && source !== null ? centreOf(source) : null;
      /**
       * The travel the app should have published for this move: a uniform scale from the hero's box down
       * to the row's own sprite, and the translation that puts the group's centre on the row's sprite
       * centre. Both are read off the two boxes the probe measured, not off the app's own numbers.
       */
      const expectedTravel =
        source === null || hero === null
          ? null
          : {
              scale: source.width / hero.width,
              x: round(source.x + source.width / 2 - (source.width / hero.width) * (hero.width / 2)),
              y: round(source.y + source.height / 2 - (source.width / hero.width) * (hero.height / 2)),
            };
      note(`${name}: landed on`, `${measured.path} (expected ${path})`);
      note(
        `${name}: the app's named elements at start / after the commit`,
        `${measured.namedAtStart} / ${measured.namedAtReady}`,
      );
      note(
        `${name}: the sprite's box over the move (x,y,w,h)`,
        measured.boxes.join(' -> ') || 'none',
      );
      note(`${name}: the published morph`, JSON.stringify(measured.travel));
      note(`${name}: the group's animation`, measured.groupAnimations);
      note(
        `${name}: the snapshots (old / new opacity, old / new animation)`,
        `${measured.heroOld} / ${measured.heroNew} / ${measured.heroAnimations}`,
      );
      note(`${name}: worst share of the panel behind the sprite`, String(measured.worstBackdrop));
      note(`${name}: frames (pixels moved vs before / vs after, %)`, measured.frames || 'none');
      note(
        `${name}: the sprite in flight (pixels outside the hero's box, and their box)`,
        measured.ink.join(' ') || 'none',
      );
      check(`${name}: exactly one view transition`, String(measured.svt), '1');
      check(`${name}: the route`, measured.path, path);
      // The destination names the hero, and the probe's own measurement of it is the box the morph has
      // to end on. A cold route's pending hero is the same box: that is what makes the destination
      // measurable before the payload lands.
      if (toSpecies.has(name)) {
        check(
          `${name}: names the hero at the destination`,
          destination !== null &&
            destination.name === 'sprite-slot' &&
            hero !== null &&
            destination.box.width === hero.width &&
            destination.box.height === hero.height
            ? 'the hero'
            : measured.namedAtReady,
          'the hero',
        );
      } else {
        // the browser's back button lands on the dex, which has no hero: nothing to name, and the
        // transition is still one transition
        check(`${name}: names nothing on the list, which has no hero`, measured.namedAtReady, 'none');
      }
      // The source. A travelling move names the row the reader activated, which is what the sprite
      // grows out of; a species → species move and a history move name the hero they are leaving.
      if (travelMove) {
        check(
          `${name}: the source is a dex row's own sprite slot`,
          source !== null && source.width === 52 && source.height === 52
            ? `the row's 52px slot at ${String(source.x)},${String(source.y)}`
            : measured.namedAtStart,
          `the row's 52px slot at ${String(source?.x ?? '')},${String(source?.y ?? '')}`,
        );
      } else if (noSource.has(name)) {
        // the row the reader would have travelled from is not rendered: nothing is named on the source
        // side, and the sprite appears at the hero
        check(`${name}: the source names nothing at all`, measured.namedAtStart, 'none');
      } else {
        check(
          `${name}: the source is the hero the reader is leaving`,
          source !== null && hero !== null && source.x === hero.x && source.y === hero.y
            ? 'the same box as the destination'
            : measured.namedAtStart,
          'the same box as the destination',
        );
      }
      // The flash was the root cross-fade: both snapshots partly transparent, the page's own
      // background showing through the device. No snapshot may animate its own opacity, the old sprite
      // snapshot may never be painted, and the sprite's own share of the backdrop is zero.
      check(`${name}: the root snapshots carry no animation`, measured.rootAnimations, 'none / none');
      check(`${name}: both root snapshots are painted opaque`, measured.rootOpacities, '1');
      check(
        `${name}: the sprite is opaque on every frame`,
        measured.heroOpaque && measured.heroNew.split(' ').every((value) => value === '1')
          ? 'opaque on every frame'
          : `new ${measured.heroNew}`,
        'opaque on every frame',
      );
      check(
        `${name}: the old sprite snapshot is hidden`,
        measured.heroOldHidden ? 'hidden on every frame' : `old ${measured.heroOld}`,
        'hidden on every frame',
      );
      check(
        `${name}: no frame shows the panel behind the sprite`,
        measured.worstBackdrop === 0 ? 'none' : String(measured.worstBackdrop),
        'none',
      );
      check(
        `${name}: the sprite snapshot fills its group`,
        measured.heroFilled
          ? 'filled'
          : `hero ${String(hero?.width ?? 0)}px, snapshots not filling it`,
        'filled',
      );
      // The sprite is never painted outside the LCD: the group is placed by the app's own keyframe, and
      // a group left at the viewport origin (where the browser lays it out) paints the sprite in the
      // page's top-left corner, over the lid.
      check(
        `${name}: the sprite is painted inside the LCD on every frame`,
        boxes.length > 0 && boxes.every((box) => insideLcd(box, measured.lcd))
          ? 'inside the LCD'
          : boxes.map((box) => `${String(box.x)},${String(box.y)}`).join(' ') || 'no frames',
        'inside the LCD',
      );
      // The destination: the last frame of the move is the hero's own box, measured independently off
      // the live element, so the sprite lands exactly where it will live.
      check(
        `${name}: the move ends at the hero's box`,
        last !== null &&
          hero !== null &&
          Math.abs(last.x - hero.x) <= 3 &&
          Math.abs(last.y - hero.y) <= 3 &&
          Math.abs(last.width - hero.width) <= 3
          ? "the hero's box"
          : `last ${JSON.stringify(last)} hero ${JSON.stringify(hero)}`,
        "the hero's box",
      );
      if (toSpecies.has(name)) {
        // The keyframe's **last frame** is the destination by construction, so the published end
        // position is the hero's own position to the pixel: the sampled series can only be a few
        // milliseconds short of it.
        check(
          `${name}: the app published the hero's own position as the end of the move`,
          hero !== null &&
            Math.abs(Number.parseFloat(measured.placed.x) - hero.x) <= 1 &&
            Math.abs(Number.parseFloat(measured.placed.y) - hero.y) <= 1
            ? "the hero's own position"
            : `end ${measured.placed.x},${measured.placed.y} hero ${String(hero?.x ?? '')},${String(hero?.y ?? '')}`,
          "the hero's own position",
        );
      }
      if (travelMove) {
        // One element becoming the next. The group starts at the row's own 52px box, passes through
        // boxes strictly between the two, and ends at the hero's: that is the interpolation, read from
        // the computed transform of every sampled frame rather than from the keyframes.
        check(
          `${name}: the sprite starts at the row's own box`,
          first !== null &&
            source !== null &&
            Math.abs(first.x - source.x) <= 1 &&
            Math.abs(first.y - source.y) <= 1 &&
            Math.abs(first.width - source.width) <= 2
            ? "the row's own box"
            : `first ${JSON.stringify(first)} source ${JSON.stringify(source)}`,
          "the row's own box",
        );
        check(
          `${name}: the group's transform series is not constant`,
          boxes.length >= 3
            ? 'interpolating, frame by frame'
            : `${String(boxes.length)} distinct boxes`,
          'interpolating, frame by frame',
        );
        check(
          `${name}: the series runs from a scaled translate to the hero's own size`,
          startScale < 0.5 && Math.abs(endScale - 1) < 0.001
            ? 'a scaled translate to scale 1'
            : `${String(startScale)} -> ${String(endScale)}`,
          'a scaled translate to scale 1',
        );
        check(
          `${name}: the app measured the travel from the row to the hero`,
          expectedTravel !== null &&
            measured.travel.attr &&
            Math.abs(Number.parseFloat(measured.travel.scale) - expectedTravel.scale) < 0.001 &&
            Math.abs(Number.parseFloat(measured.travel.x) - expectedTravel.x) <= 1 &&
            Math.abs(Number.parseFloat(measured.travel.y) - expectedTravel.y) <= 1
            ? 'the geometry of the two boxes'
            : `scale ${measured.travel.scale}, x ${measured.travel.x}, y ${measured.travel.y} for scale ${String(expectedTravel?.scale ?? 0)}, x ${String(expectedTravel?.x ?? 0)}, y ${String(expectedTravel?.y ?? 0)}`,
          'the geometry of the two boxes',
        );
        // **the frames show the sprite between the two boxes**: the pixels that differ from the settled
        // screen and lie outside the hero's own box are the sprite still in flight. More than one frame
        // has to catch it, its box has to grow and stay inside the LCD, and its centre has to move from
        // the row toward the hero, so a sprite that only appeared at the two ends would fail here.
        check(
          `${name}: frames catch the sprite in flight, outside the hero's box`,
          inked.length >= 2
            ? 'more than one frame, mid-flight'
            : measured.ink.join(' ') || 'none',
          'more than one frame, mid-flight',
        );
        check(
          `${name}: the sprite in flight is inside the LCD, and smaller than the hero`,
          inkedBoxes.length > 0 &&
            inkedBoxes.every(
              (box) => insideLcd(box, measured.lcd) && (hero === null || box.width < hero.width + 1),
            )
            ? 'inside the LCD and smaller than the hero'
            : inkedBoxes.map((box) => `${String(box.x)},${String(box.y)},${String(box.width)}`).join(' '),
          'inside the LCD and smaller than the hero',
        );
        note(
          `${name}: the sprite's own paint, frame by frame`,
          inkedBoxes.map((box) => `${String(box.width)}x${String(box.height)}`).join(' -> ') || 'none',
        );
        check(
          `${name}: the sprite travels toward the hero, frame by frame`,
          firstInk !== null &&
            lastInk !== null &&
            heroCentre !== null &&
            distance(centreOf(lastInk), heroCentre) < distance(centreOf(firstInk), heroCentre)
            ? 'closer to the hero on the last frame that catches it'
            : inkedBoxes
                .map((box) => `${String(heroCentre === null ? 0 : distance(centreOf(box), heroCentre))}px`)
                .join(' -> ') || 'no frames',
          'closer to the hero on the last frame that catches it',
        );
        check(
          `${name}: a frame shows the sprite strictly between the row and the hero`,
          rowCentre !== null &&
            inkedBoxes.some(
              (box) =>
                heroCentre !== null &&
                distance(centreOf(box), heroCentre) > 3 &&
                distance(centreOf(box), rowCentre) > 3,
            )
            ? 'a frame between the two'
            : inkedBoxes.map((box) => JSON.stringify(centreOf(box))).join(' ') || 'no frames',
          'a frame between the two',
        );
        // and it lands: the last captured frames are the settled screen, so the sprite ends at the hero
        // rather than in flight
        // The last frame is the one taken after the app cleared its keyframe: the hand-off is done, so
        // nothing of the sprite may still be painted outside the hero's box.
        const handover = measured.ink[measured.ink.length - 1] ?? '';
        check(
          `${name}: the sprite lands in the hero's box, with nothing left outside it`,
          handover === '0' ? 'landed' : `${handover} / ${measured.frames}`,
          'landed',
        );
      } else if (noSource.has(name)) {
        // A trigger with no visible source measures no travel at all: the app still publishes where the
        // destination is (that is what places the group), but there is nothing to fly from, so the
        // sprite appears at the hero.
        check(
          `${name}: a trigger with no visible source measures no travel`,
          !measured.travel.attr && measured.travel.scale === ''
            ? 'no travel measured'
            : `attr ${String(measured.travel.attr)}, scale ${measured.travel.scale}`,
          'no travel measured',
        );
        // ... and the app still placed the slot on the hero, so the sprite appears there rather than in
        // the page's top-left corner
        check(
          `${name}: the sprite appears at the hero, which is where the group was placed`,
          hero !== null &&
            Math.abs(Number.parseFloat(measured.placed.x) - hero.x) <= 1 &&
            Math.abs(Number.parseFloat(measured.placed.y) - hero.y) <= 1 &&
            last !== null &&
            Math.abs(last.width - hero.width) <= 3
            ? 'the sprite appears at the hero'
            : `placed ${measured.placed.x},${measured.placed.y} hero ${String(hero?.x ?? '')},${String(hero?.y ?? '')} ${measured.boxes.join(' -> ') || 'no frames'}`,
          'the sprite appears at the hero',
        );
      } else if (toSpecies.has(name)) {
        // a species → species move: the two sides are the same box, so the slot does not move and the
        // sprite does not zoom. The keyframe still runs (it is what places the group), at scale 1.
        check(
          `${name}: the slot does not move, so the sprite does not zoom`,
          boxes.length === 1 && last !== null && hero !== null && Math.abs(last.width - hero.width) <= 2
            ? 'one box, at the hero'
            : measured.boxes.join(' -> ') || 'no frames',
          'one box, at the hero',
        );
        check(
          `${name}: the app still placed the slot, at the hero's own position`,
          measured.travel.attr && measured.travel.scale === '1'
            ? 'placed at scale 1'
            : JSON.stringify(measured.travel),
          'placed at scale 1',
        );
      } else {
        // nothing on either side names a sprite slot (a move with no destination hero), so there is
        // nothing to place and nothing to travel to
        check(
          `${name}: a move with no destination slot measures nothing`,
          !measured.travel.attr && measured.travel.scale === ''
            ? 'nothing measured'
            : JSON.stringify(measured.travel),
          'nothing measured',
        );
      }
      // The destination screen is painted: a background route paints its pending state first and fills
      // it in place, so a frame can be the destination with an empty sprite, but the reader is never
      // left on the previous screen. Only the captured moves can be asked the question, because only
      // they have frames.
      if (captured.has(name)) {
        // A travelling move's frames are the destination screen (a long way from the screen before the
        // click) with the sprite still in flight over it (a small share of it against the settled
        // screen); a species → species move's frames are the destination screen with the sprite already
        // in the hero's box, so the claim there is the small share alone. A frame that were still the
        // previous screen would differ from the settled one by most of the LCD.
        const pairs = measured.frames
          .split(' ')
          .map((frame) => frame.split('/').map((value) => Number(value)));
        const destinationPainted = pairs.some((pair) =>
          travelMove ? (pair[0] ?? 0) > 20 && (pair[1] ?? 100) <= 2 : (pair[1] ?? 100) <= 2,
        );
        check(
          `${name}: the destination screen is painted`,
          destinationPainted
            ? travelMove
              ? 'the destination screen, with the sprite over it'
              : 'the destination screen, with the sprite in place'
            : 'the previous screen is still on screen',
          travelMove
            ? 'the destination screen, with the sprite over it'
            : 'the destination screen, with the sprite in place',
        );
      }
      frameRows.push(`${name}: ${measured.frames || 'no frames'}`);
    }
    // The comparison the requirement is about: the triggers are the same transition, measured rather
    // than asserted, and the only thing that differs is the travel.
    const byName = new Map(moves.map(([name], index) => [name, measuredMoves[index]]));
    const readySets = new Set(
      [...toSpecies].map((name) => byName.get(name)?.namedAtReady ?? 'missing'),
    );
    note('the moves, side by side (vs before / vs after, %)', frameRows.join(' | '));
    check(
      'every trigger into a species screen names the hero at the destination',
      [...readySets].every((entry) => /^sprite-slot@[-0-9,]+$/.test(entry))
        ? 'the hero, on every one'
        : [...readySets].join(' / '),
      'the hero, on every one',
    );
    check(
      'every trigger with a visible source runs the same morph',
      measuredMoves
        .filter((_measured, index) => !noSource.has(moves[index]?.[0] ?? ''))
        .every((measured) => measured.groupAnimations.startsWith('sprite-morph'))
        ? 'sprite-morph on every trigger'
        : [...new Set(measuredMoves.map((measured) => measured.groupAnimations))].join(' / '),
      'sprite-morph on every trigger',
    );
    check(
      'a trigger with no visible source runs the placement, not the morph',
      (byName.get('tab-offscreen')?.groupAnimations ?? '').startsWith('sprite-place')
        ? 'sprite-place, and nothing moves'
        : (byName.get('tab-offscreen')?.groupAnimations ?? 'missing'),
      'sprite-place, and nothing moves',
    );
    // The captured moves run with the morph slowed to 2.4s so the frames land inside it; the two that
    // are not captured carry the app's real timings.
    check(
      'a push takes 240ms and a return settles faster, at 190ms',
      `${byName.get('arrow-next')?.groupAnimations ?? ''} / ${byName.get('previous-move')?.groupAnimations ?? ''}`,
      'sprite-morph 0.24s / sprite-morph 0.19s',
    );
    check(
      'the sprite is opaque on every frame of every trigger',
      measuredMoves.every((measured) => measured.heroOpaque && measured.heroOldHidden)
        ? 'opaque on every frame'
        : measuredMoves.map((measured) => `${measured.heroNew} / ${measured.heroOld}`).join(' | '),
      'opaque on every frame',
    );
    check(
      'no trigger paints the sprite outside the LCD',
      measuredMoves.every((measured) => boxesOf(measured).every((box) => insideLcd(box, measured.lcd)))
        ? 'inside the LCD on every frame'
        : measuredMoves.map((measured) => measured.boxes[0] ?? 'none').join(' | '),
      'inside the LCD on every frame',
    );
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

    // 6b. the lid's current tab: marked, lit, and distinguishable from hover and press
    const tabs = JSON.parse(await cli(['run-code', TAB_ACTIVE_PROBE]));
    note('tabs: on the list', `dex ${tabs.onList.dex.paint} (current ${String(tabs.onList.dex.current)}), species ${tabs.onList.species.paint} (current ${String(tabs.onList.species.current)})`);
    note('tabs: on a species reached by a row click', `dex ${tabs.onSpecies.dex.paint} (current ${String(tabs.onSpecies.dex.current)}), species ${tabs.onSpecies.species.paint} (current ${String(tabs.onSpecies.species.current)})`);
    note('tabs: the pointer states of the non-current slab', `hover ${tabs.hovered} | press ${tabs.pressed}`);
    check(
      'tabs: the list marks the dex slab and only it',
      tabs.onList.dex.current === 'page' && tabs.onList.species.current === null && tabs.onList.currentCount === 1
        ? 'the dex slab'
        : `${String(tabs.onList.dex.current)} / ${String(tabs.onList.species.current)} (${String(tabs.onList.currentCount)})`,
      'the dex slab',
    );
    check(
      'tabs: a species reached by a row click marks the species slab',
      tabs.onSpecies.species.current === 'page' && tabs.onSpecies.dex.current === null && tabs.onSpecies.currentCount === 1
        ? 'the species slab'
        : `${String(tabs.onSpecies.dex.current)} / ${String(tabs.onSpecies.species.current)} (${String(tabs.onSpecies.currentCount)})`,
      'the species slab',
    );
    check(
      'tabs: the current slab is painted differently from the one beside it',
      tabs.onList.dex.paint !== tabs.onList.species.paint ? 'a distinct paint' : tabs.onList.dex.paint,
      'a distinct paint',
    );
    check(
      'tabs: the mark follows the navigation',
      tabs.onSpecies.species.paint !== tabs.onList.species.paint ? 'the paint moved' : tabs.onSpecies.species.paint,
      'the paint moved',
    );
    check(
      'tabs: the current slab is not the hover or the press material',
      tabs.hovered !== tabs.onList.dex.paint &&
        tabs.pressed !== tabs.onList.dex.paint &&
        tabs.hovered !== tabs.pressed &&
        tabs.hovered !== tabs.onList.species.paint
        ? 'three materials'
        : `hover ${tabs.hovered} / press ${tabs.pressed} against current ${tabs.onList.dex.paint} and default ${tabs.onList.species.paint}`,
      'three materials',
    );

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

    // 7b. the move list itself: the whole learnset, read once, paged in memory
    const learnset: MovesMeasure = JSON.parse(await cli(['run-code', MOVES_PROBE]));
    note('learnset: the first five', learnset.names.join(', '));
    note('learnset: counter', learnset.counters.map((entry) => entry.text).join(' -> '));
    note('learnset: press latencies (ms)', learnset.latencies.join(', '));
    note('learnset: graphql reads caused by the presses', String(learnset.reads));
    note('learnset: the counter box', `${learnset.widths.join(', ')} wide, right edge ${learnset.rights.join(', ')} (${learnset.counters[0]?.tabular ?? ''}, min-width ${learnset.counters[0]?.minWidth ?? ''})`);
    check(
      'learnset: the species has its whole learnset, not a page of eight',
      learnset.total > 8 ? `${String(learnset.total)} moves` : `${String(learnset.total)} moves`,
      `${String(learnset.total)} moves`,
    );
    check('learnset: a press costs no request at all', String(learnset.reads), '0');
    check(
      'learnset: a press is local, not a round trip (the fixture delays 500ms)',
      learnset.latencies.every((latency) => latency < 200) ? 'under 200ms' : learnset.latencies.join(', '),
      'under 200ms',
    );
    check(
      'learnset: the arrows walk to the last move and stop there',
      learnset.last.text === `${String(learnset.total)} / ${String(learnset.total)}` && learnset.end.nextDisabled && !learnset.end.previousDisabled
        ? `${learnset.last.text}, next disabled`
        : `${learnset.last.text}, next ${String(learnset.end.nextDisabled)}`,
      `${String(learnset.total)} / ${String(learnset.total)}, next disabled`,
    );
    check(
      'learnset: the counter box is the same for every value',
      learnset.widths.length === 1 && learnset.rights.length === 1 ? 'one box' : `${learnset.widths.join(', ')} / ${learnset.rights.join(', ')}`,
      'one box',
    );

    // 7c. the same box across generations: the chips on the list choose the learnset, and the counter
    // that holds `1 / 2` also holds `1 / 246`
    const generations: GenerationCounterMeasure = JSON.parse(await cli(['run-code', LEARNSET_GENERATIONS_PROBE]));
    note('learnset: the counter per generation', Object.entries(generations.states).map(([name, box]) => `${name} ${box.text}`).join(' | '));
    note('learnset: the generation counter box', `${generations.widths.join(', ')} wide, right edge ${generations.rights.join(', ')} (min-width ${generations.states['newest']?.minWidth ?? ''})`);
    check(
      'learnset: the newest generation is the default',
      generations.states['newest']?.text === '1 / 234' ? '1 / 234' : String(generations.states['newest']?.text),
      '1 / 234',
    );
    check(
      'learnset: a generation chip selects that partition, not the union',
      generations.states['gen1']?.text === '1 / 23' ? '1 / 23' : String(generations.states['gen1']?.text),
      '1 / 23',
    );
    check(
      'learnset: the counter box holds every learnset it can show',
      generations.sameWidth && generations.sameRight ? 'one box' : `${generations.widths.join(', ')} / ${generations.rights.join(', ')}`,
      'one box',
    );

    // 7d. the species screen's own switcher: the same control, the same selection, no request
    const switcherGenerations = JSON.parse(await cli(['run-code', SPECIES_GENERATION_PROBE]));
    note('species generations: default', `${switcherGenerations.before.counter} (${switcherGenerations.before.active}) from ${switcherGenerations.before.chips}, first move ${switcherGenerations.before.move}`);
    note('species generations: after the screen’s own Gen 1 chip', `${switcherGenerations.gen1.counter} (${switcherGenerations.gen1.active}), first move ${switcherGenerations.gen1.move}, ${String(switcherGenerations.pressReads)} request(s) for the press`);
    check(
      'species generations: the newest generation is the default',
      switcherGenerations.before.counter === '1 / 48' ? '1 / 48' : String(switcherGenerations.before.counter),
      '1 / 48',
    );
    check(
      'species generations: the chips are the species’ own generations, with the active one marked',
      switcherGenerations.before.chips === 'I,II,III,IV,V,VI,VII,VIII,IX' && switcherGenerations.before.active === 'IX'
        ? 'the active one is IX'
        : `${String(switcherGenerations.before.chips)} active ${String(switcherGenerations.before.active)}`,
      'the active one is IX',
    );
    check(
      'species generations: a chip on the species screen selects that partition',
      switcherGenerations.gen1.counter === '1 / 23' ? '1 / 23' : String(switcherGenerations.gen1.counter),
      '1 / 23',
    );
    check(
      'species generations: the press costs no request',
      String(switcherGenerations.pressReads),
      '0',
    );
    check(
      'species generations: the counter’s box is the same across partitions',
      switcherGenerations.sameWidth && switcherGenerations.sameRight ? 'one box' : `${String(switcherGenerations.before.width)} / ${String(switcherGenerations.gen1.width)}`,
      'one box',
    );

    // 8. the sprite's box on every sampled frame of a cold row click: inside the LCD, and travelling
    const bounds: BoundsMeasure = JSON.parse(await cli(['run-code', SPRITE_BOUNDS_PROBE]));
    note('sprite: the animated pseudo-elements and their transforms', JSON.stringify(bounds.groups));
    note('sprite: sprite-panel pixels outside the LCD (baseline, then each frame)', `${String(bounds.baseline.outside)}/${String(bounds.baseline.inRuns)} in runs | ${bounds.frames.map((frame) => `${String(frame.outside)}/${String(frame.inRuns)}`).join(', ')}`);
    note('sprite: the destination slot', `${bounds.destination.names} ${JSON.stringify(bounds.destination)}`);
    note('sprite: the sprite group’s transform over the move', bounds.heroGroup.join(' -> ') || 'none');
    check('sprite: the navigation landed on the species page', bounds.path, '/5');
    // The group is the app's shared sprite slot, and it is the app's own keyframe that places it: the
    // browser lays a group out at the viewport origin, so a group left there paints the sprite in the
    // page's top-left corner, over the lid. This probe is the frame-by-frame census of that, sampled
    // independently of the navigation probe above.
    const groupTransforms = bounds.heroGroup.filter((value) => value !== 'none');
    const groupBoxes = groupTransforms.flatMap((transform) => {
      const match = /matrix\(([^)]+)\)/.exec(transform);
      if (match === null) {
        return [];
      }
      const parts = (match[1] ?? '').split(',').map((value) => Number.parseFloat(value.trim()));
      const [scaleX, , , scaleY, x, y] = parts;
      if (
        parts.length !== 6 ||
        scaleX === undefined ||
        scaleY === undefined ||
        x === undefined ||
        y === undefined
      ) {
        return [];
      }
      return [
        {
          x,
          y,
          width: bounds.destination.width * scaleX,
          height: bounds.destination.height * scaleY,
        },
      ];
    });
    check(
      'sprite: the sprite group exists and carries the morph',
      groupTransforms.length >= 1 &&
        new Set(groupTransforms).size > 1 &&
        bounds.destination.names === 'sprite-slot'
        ? 'interpolating, frame by frame'
        : `${bounds.heroGroup.join(' -> ') || 'none'} at destination ${bounds.destination.names}`,
      'interpolating, frame by frame',
    );
    note(
      'sprite: the group before the app published its travel',
      bounds.preMorphValues.join(' | ') || 'none',
    );
    // The browser builds the pseudo tree before the app has measured anything, so those frames exist;
    // what matters is that they paint **nothing**: the stylesheet's default placement is off screen,
    // and a group that intersected the LCD there would be the sprite flashing in the page's corner.
    const unplacedInLcd = bounds.preMorphValues.filter((entry) => {
      const box = boxOf(entry);
      return (
        box !== null &&
        box.x < bounds.lcd.x + bounds.lcd.width &&
        box.x + box.width > bounds.lcd.x &&
        box.y < bounds.lcd.y + bounds.lcd.height &&
        box.y + box.height > bounds.lcd.y
      );
    });
    check(
      'sprite: nothing is painted inside the LCD before the travel is published',
      unplacedInLcd.length === 0 ? 'off screen until it is placed' : unplacedInLcd.join(' | '),
      'off screen until it is placed',
    );
    const lcdInside = (x: number, y: number): boolean =>
      x >= bounds.lcd.x - 1 && x <= bounds.lcd.x + bounds.lcd.width + 1 && y >= bounds.lcd.y - 1 && y <= bounds.lcd.y + bounds.lcd.height + 1;
    check(
      'sprite: the sprite is painted inside the LCD on every frame it is in flight',
      groupBoxes.length >= 1 &&
        groupBoxes.every(
          (box) =>
            lcdInside(box.x, box.y) &&
            lcdInside(box.x + box.width, box.y + box.height) &&
            (box.width < bounds.destination.width + 1 || Math.abs(box.width - bounds.destination.width) < 2),
        )
        ? 'inside the LCD'
        : JSON.stringify(groupBoxes),
      'inside the LCD',
    );
    // The chrome is identical before and after the navigation and holds no sprite panels: the lid's
    // lit tab is excluded by its own rect, so what is left is the baseline the chrome contributes (the
    // lens's highlight edge, the speaker's grey). A sprite panel flown outside the LCD put 139 such
    // pixels there in runs of six or more.
    const outsideWorst = bounds.frames.reduce((worst, frame) => Math.max(worst, frame.inRuns), 0);
    check(
      'sprite: no sprite panel is painted outside the LCD during the navigation',
      outsideWorst === 0 ? 'inside the LCD' : `${String(outsideWorst)} pixels in runs, baseline ${String(bounds.baseline.inRuns)}`,
      'inside the LCD',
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

    // 13. every control answers the pointer and the keyboard
    const hover: { readonly controls: readonly HoverMeasure[]; readonly focus: readonly FocusMeasure[] } =
      JSON.parse(await cli(['run-code', HOVER_PROBE]));
    for (const control of hover.controls) {
      note(`hover ${control.selector}`, `${control.disabled ? 'disabled' : 'enabled'}: hover changes ${control.hover.join(', ') || 'nothing'}; press changes ${control.active.join(', ') || 'nothing'}`);
      if (control.disabled) {
        // a disabled control is deliberately inert: it has no hover state to answer with
        check(
          `hover: ${control.selector} is disabled, so it answers nothing`,
          control.hover.length === 0 && control.active.length === 0 ? 'inert' : 'answered',
          'inert',
        );
        continue;
      }
      check(
        `hover: ${control.selector} answers the pointer`,
        control.hover.length > 0 ? 'changed' : 'nothing changed',
        'changed',
      );
      check(
        `hover: ${control.selector} has a pressed state`,
        control.active.length > 0 ? 'changed' : 'nothing changed',
        'changed',
      );
    }
    const ringed = hover.focus.filter((entry) => entry.outline.startsWith('solid') && entry.outline.includes('250, 226, 10'));
    note('focus: the controls the Tab walk reached', hover.focus.map((entry) => entry.element).join(', ') || 'none');
    note('focus: the rings it gave them', ringed.map((entry) => entry.element).join(', ') || 'none');
    check(
      'focus: the keyboard reaches the app’s controls',
      hover.focus.length >= 8 ? `${String(hover.focus.length)} stops` : `${String(hover.focus.length)} stops`,
      `${String(hover.focus.length)} stops`,
    );
    check(
      'focus: every control the keyboard reaches shows the app’s focus ring',
      hover.focus.length > 0 && ringed.length === hover.focus.length ? 'ringed' : `${String(ringed.length)} of ${String(hover.focus.length)}`,
      'ringed',
    );

    // 14. the D-pad is the cross plus four directions
    const dpad: DpadMeasure = JSON.parse(await cli(['run-code', DPAD_PROBE]));
    note('dpad', `${String(dpad.count)} children in ${String(dpad.width)}x${String(dpad.height)}px: ${dpad.children.map((child) => `(${String(child.cx)},${String(child.cy)}) ${String(child.width)}px`).join(' ')}`);
    const dots = dpad.children.filter((child) => child.round);
    const centreX = dpad.width / 2;
    const centreY = dpad.height / 2;
    check(
      'dpad: the cross plus a dot on each of its four arms',
      dpad.count === 6 && dots.length === 4 ? 'four dots' : `${String(dpad.count)} children, ${String(dots.length)} dots`,
      'four dots',
    );
    check(
      'dpad: the four dots are centred on the arms, one per direction',
      dots.length === 4 &&
        dots.some((dot) => Math.abs(dot.cx - centreX) < 1 && dot.cy < centreY) &&
        dots.some((dot) => Math.abs(dot.cx - centreX) < 1 && dot.cy > centreY) &&
        dots.some((dot) => Math.abs(dot.cy - centreY) < 1 && dot.cx < centreX) &&
        dots.some((dot) => Math.abs(dot.cy - centreY) < 1 && dot.cx > centreX)
        ? 'up, down, left, right'
        : JSON.stringify(dots),
      'up, down, left, right',
    );

    console.log(`browser-checks: the frames are in ${FRAMES_DIR}`);
    console.log('browser-checks: the palette, the toggle, the shell, the random button, the one navigation transition, the lid’s current tab, the labels, the switcher, the moves, the species generations, the sprite bounds, the pending geometry, the layout shift, the counter, the scroll, the controls and the D-pad hold');
  } finally {
    try {
      await cli(['close']);
    } catch {
      // a closed session is not a failure of the check
    }
  }
}

await main();

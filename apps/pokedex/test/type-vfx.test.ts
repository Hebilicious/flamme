/** Unit tests for the elemental type-click effects (`src/type-vfx.ts`). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TYPE_NAMES } from '../data/compact.js';
import { burstOnTypeClick } from '../src/type-vfx.js';

/** One paint, with the opacity it used and its translation in button coordinates. */
interface Paint {
  readonly name: string;
  readonly alpha: number;
  readonly args: readonly unknown[];
}

let paints: Paint[] = [];
let frames: FrameRequestCallback[] = [];
let clock = 0;
let supported = true;
const original = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'getContext');

/** A 2D context that records every call with the opacity in force. */
function createPen(): object {
  const saved: number[] = [];
  const state: Record<string, unknown> = { globalAlpha: 1 };
  return new Proxy(state, {
    get(target, name: string) {
      if (name in target) return target[name];
      return (...args: unknown[]) => {
        if (name === 'save') saved.push(Number(target['globalAlpha']));
        if (name === 'restore') target['globalAlpha'] = saved.pop();
        paints.push({ name, args, alpha: Number(target['globalAlpha']) });
        return { addColorStop() {} };
      };
    },
  });
}

function stubReducedMotion(reduced: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reduced && query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }));
}

function addButton(type: string | null, box: DOMRect, radius = '10px'): HTMLButtonElement {
  const button = document.createElement('button');
  if (type) button.dataset['type'] = type;
  for (const corner of ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft'] as const)
    button.style[`border${corner}Radius`] = radius;
  button.getBoundingClientRect = () => box;
  document.body.append(button);
  return button;
}

function press(target: Element, init: MouseEventInit = {}): void {
  document.addEventListener('click', burstOnTypeClick, { once: true });
  target.dispatchEvent(new MouseEvent('click', { bubbles: true, ...init }));
}

function findBursts(): HTMLCanvasElement[] {
  return [...document.querySelectorAll<HTMLCanvasElement>('canvas.type-burst')];
}

/** Runs animation frames 16ms apart for `duration` milliseconds and returns their paints. */
function play(duration: number): Paint[] {
  paints = [];
  for (let spent = 0; spent < duration; spent += 16) {
    clock += 16;
    for (const callback of frames.splice(0)) callback(clock);
  }
  return paints;
}

/** Where the particles of one frame are, without the off-canvas stroke that casts the aura. */
function locateParticles(centre: number): { readonly x: number; readonly y: number }[] {
  return play(16)
    .filter((paint) => paint.name === 'translate')
    .map(({ args }) => ({ x: Number(args[0]), y: Number(args[1]) }))
    .filter(({ x }) => Math.abs(x) !== centre && x > -100);
}

/** Counts the shapes one burst fills at its peak. */
function countFills(box: DOMRect, type: string): number {
  press(addButton(type, box));
  play(120);
  const fills = play(16).filter((paint) => paint.name === 'fill').length;
  play(800);
  return fills;
}

beforeEach(() => {
  clock = 1000;
  frames = [];
  paints = [];
  stubReducedMotion(false);
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
  supported = true;
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    value: () => (supported ? createPen() : null),
  });
});

afterEach(() => {
  play(1000);
  document.body.innerHTML = '';
  delete document.documentElement.dataset['theme'];
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (original) Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', original);
});

describe('burstOnTypeClick', () => {
  it('covers the button and its margin with a fixed canvas that ignores the pointer', () => {
    const button = addButton('electric', new DOMRect(100, 200, 84, 84));
    const label = document.createElement('span');
    button.append(label);

    press(label);

    const [burst] = findBursts();
    expect(burst?.dataset['type']).toBe('electric');
    expect(burst?.getAttribute('aria-hidden')).toBe('true');
    expect(burst?.style.position).toBe('fixed');
    expect(burst?.style.pointerEvents).toBe('none');
    expect(burst?.style.left).toBe('50px');
    expect(burst?.style.top).toBe('150px');
    expect(burst?.style.width).toBe('184px');
    expect(burst?.style.height).toBe('184px');
  });

  it('fades in from nothing, peaks, and fades out before it leaves', () => {
    press(addButton('water', new DOMRect(0, 0, 180, 48)));
    const strongest = (duration: number) =>
      Math.max(
        0,
        ...play(duration)
          .filter((paint) => paint.name === 'stroke')
          .map((paint) => paint.alpha),
      );

    const first = strongest(16);
    const peak = strongest(112);
    play(400);
    const late = strongest(16);

    expect(first).toBeLessThan(0.12);
    expect(peak).toBeGreaterThan(0.45);
    expect(peak).toBeLessThanOrEqual(0.72);
    expect(late).toBeLessThan(0.12);
  });

  it.each(TYPE_NAMES)('plays %s to the end in both themes and then stops the loop', (type) => {
    for (const theme of ['crimson', 'obsidian']) {
      document.documentElement.dataset['theme'] = theme;
      press(addButton(type, new DOMRect(0, 0, 180, 48)), { detail: 1, clientX: 20, clientY: 10 });
      const painted = play(320);
      expect(painted.some((paint) => paint.name === 'stroke')).toBe(true);
      const numbers = painted.flatMap((paint) => paint.args).filter((arg) => !Number.isNaN(arg));
      expect(numbers).toHaveLength(painted.flatMap((paint) => paint.args).length);

      play(400);
      expect(findBursts()).toHaveLength(0);
      expect(frames).toHaveLength(0);
    }
  });

  it('draws more particles around a wide pill than around a chip', () => {
    const chip = countFills(new DOMRect(0, 0, 56, 50), 'grass');
    const pill = countFills(new DOMRect(0, 0, 260, 52), 'grass');
    expect(chip).toBeGreaterThan(6);
    expect(pill).toBeGreaterThan(chip * 1.4);
  });

  it('emits from the outline of a wide pill rather than from its middle', () => {
    press(addButton('grass', new DOMRect(0, 0, 260, 52)));
    play(120);
    const leaves = locateParticles(130);
    const inside = leaves.filter(({ x, y }) => x > 12 && x < 248 && y > 12 && y < 40);
    expect(leaves.length).toBeGreaterThan(6);
    expect(inside).toHaveLength(0);
    expect(Math.min(...leaves.map(({ x }) => x))).toBeLessThan(40);
    expect(Math.max(...leaves.map(({ x }) => x))).toBeGreaterThan(220);
  });

  it('follows the circle of a round button', () => {
    press(addButton('grass', new DOMRect(0, 0, 84, 84), '50%'));
    play(120);
    const distances = locateParticles(42).map(({ x, y }) => Math.hypot(x - 42, y - 42));
    expect(distances.length).toBeGreaterThan(6);
    expect(Math.min(...distances)).toBeGreaterThan(34);
    expect(Math.max(...distances)).toBeLessThan(84);
  });

  it('continues the fade-in after a long frame instead of skipping it', () => {
    press(addButton('water', new DOMRect(0, 0, 180, 48)));
    clock += 5000;
    paints = [];
    for (const callback of frames.splice(0)) callback(clock);
    const strokes = paints.filter((paint) => paint.name === 'stroke');
    expect(findBursts()).toHaveLength(1);
    expect(strokes.length).toBeGreaterThan(0);
    expect(Math.max(...strokes.map((paint) => paint.alpha))).toBeLessThan(0.3);
  });

  it('shares one loop between bursts and fades the older burst of the same button', () => {
    const button = addButton('fire', new DOMRect(0, 0, 80, 50));
    press(button);
    press(addButton('ice', new DOMRect(200, 0, 80, 50)));
    play(48);
    press(button);

    expect(frames).toHaveLength(1);
    expect(findBursts().map((burst) => burst.style.opacity)).toEqual(['0', '', '']);
    play(700);
    expect(findBursts()).toHaveLength(0);
    expect(frames).toHaveLength(0);
  });

  it('fades early when its button leaves the page', () => {
    const button = addButton('water', new DOMRect(0, 0, 80, 50));
    press(button);
    play(32);
    expect(findBursts()[0]?.style.opacity).toBe('');
    button.remove();
    play(16);
    expect(findBursts()[0]?.style.opacity).toBe('0');
  });

  it('joins the top layer when the button is inside an open dialog', () => {
    const showPopover = vi.fn<() => void>();
    Object.defineProperty(HTMLElement.prototype, 'showPopover', {
      configurable: true,
      value: showPopover,
    });
    try {
      const dialog = document.createElement('dialog');
      dialog.setAttribute('open', '');
      document.body.append(dialog);
      const button = addButton('water', new DOMRect(0, 0, 80, 50));
      dialog.append(button);

      press(button);
      expect(findBursts()[0]?.popover).toBe('manual');
      expect(showPopover).toHaveBeenCalledOnce();

      press(addButton('water', new DOMRect(0, 0, 80, 50)));
      expect(showPopover).toHaveBeenCalledOnce();
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, 'showPopover');
    }
  });

  it('stays still when the reader asked for reduced motion', () => {
    stubReducedMotion(true);
    press(addButton('fire', new DOMRect(0, 0, 80, 50)));
    expect(findBursts()).toHaveLength(0);
    expect(frames).toHaveLength(0);
  });

  it('ignores clicks that are not on a visible, enabled, known type', () => {
    const box = new DOMRect(0, 0, 80, 50);
    const disabled = addButton('fire', box);
    disabled.disabled = true;
    press(addButton(null, box));
    press(addButton('plasma', box));
    press(addButton('fire', new DOMRect(0, 0, 0, 0)));
    burstOnTypeClick(new MouseEvent('click'));
    press(disabled);
    expect(findBursts()).toHaveLength(0);
    expect(frames).toHaveLength(0);
  });

  it('does nothing where the canvas has no 2D context', () => {
    supported = false;
    press(addButton('fire', new DOMRect(0, 0, 80, 50)));
    expect(findBursts()).toHaveLength(0);
    expect(frames).toHaveLength(0);
  });
});

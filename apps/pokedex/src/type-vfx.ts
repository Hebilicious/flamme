/**
 * Elemental click effects for every enabled `button[data-type]`.
 *
 * Each click paints one canvas that is only as large as the button plus its margin. The button's own
 * outline (its box and its four corner radii) is the emitter: waves are offsets of that outline and
 * particles leave it along its normal, so a chip, a wide pill and a round wheel node are each
 * enveloped rather than covered by a burst of a fixed size.
 *
 * Motion is a closed form of a particle's progress, never an accumulated velocity, so a late frame
 * changes when a position is drawn and not where the path goes. The clock advances by at most
 * {@link MAX_STEP} per frame: the render a click triggers cannot swallow the fade-in.
 *
 * All bursts share one animation frame loop, which stops with the last burst. A burst fades early when
 * its button leaves the page, for example with the dialog it closed.
 */
import { normalizeTypeName, type PokemonTypeName } from '../shared/type-chart.js';
import { prefersReducedMotion } from './view-transition.js';

/** How long one burst lives, in milliseconds. Every wave and particle ends before it. */
const DURATION = 640;
/** The longest step one frame may advance the clock, in milliseconds. */
const MAX_STEP = 32;
/** Share of a lifetime spent fading in. */
const ATTACK = 0.2;
/** Room around the button for travel and glow, in pixels at scale 1. */
const MARGIN = 50;

/** The outline of a button in its own coordinates, with radii clockwise from the top left. */
interface Rim {
  readonly width: number;
  readonly height: number;
  readonly radii: readonly [number, number, number, number];
  readonly length: number;
}

/** A position, with the outward normal of the outline it came from. */
interface RimPoint {
  readonly x: number;
  readonly y: number;
  readonly nx: number;
  readonly ny: number;
}

/** The colours of one burst: ready-made soft glows, and paints for crisp shapes. */
interface Inks {
  readonly halo: HTMLCanvasElement;
  readonly gleam: HTMLCanvasElement;
  readonly glow: string;
  readonly body: string;
  readonly spark: string;
  readonly glint: string;
}

/** One wave that follows the outline. */
interface Wave {
  /** Offsets from the outline, visited in order over the wave's life. */
  readonly lift: readonly number[];
  readonly alpha: number;
  readonly delay?: number;
  readonly life?: number;
  /** Width of the soft band. */
  readonly soft?: number;
  /** Width of the crisp line. */
  readonly line?: number;
  /** Splits the crisp line into separate arcs. */
  readonly split?: boolean;
}

/** Draws one particle around the origin, with `pen.globalAlpha` already set. */
type Glyph = (pen: CanvasRenderingContext2D, inks: Inks, size: number, progress: number) => void;

/** One group of particles. Distances are pixels at scale 1, times are milliseconds. */
interface Emitter {
  readonly glyph?: Glyph;
  readonly alpha: number;
  readonly size: readonly [number, number];
  readonly life: readonly [number, number];
  /** Pixels of outline per particle. */
  readonly spacing: number;
  /** Replaces `spacing` with a fixed number of particles. */
  readonly count?: number;
  readonly stagger?: number;
  /** `crown` keeps the top and the sides, `foot` the bottom and the sides. */
  readonly region?: 'crown' | 'foot';
  readonly out?: number;
  /** Starts this far out, falls onto the outline, and leaves again. */
  readonly pull?: number;
  readonly along?: number;
  /** Share of the whole outline to travel. */
  readonly lap?: number;
  readonly rise?: number;
  readonly fall?: number;
  readonly sway?: number;
  readonly spin?: number;
  /** Share of the path drawn behind the particle as a tapered ribbon. */
  readonly tail?: number;
  /** Replaces the particle with a forked spark that hugs the outline. */
  readonly bolt?: boolean;
  /** Sends every particle the same way round. */
  readonly flow?: boolean;
  /** How fast it fades after its peak. */
  readonly decay?: number;
}

/** Everything one type draws. */
interface Recipe {
  readonly waves: readonly Wave[];
  readonly emit: readonly Emitter[];
  /** Peak opacity of the reflection that sweeps the button's face. */
  readonly sheen?: number;
  /** Keeps ordinary blending in the dark theme, for matter that does not glow. */
  readonly matte?: boolean;
  /** Casts a shadow instead of a glow in the light theme. */
  readonly shade?: boolean;
}

/** One particle: where it leaves the outline, and its share of each random range. */
interface Particle {
  readonly emitter: Emitter;
  readonly at: number;
  readonly delay: number;
  readonly life: number;
  readonly size: number;
  readonly push: number;
  readonly turn: number;
  readonly phase: number;
}

/** One running effect. */
interface Burst {
  readonly button: HTMLButtonElement;
  readonly canvas: HTMLCanvasElement;
  readonly pen: CanvasRenderingContext2D;
  readonly recipe: Recipe;
  readonly rim: Rim;
  readonly inks: Inks;
  readonly particles: readonly Particle[];
  readonly scale: number;
  readonly ratio: number;
  readonly additive: boolean;
  readonly touch: { readonly x: number; readonly y: number };
  age: number;
}

const bursts = new Set<Burst>();
let frame = 0;
let last = 0;

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

function smooth(value: number): number {
  const t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
}

/** Runs from 0 to 1 and loses speed exponentially, as drag does. */
function glide(progress: number, drag = 3.2): number {
  return (1 - Math.exp(-drag * progress)) / (1 - Math.exp(-drag));
}

/** Opacity over a lifetime: a smooth rise to 1, then an exponential fall that lands on 0. */
function envelope(progress: number, decay = 2.6): number {
  if (progress <= 0 || progress >= 1) return 0;
  if (progress < ATTACK) return smooth(progress / ATTACK);
  return 1 - glide((progress - ATTACK) / (1 - ATTACK), decay);
}

/** A repeatable value from 0 to 1, so a jagged shape holds still while it fades. */
function noise(seed: number, index: number): number {
  const value = Math.sin(seed * 91.7 + index * 47.3) * 43758.5;
  return value - Math.floor(value);
}

function range([low, high]: readonly [number, number]): number {
  return low + (high - low) * Math.random();
}

function stampGlow(
  pen: CanvasRenderingContext2D,
  stamp: HTMLCanvasElement,
  radius: number,
  strength: number,
): void {
  const alpha = pen.globalAlpha;
  pen.globalAlpha = alpha * strength;
  pen.drawImage(stamp, -radius, -radius, radius * 2, radius * 2);
  pen.globalAlpha = alpha;
}

function dot(pen: CanvasRenderingContext2D, x: number, y: number, radius: number): void {
  pen.beginPath();
  pen.arc(x, y, radius, 0, Math.PI * 2);
  pen.fill();
}

const ember: Glyph = (pen, inks, size, progress) => {
  const r = size * (1.15 - 0.65 * progress);
  stampGlow(pen, inks.halo, r * 4.2, 0.6);
  pen.fillStyle = inks.body;
  pen.beginPath();
  pen.moveTo(0, -r * 2);
  pen.quadraticCurveTo(r * 1.25, -r * 0.1, r * 0.75, r * 0.6);
  pen.quadraticCurveTo(0, r * 1.4, -r * 0.75, r * 0.6);
  pen.quadraticCurveTo(-r * 1.1, -r * 0.2, 0, -r * 2);
  pen.fill();
  pen.fillStyle = inks.spark;
  dot(pen, 0, r * 0.3, r * 0.42);
};

const droplet: Glyph = (pen, inks, size, progress) => {
  const r = size * (1.1 - 0.35 * progress);
  stampGlow(pen, inks.halo, r * 3, 0.4);
  pen.fillStyle = inks.body;
  dot(pen, 0, 0, r);
  pen.fillStyle = '#fff';
  dot(pen, -r * 0.32, -r * 0.36, r * 0.32);
};

const leaf: Glyph = (pen, inks, size) => {
  pen.fillStyle = inks.body;
  pen.beginPath();
  pen.moveTo(-size, 0);
  pen.quadraticCurveTo(-size * 0.1, -size * 0.95, size, 0);
  pen.quadraticCurveTo(-size * 0.1, size * 0.5, -size, 0);
  pen.fill();
  pen.strokeStyle = inks.spark;
  pen.lineWidth = 0.6;
  pen.beginPath();
  pen.moveTo(-size * 0.85, 0);
  pen.quadraticCurveTo(0, -size * 0.28, size * 0.7, 0);
  pen.stroke();
};

function star(pen: CanvasRenderingContext2D, long: number, wide: number, waist: number): void {
  pen.beginPath();
  pen.moveTo(0, -long);
  pen.quadraticCurveTo(waist, -waist, wide, 0);
  pen.quadraticCurveTo(waist, waist, 0, long);
  pen.quadraticCurveTo(-waist, waist, -wide, 0);
  pen.quadraticCurveTo(-waist, -waist, 0, -long);
  pen.fill();
}

const crystal: Glyph = (pen, inks, size, progress) => {
  const glint = 0.75 + 0.35 * Math.sin(progress * Math.PI);
  stampGlow(pen, inks.halo, size * 2.2, 0.4);
  pen.fillStyle = inks.body;
  pen.beginPath();
  pen.moveTo(0, -size * 1.3 * glint);
  pen.lineTo(size * 0.5, 0);
  pen.lineTo(0, size * 1.3 * glint);
  pen.lineTo(-size * 0.5, 0);
  pen.fill();
  pen.fillStyle = inks.glint;
  star(pen, size * 1.1 * glint, size * 0.7 * glint, size * 0.08);
};

const mote: Glyph = (pen, inks, size) => {
  stampGlow(pen, inks.halo, size * 4, 0.65);
  pen.fillStyle = inks.spark;
  dot(pen, 0, 0, size * 0.72);
};

const sparkle: Glyph = (pen, inks, size, progress) => {
  const r = size * (0.45 + 0.75 * Math.sin(Math.PI * Math.min(1, progress * 1.25)));
  stampGlow(pen, inks.halo, r * 1.9, 0.5);
  pen.fillStyle = inks.body;
  star(pen, r * 1.25, r, r * 0.12);
  pen.fillStyle = inks.glint;
  star(pen, r * 0.62, r * 0.5, r * 0.08);
};

const puff: Glyph = (pen, inks, size, progress) => {
  stampGlow(pen, inks.halo, size * (0.8 + glide(progress)), 1);
};

const shard: Glyph = (pen, inks, size) => {
  pen.fillStyle = inks.body;
  pen.beginPath();
  pen.moveTo(-size, size * 0.2);
  pen.lineTo(-size * 0.2, -size * 0.8);
  pen.lineTo(size * 0.9, -size * 0.3);
  pen.lineTo(size * 0.5, size * 0.7);
  pen.fill();
  pen.fillStyle = inks.spark;
  pen.beginPath();
  pen.moveTo(-size * 0.2, -size * 0.8);
  pen.lineTo(size * 0.9, -size * 0.3);
  pen.lineTo(0, size * 0.1);
  pen.fill();
};

const bubble: Glyph = (pen, inks, size, progress) => {
  const pop = smooth((progress - 0.62) / 0.38);
  const r = size * (0.65 + 0.45 * smooth(progress / 0.6) + 0.5 * pop);
  const alpha = pen.globalAlpha;
  stampGlow(pen, inks.halo, r * 1.7, 0.45 * (1 - pop));
  pen.strokeStyle = pen.fillStyle = inks.body;
  pen.lineWidth = 1.1 - 0.7 * pop;
  pen.globalAlpha = alpha * (1 - pop);
  pen.beginPath();
  pen.arc(0, 0, r, 0, Math.PI * 2);
  pen.stroke();
  pen.globalAlpha = alpha * pop;
  for (let i = 0; i < 5; i++) {
    const angle = i * 1.257 + size;
    dot(pen, Math.cos(angle) * r * 1.25, Math.sin(angle) * r * 1.25, 0.7);
  }
  pen.globalAlpha = alpha * (1 - pop);
  pen.fillStyle = '#fff';
  dot(pen, -r * 0.36, -r * 0.4, r * 0.2);
  pen.globalAlpha = alpha;
};

const recipes: Record<PokemonTypeName, Recipe> = {
  fire: {
    waves: [{ lift: [0, 4], soft: 17, alpha: 0.6 }],
    emit: [
      {
        glyph: puff,
        region: 'crown',
        spacing: 15,
        alpha: 0.26,
        size: [8, 12],
        life: [420, 560],
        out: 3,
        rise: 15,
        sway: 3,
      },
      {
        glyph: ember,
        region: 'crown',
        spacing: 9,
        alpha: 0.72,
        size: [1.3, 2.7],
        life: [400, 560],
        stagger: 75,
        out: 5,
        rise: 25,
        sway: 4,
      },
    ],
  },
  water: {
    waves: [
      { lift: [0, 15], line: 1.8, soft: 7, alpha: 0.62, life: 460 },
      { lift: [0, 12], line: 1.4, alpha: 0.5, delay: 90, life: 460 },
      { lift: [0, 9], line: 1.1, alpha: 0.4, delay: 175, life: 450 },
    ],
    emit: [
      {
        glyph: droplet,
        spacing: 19,
        alpha: 0.7,
        size: [1.3, 2.6],
        life: [420, 560],
        stagger: 70,
        out: 17,
        rise: 7,
        fall: 9,
      },
    ],
  },
  electric: {
    waves: [{ lift: [0, 3], soft: 12, alpha: 0.42 }],
    emit: [
      {
        bolt: true,
        spacing: 24,
        alpha: 0.72,
        size: [26, 40],
        life: [150, 230],
        stagger: 330,
        decay: 1.8,
      },
      {
        glyph: mote,
        spacing: 20,
        alpha: 0.72,
        size: [0.8, 1.3],
        life: [260, 400],
        stagger: 190,
        out: 20,
        fall: 5,
        tail: 0.2,
      },
    ],
  },
  grass: {
    matte: true,
    waves: [{ lift: [0, 5], soft: 12, alpha: 0.4 }],
    emit: [
      {
        glyph: leaf,
        spacing: 15,
        alpha: 0.72,
        size: [3, 5],
        life: [440, 570],
        stagger: 65,
        out: 16,
        along: 9,
        rise: 5,
        fall: 13,
        sway: 5,
        spin: 2.3,
        decay: 2,
      },
    ],
  },
  ice: {
    waves: [
      { lift: [0, 3], soft: 14, alpha: 0.45 },
      { lift: [1, 4], line: 0.9, alpha: 0.5 },
    ],
    emit: [
      { glyph: puff, spacing: 22, alpha: 0.24, size: [8, 13], life: [460, 600], out: 8, sway: 3 },
      {
        glyph: crystal,
        spacing: 16,
        alpha: 0.72,
        size: [2.3, 4.2],
        life: [360, 520],
        stagger: 110,
        out: 11,
        fall: 4,
        spin: 0.5,
        decay: 2,
      },
    ],
  },
  fighting: {
    waves: [{ lift: [0, 13], line: 2.4, soft: 8, split: true, alpha: 0.56, life: 420 }],
    emit: [
      {
        spacing: 17,
        alpha: 0.7,
        size: [1.8, 3],
        life: [300, 430],
        stagger: 45,
        out: 34,
        tail: 0.3,
      },
    ],
  },
  poison: {
    waves: [{ lift: [0, 4], soft: 13, alpha: 0.44 }],
    emit: [
      {
        glyph: bubble,
        region: 'crown',
        spacing: 11,
        alpha: 0.72,
        size: [1.9, 4.4],
        life: [420, 560],
        stagger: 75,
        out: 5,
        rise: 21,
        sway: 4,
        decay: 0.6,
      },
    ],
  },
  ground: {
    matte: true,
    waves: [{ lift: [0, 5], soft: 11, alpha: 0.36 }],
    emit: [
      {
        glyph: puff,
        region: 'foot',
        spacing: 11,
        alpha: 0.34,
        size: [8, 14],
        life: [460, 600],
        out: 11,
        along: 9,
        rise: 3,
      },
      {
        glyph: shard,
        region: 'foot',
        spacing: 17,
        alpha: 0.66,
        size: [1.4, 2.5],
        life: [380, 500],
        stagger: 40,
        out: 15,
        rise: 9,
        fall: 16,
        spin: 1.8,
      },
    ],
  },
  flying: {
    waves: [{ lift: [0, 6], soft: 10, alpha: 0.4 }],
    emit: [
      {
        spacing: 34,
        alpha: 0.66,
        size: [1.8, 3],
        life: [470, 600],
        stagger: 40,
        out: 20,
        along: 46,
        flow: true,
        sway: 5,
        tail: 0.5,
      },
    ],
  },
  psychic: {
    waves: [
      { lift: [0, 18], soft: 12, line: 1.1, alpha: 0.56, life: 520 },
      { lift: [0, 11], soft: 9, line: 0.8, alpha: 0.42, delay: 110, life: 510 },
    ],
    emit: [
      {
        glyph: mote,
        spacing: 16,
        alpha: 0.72,
        size: [1.1, 2],
        life: [440, 580],
        stagger: 55,
        out: 15,
        along: 9,
        rise: 6,
        sway: 5,
      },
    ],
  },
  bug: {
    waves: [{ lift: [0, 3], soft: 11, alpha: 0.38 }],
    emit: [
      {
        glyph: mote,
        spacing: 16,
        alpha: 0.72,
        size: [1.1, 1.9],
        life: [400, 540],
        stagger: 95,
        out: 15,
        along: 22,
        sway: 8,
        tail: 0.1,
      },
    ],
  },
  rock: {
    matte: true,
    waves: [{ lift: [0, 4], soft: 10, alpha: 0.36 }],
    emit: [
      {
        glyph: puff,
        region: 'foot',
        spacing: 16,
        alpha: 0.28,
        size: [8, 12],
        life: [440, 580],
        out: 8,
        along: 6,
      },
      {
        glyph: shard,
        region: 'foot',
        spacing: 11,
        alpha: 0.72,
        size: [2, 3.9],
        life: [400, 540],
        stagger: 35,
        out: 16,
        rise: 11,
        fall: 21,
        spin: 2.1,
        decay: 2,
      },
    ],
  },
  ghost: {
    waves: [{ lift: [0, 5], soft: 14, alpha: 0.56 }],
    emit: [
      {
        glyph: puff,
        region: 'crown',
        spacing: 20,
        alpha: 0.24,
        size: [7, 11],
        life: [460, 600],
        out: 4,
        rise: 20,
        sway: 7,
      },
      {
        region: 'crown',
        spacing: 25,
        alpha: 0.42,
        size: [4, 7],
        life: [470, 600],
        stagger: 40,
        out: 7,
        rise: 30,
        sway: 12,
        tail: 0.5,
      },
    ],
  },
  dragon: {
    waves: [{ lift: [0, 6], soft: 13, alpha: 0.44 }],
    emit: [
      {
        glyph: mote,
        spacing: 0,
        count: 3,
        alpha: 0.72,
        size: [2.4, 2.8],
        life: [540, 580],
        out: 7,
        lap: 0.36,
        flow: true,
        sway: 6,
        tail: 0.4,
        decay: 2,
      },
      {
        glyph: ember,
        spacing: 19,
        alpha: 0.64,
        size: [1.1, 2],
        life: [380, 520],
        stagger: 100,
        out: 13,
        rise: 9,
        sway: 4,
      },
    ],
  },
  dark: {
    matte: true,
    shade: true,
    waves: [
      { lift: [12, 0, 11], soft: 13, alpha: 0.56, life: 600 },
      { lift: [10, 1, 14], line: 1.1, alpha: 0.4, life: 600 },
    ],
    emit: [
      {
        glyph: mote,
        spacing: 16,
        alpha: 0.66,
        size: [1.1, 1.9],
        life: [500, 600],
        stagger: 35,
        pull: 17,
        along: 13,
        decay: 1.4,
      },
    ],
  },
  steel: {
    sheen: 0.3,
    waves: [{ lift: [0, 3], line: 1.2, soft: 9, alpha: 0.5 }],
    emit: [
      {
        spacing: 17,
        alpha: 0.72,
        size: [0.9, 1.5],
        life: [300, 440],
        stagger: 150,
        out: 20,
        fall: 6,
        tail: 0.26,
      },
    ],
  },
  fairy: {
    waves: [{ lift: [0, 5], soft: 14, alpha: 0.46 }],
    emit: [
      {
        glyph: sparkle,
        spacing: 14,
        alpha: 0.72,
        size: [2.6, 5.2],
        life: [380, 540],
        stagger: 95,
        out: 14,
        rise: 5,
        sway: 3,
        spin: 0.4,
        decay: 1.8,
      },
    ],
  },
  normal: {
    sheen: 0.24,
    waves: [
      { lift: [0, 14], line: 1.7, soft: 7, alpha: 0.52, life: 480 },
      { lift: [0, 9], line: 1.3, alpha: 0.46, delay: 110, life: 480 },
    ],
    emit: [],
  },
};

/** Reads one computed corner radius. Browsers keep percentages such as a circle's `50%`. */
function cornerRadius(value: string, width: number, height: number): number {
  const amount = Number.parseFloat(value) || 0;
  return clamp(
    value.includes('%') ? (amount * width) / 100 : amount,
    0,
    Math.min(width, height) / 2,
  );
}

function measureRim(style: CSSStyleDeclaration, width: number, height: number): Rim {
  const radii = [
    cornerRadius(style.borderTopLeftRadius, width, height),
    cornerRadius(style.borderTopRightRadius, width, height),
    cornerRadius(style.borderBottomRightRadius, width, height),
    cornerRadius(style.borderBottomLeftRadius, width, height),
  ] as const;
  const rounding = radii.reduce((sum, radius) => sum + radius, 0) * (2 - Math.PI / 2);
  return { width, height, radii, length: 2 * (width + height) - rounding };
}

/** Finds the point `distance` pixels clockwise along the outline from its top left. */
function traceRim(rim: Rim, distance: number): RimPoint {
  const { width, height, radii, length } = rim;
  const centers = [
    [radii[0], radii[0]],
    [width - radii[1], radii[1]],
    [width - radii[2], height - radii[2]],
    [radii[3], height - radii[3]],
  ] as const;
  let rest = ((distance % length) + length) % length;
  for (const [side, next] of [
    [0, 1],
    [1, 2],
    [2, 3],
    [3, 0],
  ] as const) {
    const angle = (side - 1) * (Math.PI / 2);
    const nx = Math.round(Math.cos(angle));
    const ny = Math.round(Math.sin(angle));
    const radius = radii[side];
    const edge = (side % 2 ? height : width) - radius - radii[next];
    if (rest < edge) {
      const [x, y] = centers[side];
      return { x: x + nx * radius - ny * rest, y: y + ny * radius + nx * rest, nx, ny };
    }
    rest -= edge;
    const arc = (radii[next] * Math.PI) / 2;
    if (rest < arc) {
      const [x, y] = centers[next];
      const turn = angle + rest / radii[next];
      const cos = Math.cos(turn);
      const sin = Math.sin(turn);
      return { x: x + cos * radii[next], y: y + sin * radii[next], nx: cos, ny: sin };
    }
    rest -= arc;
  }
  return { x: radii[0], y: 0, nx: 0, ny: -1 };
}

function outline(pen: CanvasRenderingContext2D, rim: Rim, lift: number): void {
  pen.beginPath();
  pen.roundRect(
    -lift,
    -lift,
    Math.max(0, rim.width + lift * 2),
    Math.max(0, rim.height + lift * 2),
    rim.radii.map((radius) => Math.max(0, radius + lift)),
  );
}

/** Scatters a group evenly along the outline, with enough jitter to hide the spacing. */
function scatter(emitter: Emitter, rim: Rim, scale: number): Particle[] {
  const count = emitter.count ?? clamp(Math.round(rim.length / emitter.spacing / scale), 7, 44);
  const particles: Particle[] = [];
  for (let i = 0; i < count; i++) {
    const at = ((i + (emitter.count ? 0 : Math.random())) / count) * rim.length;
    const { ny } = traceRim(rim, at);
    if ((emitter.region === 'crown' && ny > 0.1) || (emitter.region === 'foot' && ny < -0.1))
      continue;
    const delay = Math.random() * (emitter.stagger ?? 0);
    particles.push({
      emitter,
      at,
      delay,
      life: Math.min(range(emitter.life), DURATION - delay),
      size: range(emitter.size) * Math.sqrt(scale),
      push: range([0.4, 1.15]),
      turn: emitter.flow || Math.random() < 0.5 ? 1 : -1,
      phase: Math.random() * Math.PI * 2,
    });
  }
  return particles;
}

/** Where a particle is at one moment of its life. */
function locate({ rim, scale }: Burst, particle: Particle, progress: number): RimPoint {
  const { emitter, push, turn, phase } = particle;
  const travel = glide(progress);
  const along = (emitter.along ?? 0) * scale * push + (emitter.lap ?? 0) * rim.length;
  const from = traceRim(rim, particle.at + turn * along * travel);
  const reach =
    push * scale * ((emitter.out ?? 0) * travel + (emitter.pull ?? 0) * (1 - 2 * progress) ** 2);
  const sway = (emitter.sway ?? 0) * scale * progress * Math.sin(progress * 6 + phase);
  const fan =
    ((from.y - rim.height / 2) * from.nx - (from.x - rim.width / 2) * from.ny) /
    Math.max(rim.width, rim.height);
  const slide = sway + fan * reach * 1.3;
  const climb = push * scale * (emitter.rise ?? 0) * glide(progress, 1.4);
  const drop = scale * (emitter.fall ?? 0) * progress * progress;
  return {
    x: from.x + from.nx * reach - from.ny * slide,
    y: from.y + from.ny * reach + from.nx * slide - climb + drop,
    nx: from.nx,
    ny: from.ny,
  };
}

/** Fills the recent path of a particle as one shape, so its opacity is even along the ribbon. */
function paintTail(burst: Burst, particle: Particle, progress: number, tail: number): void {
  const { pen, inks } = burst;
  const steps = particle.emitter.lap ? 22 : 11;
  const path = Array.from({ length: steps + 1 }, (_, i) =>
    locate(burst, particle, Math.max(0, progress - (tail * i) / steps)),
  );
  const alpha = pen.globalAlpha;
  for (const [ink, width, strength] of [
    [inks.glow, 2.1, 0.28],
    [inks.body, 1, 0.8],
    [inks.spark, 0.45, 1],
  ] as const) {
    const left: [number, number][] = [];
    const right: [number, number][] = [];
    path.forEach((point, i) => {
      const before = path[Math.max(0, i - 1)] ?? point;
      const after = path[Math.min(steps, i + 1)] ?? point;
      const dx = after.x - before.x;
      const dy = after.y - before.y;
      const taper = particle.emitter.glyph
        ? (1 - i / steps) * Math.min(1, 0.35 + i)
        : Math.sin(Math.PI * (i / steps) ** 0.7);
      const half = (particle.size * width * taper) / 2;
      const unit = half / (Math.hypot(dx, dy) || 1);
      left.push([point.x - dy * unit, point.y + dx * unit]);
      right.unshift([point.x + dy * unit, point.y - dx * unit]);
    });
    pen.globalAlpha = alpha * strength;
    pen.fillStyle = ink;
    pen.beginPath();
    for (const [x, y] of [...left, ...right]) pen.lineTo(x, y);
    pen.fill();
  }
  pen.globalAlpha = alpha;
}

/** Strokes a jagged spark along the outline, with one fork that leaves it. */
function paintBolt(burst: Burst, particle: Particle): void {
  const { pen, rim, inks, scale } = burst;
  const steps = 7;
  const fork = 2 + Math.floor(noise(particle.phase, 40) * 3);
  const alpha = pen.globalAlpha;
  pen.beginPath();
  for (let i = 0; i <= steps; i++) {
    const { x, y, nx, ny } = traceRim(
      rim,
      particle.at + (particle.turn * particle.size * i) / steps,
    );
    const lift = (1 + 7 * noise(particle.phase, i) * Math.sin((Math.PI * i) / steps)) * scale;
    pen.lineTo(x + nx * lift, y + ny * lift);
  }
  const root = traceRim(rim, particle.at + (particle.turn * particle.size * fork) / steps);
  const base = (1 + 7 * noise(particle.phase, fork) * Math.sin((Math.PI * fork) / steps)) * scale;
  for (let i = 0; i <= 3; i++) {
    const lift = base + i * 4 * scale;
    const slide = i * particle.turn * (1 + 4 * noise(particle.phase, 20 + i)) * scale;
    const x = root.x + root.nx * lift - root.ny * slide;
    const y = root.y + root.ny * lift + root.nx * slide;
    if (i) pen.lineTo(x, y);
    else pen.moveTo(x, y);
  }
  for (const [ink, width, strength] of [
    [inks.glow, 5, 0.22],
    [inks.body, 2, 0.75],
    [inks.spark, 0.9, 1],
  ] as const) {
    pen.globalAlpha = alpha * strength;
    pen.strokeStyle = ink;
    pen.lineWidth = width;
    pen.stroke();
  }
}

function paintParticle(burst: Burst, particle: Particle): void {
  const { pen, inks } = burst;
  const { emitter } = particle;
  const progress = (burst.age - particle.delay) / particle.life;
  const alpha = emitter.alpha * envelope(progress, emitter.decay);
  if (alpha < 0.004) return;
  pen.save();
  pen.globalAlpha = alpha;
  if (emitter.bolt) paintBolt(burst, particle);
  if (emitter.tail) paintTail(burst, particle, progress, emitter.tail);
  if (emitter.glyph) {
    const { x, y } = locate(burst, particle, progress);
    pen.translate(x, y);
    if (emitter.spin)
      pen.rotate(particle.phase + particle.turn * emitter.spin * glide(progress, 1.5));
    emitter.glyph(pen, inks, particle.size, progress);
  }
  pen.restore();
}

/** Reads a wave's offset between its keyframes. */
function liftAt(lift: readonly number[], progress: number): number {
  const legs = lift.length - 1;
  const leg = Math.min(legs - 1, Math.floor(progress * legs));
  const from = lift[leg] ?? 0;
  const local = progress * legs - leg;
  return from + ((lift[leg + 1] ?? from) - from) * (legs > 1 ? smooth(local) : glide(local));
}

/** Paints the soft band as the shadow of an off-canvas stroke: one smooth pass, with no steps. */
function paintWave(burst: Burst, wave: Wave): void {
  const { pen, canvas, rim, inks, scale, ratio } = burst;
  const progress = (burst.age - (wave.delay ?? 0)) / (wave.life ?? 580);
  const alpha = wave.alpha * envelope(progress);
  if (alpha < 0.004) return;
  const lift = liftAt(wave.lift, progress) * scale;
  if (wave.soft) {
    const away = canvas.width * 2;
    pen.save();
    pen.globalAlpha = alpha;
    pen.shadowColor = inks.glow;
    pen.shadowBlur = wave.soft * scale * ratio * 0.95;
    pen.shadowOffsetX = away;
    pen.translate(-away / ratio, 0);
    pen.lineWidth = wave.soft * scale * 0.75;
    outline(pen, rim, lift);
    pen.stroke();
    pen.restore();
  }
  if (wave.line) {
    outline(pen, rim, lift);
    if (wave.split) {
      const arc = (rim.length + lift * 2 * Math.PI) / 4;
      pen.setLineDash([arc * 0.7, arc * 0.3]);
      pen.lineDashOffset = arc * 0.35;
    }
    pen.strokeStyle = inks.body;
    pen.globalAlpha = alpha;
    pen.lineWidth = wave.line * Math.sqrt(scale) * (1.15 - 0.75 * progress);
    pen.stroke();
    pen.setLineDash([]);
  }
}

/** Thins whatever crossed the button's face, more towards its middle, so its label stays legible. */
function clearFace({ pen, rim }: Burst): void {
  const inset = Math.min(rim.width, rim.height) * 0.045;
  pen.globalCompositeOperation = 'destination-out';
  pen.globalAlpha = 0.24;
  for (let i = 1; i <= 6; i++) {
    outline(pen, rim, -inset * i);
    pen.fill();
  }
  pen.globalCompositeOperation = 'source-over';
}

/** Lights the face around the press, and sweeps a reflection across polished types. */
function paintFace({ pen, rim, inks, touch, age, recipe }: Burst): void {
  pen.save();
  outline(pen, rim, 0);
  pen.clip();
  const press = age / 380;
  const radius = clamp(Math.min(rim.width, rim.height) * 0.8, 22, 64) * (0.55 + 0.6 * glide(press));
  pen.globalAlpha = envelope(press);
  pen.translate(touch.x, touch.y);
  stampGlow(pen, inks.gleam, radius, 0.17);
  pen.translate(-touch.x, -touch.y);
  if (recipe.sheen) {
    const sweep = age / 520;
    const band = clamp(rim.width * 0.2, 14, 40);
    const slant = rim.height * 0.5;
    const x = (rim.width + 2 * (band + slant)) * smooth(sweep) - band - slant;
    const shine = pen.createLinearGradient(x - band, 0, x + band, slant);
    shine.addColorStop(0, '#fff0');
    shine.addColorStop(0.5, '#fff');
    shine.addColorStop(1, '#fff0');
    pen.globalAlpha = recipe.sheen * Math.sin(Math.PI * clamp(sweep, 0, 1));
    pen.fillStyle = shine;
    pen.fillRect(0, 0, rim.width, rim.height);
  }
  pen.restore();
}

function paint(burst: Burst): void {
  const { pen, canvas, ratio, scale, recipe } = burst;
  const margin = MARGIN * scale * ratio;
  pen.setTransform(1, 0, 0, 1, 0, 0);
  pen.clearRect(0, 0, canvas.width, canvas.height);
  pen.setTransform(ratio, 0, 0, ratio, margin, margin);
  pen.lineCap = pen.lineJoin = 'round';
  pen.globalCompositeOperation = burst.additive ? 'lighter' : 'source-over';
  for (const wave of recipe.waves) paintWave(burst, wave);
  for (const particle of burst.particles) paintParticle(burst, particle);
  clearFace(burst);
  paintFace(burst);
}

function tick(now: number): void {
  const step = clamp(now - last, 0, MAX_STEP);
  last = now;
  for (const burst of bursts) {
    burst.age += step;
    if (!burst.button.isConnected) burst.canvas.style.opacity = '0';
    if (burst.age < DURATION) paint(burst);
    else {
      bursts.delete(burst);
      burst.canvas.remove();
      burst.canvas.width = burst.canvas.height = 0;
    }
  }
  frame = bursts.size ? requestAnimationFrame(tick) : 0;
}

/** Renders a soft round glow once, so particles copy a bitmap instead of building gradients. */
function createStamp(color: string): HTMLCanvasElement {
  const stamp = document.createElement('canvas');
  stamp.width = stamp.height = 64;
  const pen = stamp.getContext('2d');
  if (!pen) return stamp;
  const fade = pen.createRadialGradient(32, 32, 0, 32, 32, 32);
  for (const [stop, alpha] of [
    [0, 1],
    [0.2, 0.7],
    [0.45, 0.28],
    [0.7, 0.08],
    [1, 0],
  ] as const)
    fade.addColorStop(stop, 'rgb(0 0 0 / ' + alpha + ')');
  pen.fillStyle = fade;
  pen.fillRect(0, 0, 64, 64);
  pen.globalCompositeOperation = 'source-in';
  pen.fillStyle = color;
  pen.fillRect(0, 0, 64, 64);
  return stamp;
}

/** Picks paints that read on the theme: pale cores in the dark, deeper shapes on light panels. */
function mixInks(style: CSSStyleDeclaration, dark: boolean, shade?: boolean): Inks {
  const light = style.getPropertyValue('--type-light').trim();
  const color = style.getPropertyValue('--type-color').trim();
  const deep = style.getPropertyValue('--type-deep').trim();
  return {
    halo: createStamp(light),
    gleam: createStamp('#fff'),
    glow: shade && !dark ? deep : light,
    body: dark ? color : 'color-mix(in srgb, ' + light + ' 74%, ' + deep + ')',
    spark: 'color-mix(in srgb, ' + (dark ? color + ' 35%, white)' : light + ' 42%, ' + deep + ')'),
    glint: dark ? '#fff' : color,
  };
}

/** Plays the effect of the pressed type button, from a `click` listener on the document. */
export function burstOnTypeClick(event: MouseEvent): void {
  if (!(event.target instanceof Element)) return;
  const button = event.target.closest<HTMLButtonElement>('button[data-type]:enabled');
  if (!button || prefersReducedMotion()) return;
  const type = normalizeTypeName(button.dataset['type'] ?? '');
  const box = button.getBoundingClientRect();
  if (!type || !box.width || !box.height) return;

  const canvas = document.createElement('canvas');
  const pen = canvas.getContext('2d');
  if (!pen || typeof pen.roundRect !== 'function') return;

  const scale = clamp(Math.sqrt(box.width * box.height) / 84, 0.72, 1.35);
  const ratio = clamp(window.devicePixelRatio || 1, 1, 2);
  const margin = MARGIN * scale;
  const width = box.width + margin * 2;
  const height = box.height + margin * 2;
  canvas.width = Math.ceil(width * ratio);
  canvas.height = Math.ceil(height * ratio);
  canvas.className = 'type-burst';
  canvas.dataset['type'] = type;
  canvas.setAttribute('aria-hidden', 'true');
  Object.assign(canvas.style, {
    position: 'fixed',
    inset: 'auto',
    left: box.left - margin + 'px',
    top: box.top - margin + 'px',
    width: canvas.width / ratio + 'px',
    height: canvas.height / ratio + 'px',
    maxWidth: 'none',
    maxHeight: 'none',
    margin: '0',
    padding: '0',
    border: '0',
    background: 'none',
    pointerEvents: 'none',
    zIndex: '100',
    transition: 'opacity 140ms ease-out',
  });

  for (const burst of bursts) if (burst.button === button) burst.canvas.style.opacity = '0';

  const style = getComputedStyle(button);
  const dark = document.documentElement.dataset['theme'] === 'obsidian';
  const rim = measureRim(style, box.width, box.height);
  const recipe = recipes[type];
  bursts.add({
    button,
    canvas,
    pen,
    recipe,
    rim,
    inks: mixInks(style, dark, recipe.shade),
    particles: recipe.emit.flatMap((emitter) => scatter(emitter, rim, scale)),
    scale,
    ratio,
    additive: dark && !recipe.matte,
    touch: event.detail
      ? { x: event.clientX - box.left, y: event.clientY - box.top }
      : { x: box.width / 2, y: box.height / 2 },
    age: 0,
  });

  if (button.closest('dialog[open]')) canvas.popover = 'manual';
  document.body.append(canvas);
  if (canvas.popover) canvas.showPopover();
  if (!frame) {
    last = performance.now();
    frame = requestAnimationFrame(tick);
  }
}

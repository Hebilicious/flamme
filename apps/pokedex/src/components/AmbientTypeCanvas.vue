<script setup vapor lang="ts">
import { onBeforeUnmount, onMounted, shallowRef, watch } from 'vue';
import { normalizeTypeName, type PokemonTypeName } from '../../shared/type-chart.js';
import { prefersReducedMotion } from '../view-transition.js';

const props = defineProps<{
  readonly id: number;
  readonly primary: string;
  readonly secondary: string | null;
  readonly active: boolean;
}>();
const surface = shallowRef<HTMLCanvasElement | null>(null);
const second = shallowRef<HTMLElement | null>(null);
const shapes: Record<PokemonTypeName, readonly [number, string, boolean?]> = {
  normal: [6, 'M-2 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0M0 0h.45'],
  fire: [2.4, 'M0-3Q3 4 0 3Q-2 2 0-3Z', true],
  water: [4, 'M-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0M-2 0q0-2 2-2'],
  electric: [0.6, 'M-5 4-1-1 1 1 5-4'],
  grass: [5, 'M-2 4Q-4-2 2-4Q4 2-2 4ZM-2 4 1-2'],
  ice: [6, 'M0-4V4M-3-2 3 2M-3 2 3-2M-1-3 0-2 1-3M-1 3 0 2 1 3'],
  fighting: [0.8, 'M-8 4 6-4 8-4-6 4Z', true],
  poison: [3.2, 'M-2-4Q-6 2-2 2Q2 2-2-4M2-1Q-1 4 2 4Q5 4 2-1', true],
  ground: [2, 'M-2-1H1V1H-2Z', true],
  flying: [2.8, 'M-12 2Q-5-3 12 0'],
  psychic: [5, 'M-4-1C-3-4 4-3 4 0M4 1C1 4-4 3-4 0'],
  bug: [4, 'M0 0Q-4-3-3 0Q-2 3 0 0Q4-3 3 0Q2 3 0 0', true],
  rock: [4, 'M-3 1-1-3 2-2 3 2 0 3ZM-1-3 0 3'],
  ghost: [5, 'M0-6Q-7 0 1 6Q-1 1 3 4Q6-2 0-6Z', true],
  dragon: [3, 'M-5 5Q-2-2 5-5Q0 1 4 2Q0 1-5 5Z', true],
  dark: [5, 'M3-5Q-7 0 3 5Q-3 0 3-5Z', true],
  steel: [1.5, 'M-1 5 0-5 1 0Z', true],
  fairy: [3, 'M0-4Q0 0 4 0Q0 0 0 4Q0 0-4 0Q0 0 0-4Z', true],
};
interface Particle {
  kind: PokemonTypeName;
  stamp: HTMLCanvasElement;
  x: number;
  y: number;
  offset: number;
  side: number;
}
let pool: Particle[] = [];
let width = 0;
let height = 0;
let ratio = 1;
let frame = 0;
let last = 0;
let ctx: CanvasRenderingContext2D | null = null;
let resize: ResizeObserver | undefined;
const phone = window.matchMedia?.('(max-width:48rem)');
function stamp(kind: PokemonTypeName, color: string) {
  const bitmap = document.createElement('canvas');
  bitmap.width = bitmap.height = 56;
  const pen = bitmap.getContext('2d')!;
  pen.setTransform(2, 0, 0, 2, 28, 28);
  pen.strokeStyle = pen.fillStyle = color;
  pen.lineWidth = 1;
  if (kind === 'ghost') {
    pen.shadowColor = color;
    pen.shadowBlur = 4;
  }
  const path = new Path2D(shapes[kind][1]);
  if (shapes[kind][2]) {
    // oxlint-disable-next-line unicorn/no-array-fill-with-reference-type -- CanvasRenderingContext2D.fill consumes a Path2D
    pen.fill(path);
  } else pen.stroke(path);
  return bitmap;
}
function reset() {
  const canvas = surface.value;
  if (!canvas || !ctx) return;
  const primary = normalizeTypeName(props.primary) ?? 'normal';
  const secondary = normalizeTypeName(props.secondary ?? '');
  const first = stamp(primary, getComputedStyle(canvas).getPropertyValue('--type-color').trim());
  const other =
    secondary && second.value
      ? stamp(secondary, getComputedStyle(second.value).getPropertyValue('--type-color').trim())
      : null;
  let seed = props.id * 673 + primary.charCodeAt(0);
  function random() {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  }
  pool = [];
  let sparks = 0;
  const count = phone?.matches ? 18 : 36;
  for (let i = 0; i < count; i++) {
    const alt = !!secondary && i % 3 === 2;
    const kind = alt && secondary ? secondary : primary;
    if (kind === 'electric' && ++sparks > 2) continue;
    pool.push({
      kind,
      stamp: alt && other ? other : first,
      x: random(),
      y: random(),
      offset: random(),
      side: i % 2 ? 1 : -1,
    });
  }
}
function measure() {
  const canvas = surface.value;
  if (!canvas) return;
  const next = Math.min(window.devicePixelRatio || 1, 2);
  if (width === canvas.clientWidth && height === canvas.clientHeight && next === ratio) return;
  width = canvas.clientWidth;
  height = canvas.clientHeight;
  ratio = next;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
}
function draw(c: CanvasRenderingContext2D, p: Particle, now: number) {
  const life = shapes[p.kind][0];
  const progress = (now / life + p.offset) % 1;
  const time = life * progress;
  const angle = 2 * Math.PI * p.x;
  const wave = Math.sin(time * 3 + angle);
  let x = p.x * width;
  let y = p.y * height;
  let scale = 1;
  let turn = 0;
  let radius = 0;
  let orbit = angle;
  let slice = 1;
  switch (p.kind) {
    case 'normal':
      x += 6 * time;
      y += 3 * wave;
      break;
    case 'fire':
      y = height * (0.4 + 0.6 * p.y) - 38 * time;
      x += 9 * wave;
      scale = 1 - progress;
      break;
    case 'water':
      y = height * (0.3 + 0.7 * p.y) - 19 * time;
      x += 6 * wave;
      scale = 0.6 + p.y;
      break;
    case 'electric':
      radius = height * 0.41;
      orbit += p.side * 0.4 * progress;
      slice = Math.ceil(progress * 3) / 3;
      break;
    case 'grass':
      x -= 14 * time;
      y += 9 * time;
      turn = time * 60;
      break;
    case 'ice':
      y += 11 * time;
      turn = time * 18;
      break;
    case 'fighting':
      x = width / 2 + p.side * Math.max(width * 0.28, width * 0.48 - 68 * time);
      turn = 20 * p.side;
      break;
    case 'poison':
      y -= 13 * time;
      scale = Math.min(1.5, 0.65 + progress * 1.5, 6 * (1 - progress));
      break;
    case 'ground':
      x += 16 * time;
      y = height * (0.82 + p.y * 0.18) - 8 * Math.abs(Math.sin(time * 6));
      break;
    case 'flying':
      x += 46 * time;
      y -= 7 * time + 4 * wave;
      break;
    case 'psychic':
      radius = height * 0.41 - 5 * time;
      orbit += (time * Math.PI) / 9;
      turn = time * 20;
      break;
    case 'bug':
      x += time * 16 + wave * 4;
      y -= time * 16 + Math.sin(time * 16) * 4;
      break;
    case 'rock':
      y = height * (0.86 + 0.08 * p.y) - 7 * time;
      turn = time * 24;
      break;
    case 'ghost':
      y -= 11 * time;
      x += 12 * wave;
      break;
    case 'dragon':
      radius = height * 0.32 + 9 * time;
      orbit += (time * Math.PI) / 6;
      turn = time * 30;
      break;
    case 'dark':
      radius = height * 0.41;
      orbit -= (time * 14 * Math.PI) / 180;
      turn = (orbit * 180) / Math.PI;
      break;
    case 'steel':
      y = height * 0.87 - 35 * Math.abs(time - 0.75);
      x += time * 23;
      turn = Math.sign(time - 0.75) * 35;
      break;
    case 'fairy':
      y -= 9 * time;
      scale = (0.5 + 0.5 * Math.sin(progress * Math.PI)) * (0.75 + p.y);
      break;
  }
  if (radius) {
    x = width / 2 + Math.cos(orbit) * radius;
    y = height / 2 + Math.sin(orbit) * radius;
  }
  x = (x + width) % width;
  y = (y + height) % height;
  const central =
    Math.abs(x - width / 2) < width * 0.25 && Math.abs(y - height / 2) < height * 0.25;
  c.globalAlpha = (central ? 0.1 : 0.38) * Math.sin(progress * Math.PI);
  c.setTransform(ratio, 0, 0, ratio, x * ratio, y * ratio);
  c.rotate((turn * Math.PI) / 180);
  c.scale(scale, scale);
  c.drawImage(p.stamp, 0, 0, 56 * slice, 56, -14, -14, 28 * slice, 28);
}
function tick(now: number) {
  if (!ctx || !props.active || document.hidden || prefersReducedMotion()) return;
  if (now - last >= 1000 / 30 && width && height) {
    last = now;
    ctx.resetTransform();
    ctx.clearRect(0, 0, width * ratio, height * ratio);
    for (const particle of pool) draw(ctx, particle, now / 1000);
  }
  frame = requestAnimationFrame(tick);
}
function schedule() {
  if (frame) cancelAnimationFrame(frame);
  if (props.active && ctx && !document.hidden) frame = requestAnimationFrame(tick);
}
watch(() => props.active, schedule);
watch(() => [props.id, props.primary, props.secondary], reset, { flush: 'post' });
onMounted(() => {
  if (typeof Path2D !== 'function' || !surface.value || prefersReducedMotion()) return;
  ctx = surface.value.getContext('2d');
  if (!ctx) return;
  measure();
  reset();
  schedule();
  if (typeof ResizeObserver === 'function') {
    resize = new ResizeObserver(measure);
    resize.observe(surface.value);
  }
  window.addEventListener('resize', measure);
  phone?.addEventListener('change', reset);
  document.addEventListener('visibilitychange', schedule);
});
onBeforeUnmount(() => {
  if (frame) cancelAnimationFrame(frame);
  resize?.disconnect();
  window.removeEventListener('resize', measure);
  phone?.removeEventListener('change', reset);
  document.removeEventListener('visibilitychange', schedule);
});
</script>

<template>
  <canvas ref="surface" :data-type="primary" aria-hidden="true"></canvas
  ><span ref="second" :data-type="secondary" hidden></span>
</template>
<style scoped>
canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}
</style>

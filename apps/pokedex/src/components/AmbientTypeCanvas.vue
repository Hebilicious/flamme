<script setup vapor lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { normalizeTypeName, type PokemonTypeName } from '../../shared/type-chart.js';
import { formatDexNumber } from '../../shared/dex-search.js';
import HabitatLandscape from './HabitatLandscape.vue';

const props = defineProps<{
  readonly id: number;
  readonly primary: string;
  readonly secondary: string | null;
  readonly active: boolean;
  readonly reduced: boolean;
  readonly habitat: string | null;
}>();
const surface = shallowRef<HTMLCanvasElement | null>(null);
const scene = shallowRef<HTMLElement | null>(null);
const terrain = shallowRef<HTMLElement | null>(null);
const number = computed(() => formatDexNumber(props.id).slice(1));
const projection = shallowRef<HTMLCanvasElement | null>(null);
const printed = ref(false);
const weather = computed(() => ({
  key: [props.primary, props.secondary, props.habitat].join('/'),
  primary: props.primary,
  secondary: props.secondary,
  habitat: props.habitat,
}));
const layers = shallowRef([weather.value]);
watch(weather, (next, previous) => {
  if (previous.key === next.key) return;
  const under = layers.value.filter((layer) => layer.key !== next.key).slice(-2);
  layers.value = props.reduced ? [next] : [...under, next];
});

function settle(layer: string) {
  if (weather.value.key === layer && layers.value.length > 1) layers.value = [weather.value];
}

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
  depth: number;
}
let dirty = true;
let pool: Particle[] = [];
let previousPool: Particle[] = [];
let changed = 0;
let targetX = 0;
let targetY = 0;
let dx = 0;
let dy = 0;
let center = 0;
let horizon = 0;
let field = 0;
let fieldHeight = 0;
let quality = 1;
let samples = 0;
let sampleStart = 0;
let elapsed = 0;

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
  pen.lineWidth = 1.25;
  pen.shadowColor = color;
  pen.shadowBlur = kind === 'ghost' || kind === 'fire' ? 10 : 5;
  const path = new Path2D(shapes[kind][1]);
  if (shapes[kind][2]) {
    // oxlint-disable-next-line unicorn/no-array-fill-with-reference-type -- CanvasRenderingContext2D.fill consumes a Path2D
    pen.fill(path);
  } else pen.stroke(path);
  pen.strokeStyle = pen.fillStyle = 'white';
  pen.lineWidth = 0.65;
  pen.globalAlpha = 0.85;
  pen.stroke(path);
  return bitmap;
}
function invalidate() {
  dirty = true;
  if (props.reduced) schedule();
}
function reset() {
  const canvas = surface.value;
  if (!canvas || !ctx) return;
  dirty = false;
  const primary = normalizeTypeName(props.primary) ?? 'normal';
  const secondary = normalizeTypeName(props.secondary ?? '');
  const style = getComputedStyle(canvas);
  const first = stamp(primary, style.getPropertyValue('--type-light').trim());
  const other = secondary
    ? stamp(secondary, style.getPropertyValue('--secondary-light').trim())
    : null;
  let seed = props.id * 673 + primary.charCodeAt(0);
  function random() {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  }
  previousPool = props.reduced ? [] : pool;
  changed = elapsed;
  pool = [];
  const count = phone?.matches ? 48 : 104;
  for (let i = 0; i < count; i++) {
    const alt = !!secondary && i % 2 === 1;
    const kind = alt && secondary ? secondary : primary;
    pool.push({
      kind,
      stamp: alt && other ? other : first,
      x: random(),
      y: random(),
      offset: random(),
      side: random() > 0.5 ? 1 : -1,
      depth: 0.45 + random() ** 2 * 1.6,
    });
  }
}
function measure() {
  const canvas = surface.value;
  if (!canvas) return;
  const next = Math.min(window.devicePixelRatio || 1, quality === 1 ? 1.5 : 1);
  if (width === canvas.clientWidth && height === canvas.clientHeight && next === ratio) return;
  width = canvas.clientWidth;
  height = canvas.clientHeight;
  ratio = next;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const well = scene.value?.parentElement?.querySelector('#specimen-well')?.getBoundingClientRect();
  if (well) {
    const bounds = canvas.getBoundingClientRect();
    center = well.left + well.width / 2 - bounds.left;
    horizon = well.top + well.height / 2 - bounds.top;
    field = well.width;
    fieldHeight = well.height;
  }
  render();
}
function draw(c: CanvasRenderingContext2D, p: Particle, now: number, alpha: number) {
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
      y = height * (0.12 + 0.88 * p.y) - 52 * time;
      x += 9 * wave;
      scale = 1.4 - progress;
      turn = 20 * wave;
      break;
    case 'water':
      y = height * (0.3 + 0.7 * p.y) - 19 * time;
      x += 6 * wave;
      scale = 0.6 + p.y;
      break;
    case 'electric':
      radius = fieldHeight * (0.31 + p.y * 0.42);
      orbit += p.side * 0.13 * progress;
      slice = Math.ceil(progress * 4) / 4;
      turn = 45 + (angle * 180) / Math.PI;
      scale = p.depth > 1.5 ? 2 : 0.75;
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
      radius = fieldHeight * 0.41 - 5 * time;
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
      radius = fieldHeight * 0.32 + 9 * time;
      orbit += (time * Math.PI) / 6;
      turn = time * 30;
      break;
    case 'dark':
      radius = fieldHeight * 0.41;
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
    x = center + Math.cos(orbit) * radius;
    y = horizon + Math.sin(orbit) * radius;
  }
  x = ((x + width) % width) + dx * p.depth;
  y = ((y + height) % height) + dy * p.depth;
  scale *= p.depth;
  c.globalAlpha = alpha * Math.sin(progress * Math.PI) * Math.min(1, p.depth * 0.88);
  c.setTransform(ratio, 0, 0, ratio, x * ratio, y * ratio);
  c.rotate((turn * Math.PI) / 180);
  c.scale(scale, scale);
  c.drawImage(p.stamp, 0, 0, 56 * slice, 56, -14, -14, 28 * slice, 28);
}
function project(c: CanvasRenderingContext2D) {
  const image = projection.value;
  if (!image || !printed.value || !field) return;
  const w = Math.min(field * 0.97, fieldHeight * 1.44);
  const h = (w * image.height) / image.width;
  const left = center - w / 2 + dx * 0.5;
  const top = horizon - fieldHeight * 0.47 + dy * 0.5;
  const fire = props.primary === 'fire';
  const water = props.primary === 'water';
  const speed = fire ? 5 : water ? 2.4 : 1;
  const amplitude = fire ? 4 : water ? 6 : 1.8;
  c.setTransform(ratio, 0, 0, ratio, 0, 0);
  c.globalAlpha = 0.29;
  for (let y = 0; y < image.height; y += 6) {
    const bend = Math.sin(elapsed * speed + y * (fire ? 0.12 : 0.05));
    const offset = amplitude * bend * Math.sin(y * 0.023 + elapsed);
    const start = Math.round((h * y) / image.height);
    const end = Math.round((h * (y + 6)) / image.height);
    c.drawImage(image, 0, y, image.width, 6, left + offset, top + start, w, end - start);
  }
}

function render() {
  if (!ctx || !width || !height || !props.active || document.hidden) return;
  if (dirty) reset();
  ctx.resetTransform();
  ctx.clearRect(0, 0, width * ratio, height * ratio);
  project(ctx);
  const progress = previousPool.length ? Math.min(1, (elapsed - changed) / 0.24) : 1;
  if (progress === 1) previousPool = [];
  for (let i = 0; i < previousPool.length * quality; i++)
    draw(ctx, previousPool[i]!, elapsed, 1 - progress);
  for (let i = 0; i < pool.length * quality; i++) draw(ctx, pool[i]!, elapsed, progress);
}

function tick(now: number) {
  if (!ctx || !props.active || props.reduced || document.hidden) return;
  const dt = now - last;
  if (!last || dt >= (quality === 1 ? 15 : 31)) {
    elapsed += last ? Math.min(dt, 66) / 1000 : 0;
    last = now;
    if (!samples) sampleStart = now;
    if (++samples === 45) {
      if (quality === 1 && now - sampleStart > 1050) {
        quality = 0.5;
        measure();
      }
      samples = 0;
    }
    if (terrain.value && Math.abs(targetX - dx) + Math.abs(targetY - dy) > 0.05) {
      dx += (targetX - dx) * 0.13;
      dy += (targetY - dy) * 0.13;
      terrain.value.style.setProperty(
        '--drift',
        'translate(' + dx * 0.4 + 'px,' + dy * 0.4 + 'px)',
      );
    }
    render();
  }
  frame = requestAnimationFrame(tick);
}

function schedule() {
  cancelAnimationFrame(frame);
  last = samples = 0;
  if (!props.active || !ctx || document.hidden) return;
  if (props.reduced) {
    previousPool = [];
    dx = dy = targetX = targetY = 0;
    terrain.value?.style.removeProperty('--drift');
    render();
  } else frame = requestAnimationFrame(tick);
}

function point(event: PointerEvent) {
  if (!props.active || props.reduced || event.pointerType === 'touch' || !scene.value) return;
  const rect = scene.value.getBoundingClientRect();
  targetX = 30 * ((event.clientX - rect.left) / width - 0.5);
  targetY = 22 * ((event.clientY - rect.top) / height - 0.5);
}
function leave() {
  targetX = targetY = 0;
}

interface DrawableContext extends CanvasRenderingContext2D {
  drawElementImage?: (source: Element, x: number, y: number, w: number, h: number) => void;
}
function print() {
  const canvas = projection.value;
  const source = canvas?.firstElementChild;
  if (!canvas || !source || !ctx) return;
  const pen: DrawableContext | null = canvas.getContext('2d');
  if (!pen?.drawElementImage) return;
  try {
    pen.clearRect(0, 0, canvas.width, canvas.height);
    pen.drawElementImage(source, 0, 0, canvas.width, canvas.height);
    printed.value = true;
    if (props.reduced) render();
  } catch {
    printed.value = false;
  }
}

watch([() => props.active, () => props.reduced], ([active], [wasActive]) => {
  if (active && !wasActive && quality !== 1) {
    quality = 1;
    measure();
  }
  schedule();
});
watch([() => props.id, () => props.primary, () => props.secondary], invalidate, { flush: 'post' });
let hero: HTMLElement | null = null;
onMounted(() => {
  if (typeof Path2D !== 'function' || !surface.value) return;
  ctx = surface.value.getContext('2d');
  if (!ctx) return;
  hero = scene.value?.parentElement ?? null;
  hero?.addEventListener('pointermove', point);
  hero?.addEventListener('pointerleave', leave);
  const canvas = projection.value;
  if (canvas && 'content' in canvas && 'onpaint' in canvas) {
    canvas.setAttribute('content', 'drawable');
    if (canvas.content === 'drawable') {
      canvas.firstElementChild?.setAttribute('drawable', '');
      canvas.addEventListener('paint', print);
    }
  }
  measure();
  schedule();
  if (typeof ResizeObserver === 'function') {
    resize = new ResizeObserver(measure);
    resize.observe(surface.value);
  }
  window.addEventListener('resize', measure);
  phone?.addEventListener('change', invalidate);
});
onBeforeUnmount(() => {
  cancelAnimationFrame(frame);
  hero?.removeEventListener('pointermove', point);
  hero?.removeEventListener('pointerleave', leave);
  projection.value?.removeEventListener('paint', print);
  resize?.disconnect();
  window.removeEventListener('resize', measure);
  phone?.removeEventListener('change', invalidate);
});
</script>

<template>
  <div class="scene" ref="scene" aria-hidden="true">
    <div ref="terrain" class="terrain">
      <div
        v-for="layer in layers"
        :key="layer.key"
        class="weather"
        @transitionend.self="settle(layer.key)"
        :data-type="layer.primary"
        :data-region="!layer.habitat || undefined"
        :data-secondary-type="layer.secondary"
      >
        <HabitatLandscape :habitat="layer.habitat" />
      </div>
    </div>
    <div class="grid"></div>
    <div class="projection-slot">
      <span v-if="!printed" class="fallback">{{ number }}</span>
    </div>
    <canvas ref="projection" class="projection" width="640" height="240">
      <span>{{ number }}</span>
    </canvas>
    <canvas class="particles" ref="surface"></canvas>
    <div class="veil"></div>
  </div>
</template>

<style scoped>
.scene,
.terrain,
.weather,
.particles,
.grid,
.veil {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.scene {
  z-index: -1;
  overflow: clip;
  border-radius: inherit;
  --center: calc(50% + (var(--identity-width) - var(--brief-width)) / 2);
}
.terrain :deep(.landscape > g) {
  transform-origin: center;
  transform: var(--drift, translate(0)) scale(1.05);
}
.weather {
  --second: var(--type-light);
  --sun: color-mix(in srgb, var(--type-light) var(--scene-strength), var(--scene-light));
  --sky: color-mix(in srgb, var(--second) var(--scene-strength), var(--scene-light));
  background:
    radial-gradient(ellipse 22% 37% at var(--center) 62%, var(--scene-light), transparent),
    radial-gradient(ellipse 48% 72% at 35% 73%, var(--sun) 22%, transparent),
    radial-gradient(ellipse 39% 75% at 66% 28%, var(--sky) 13%, transparent),
    linear-gradient(
      122deg,
      color-mix(in srgb, var(--type-deep) 75%, var(--scene-sky)),
      var(--scene-sky) 50%,
      var(--sky)
    );
  transition: opacity 240ms var(--travel);
}
.weather[data-secondary-type] {
  --second: var(--secondary-light);
}
@starting-style {
  .weather + .weather {
    opacity: 0;
  }
}
.weather::before {
  content: '';
  position: absolute;
  inset: 0;
  background: repeating-conic-gradient(
    from -34deg at 57% -24%,
    transparent 0 5deg,
    #ffffff21 6deg,
    transparent 8deg 14deg,
    #ffffff10 15deg 17deg,
    transparent 17deg 21deg
  );
  mask-image: linear-gradient(black, transparent 84%);
}
.weather .landscape {
  position: absolute;
  bottom: 0;
  height: 65%;
  mask-image: linear-gradient(transparent, black 18%);
  opacity: 0.73;
  color: color-mix(in srgb, var(--type-deep) 42%, var(--scene-ridge));
}
.weather[data-region] .landscape {
  opacity: 0.29;
}
.grid {
  background:
    linear-gradient(transparent calc(100% - 1px), #fff2 0) 0 0/100% 32px,
    linear-gradient(90deg, transparent calc(100% - 1px), #fff2 0) 0 0/32px 100%;
  mask-image: linear-gradient(black, transparent 84%);
}
.projection-slot {
  position: absolute;
  inset-inline: calc(var(--scene-pad) + var(--identity-width) + var(--scene-gap))
    calc(var(--scene-pad) + var(--brief-width) + var(--scene-gap));
  top: 50%;
  height: var(--well-height);
  transform: translateY(-50%);
  container-type: size;
  color: var(--scene-light);
}
.fallback {
  position: absolute;
  inset: 5% 0 auto;
  text-align: center;
  opacity: 0.29;
  font: 700 min(37cqw, 53cqh)/1 var(--display);
  letter-spacing: -0.07em;
}
.projection {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
}
.projection span {
  width: 640px;
  height: 240px;
  font: 700 240px/1 var(--display);
  letter-spacing: -0.07em;
  text-align: center;
  color: var(--scene-light);
}
.particles {
  width: 100%;
  height: 100%;
}
.veil {
  --left: color-mix(in srgb, var(--scene-paper) var(--scene-cover), var(--type-color));
  --right: color-mix(in srgb, var(--scene-paper) var(--scene-cover), var(--secondary));
  background:
    linear-gradient(
      -90deg,
      var(--right),
      color-mix(in srgb, var(--right) 66%, transparent) var(--brief-width),
      transparent 46%
    ),
    linear-gradient(0deg, var(--scene-paper), transparent 18%);
  box-shadow:
    inset 0 1px 0 #fff5,
    inset 0 0 0 1px var(--divider);
  border-radius: inherit;
}
@media (min-width: 70rem) {
  .veil::before {
    content: '';
    position: absolute;
    inset: 0;
    background: linear-gradient(
      90deg,
      var(--left),
      color-mix(in srgb, var(--left) 66%, transparent) var(--identity-width),
      transparent 50%
    );
    mask-image: linear-gradient(black 58%, #000e 73%, #000b 87%, black);
  }
}
@media (max-width: 69.99rem) {
  .projection-slot {
    inset-inline-end: var(--scene-pad);
    top: calc(var(--scene-pad) + var(--stage-rail));
    transform: none;
  }
  .terrain {
    bottom: auto;
    height: calc(var(--well-height) + 2 * var(--stage-rail) + var(--scene-pad) * 2);
  }
  .veil {
    background:
      linear-gradient(
        90deg,
        var(--left),
        color-mix(in srgb, var(--left) 94%, transparent) var(--identity-width),
        transparent 58%
      ),
      linear-gradient(0deg, var(--right) 28%, transparent 46%);
  }
}
@media (max-width: 48rem) {
  .terrain {
    top: 58px;
    height: calc(var(--well-height) + 2 * var(--stage-rail) + 120px);
  }
  .projection-slot {
    inset-inline: 10px;
    top: calc(132px + var(--stage-rail));
  }
  .veil {
    background: linear-gradient(
      180deg,
      var(--left),
      color-mix(in srgb, var(--left) 90%, transparent) 88px,
      transparent 198px,
      transparent calc(176px + var(--well-height)),
      var(--right) calc(260px + var(--well-height)),
      var(--left)
    );
  }
}
</style>

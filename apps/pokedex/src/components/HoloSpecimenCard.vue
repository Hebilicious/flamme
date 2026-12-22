<script setup vapor lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { formatDexNumber } from '../../shared/dex-search.js';
import { statValue } from '../dex-index.js';
import { statColumns } from '../dex-query.js';
import { useFlammeTelemetry } from '../telemetry.js';
import InstrumentIcon from './InstrumentIcon.vue';
import { useSheets } from '../sheet.js';
import InstrumentSheet from './InstrumentSheet.vue';

const props = defineProps<{
  readonly species: {
    readonly id: number;
    readonly name: string;
    readonly base_stats: unknown;
    readonly baseStatTotal: number;
  };
  readonly image: string;
  readonly local: string;
  readonly shiny: boolean;
  readonly reduced: boolean;
}>();
const { activeType, activeSecondaryType } = useFlammeTelemetry();
const card = computed(() =>
  Object.freeze({
    name: props.species.name,
    number: formatDexNumber(props.species.id),
    stats: statColumns.map(({ label, field }) => ({
      label,
      value: statValue(props.species.base_stats, field) ?? 0,
    })),
    total: props.species.baseStatTotal,
    types: activeSecondaryType.value
      ? [activeType.value, activeSecondaryType.value]
      : [activeType.value],
    image: props.image,
    shiny: props.shiny,
  }),
);
const description = computed(() =>
  [
    card.value.number,
    (card.value.shiny ? 'Shiny ' : '') + card.value.name,
    card.value.types.join(' / '),
    ...card.value.stats.map((stat) => stat.label + ' ' + stat.value),
    'BST ' + card.value.total,
  ].join(' · '),
);
const sheets = useSheets();
const enlarged = computed(() => sheets.sheet.value === 'card');
const foil = ref(true);
const drawn = ref(false);
const exporting = ref(false);
const failure = ref('');
const substitute = ref(false);
const target = shallowRef<HTMLElement | null>(null);
const plate = shallowRef<HTMLElement | null>(null);
const surface = shallowRef<HTMLCanvasElement | null>(null);
const stops = [
  [0, 'transparent'],
  [0.38, '#39ecff'],
  [0.47, '#ffe77d'],
  [0.55, '#ff69cc'],
  [0.64, 'transparent'],
] as const;
let offset = 0;
let strength = 0.22;
let disposed = false;
let repaint: (() => void) | undefined;
function tilt(x: number, y: number) {
  offset = props.reduced ? 0 : x * 0.22;
  target.value?.style.setProperty('--foil-shift', offset * 100 + '%');
  target.value?.style.setProperty('--yaw', props.reduced ? '0deg' : 8 * x + 'deg');
  target.value?.style.setProperty('--pitch', props.reduced ? '0deg' : -5 * y + 'deg');
  repaint?.();
}
const normalize = (n: number) => Math.max(-1, Math.min(1, n * 2 - 1));
function move(event: PointerEvent) {
  if (props.reduced || event.pointerType === 'touch' || !target.value) return;
  const rect = target.value.getBoundingClientRect();
  tilt(
    normalize((event.clientX - rect.left) / rect.width),
    normalize((event.clientY - rect.top) / rect.height),
  );
}
watch(
  () => props.reduced,
  () => tilt(0, 0),
);
function coat(ctx: CanvasRenderingContext2D, shift: number) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(14, 74, 332, 308);
  ctx.clip();
  ctx.globalAlpha = strength;
  const delta = shift * 332;
  const band = ctx.createLinearGradient(-22 + delta, 134, 382 + delta, 322);
  for (const [position, color] of stops) band.addColorStop(position, color);
  ctx.fillStyle = band;
  ctx.fillRect(14, 74, 332, 308);
  ctx.fillStyle = '#fff';
  for (let x = 15; x < 346; x += 5) for (let y = 75; y < 382; y += 5) ctx.fillRect(x, y, 1, 1);
  ctx.restore();
}

interface DrawableCanvas extends HTMLCanvasElement {
  readonly content?: string;
  layoutSubtree?: boolean;
  requestPaint?: () => void;
}
interface DrawableContext extends CanvasRenderingContext2D {
  drawElementImage?: (
    element: HTMLElement,
    x: number,
    y: number,
    width: number,
    height: number,
  ) => void;
}

watch(
  [plate, surface, card, foil],
  async ([source, canvas], _, onCleanup) => {
    drawn.value = false;
    if (!source || !canvas || typeof CanvasRenderingContext2D === 'undefined') return;
    const element: DrawableCanvas = canvas;
    let retired = false;
    try {
      const ctx: DrawableContext | null = element.getContext('2d');
      if (typeof ctx?.drawElementImage !== 'function') return;
      element.setAttribute('content', 'drawable');
      const reflected = element.content === 'drawable';
      if (!reflected) {
        element.removeAttribute('content');
        if (!('layoutSubtree' in element)) return;
        element.layoutSubtree = true;
        element.setAttribute('layoutsubtree', '');
      }
      const cloned = source.cloneNode(true);
      if (!(cloned instanceof HTMLElement)) return;
      const copy = cloned;
      if (reflected) copy.setAttribute('drawable', '');
      copy.classList.remove('foil');
      copy.style.cssText = 'width:360px;height:504px;font-size:10px;opacity:1;transform:none';
      element.replaceChildren(copy);
      strength = parseFloat(getComputedStyle(source).getPropertyValue('--foil-strength')) || 0.22;
      function paint() {
        if (retired || !ctx?.drawElementImage) return;
        try {
          ctx.resetTransform();
          ctx.clearRect(0, 0, element.width, element.height);
          ctx.drawElementImage(copy, 0, 0, element.width, element.height);
          ctx.scale(element.width / 360, element.height / 504);
          if (foil.value) coat(ctx, offset);
          queueMicrotask(() => {
            if (!retired) drawn.value = true;
          });
        } catch {
          queueMicrotask(() => {
            if (!retired) drawn.value = false;
          });
        }
      }
      element.addEventListener('paint', paint);
      onCleanup(() => {
        retired = true;
        repaint = undefined;
        element.removeEventListener('paint', paint);
        copy.remove();
      });
      await Promise.all([document.fonts?.ready, copy.querySelector('img')?.decode()]);
      if (retired) return;
      repaint = () => element.requestPaint?.();
      repaint();
    } catch {
      if (!retired) drawn.value = false;
    }
  },
  { flush: 'post', immediate: true },
);

watch(
  [enlarged, plate],
  ([open, face]) => {
    const holder = open && document.querySelector('[data-holo-enlarged]');
    if (face && holder) holder.replaceChildren(face.cloneNode(true));
  },
  { immediate: true, flush: 'post' },
);
function drawExport(
  ctx: CanvasRenderingContext2D,
  image: HTMLImageElement,
  model: typeof card.value,
  local: boolean,
) {
  ctx.scale(3, 3);
  const colors = Array.from(plate.value?.querySelectorAll<HTMLElement>('.badge') ?? [], (badge) =>
    getComputedStyle(badge).getPropertyValue('--type-color').trim(),
  );
  const tint = colors[0] || '#73e9ff';
  ctx.fillStyle = tint;
  ctx.fillRect(0, 0, 360, 504);
  ctx.fillStyle = '#111e2b';
  ctx.fillRect(4, 4, 352, 496);
  ctx.fillStyle = '#f7fcff';
  ctx.font = '700 28px "Space Grotesk", sans-serif';
  ctx.fillText(model.name, 18, 53, 234);
  ctx.font = '600 18px "IBM Plex Mono",monospace';
  ctx.textAlign = 'right';
  ctx.fillStyle = tint;
  ctx.fillText((model.shiny && !local ? '✦ ' : '') + model.number, 340, 50);
  const wash = ctx.createRadialGradient(180, 228, 0, 180, 228, 215);
  wash.addColorStop(0, tint);
  wash.addColorStop(1, '#142131');
  ctx.fillStyle = wash;
  ctx.fillRect(14, 74, 332, 308);
  ctx.imageSmoothingEnabled = !local;
  const factor = 308 / Math.max(image.naturalWidth, image.naturalHeight);
  const w = image.naturalWidth * factor,
    h = image.naturalHeight * factor;
  ctx.drawImage(image, 180 - w / 2, 228 - h / 2, w, h);
  if (foil.value) coat(ctx, 0);
  ctx.font = '600 14px "IBM Plex Mono",monospace';
  ctx.textAlign = 'center';
  for (const [i, type] of model.types.entries()) {
    ctx.fillStyle = colors[i] || tint;
    ctx.fillRect(16 + 84 * i, 394, 80, 23);
    ctx.fillStyle = '#111e2b';
    ctx.fillText(type.toUpperCase(), 56 + 84 * i, 411);
  }
  ctx.fillStyle = '#f7fcff';
  ctx.textAlign = 'right';
  ctx.fillText('BST ' + model.total, 342, 411);
  ctx.textAlign = 'center';
  for (const [i, stat] of model.stats.entries()) {
    ctx.fillStyle = '#adbdca';
    ctx.fillText(stat.label, 42.5 + 55 * i, 440);
    ctx.fillStyle = '#f7fcff';
    ctx.fillText(String(stat.value), 42.5 + 55 * i, 460);
  }
  ctx.fillStyle = tint;
  ctx.font = '700 12px "Space Grotesk",sans-serif';
  ctx.fillText('F L A M M E   /   N A T I O N A L   D E X', 180, 487);
}
async function download(local = false) {
  const model = card.value;
  const isLocal = local || model.image === props.local;
  failure.value = '';
  substitute.value = false;
  exporting.value = true;
  try {
    const bitmap = new Image();
    bitmap.crossOrigin = 'anonymous';
    bitmap.src = local ? props.local : model.image;
    await Promise.all([bitmap.decode(), document.fonts?.ready]);
    if (disposed || model !== card.value) return;
    const png = document.createElement('canvas');
    png.width = 1080;
    png.height = 1512;
    const ctx = png.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    drawExport(ctx, bitmap, model, isLocal);
    const blob = await new Promise<Blob | null>((resolve) => png.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('Empty PNG');
    if (disposed || model !== card.value) return;
    const link = document.createElement('a');
    const slug = model.name
      .toLowerCase()
      .replaceAll('.', '')
      .replaceAll(/[^a-z0-9]+/g, '-')
      .replace(/-$/, '');
    link.download =
      'flamme-' +
      model.number.slice(1) +
      '-' +
      slug +
      (model.shiny && !isLocal ? '-shiny' : '') +
      '.png';
    const url = URL.createObjectURL(blob);
    link.href = url;
    try {
      link.click();
    } finally {
      requestAnimationFrame(() => URL.revokeObjectURL(url));
    }
  } catch {
    substitute.value = !isLocal;
    failure.value = isLocal ? 'PNG export unavailable' : 'Artwork cannot be exported';
  } finally {
    exporting.value = false;
  }
}
onBeforeUnmount(() => {
  disposed = true;
});
</script>

<template>
  <div class="gallery">
    <div
      ref="target"
      class="card-size"
      :data-type="activeType"
      role="img"
      :aria-label="description"
      @pointermove="move"
      @pointerleave="tilt(0, 0)"
      @pointercancel="tilt(0, 0)"
    >
      <div class="tilt">
        <article
          ref="plate"
          class="plate"
          :class="{ foil }"
          :style="{ opacity: drawn ? 0 : 1 }"
          aria-hidden="true"
        >
          <header>
            <b>{{ card.name }}</b><span>{{ card.shiny ? '✦ ' : '' }}{{ card.number }}</span>
          </header>
          <div class="art">
            <img
              :src="card.image"
              :class="{ sprite: card.image === local }"
              crossorigin="anonymous"
              alt=""
              draggable="false"
            />
          </div>
          <div class="types">
            <span v-for="type in card.types" :key="type" class="badge" :data-type="type">{{
              type
            }}</span
            ><b>BST {{ card.total }}</b>
          </div>
          <div class="values">
            <div v-for="stat in card.stats" :key="stat.label">
              {{ stat.label }}<b>{{ stat.value }}</b>
            </div>
          </div>
          <footer>Flamme / National Dex</footer>
        </article>
        <canvas
          ref="surface"
          width="720"
          height="1008"
          :style="{ opacity: drawn ? 1 : 0 }"
          aria-hidden="true"
        ></canvas>
      </div>
    </div>
  </div>
  <div v-if="failure" class="media-message" role="alert">
    {{ failure }}
    <button type="button" @click="download(substitute)">
      {{ substitute ? 'Use local sprite' : 'Retry' }}
    </button>
  </div>
  <button type="button" class="well-action icon-key" title="Enlarge" @click="sheets.open('card')">
    <InstrumentIcon name="expand" :size="18" /><span class="visually-hidden">Enlarge</span>
  </button>
  <div class="media-keys">
    <button type="button" :aria-pressed="foil" @click="foil = !foil">
      <InstrumentIcon name="shiny" :size="16" />Foil<span class="switch" aria-hidden="true"></span>
    </button>
    <button type="button" :disabled="exporting" @click="download()">
      <InstrumentIcon name="download" :size="16" />Export PNG
    </button>
  </div>
  <InstrumentSheet v-if="enlarged" title="Holo specimen card" @close="sheets.close()">
    <div
      class="card-size large"
      data-holo-enlarged
      :data-type="activeType"
      aria-hidden="true"
    ></div>
    <p>{{ description }}</p>
  </InstrumentSheet>
</template>

<style scoped>
.gallery {
  position: absolute;
  inset: var(--stage-rail) 0;
  display: grid;
  place-items: center;
  container: gallery / size;
  perspective: 900px;
}
.card-size {
  width: min(65cqh, 80cqw);
  aspect-ratio: 5/7;
  container-type: inline-size;
  position: relative;
  touch-action: pan-y pinch-zoom;
}
.large {
  width: min(100%, 360px);
  margin: 0 auto 14px;
}
.tilt,
.plate,
canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}
.tilt {
  transform: rotateY(var(--yaw, 0deg)) rotateX(var(--pitch, 0deg));
  transform-style: preserve-3d;
  box-shadow: var(--float);
  transition: transform 180ms var(--snap);
}
@media (hover: hover) and (pointer: fine) {
  .card-size:hover .tilt {
    transition: none;
  }
}
.plate {
  background: linear-gradient(
    155deg,
    color-mix(in srgb, var(--type-color) 22%, #111e2b),
    #111e2b 35%,
    #111e2b 70%,
    color-mix(in srgb, var(--type-color) 15%, #111e2b)
  );
  box-shadow:
    inset 0 0 0 0.4em var(--type-color),
    inset 0 0 0 0.65em #ffffff21;
  padding: 1.4em;
  border-radius: 1em;
  color: #f7fcff;
  font: 600 2.777778cqw var(--digits);
}
.large :deep(.plate) {
  opacity: 1 !important;
}
header,
.types,
.values {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
header {
  height: 6em;
  padding: 0 0.4em;
}
header b {
  font: 700 2.8em/1 var(--display);
  letter-spacing: -0.04em;
}
header span {
  font-size: 1.8em;
  color: var(--type-color);
  white-space: nowrap;
}
.art {
  height: 30.8em;
  overflow: hidden;
  position: relative;
  background:
    repeating-radial-gradient(circle at center, transparent 0 3em, #ffffff26 3.03em 3.13em),
    radial-gradient(
      circle,
      var(--type-color),
      color-mix(in srgb, var(--type-color) 58%, #142131) 52%,
      #142131
    );
}
.art img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.sprite {
  image-rendering: pixelated;
}
.foil .art::before,
.foil .art::after {
  content: '';
  position: absolute;
  inset: 0;
  opacity: var(--foil-strength);
  pointer-events: none;
}
.foil .art::before {
  background: radial-gradient(#fff 0.05em, transparent 0.09em) 0 0/0.5em 0.5em;
}
.foil .art::after {
  background: linear-gradient(
    115deg,
    transparent,
    #39ecff 38%,
    #ffe77d 47%,
    #ff69cc 55%,
    transparent 64%
  );
  transform: translateX(var(--foil-shift, 0%));
  animation: sweep 240ms var(--travel);
}
@keyframes sweep {
  from {
    transform: translateX(-42%);
  }
}
.types {
  height: 4.8em;
  gap: 0.4em;
  padding-inline: 0.2em;
}
.types b {
  margin-left: auto;
  font-size: 1.4em;
}
.badge {
  background: var(--type-color);
  color: #111e2b;
  width: 5.72em;
  text-align: center;
  text-transform: uppercase;
  font-size: 1.4em;
  line-height: 1.65;
}
.values div {
  text-align: center;
  flex: 1;
  display: grid;
  gap: 0.2em;
  font-size: 1.4em;
  color: #adbdca;
}
.values b {
  color: #f7fcff;
}
footer {
  text-transform: uppercase;
  text-align: center;
  font: 700 1.2em var(--display);
  color: var(--type-color);
  margin-top: 0.8em;
  letter-spacing: 0.18em;
}
</style>

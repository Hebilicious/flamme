<script setup vapor lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue';
import { TYPE_NAMES } from '../../data/compact.js';
import {
  formatMultiplier,
  typeEffectiveness,
  type PokemonTypeName,
} from '../../shared/type-chart.js';
import TypeEmblem from './TypeEmblem.vue';

const props = defineProps<{
  attack: PokemonTypeName | null;
  preview: PokemonTypeName;
  primary: PokemonTypeName;
  secondary: PokemonTypeName | null;
}>();
const emit = defineEmits<{
  pin: [attack: PokemonTypeName | null, defense: PokemonTypeName, second: PokemonTypeName | null];
}>();
const disk = shallowRef<HTMLElement | null>(null);
const move = ref(props.preview);
const target = ref(props.primary);
function point(a: PokemonTypeName, d: PokemonTypeName) {
  move.value = a;
  target.value = d;
}
function restore() {
  point(props.preview, props.primary);
}
watch(() => [props.preview, props.primary], restore);
function pin(a: PokemonTypeName, d: PokemonTypeName) {
  point(a, d);
  emit('pin', a, d, props.secondary);
}
function damage(value: number) {
  return value === 1 ? 'Neutral' : formatMultiplier(value);
}
const hit = computed(() => typeEffectiveness(move.value, target.value));
const extra = computed(() =>
  props.secondary && props.secondary !== target.value
    ? typeEffectiveness(move.value, props.secondary)
    : null,
);
const angle = 360 / TYPE_NAMES.length;
const step = 12;
const radius = (i: number) => 84 + step * i;
const track = computed(() => radius(TYPE_NAMES.indexOf(target.value)) + step / 2);
function arc(i: number) {
  const start = radius(i) + 1;
  const stop = start + step - 2;
  const radians = ((angle / 2 - 0.75) * Math.PI) / 180;
  const x = Math.sin(radians),
    y = -Math.cos(radians);
  return `M${-x * start} ${y * start} A${start} ${start} 0 0 1 ${x * start} ${y * start} L${x * stop} ${y * stop} A${stop} ${stop} 0 0 0 ${-x * stop} ${y * stop}Z`;
}
const rings = TYPE_NAMES.map((type, index) => ({
  type,
  path: arc(index),
  y: -radius(index) - step / 2,
}));
const sectors = TYPE_NAMES.map((type, index) => ({
  type,
  angle: index * angle,
  x: 50 + 45.3 * Math.sin((index * angle * Math.PI) / 180) + '%',
  y: 50 - 45.3 * Math.cos((index * angle * Math.PI) / 180) + '%',
  cells: rings.map(({ type: targetType, path, y }) => ({
    type: targetType,
    path,
    y,
    hit: typeEffectiveness(type, targetType),
  })),
}));
async function navigate(event: KeyboardEvent) {
  const { key } = event;
  if (key === 'Escape') {
    emit('pin', null, props.primary, props.secondary);
    return;
  }
  if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return;
  event.preventDefault();
  const last = TYPE_NAMES.length - 1;
  let row = TYPE_NAMES.indexOf(move.value);
  let column = TYPE_NAMES.indexOf(target.value);
  if (key === 'ArrowDown') row = Math.min(last, row + 1);
  if (key === 'ArrowUp') row = Math.max(0, row - 1);
  if (key === 'ArrowLeft') column = Math.max(0, column - 1);
  if (key === 'ArrowRight') column = Math.min(last, column + 1);
  if (key === 'Home') column = 0;
  if (key === 'End') column = last;
  point(TYPE_NAMES[row]!, TYPE_NAMES[column]!);
  await nextTick();
  disk.value?.querySelector<SVGElement>('.cell[tabindex="0"]')?.focus({ preventScroll: true });
}
</script>
<template>
  <section id="chart" class="wheel">
    <div class="instrument-panel">
      <div ref="disk" class="disk" @pointerleave="$event.pointerType === 'mouse' && restore()">
        <svg
          class="map"
          role="group"
          aria-label="Type effectiveness"
          viewBox="-360 -360 720 720"
          @keydown="navigate"
        >
          <circle
            class="ticks"
            r="310"
            fill="none"
            stroke="currentColor"
            stroke-dasharray="1 4.41"
            stroke-width="4"
          />
          <g
            v-for="sector in sectors"
            :key="sector.type"
            :data-type="sector.type"
            :transform="'rotate(' + sector.angle + ')'"
            :class="{ lit: sector.type === move }"
          >
            <g v-for="cell in sector.cells" :key="cell.type">
              <path
                class="cell"
                role="button"
                :d="cell.path"
                :data-hit="cell.hit"
                :tabindex="move === sector.type && target === cell.type ? 0 : -1"
                :aria-label="sector.type + ' against ' + cell.type + ' ' + damage(cell.hit)"
                :aria-pressed="sector.type === attack && cell.type === primary"
                @pointerenter="$event.pointerType === 'mouse' && point(sector.type, cell.type)"
                @focus="point(sector.type, cell.type)"
                @click="pin(sector.type, cell.type)"
                @keydown.enter.prevent="pin(sector.type, cell.type)"
                @keydown.space.prevent="pin(sector.type, cell.type)"
              />
              <circle v-if="cell.hit === 0" :cy="cell.y" r="4.5" class="zero" />
            </g>
          </g>
          <circle class="track" :r="track" />
          <g :transform="'rotate(' + TYPE_NAMES.indexOf(move) * angle + ')'">
            <circle :cy="-track" r="9" class="cursor" />
            <circle :cy="-track" r="3.5" class="dot" />
          </g>
        </svg>
        <button
          v-for="sector in sectors"
          :key="sector.type"
          class="spoke"
          type="button"
          :data-type="sector.type"
          :style="{ left: sector.x, top: sector.y }"
          :aria-label="'Attack with ' + sector.type"
          :title="sector.type"
          :aria-pressed="move === sector.type"
          @click="pin(sector.type, primary)"
        >
          <TypeEmblem :type="sector.type" :size="27" />
        </button>
        <div class="hub" :key="hit" :data-type="move" :class="{ neutral: hit === 1 }">
          {{ damage(hit) }}
        </div>
      </div>
      <div class="guide" :data-type="move">
        <span><i class="solid"></i>2×</span><span><i class="outline"></i>½×</span
        ><span><i class="hollow"></i>0×</span><span><i></i>Neutral</span>
      </div>
    </div>
    <div class="console">
      <div class="calculation rail" aria-live="polite">
        <div class="duel">
          <span :data-type="move"><TypeEmblem :type="move" :size="30" />{{ move }}</span>
          <span class="direction">→</span>
          <span :data-type="target"><TypeEmblem :type="target" :size="30" />{{ target }}</span>
        </div>
        <div v-if="extra !== null && secondary" class="product">
          <span :data-type="secondary"
            >+ <TypeEmblem :type="secondary" :size="18" />{{ secondary }}</span
          >
          <b>= {{ damage(hit * extra) }}</b>
        </div>
        <span v-else class="tool-note">Attack → Defender</span>
      </div>
      <div class="targets">
        <button
          v-for="type in TYPE_NAMES"
          type="button"
          :key="type"
          :data-type="type"
          :aria-label="move + ' against ' + type + ' ' + damage(typeEffectiveness(move, type))"
          :aria-pressed="type === target"
          @click="pin(move, type)"
        >
          <TypeEmblem :type="type" :size="24" /><span>{{ type }}</span>
          <b :class="{ mark: type === target }">{{
            type !== target && typeEffectiveness(move, type) !== 1
              ? damage(typeEffectiveness(move, type))
              : ''
          }}</b>
        </button>
      </div>
    </div>
  </section>
</template>
<style scoped>
.wheel {
  flex: 1;
  display: grid;
  grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
  align-items: center;
  gap: clamp(14px, 2.5cqw, 40px);
  padding: clamp(12px, 2cqw, 36px);
}
.instrument-panel {
  display: grid;
  justify-items: center;
  gap: 12px;
  min-width: 0;
}
.disk {
  position: relative;
  width: min(100%, max(21rem, 100cqh - 8.5rem - clamp(24px, 4cqw, 72px)));
  aspect-ratio: 1;
  isolation: isolate;
  border-radius: 50%;
  container-type: inline-size;
  background: radial-gradient(circle, var(--rail) 0 60%, var(--ink-soft) 65%, var(--rail) 76%);
  border: 2px solid var(--shell-deep);
  box-shadow:
    inset 0 0 0 2px var(--rule),
    inset 0 0 0 4px var(--rail),
    var(--float);
  color: var(--on-rail);
}
.map {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.ticks {
  opacity: 0.5;
}
.cell {
  fill: var(--type-color);
  fill-opacity: 0.08;
  cursor: pointer;
}
.lit .cell {
  fill-opacity: 0.26;
}
.cell[data-hit='2'] {
  fill-opacity: 1;
}
.cell[data-hit='0.5'] {
  fill-opacity: 0.18;
  stroke: var(--type-color);
  stroke-width: 1.5px;
}
.zero,
.track,
.cursor,
.dot {
  pointer-events: none;
}
.zero {
  stroke: var(--on-rail);
  stroke-width: 2.5px;
  fill: var(--rail);
}
.track {
  stroke: var(--on-rail);
  stroke-width: 1.5px;
  fill: none;
  stroke-dasharray: 2 4;
}
.cursor {
  stroke: var(--rail);
  stroke-width: 1.8px;
  fill: var(--on-rail);
}
.dot {
  fill: var(--chip-ink);
}
.cell:focus-visible {
  outline: none;
  stroke: var(--contact);
  stroke-width: 4px;
  box-shadow: none;
}
.spoke {
  position: absolute;
  display: grid;
  place-items: center;
  width: 8.5%;
  min-width: 24px;
  aspect-ratio: 1;
  translate: -50% -50%;
  color: var(--type-color);
  border-radius: 50%;
  box-shadow:
    inset 0 0 0 1px var(--type-color),
    var(--seam);
  background: var(--rail);
}
.spoke .type-emblem {
  width: 5.25cqw;
  height: 5.25cqw;
}
.spoke[aria-pressed='true'] {
  color: var(--chip-ink);
  background: var(--type-color);
  box-shadow:
    0 0 0 2px var(--rail),
    0 0 0 4px var(--on-rail),
    0 0 16px var(--type-color);
}
.spoke:focus-visible {
  outline-color: var(--on-rail);
  outline-offset: 3px;
}
.hub {
  position: absolute;
  inset: 39.2%;
  display: grid;
  place-items: center;
  border-radius: 50%;
  font: 600 8cqw/1.2 var(--digits);
  color: var(--on-rail);
  background: radial-gradient(circle at 50% 0%, var(--type-deep), var(--rail) 89%);
  box-shadow:
    inset 0 0 0 2px var(--type-color),
    0 0 10px var(--rail);
}
.hub.neutral {
  font: 700 4.2cqw/1.2 var(--display);
}
.guide,
.guide span,
.duel,
.duel span,
.product,
.product span,
.targets button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}
.guide {
  gap: 16px;
  font: 600 0.875rem/1.3 var(--digits);
  color: var(--on-rail);
  background: var(--rail);
  min-height: 36px;
  border-radius: 18px;
  padding-inline: 16px;
}
.guide i {
  width: 18px;
  height: 9px;
  border-radius: 2px;
  background: var(--ink-soft);
}
.guide .solid {
  background: var(--type-color);
}
.guide .outline {
  border: 2px solid var(--type-color);
}
.guide .hollow {
  width: 10px;
  height: 10px;
  border: 2px solid currentColor;
  border-radius: 50%;
}
.console {
  display: grid;
  gap: 20px;
}
.calculation {
  display: grid;
  gap: 6px;
  background: var(--glass), var(--rail);
  box-shadow: var(--lift), var(--seam);
  border-radius: 18px;
  padding: 12px 6px;
  justify-items: center;
  grid-template-rows: auto 1.25rem;
  text-transform: capitalize;
}
.duel {
  width: 100%;
  justify-content: space-evenly;
  gap: 5px;
  font: 700 clamp(1.25rem, 2.5cqw, 2.25rem)/1.1 var(--display);
}
.duel span[data-type] {
  color: var(--type-color);
  flex: 1;
  flex-direction: column;
}
.duel .type-emblem {
  width: clamp(2rem, 4cqw, 4rem);
  height: auto;
}
.product {
  font: 600 0.875rem var(--digits);
  padding-left: 2em;
}
.product span {
  color: var(--type-color);
}
.calculation .tool-note {
  color: var(--rail-muted);
  text-transform: none;
}
.product b {
  min-width: 6em;
  text-align: start;
}
.targets {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 7px;
}
.targets button {
  min-height: clamp(44px, (100cqh - 23rem) / 6, 90px);
  border: 1px solid color-mix(in srgb, var(--type-color) 45%, var(--ink));
  border-radius: 12px;
  background: linear-gradient(
    135deg,
    color-mix(in srgb, var(--type-color) 45%, var(--panel)),
    var(--panel)
  );
  box-shadow: var(--seam), var(--lift);
  font: 700 clamp(0.875rem, 1.3cqw, 1.125rem)/1.2 var(--display);
  text-transform: capitalize;
  text-align: start;
  padding-inline: 8px;
  gap: 4px;
}
.targets button span {
  flex: 1;
}
.targets button .type-emblem {
  color: var(--type-fg);
}
.targets b {
  display: grid;
  place-items: center;
  min-height: 1.1em;
  font: 600 0.875rem var(--digits);
}
.targets [aria-pressed='true'] {
  background: var(--rail);
  color: var(--type-color);
  box-shadow:
    inset 0 0 0 2px var(--type-color),
    var(--lift);
}
.targets [aria-pressed='true'] .type-emblem {
  color: inherit;
}
@media (hover: hover) and (pointer: fine) {
  .wheel .spoke:hover {
    background-color: var(--type-color);
    color: var(--chip-ink);
  }
  .cell:hover {
    stroke: var(--on-rail);
    stroke-width: 2;
  }
}
@media (max-height: 48rem) {
  .wheel {
    padding-block: 8px;
  }
  .console {
    gap: 12px;
  }
  .duel .type-emblem {
    width: 2rem;
  }
}
@container scene (width < 71rem) {
  .targets button {
    position: relative;
    flex-direction: column;
    gap: 1px;
    padding: 0;
  }
  .targets button span {
    flex: none;
    font-size: 0.8125rem;
  }
  .targets button b {
    position: absolute;
    top: 2px;
    right: 4px;
    font-size: 0.75rem;
  }
  .targets {
    gap: 5px;
  }
  .console {
    gap: 14px;
  }
}
@container scene (width < 46rem) {
  .wheel {
    grid-template-columns: minmax(0, 1fr);
    align-content: space-evenly;
    gap: 9px;
    padding: 9px;
  }
  .instrument-panel {
    gap: 6px;
  }
  .disk {
    width: min(100%, max(15rem, 100cqh - 25.5rem));
  }
  .spoke {
    min-width: 27px;
  }
  .guide {
    min-height: 30px;
    font-size: 0.75rem;
    gap: 10px;
  }
  .calculation {
    gap: 1px;
    padding: 5px 6px;
    border-radius: 12px;
  }
  .duel {
    font-size: 1.0625rem;
  }
  .duel span[data-type] {
    flex-direction: row;
  }
  .duel .type-emblem {
    width: 21px;
  }
  .product {
    font-size: 0.75rem;
  }
  .console {
    gap: 8px;
  }
  .targets {
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: 4px;
  }
  .targets button {
    min-height: clamp(54px, 100cqh - 35rem, 62px);
    border-radius: 9px;
  }
  .targets button span {
    font-size: 0.6875rem;
  }
  .targets button b {
    position: static;
    line-height: 1.1;
  }
  .mark::before {
    content: '';
    width: 18px;
    height: 3px;
    border-radius: 3px;
    background: currentColor;
  }
  .targets button .type-emblem {
    width: 20px;
    height: 20px;
  }
}
@container scene (width < 22rem) {
  .targets {
    gap: 3px;
  }
  .targets button span {
    font-size: 0.625rem;
    letter-spacing: -0.025em;
  }
  .guide {
    gap: 9px;
    padding-inline: 10px;
  }
}
@container lcd (height < 39rem) {
  @container scene (width < 46rem) {
    .wheel {
      gap: 3px;
      padding-block: 4px;
    }
    .disk {
      width: min(100%, max(12.5rem, 100cqh - 23.25rem));
    }
    .console,
    .instrument-panel {
      gap: 4px;
    }
    .targets button {
      min-height: 44px;
      display: grid;
      grid-template-columns: auto auto;
      grid-template-rows: 19px auto;
      justify-content: center;
      align-content: center;
      gap: 2px;
    }
    .targets button span {
      grid-column: 1/-1;
      grid-row: 2;
      text-align: center;
    }
    .targets button b {
      font-size: 0.6875rem;
    }
    .mark::before {
      width: 10px;
    }
    .targets button .type-emblem {
      width: 17px;
      height: 17px;
    }
  }
}
</style>

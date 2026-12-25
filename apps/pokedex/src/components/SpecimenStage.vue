<script setup vapor lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { specimenView, withSpecimenView, type SpecimenView } from '../species-path.js';
import { formatDexNumber } from '../../shared/dex-search.js';
import { decodedSprite } from '../sprite-preload.js';
import { heroPendingSprite, SPRITE_SLOT_NAME } from '../sprite-slot.js';
import type { InfoSpecies } from '../species-types.js';
import { useFlammeTelemetry } from '../telemetry.js';
import { prefersReducedMotion } from '../view-transition.js';
import { useSpriteUrl } from './Sprite/sprite-url.js';
import Sprite from './Sprite/Sprite.vue';
import RouteIndicator from './RouteIndicator.vue';
import InstrumentIcon from './InstrumentIcon.vue';
import AmbientTypeCanvas from './AmbientTypeCanvas.vue';
import HoloSpecimenCard from './HoloSpecimenCard.vue';
import Specimen3DStudio from './Specimen3DStudio.vue';

const props = defineProps<{ readonly species: InfoSpecies | null; readonly id: number }>();
const { activeType, activeSecondaryType } = useFlammeTelemetry();
const modes = [
  ['art', 'Art', 'reticle'],
  ['sprite', 'Sprite', 'grid'],
  ['3d', '3D', 'cube3d'],
  ['card', 'Card', 'shiny'],
] as const;
const route = useRoute();
const router = useRouter();
const settings = computed(() => specimenView(route.query));
const mode = computed(() => settings.value.view);
const shiny = computed(() => settings.value.shiny);
const facing = computed(() => settings.value.facing);
function choose(change: Partial<SpecimenView>) {
  void router.replace({ query: withSpecimenView(route.query, change), hash: route.hash });
}
function selectMode(view: SpecimenView['view']) {
  choose({ view });
  document.getElementById('specimen-well')?.focus({ preventScroll: true });
}
const failed = ref(false);
const offline = ref(false);
const decoded = ref('');
const layers = shallowRef<readonly string[]>([]);
const retry = ref(0);
const rendered = ref(false);
const overloaded = ref(false);
const stage = shallowRef<HTMLElement | null>(null);
const reduced = ref(prefersReducedMotion());
const visible = ref(true);
const hidden = ref(document.hidden);
const active = computed(() => visible.value && !hidden.value);
const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
const effects = new MutationObserver(syncEffects);
let observer: IntersectionObserver | undefined;
function syncEffects() {
  reduced.value = prefersReducedMotion();
}
function visibility() {
  hidden.value = document.hidden;
}
onMounted(() => {
  effects.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-effects'],
  });
  motion?.addEventListener('change', syncEffects);
  document.addEventListener('visibilitychange', visibility);
  if (stage.value && typeof IntersectionObserver === 'function') {
    observer = new IntersectionObserver((entries) => {
      visible.value = !!entries.at(-1)?.isIntersecting;
    });
    observer.observe(stage.value);
  }
});
onBeforeUnmount(() => {
  motion?.removeEventListener('change', syncEffects);
  document.removeEventListener('visibilitychange', visibility);
  effects.disconnect();
  observer?.disconnect();
});
const spriteUrl = useSpriteUrl();
const local = computed(
  () => spriteUrl(props.species?.[' $fragments'].SpriteInfo) ?? '/sprites/' + props.id + '.png',
);
const models = computed(() =>
  props.species?.media.has3d ? props.species.media.models3d.filter((model) => model.url) : [],
);
const source = computed(() => {
  const species = props.species;
  if (!species || species.id !== props.id || (mode.value === '3d' && !models.value.length))
    return '';
  if (mode.value === 'sprite') {
    if (facing.value === 'back')
      return shiny.value ? species.sprites.backShiny : species.sprites.back;
    return shiny.value ? species.sprites.frontShiny : local.value;
  }
  return shiny.value ? species.media.artworkShiny : species.media.artwork;
});
const useLocal = computed(
  () => failed.value || (mode.value === 'sprite' && !shiny.value && facing.value === 'front'),
);
function display(url: string) {
  if (!url) layers.value = [];
  else if (reduced.value || !decoded.value) layers.value = [url];
  else if (!layers.value.includes(url)) layers.value = [decoded.value, url];
  decoded.value = url;
}
function unavailable() {
  display('');
  offline.value = !navigator.onLine;
  failed.value = true;
}
watch(
  () => props.id,
  () => {
    failed.value = false;
    layers.value = [];
    decoded.value = '';
  },
  { flush: 'sync' },
);
watch([mode, () => props.id], () => {
  rendered.value = overloaded.value = false;
});
watch(
  [source, retry, () => mode.value === 'sprite'],
  async ([url, , pixel], before, onCleanup) => {
    failed.value = false;
    if (pixel !== before[2] || useLocal.value) display('');
    if (useLocal.value || !url || url === decoded.value) return;
    if (decodedSprite(url)) {
      display(url);
      return;
    }
    const image = new Image();
    let retired = false;
    onCleanup(() => {
      retired = true;
      image.removeAttribute?.('src');
    });
    image.fetchPriority = 'high';
    image.crossOrigin = 'anonymous';
    image.src = url;
    try {
      if (typeof image.decode === 'function') await image.decode();
      if (retired || url !== source.value) return;
      display(url);
    } catch {
      if (retired || url !== source.value) return;
      unavailable();
    }
  },
  { immediate: true },
);
function turn(key: KeyboardEvent) {
  const target = key.currentTarget;
  if (!(target instanceof HTMLElement)) return;
  const buttons = [...target.querySelectorAll('button:not(:disabled)')];
  const next =
    buttons.findIndex((button) => button === document.activeElement) +
    (key.key === 'ArrowRight' ? 1 : -1);
  const button = buttons.at(next % buttons.length);
  if (button instanceof HTMLElement) button.focus();
}
</script>

<template>
  <section class="stage rail" ref="stage" aria-label="Specimen viewer" :data-type="activeType">
    <div
      class="mode"
      role="tablist"
      aria-label="Viewer mode"
      @keydown.left.stop.prevent="turn"
      @keydown.right.stop.prevent="turn"
    >
      <RouteIndicator :section="mode" />
      <button
        type="button"
        role="tab"
        v-for="[key, label, icon] in modes"
        :key="key"
        :class="{ 'is-on': mode === key }"
        :aria-selected="mode === key"
        :tabindex="mode === key ? 0 : -1"
        aria-controls="specimen-well"
        @click="selectMode(key)"
      >
        <InstrumentIcon :name="icon" :size="18" />{{ label }}
      </button>
    </div>
    <div class="well" id="specimen-well" role="tabpanel" tabindex="0" :aria-label="mode">
      <div class="aura" :data-type="activeType"></div>
      <div class="aura" v-if="activeSecondaryType" :data-type="activeSecondaryType"></div>
      <span class="watermark" aria-hidden="true">{{ formatDexNumber(id).slice(1) }}</span>
      <svg class="sight" viewBox="0 0 400 400" aria-hidden="true" fill="none" stroke="currentColor">
        <circle cx="200" cy="200" r="164" stroke-dasharray="1 5" />
        <circle
          cx="200"
          cy="200"
          r="144"
          stroke-dasharray="172 54.19"
          transform="rotate(11 200 200)"
        />
        <path
          v-for="mark in 12"
          :key="mark"
          d="M200 28v13"
          :transform="'rotate(' + mark * 30 + ' 200 200)'"
          stroke-width="2"
        />
        <path d="M44 82V52H74M326 52H356V82M44 318V348H74M326 348H356V318" stroke-width="3" />
        <path d="M13 200h24m326 0h24M200 9v8m0 366v8" />
      </svg>
      <AmbientTypeCanvas
        v-if="species && !reduced && !overloaded && mode !== 'card'"
        :id="id"
        :primary="activeType"
        :secondary="activeSecondaryType"
        :active="active"
      />
      <div class="contact-shadow"></div>
      <div
        class="species-sprite-frame"
        :class="{ covered: mode === 'card' || rendered || (mode === '3d' && !models.length) }"
        :style="{ viewTransitionName: SPRITE_SLOT_NAME }"
      >
        <Sprite
          id="species-sprite"
          :species="species"
          class="species-sprite"
          :class="{ replaced: !useLocal }"
          :aria-hidden="!useLocal || rendered || mode === 'card'"
          :pending="heroPendingSprite"
          :eager="true"
        />
        <img
          v-for="url in layers"
          :key="url"
          class="art"
          :aria-hidden="url !== source || rendered || mode === 'card'"
          :class="{ pixel: mode === 'sprite', retiring: url !== decoded }"
          crossorigin="anonymous"
          fetchpriority="high"
          :src="url"
          :alt="(shiny ? 'Shiny ' : '') + (species?.name ?? '')"
          draggable="false"
          @error="url === source && unavailable()"
          @transitionend="url !== decoded && (layers = [decoded])"
        />
        <svg
          v-if="shiny && mode === 'art' && source === decoded && decoded"
          class="glints"
          viewBox="0 0 100 100"
          aria-hidden="true"
        >
          <path
            v-for="(spot, i) in ['M19 24', 'M81 34', 'M76 74', 'M24 69']"
            :key="spot"
            :d="spot + 'q0 5 4 5-4 0-4 5 0-5-4-5 4 0 4-5Z'"
            :style="{ animationDelay: i * 85 + 'ms' }"
          />
        </svg>
      </div>
      <div
        v-if="!decoded && !useLocal && (mode === 'art' || mode === 'sprite')"
        class="scan"
        role="status"
        aria-label="Loading image"
      >
        <InstrumentIcon name="reticle" :size="42" />
      </div>
      <div v-if="mode === '3d' && species && !models.length" class="no-model" role="status">
        <InstrumentIcon name="cube3d" :size="32" />
        <strong>No 3D model for this specimen</strong>
        <button type="button" class="key" @click="selectMode('art')">Show Art</button>
      </div>
    </div>
    <template v-if="mode === 'art' || mode === 'sprite'">
      <div class="media-keys">
        <div v-if="mode === 'sprite'" class="facing" role="group" aria-label="Sprite view">
          <button
            type="button"
            :aria-pressed="facing === 'front'"
            @click="choose({ facing: 'front' })"
          >
            Front
          </button>
          <button
            type="button"
            :aria-pressed="facing === 'back'"
            @click="choose({ facing: 'back' })"
          >
            Back
          </button>
        </div>
        <span v-else-if="!failed" class="media-status"
          ><InstrumentIcon name="reticle" :size="16" />Official artwork</span
        >
        <div
          class="media-message"
          :class="{ 'inline-error': mode === 'art' }"
          role="status"
          v-if="failed"
        >
          <span>{{ offline ? 'Offline · ' : '' }}Local sprite</span>
          <button type="button" @click="retry++">Retry</button>
        </div>
        <button type="button" :aria-pressed="shiny" @click="choose({ shiny: !shiny })">
          <InstrumentIcon name="shiny" :size="16" />Shiny
          <span class="switch" aria-hidden="true"></span>
        </button>
      </div>
    </template>
    <Specimen3DStudio
      v-else-if="mode === '3d' && models.length"
      :key="id"
      :models="models"
      :active="active"
      :reduced="reduced"
      @rendered="rendered = $event"
      @slow="overloaded = true"
    />
    <HoloSpecimenCard
      v-else-if="mode === 'card' && species"
      :key="'card-' + id"
      :species="species"
      :local="local"
      :image="decoded === source && decoded ? decoded : local"
      :shiny="shiny && decoded === source"
      :reduced="reduced"
    />
    <div v-else class="media-keys">
      <span class="media-status">{{ species ? '3D unavailable' : 'Loading…' }}</span>
    </div>
  </section>
</template>

<style scoped>
.stage {
  position: relative;
  isolation: isolate;
  container: stage / inline-size;
  min-width: 0;
  height: calc(var(--well-height) + var(--stage-rail) * 2);
  --ring-offset: -3px;
}
.mode {
  position: relative;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  height: var(--stage-rail);
  padding-inline: 4px;
  border-bottom: 1px solid #ffffff24;
}
.mode button {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  font: 600 0.875rem var(--body);
  color: var(--rail-muted);
  border-radius: var(--radius);
}
.mode button[aria-selected='true'] {
  color: var(--signal);
}
@media (hover: hover) and (pointer: fine) {
  .mode button:hover {
    color: var(--on-rail);
    background: #ffffff0b;
  }
}
.scan {
  position: absolute;
  color: color-mix(in srgb, var(--type-color) 70%, white);
  animation: scan 1.2s ease-in-out infinite alternate;
  pointer-events: none;
}
@keyframes scan {
  from {
    opacity: 0.45;
    transform: scale(0.96);
  }
  to {
    opacity: 1;
    transform: scale(1.04);
  }
}
.no-model {
  display: grid;
  justify-items: center;
  position: absolute;
  gap: 10px;
  text-align: center;
  width: min(68%, 19rem);
  padding: 16px;
  background: linear-gradient(135deg, #ffffff12, transparent), var(--rail);
  border-radius: 12px;
  box-shadow: var(--seam), var(--float);
  border: 1px solid color-mix(in srgb, var(--type-color) 54%, var(--rail));
}
.no-model svg {
  color: var(--type-color);
}
[data-theme='crimson'] .well .aura {
  --aura-strength: 72%;
}
.well {
  height: var(--well-height);
  display: grid;
  place-items: center;
  position: relative;
  isolation: isolate;
  overflow: hidden;
  container: well / size;
  background:
    linear-gradient(transparent 95%, #90d9fa0c 95%) 0 0/100% 24px,
    linear-gradient(90deg, transparent 95%, #90d9fa0c 95%) 0 0/24px 100%,
    linear-gradient(135deg, #0002, #fff1);
}
.watermark {
  position: absolute;
  top: 5%;
  left: 50%;
  transform: translateX(-50%);
  font: 700 min(34cqw, 42cqh)/1 var(--display);
  letter-spacing: -0.06em;
  opacity: 0.08;
}
.sight,
.glints {
  position: absolute;
  height: 100%;
  width: 100%;
  pointer-events: none;
}
.sight {
  color: var(--type-color);
  opacity: 0.65;
}
.contact-shadow {
  position: absolute;
  bottom: 7%;
  height: 13%;
  width: 56%;
  background: radial-gradient(ellipse, #02050d9c, transparent 69%);
}
.species-sprite-frame {
  container-type: size;
  position: relative;
  width: min(86.5cqh, 85cqw);
  height: min(86.5cqh, 85cqw);
  display: grid;
  place-items: center;
  pointer-events: none;
}
.species-sprite-frame.covered {
  opacity: 0;
}
.species-sprite-frame :deep(.species-sprite),
.art {
  position: absolute;
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.species-sprite-frame :deep(.species-sprite),
.art.pixel {
  width: round(down, 100cqw, 96px);
  height: round(down, 100cqw, 96px);
}
.species-sprite-frame :deep(.replaced) {
  opacity: 0;
}
.art {
  transition:
    opacity 180ms var(--snap),
    transform 180ms var(--snap),
    filter 180ms var(--snap);
}
.art.retiring {
  opacity: 0;
  filter: blur(2px);
}
@starting-style {
  .art {
    opacity: 0;
    transform: scale(0.96);
    filter: blur(2px);
  }
}
.pixel {
  image-rendering: pixelated;
}
.glints path {
  fill: #fffab4;
  transform-origin: center;
  transform-box: fill-box;
  animation: flare 240ms var(--travel) both;
}
@keyframes flare {
  0%,
  100% {
    opacity: 0;
    transform: scale(0.92);
  }
  50% {
    opacity: 1;
    transform: scale(1.3);
  }
}
@media (max-width: 48rem) {
  .stage {
    order: 1;
    border-radius: 8px;
  }
  .mode button {
    font-size: 0.8125rem;
    gap: 4px;
  }
}
@media (max-width: 22rem) {
  .mode button {
    font-size: 0.75rem;
  }
  .mode :deep(svg) {
    display: none;
  }
}
</style>

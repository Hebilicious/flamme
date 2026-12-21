<script setup vapor lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { formatDexNumber } from '../../shared/dex-search.js';
import { heroPendingSprite, SPRITE_SLOT_NAME } from '../sprite-slot.js';
import type { InfoSpecies } from '../species-types.js';
import { useFlammeTelemetry } from '../telemetry.js';
import { prefersReducedMotion } from '../view-transition.js';
import { useSpriteUrl } from './Sprite/sprite-url.js';
import Sprite from './Sprite/Sprite.vue';
import InstrumentIcon from './InstrumentIcon.vue';
import AmbientTypeCanvas from './AmbientTypeCanvas.vue';
import HoloSpecimenCard from './HoloSpecimenCard.vue';
import Specimen3DStudio from './Specimen3DStudio.vue';

const props = defineProps<{ readonly species: InfoSpecies | null; readonly id: number }>();
const { activeType, activeSecondaryType } = useFlammeTelemetry();
const modes = [
  ['Art', 'reticle'],
  ['3D Studio', 'cube3d'],
  ['Holo Card', 'shiny'],
] as const;
const mode = ref('Art');
const hd = ref(true);
const back = ref(false);
const shiny = ref(false);
const failed = ref(false);
const decoded = ref('');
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
  if (!props.species) return '';
  if (!hd.value) return back.value ? props.species.sprites.back : '';
  return shiny.value ? props.species.media.artworkShiny : props.species.media.artwork;
});
watch(
  () => props.id,
  () => {
    hd.value = true;
    back.value = shiny.value = false;
    mode.value = 'Art';
    decoded.value = '';
  },
  { flush: 'sync' },
);
watch(mode, () => {
  rendered.value = overloaded.value = false;
});
watch(
  [source, retry],
  async ([url], _, onCleanup) => {
    failed.value = false;
    if (!url || typeof Image === 'undefined') {
      decoded.value = '';
      return;
    }
    const image = new Image();
    if (typeof image.decode !== 'function') return;
    let retired = false;
    onCleanup(() => {
      retired = true;
      image.removeAttribute?.('src');
    });
    image.crossOrigin = 'anonymous';
    image.src = url;
    try {
      await image.decode();
      if (!retired) decoded.value = url;
    } catch {
      if (!retired) {
        decoded.value = '';
        failed.value = true;
      }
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
      <button
        type="button"
        role="tab"
        v-for="[label, icon] in modes"
        :key="label"
        :aria-selected="mode === label"
        :tabindex="mode === label ? 0 : -1"
        aria-controls="specimen-well"
        :disabled="!species || (icon === 'cube3d' && !models.length)"
        @click="mode = label"
      >
        <InstrumentIcon :name="icon" :size="18" />{{
          icon === 'cube3d' && species && !models.length ? 'No 3D model' : label
        }}
      </button>
    </div>
    <div class="well" id="specimen-well" role="tabpanel" :aria-label="mode">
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
        v-if="species && !reduced && !overloaded && mode !== 'Holo Card'"
        :id="id"
        :primary="activeType"
        :secondary="activeSecondaryType"
        :active="active"
      />
      <div class="contact-shadow"></div>
      <div
        class="species-sprite-frame"
        :class="{ covered: mode === 'Holo Card' || rendered }"
        :style="{ viewTransitionName: SPRITE_SLOT_NAME }"
      >
        <Sprite
          id="species-sprite"
          :species="species"
          class="species-sprite"
          :class="{ replaced: !!decoded }"
          :aria-hidden="!!decoded || rendered || mode === 'Holo Card'"
          :pending="heroPendingSprite"
          :eager="true"
        />
        <img
          v-if="decoded"
          :key="decoded"
          class="art"
          :aria-hidden="rendered || mode === 'Holo Card'"
          :class="{ pixel: !hd }"
          :src="decoded"
          crossorigin="anonymous"
          :alt="(shiny && hd ? 'Shiny ' : '') + (species?.name ?? '')"
          draggable="false"
        />
        <svg
          v-if="shiny && hd && source === decoded && decoded"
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
    </div>
    <template v-if="mode === 'Art'">
      <div class="media-message" role="status" v-if="failed">
        {{ hd ? 'HD unavailable' : 'Back unavailable' }} · Local sprite<button
          type="button"
          @click="retry++"
        >
          Retry
        </button>
      </div>
      <div class="media-keys">
        <button
          type="button"
          :aria-pressed="hd"
          :disabled="!species?.media.artwork"
          @click="hd = true"
        >
          HD
        </button>
        <button type="button" :aria-pressed="!hd" @click="hd = false">Sprite</button>
        <i></i>
        <button
          v-if="hd"
          type="button"
          :disabled="!species?.media.artworkShiny"
          :aria-pressed="shiny"
          @click="shiny = !shiny"
        >
          <InstrumentIcon name="shiny" :size="16" />Shiny{{ shiny ? ' on' : '' }}
        </button>
        <button
          v-else
          type="button"
          :disabled="!species?.sprites.back"
          :aria-pressed="back"
          @click="back = !back"
        >
          Flip · {{ back ? 'Back' : 'Front' }}
        </button>
      </div>
    </template>
    <Specimen3DStudio
      v-else-if="mode === '3D Studio'"
      :models="models"
      :active="active"
      :reduced="reduced"
      @rendered="rendered = $event"
      @slow="overloaded = true"
    />
    <HoloSpecimenCard
      v-else-if="species"
      :species="species"
      :local="local"
      :image="decoded || local"
      :shiny="hd && shiny && decoded === source"
      :reduced="reduced"
    />
  </section>
</template>

<style scoped>
.stage {
  position: relative;
  isolation: isolate;
  min-width: 0;
  height: calc(var(--well-height) + var(--stage-rail) * 2);
  --ring-offset: -3px;
}
.mode {
  display: flex;
  height: var(--stage-rail);
  align-items: stretch;
  border-bottom: 1px solid #ffffff24;
}
.mode button {
  flex: auto;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  font: 600 0.875rem var(--body);
  color: var(--rail-muted);
  border-bottom: 3px solid transparent;
}
.mode button[aria-selected='true'],
.mode button:hover:not(:disabled) {
  color: var(--contact);
  background: #ffffff0b;
  border-color: currentColor;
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
  opacity: 0.46;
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
:global(html:active-view-transition .species-sprite-frame.covered) {
  opacity: 1;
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
  transition: opacity 120ms linear;
}
.art {
  animation: reveal 120ms linear;
}
.pixel {
  image-rendering: pixelated;
}
.glints path {
  fill: #fffab4;
  transform-origin: center;
  transform-box: fill-box;
  animation: flare 0.6s var(--travel) both;
}
@keyframes reveal {
  from {
    opacity: 0;
  }
}
@keyframes flare {
  0%,
  100% {
    opacity: 0;
    transform: scale(0.3);
  }
  50% {
    opacity: 1;
    transform: scale(1.3);
  }
}
.media-keys i {
  height: 18px;
  border-left: 1px solid #ffffff47;
  margin-inline: 5px;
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

<script setup vapor lang="ts">
import { computed, shallowRef, watch } from 'vue';
import { generationRegion, habitatName } from '../../shared/dex-search.js';
import HabitatLandscape from './HabitatLandscape.vue';
import { formatHeight, formatWeight } from '../../shared/type-chart.js';
import { statValue } from '../dex-index.js';
import { statColumns } from '../dex-query.js';
import type { InfoSpecies } from '../species-types.js';
import TrainerSilhouette from './TrainerSilhouette.vue';
import NavLink from './NavLink.vue';
import { useSpriteUrl } from './Sprite/sprite-url.js';

const props = defineProps<{ readonly species: InfoSpecies }>();
const habitat = computed(() => props.species.classification.habitat);
const training = computed(() => props.species.training);
const breeding = computed(() => props.species.breeding);
const effort = computed(
  () =>
    statColumns
      .flatMap(({ field, label }) => {
        const value = statValue(training.value.evYield, field);
        return value ? [value + ' ' + label] : [];
      })
      .join(' · ') || 'None',
);
const spriteUrl = useSpriteUrl();
const sprite = computed(() => spriteUrl(props.species[' $fragments'].SpriteInfo));
type CropBox = {
  readonly aspect: number;
  readonly maskSize: string;
  readonly maskPosition: string;
};
const uncropped: CropBox = { aspect: 1, maskSize: 'contain', maskPosition: 'center' };
const cropCache = new Map<string, CropBox>();
const crop = shallowRef<CropBox | null>(null);
const ruler = computed(() => {
  if (!crop.value) return null;
  const height = Math.max(20, props.species.height);
  const step = 5 * Math.ceil(height / 30);
  const ticks = Array.from({ length: Math.ceil(height / step) }, (_, i) => (i + 1) * step);
  const span = ticks.length * step;
  const width = props.species.height * crop.value.aspect;
  return {
    crop: crop.value,
    ticks,
    unit: 'min(' + 94 / span + 'cqh,' + 49 / Math.max(1, width) + 'cqw)',
  };
});

watch(
  sprite,
  (url, _, onCleanup) => {
    if (!url) {
      crop.value = uncropped;
      return;
    }
    const cached = cropCache.get(url);
    if (cached !== undefined) {
      crop.value = cached;
      return;
    }
    if (typeof CanvasRenderingContext2D === 'undefined') {
      crop.value = uncropped;
      return;
    }
    crop.value = null;
    let active = true;
    let idleHandle: number | null = null;
    onCleanup(() => {
      active = false;
      if (idleHandle !== null && typeof cancelIdleCallback === 'function') {
        cancelIdleCallback(idleHandle);
      }
    });
    const compute = async () => {
      const image = new Image();
      image.src = url;
      try {
        await image.decode();
        if (!active) return;
        const canvas = document.createElement('canvas');
        const width = (canvas.width = image.naturalWidth);
        const height = (canvas.height = image.naturalHeight);
        const pen = canvas.getContext('2d');
        if (!pen) {
          crop.value = uncropped;
          return;
        }
        pen.drawImage(image, 0, 0);
        const pixels = pen.getImageData(0, 0, width, height).data;
        let top = height,
          bottom = 0,
          left = width,
          right = 0;
        for (let i = 0; i < width * height; i++) {
          if (!pixels[i * 4 + 3]) continue;
          const x = i % width,
            y = Math.floor(i / width);
          top = Math.min(top, y);
          bottom = Math.max(bottom, y + 1);
          left = Math.min(left, x);
          right = Math.max(right, x + 1);
        }
        const w = right - left,
          h = bottom - top;
        const next: CropBox =
          w > 0 && h > 0
            ? {
                aspect: w / h,
                maskSize: (100 * width) / w + '% ' + (100 * height) / h + '%',
                maskPosition:
                  (100 * left) / Math.max(1, width - w) +
                  '% ' +
                  (100 * top) / Math.max(1, height - h) +
                  '%',
              }
            : uncropped;
        cropCache.set(url, next);
        if (active) crop.value = next;
      } catch {
        cropCache.set(url, uncropped);
        if (active) crop.value = uncropped;
      }
    };
    if (typeof requestIdleCallback === 'function') {
      idleHandle = requestIdleCallback(() => {
        idleHandle = null;
        void compute();
      });
    } else {
      void compute();
    }
  },
  { immediate: true },
);
const height = computed(() => formatHeight(props.species.height));
const weight = computed(() => formatWeight(props.species.weight));
</script>

<template>
  <section class="chapter dimensions">
    <header class="chapter-head">
      <h2>Size comparison</h2>
      <small>Trainer · 1.7 m / {{ formatHeight(17).imperial }}</small>
    </header>
    <div class="silhouettes" aria-hidden="true" :style="{ '--unit': ruler?.unit }">
      <template v-if="ruler">
        <span
          v-for="tick in ruler.ticks"
          :key="tick"
          class="tick"
          :style="{ bottom: 'calc(' + tick + ' * var(--unit))' }"
        >
          {{ (tick / 10).toFixed(1) }} m
        </span>
        <TrainerSilhouette class="trainer" />
        <div
          v-if="sprite"
          :style="{
            height: 'calc(' + species.height + ' * var(--unit))',
            aspectRatio: ruler.crop.aspect,
            maskSize: ruler.crop.maskSize,
            maskPosition: ruler.crop.maskPosition,
            maskImage: 'url(' + sprite + ')',
          }"
        ></div>
      </template>
    </div>
    <dl>
      <div>
        <dt>Height</dt>
        <dd>{{ height.metric }} <small>{{ height.imperial }}</small></dd>
      </div>
      <div>
        <dt>Weight</dt>
        <dd>{{ weight.metric }} <small>{{ weight.imperial }}</small></dd>
      </div>
      <div class="location">
        <HabitatLandscape :habitat="habitat" />
        <dt>{{ habitat ? 'Habitat' : 'Region' }}</dt>
        <dd>{{ habitat ? habitatName(habitat) : generationRegion(species.generation) }}</dd>
      </div>
    </dl>
  </section>
  <div class="guide">
    <section class="chapter">
      <header class="chapter-head"><h2>Abilities</h2></header>
      <details v-for="slot in species.abilities" :key="slot.slot">
        <summary>
          {{ slot.ability.name }} <span>{{ slot.isHidden ? 'Hidden' : 'Slot ' + slot.slot }}</span>
        </summary>
        <NavLink :to="{ path: '/abilities', query: { ability: slot.ability.slug } }"
          >{{ slot.ability.name }} · {{ slot.ability.speciesCount }} species ↗</NavLink
        >
        <p>{{ slot.ability.shortEffect || 'Effect unknown' }}</p>
      </details>
      <p v-if="!species.abilities.length">Unknown</p>
    </section>
    <section class="chapter">
      <header class="chapter-head"><h2>Training</h2></header>
      <dl>
        <div>
          <dt>EV yield</dt>
          <dd>{{ effort }}</dd>
        </div>
        <div>
          <dt>Catch rate</dt>
          <dd>{{ training.captureRate }} / 255</dd>
        </div>
        <div class="chance">
          <svg
            width="64"
            height="40"
            viewBox="0 0 64 36"
            fill="none"
            stroke-width="6"
            aria-hidden="true"
          >
            <path d="M4 32a28 28 0 0 1 56 0" stroke="var(--inset)" />
            <path
              d="M4 32a28 28 0 0 1 56 0"
              stroke="var(--key)"
              pathLength="100"
              :stroke-dasharray="training.catchProbability + ' 100'"
            />
          </svg>
          <small>≈ {{ training.catchProbability }}% · Poké Ball · Full HP · No status</small>
        </div>
        <div>
          <dt>Base happiness</dt>
          <dd>{{ training.baseHappiness }}</dd>
        </div>
        <div>
          <dt>Base experience</dt>
          <dd>{{ training.baseExperience }}</dd>
        </div>
        <div>
          <dt>Growth rate</dt>
          <dd>{{ training.growthRate.replaceAll('-', ' ') }}</dd>
        </div>
      </dl>
    </section>
    <section class="chapter">
      <header class="chapter-head"><h2>Breeding</h2></header>
      <dl>
        <div>
          <dt>Egg groups</dt>
          <dd>{{ breeding.eggGroups.join(' · ').replaceAll('-', ' ') || 'Unknown' }}</dd>
        </div>
        <div>
          <dt>Egg cycles</dt>
          <dd>{{ breeding.hatchCounter }}</dd>
        </div>
        <div>
          <dt>Steps</dt>
          <dd>≈ {{ breeding.eggSteps.toLocaleString('en-US') }}</dd>
        </div>
        <div>
          <dt>Gender ratio</dt>
          <dd v-if="breeding.genderless">Genderless</dd>
        </div>
      </dl>
      <template v-if="!breeding.genderless">
        <div class="gender"><i :style="{ width: breeding.malePercent + '%' }"></i></div>
        <div class="ratio digits">
          <span>♂ {{ breeding.malePercent }}%</span><span>♀ {{ breeding.femalePercent }}%</span>
        </div>
      </template>
    </section>
  </div>
</template>

<style scoped>
.guide {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--section-gap);
  grid-column: 1/-1;
}
.silhouettes {
  position: relative;
  container-type: size;
  height: 220px;
  color: var(--ink);
  border-bottom: 2px solid var(--rule);
  background:
    linear-gradient(90deg, transparent 97%, var(--divider) 97%) 0 0 / 24px 100%,
    radial-gradient(
      ellipse 55% 85% at 75% 90%,
      color-mix(in srgb, var(--type-color) 28%, transparent),
      transparent
    );
}
.tick {
  position: absolute;
  inset-inline: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  transform: translateY(50%);
  color: var(--muted);
  font: 500 0.6875rem var(--digits);
}
.tick::after {
  content: '';
  flex: 1;
  height: 1px;
  background: linear-gradient(to right, var(--rule) 9px, var(--divider) 9px);
}
.trainer,
.silhouettes div {
  position: absolute;
  bottom: 0;
  transform: translateX(-50%);
}
.trainer {
  left: 30%;
  height: calc(17 * var(--unit));
  width: auto;
  color: var(--ink);
}
.silhouettes div {
  left: 74%;
  mask-repeat: no-repeat;
  background: var(--type-fg);
}
dl > div,
.ratio {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-height: 44px;
  padding-block: 7px;
  border-top: 1px solid var(--divider);
}
dt {
  color: var(--muted);
  font-size: 0.875rem;
}
dd {
  text-align: right;
  font: 600 0.875rem/1.4 var(--digits);
  text-transform: capitalize;
}
.dimensions dd {
  text-transform: none;
}
.dimensions .location {
  display: grid;
  align-content: center;
  position: relative;
  isolation: isolate;
  overflow: hidden;
  min-height: 82px;
  padding-inline: 14px;
  border-radius: 10px;
  border: none;
  gap: 2px;
  background: linear-gradient(140deg, var(--type-color) 33%, var(--secondary));
  box-shadow: inset 0 0 0 1px var(--divider);
}
.location .landscape {
  position: absolute;
  inset: 0;
  z-index: -2;
}
.location::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  background: linear-gradient(
    90deg,
    var(--rail) 0%,
    color-mix(in srgb, var(--rail) 90%, transparent) 30%,
    transparent 68%
  );
}
.location dt {
  color: var(--rail-muted);
  font: 600 0.75rem/1.4 var(--digits);
  text-transform: uppercase;
  letter-spacing: 0.06em;
}
.dimensions .location dd {
  text-align: start;
  color: var(--on-rail);
  font: 700 1.125rem/1.25 var(--display);
  text-transform: capitalize;
}
.chance svg {
  flex: none;
}
.gender {
  display: flex;
  width: 100%;
  height: 12px;
  border-radius: 4px;
  background: #e38fbc;
  border: 1px solid var(--rule);
  overflow: hidden;
}
.gender i {
  background: #589adb;
}
.ratio {
  border: none;
}
details {
  border-top: 1px solid var(--divider);
  padding-block: 4px 10px;
  display: flex;
  flex-direction: column;
}
summary {
  font-weight: 600;
  cursor: pointer;
  line-height: 44px;
}
summary span {
  float: right;
  font: 600 0.75rem/24px var(--digits);
  padding-inline: 6px;
  background: var(--inset);
  border-radius: 4px;
  margin-block: 10px;
}
details p {
  font-size: 0.875rem;
  color: var(--muted);
}
details:not([open])::details-content {
  content-visibility: visible;
}
details:not([open]) p {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
details:not([open]) a {
  display: none;
}
details a {
  color: var(--key);
  font-size: 0.875rem;
  font-weight: 600;
  display: flex;
  align-items: center;
  min-height: 44px;
}
@media (max-width: 60rem) {
  .guide {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>

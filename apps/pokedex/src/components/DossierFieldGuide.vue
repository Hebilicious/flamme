<script setup vapor lang="ts">
import { computed, shallowRef, watch } from 'vue';
import { formatHeight, formatWeight } from '../../shared/type-chart.js';
import { statValue } from '../dex-index.js';
import { statColumns } from '../dex-query.js';
import type { InfoSpecies } from '../species-types.js';
import NavLink from './NavLink.vue';
import { useSpriteUrl } from './Sprite/sprite-url.js';

const props = defineProps<{ readonly species: InfoSpecies }>();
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
const crop = shallowRef<CropBox>(uncropped);
const unit = computed(
  () =>
    'min(' +
    100 / Math.max(17, props.species.height) +
    'cqh,' +
    55 / Math.max(1, props.species.height * crop.value.aspect) +
    'cqw)',
);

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
    crop.value = uncropped;
    if (typeof CanvasRenderingContext2D === 'undefined') return;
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
        if (!pen) return;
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
      <small>Trainer · 1.7 m</small>
    </header>
    <div class="silhouettes" aria-hidden="true" :style="{ '--unit': unit }">
      <svg viewBox="0 0 36 100" style="height: calc(17 * var(--unit))" fill="currentColor">
        <ellipse cx="18" cy="8" rx="6.5" ry="8" />
        <path
          d="M13 15h10l9 5 4 29-4 4-6-23 1 27-3 36 5 5v2H18V59h-1l-3 41H3v-3l5-4-1-36 2-27-6 23-3-4 4-29Z"
        />
      </svg>
      <div
        v-if="sprite"
        :style="{
          height: 'calc(' + species.height + ' * var(--unit))',
          aspectRatio: crop.aspect,
          maskSize: crop.maskSize,
          maskPosition: crop.maskPosition,
          maskImage: 'url(' + sprite + ')',
        }"
      ></div>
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
      <div>
        <dt>Habitat</dt>
        <dd>{{ species.classification.habitat?.replaceAll('-', ' ') ?? 'Unknown' }}</dd>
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
          >{{ slot.ability.speciesCount }} species with {{ slot.ability.name }} ↗</NavLink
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
          <small
            >≈ {{ training.catchProbability }}% at full HP with a Poké Ball and no status
            condition</small
          >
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
  container-type: size;
  height: 192px;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  gap: 10%;
  color: var(--muted);
  border-bottom: 2px solid var(--rule);
  background: repeating-linear-gradient(0deg, transparent 0 23px, var(--divider) 23px 24px);
}
.silhouettes div {
  mask-repeat: no-repeat;
  background: var(--key);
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

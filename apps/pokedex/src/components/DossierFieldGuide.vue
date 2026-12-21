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
        <svg class="trainer" viewBox="0 0 86 200" fill="currentColor" fill-rule="evenodd">
          <path d="M28 14Q27 2 41 1Q51-1 57 9L70 13Q72 15 67 16L53 14Q39 12 28 17Z" />
          <path
            d="M30 18Q39 14 56 16L55 21L58 25L55 26L54 31L49 32L48 38L34 38L35 30L26 33L29 28L23 28L28 23L25 21Z"
          />
          <path
            d="M26 43Q16 40 12 51L7 72Q5 84 12 87L19 87L20 70L26 54ZM11 71L13 64L19 65L19 67L14 66L13 72Z"
          />
          <path
            d="M29 43L25 34L37 35L45 40L54 35L56 43L62 50L65 67L60 70L55 60L55 74L59 86L55 90L29 90L21 86L25 77L22 69L26 53ZM31 44Q41 42 44 51L46 63L43 64L41 52Q40 47 31 47ZM45 43L48 45L51 78L48 79ZM27 83L54 81L55 84L26 86Z"
          />
          <path d="M59 69L64 66L70 80L67 91L68 96L63 102L59 100L58 94L61 87L62 81Z" />
          <path
            d="M25 87L54 86L60 115L63 131L46 134L40 108L33 132L15 128L19 109ZM21 106L33 108L32 111L20 109ZM45 95L53 91L54 94L46 98Z"
          />
          <path
            d="M16 128L31 131L26 150L21 173L11 171L13 148ZM48 132L61 130L62 147L68 172L57 174L50 150Z"
          />
          <path
            d="M10 170L23 172L19 185L22 190L28 193L27 197L4 197L5 188L9 183ZM56 173L69 170L72 185L80 191L85 193L84 197L57 197L56 192L58 184Z"
          />
          <path d="M3 198H28V200H3ZM56 198H85V200H56Z" />
          <path
            d="M29 52Q34 47 39 54L41 67L38 76L33 89L34 97L30 102L25 101L23 96L26 87L29 72L28 66Z"
            stroke="var(--panel)"
            stroke-width="1.8"
          />
        </svg>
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

<fragment lang="graphql">
fragment FieldGuideSpecies on Species {
  height
  weight
  ...SpriteInfo
  abilities {
    isHidden
    slot
    ability {
      slug
      name
      shortEffect
      speciesCount
    }
  }
  training {
    evYield
    captureRate
    catchProbability
    baseHappiness
    baseExperience
    growthRate
  }
  breeding {
    eggGroups
    malePercent
    femalePercent
    genderless
    hatchCounter
    eggSteps
  }
}
</fragment>

<script setup vapor lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import { useFragment } from '@flamme-graphql/vue';
import SegmentMeter from './SegmentMeter.vue';
import { formatHeight, formatWeight } from '../../shared/type-chart.js';
import { statValue } from '../dex-index.js';
import { statColumns } from '../dex-query.js';
import TrainerSilhouette from './TrainerSilhouette.vue';
import NavLink from './NavLink.vue';
import { useSpriteUrl } from './Sprite/sprite-url.js';

const props = defineProps<{ readonly species: FieldGuideSpecies$key }>();
const { data: species } = useFragment(() => props.species, FieldGuideSpecies);
const abilityIndex = ref(0);
const ability = computed(() => species.value?.abilities[abilityIndex.value]?.ability);
const training = computed(() => species.value?.training);
const breeding = computed(() => species.value?.breeding);
const effort = computed(
  () =>
    statColumns
      .flatMap(({ field, label }) => {
        const value = statValue(training.value?.evYield, field);
        return value ? [value + ' ' + label] : [];
      })
      .join(' · ') || 'None',
);
const spriteUrl = useSpriteUrl();
const sprite = computed(() => spriteUrl(species.value?.[' $fragments'].SpriteInfo));
type CropBox = {
  readonly aspect: number;
  readonly maskSize: string;
  readonly maskPosition: string;
};
const uncropped: CropBox = { aspect: 1, maskSize: 'contain', maskPosition: 'center' };
const cropCache = new Map<string, CropBox>();
const crop = shallowRef<CropBox | null>(null);
const ruler = computed(() => {
  if (!crop.value || !species.value) return null;
  const height = Math.max(20, species.value.height);
  const step = 5 * Math.ceil(height / 30);
  const ticks = Array.from({ length: Math.ceil(height / step) }, (_, i) => (i + 1) * step);
  const span = ticks.length * step;
  const width = species.value.height * crop.value.aspect;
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
const height = computed(() => formatHeight(species.value?.height ?? 0));
const weight = computed(() => formatWeight(species.value?.weight ?? 0));
</script>

<template>
  <section v-if="species && training && breeding" class="chapter guide" aria-label="Field guide">
    <div class="dimensions">
      <div class="caption">
        <h2 class="eyebrow">Size</h2>
        <small>Trainer · 1.7 m / {{ formatHeight(17).imperial }}</small>
      </div>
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
      </dl>
    </div>
    <div class="biology">
      <div class="abilities">
        <h2 class="eyebrow">Abilities</h2>
        <div v-if="ability" class="slots">
          <button
            v-for="(slot, i) in species.abilities"
            :key="slot.slot"
            type="button"
            :aria-pressed="i === abilityIndex"
            @click="abilityIndex = i"
          >
            <span>{{ slot.isHidden ? 'Hidden' : 'Slot ' + slot.slot }}</span>{{ slot.ability.name }}
          </button>
        </div>
        <p v-if="ability" aria-live="polite">
          {{ ability.shortEffect || 'Effect unknown' }}
          <NavLink
            :to="{ path: '/abilities', query: { ability: ability.slug } }"
            :aria-label="'Inspect ' + ability.name"
            >{{ ability.speciesCount }} species ↗</NavLink
          >
        </p>
        <p v-else>Unknown</p>
      </div>
      <div class="instruments rail">
        <div class="gauge">
          <svg viewBox="0 0 100 100" width="100" height="100" aria-hidden="true" fill="none">
            <circle cx="50" cy="50" r="45" stroke="var(--ink-soft)" stroke-width="8" />
            <circle
              cx="50"
              cy="50"
              r="45"
              stroke="var(--signal)"
              stroke-width="8"
              pathLength="100"
              :stroke-dasharray="training.catchProbability + ' 100'"
              transform="rotate(-90 50 50)"
            />
            <path
              d="M15 47a35 35 0 0 1 70 0ZM15 53a35 35 0 0 0 70 0Z"
              fill="var(--type-color)"
              opacity=".24"
            />
            <circle cx="50" cy="50" r="13" fill="var(--rail)" stroke="var(--rail)" />
          </svg>
          <strong>≈{{ training.catchProbability }}%</strong>
        </div>
        <div class="capture">
          <span>Catch rate <b>{{ training.captureRate }} / 255</b></span>
          <small>Poké Ball · Full HP · No status</small>
          <span>Friendship <b>{{ training.baseHappiness }}</b></span>
          <SegmentMeter :value="training.baseHappiness" :max="255" />
        </div>
        <dl>
          <div>
            <dt>EV yield</dt>
            <dd>{{ effort }}</dd>
          </div>
          <div>
            <dt>Base XP</dt>
            <dd>{{ training.baseExperience }}</dd>
          </div>
          <div>
            <dt>Growth</dt>
            <dd>{{ training.growthRate.replaceAll('-', ' ') }}</dd>
          </div>
        </dl>
      </div>
      <div class="breeding">
        <svg viewBox="0 0 72 80" width="72" height="80" fill="none" aria-hidden="true">
          <path
            d="M36 4C19 4 7 33 7 50a29 26 0 0 0 58 0C65 33 53 4 36 4Z"
            fill="var(--panel)"
            stroke="var(--accent-ink)"
            stroke-width="3"
          />
          <path
            d="M19 21Q36 5 36 20T19 32ZM63 48Q45 58 44 41T58 28ZM21 70Q14 48 26 49T36 74Z"
            fill="var(--type-color)"
            stroke="var(--accent-ink)"
            stroke-width="2"
          />
        </svg>
        <div>
          <h2 class="eyebrow">Egg groups</h2>
          <strong>{{ breeding.eggGroups.join(' · ').replaceAll('-', ' ') || 'Unknown' }}</strong>
          <small
            >{{ breeding.hatchCounter }} cycles · ≈
            {{ breeding.eggSteps.toLocaleString('en-US') }} steps</small
          >
        </div>
        <div class="ratio">
          <span v-if="breeding.genderless">Genderless</span>
          <template v-else>
            <span>♂ {{ breeding.malePercent }}%</span><span>♀ {{ breeding.femalePercent }}%</span>
            <div class="gender"><i :style="{ width: breeding.malePercent + '%' }"></i></div>
          </template>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.guide {
  display: grid;
  grid-template-columns: minmax(0, 46fr) minmax(0, 54fr);
  align-items: center;
  gap: 4cqw;
  padding-inline: 3cqw;
}
.dimensions,
.biology {
  min-width: 0;
}
.biology {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: clamp(14px, 3.5cqh, 36px);
}
.caption,
.capture span:not(.segment-meter),
.ratio,
dl,
.slots,
.breeding {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.breeding {
  justify-content: start;
  gap: 16px;
}
.breeding > :last-child {
  margin-inline-start: auto;
}
.silhouettes {
  position: relative;
  container-type: size;
  height: clamp(13rem, 53cqh, 30rem);
  color: var(--ink);
  border-bottom: 2px solid var(--accent-ink);
  background: linear-gradient(90deg, transparent 97%, var(--divider) 97%) 0 0 / 24px 100%;
  margin-block: 10px 18px;
}
.tick {
  position: absolute;
  inset-inline: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  transform: translateY(50%);
  color: var(--ink);
  font: 500 0.6875rem var(--digits);
  text-shadow: 0 0 4px var(--paper);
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
  background: linear-gradient(var(--type-fg), var(--accent-ink));
}
dt,
.slots button span,
.capture {
  font: 600 0.8125rem/1.35 var(--body);
}
dd,
.breeding strong {
  font: 700 1.125rem/1.4 var(--display);
}
.dimensions dd {
  font-size: clamp(1.125rem, 2cqw, 1.625rem);
}
.dimensions div:last-child {
  text-align: end;
}
.dimensions dl,
.breeding {
  padding: 14px 16px;
  border-radius: 14px;
  background: var(--glass-face);
}
.slots {
  margin-block: 10px;
}
.slots button {
  min-width: 0;
  overflow-wrap: anywhere;
  flex: 1;
  align-self: stretch;
  min-height: 58px;
  border-radius: 12px;
  padding: 6px 10px;
  text-align: start;
  font: 700 1.125rem/1.2 var(--display);
  box-shadow: var(--seam);
  border: 1px solid var(--rule);
  background: var(--glass-face);
}
.slots button span {
  display: block;
  font: 600 0.6875rem/1.4 var(--digits);
  text-transform: uppercase;
  letter-spacing: 0.06em;
}
.slots [aria-pressed='true'] {
  background: var(--rail);
  border-color: var(--rail);
  color: var(--signal);
}
.abilities p {
  min-height: 3.25rem;
  font: 400 0.9375rem/1.55 var(--body);
  text-wrap: pretty;
}
.abilities a {
  display: inline-block;
  color: var(--accent-ink);
  font-weight: 600;
  white-space: nowrap;
  text-decoration: underline;
  text-underline-offset: 3px;
}
.instruments {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 14px 24px;
  padding: clamp(16px, 2cqw, 28px);
  border-radius: 18px;
  box-shadow: var(--lift), var(--seam);
  background: linear-gradient(130deg, var(--ink-soft), transparent 80%), var(--rail);
}
.instruments small,
.instruments dt {
  color: var(--rail-muted);
}
.instruments dl {
  grid-column: 1/-1;
  align-items: start;
}
.instruments dd,
.breeding strong {
  text-transform: capitalize;
}
.gauge {
  display: grid;
  place-items: center;
  align-self: center;
}
.gauge > * {
  grid-area: 1/1;
}
.gauge strong {
  font: 600 1rem var(--digits);
  color: var(--on-rail);
}
.capture {
  display: grid;
  align-content: center;
  gap: 4px;
}
.capture b {
  font: 600 1rem var(--digits);
  color: var(--signal);
}
.capture .segment-meter {
  --meter-color: var(--stat-low);
  --step: 5%;
}
.capture small {
  margin-bottom: 6px;
}
.breeding svg {
  flex: none;
  width: min(13%, 9cqh);
  height: auto;
}
.breeding strong,
.breeding small {
  display: block;
}
.ratio {
  flex-wrap: wrap;
  font: 600 0.8125rem var(--digits);
  gap: 6px;
}
.ratio span {
  white-space: nowrap;
}
.gender {
  width: 100%;
  height: 10px;
  border-radius: 4px;
  background: var(--game-pearl);
  overflow: hidden;
}
.gender i {
  display: block;
  height: 100%;
  background: var(--game-blue);
}
@media (hover: hover) and (pointer: fine) {
  .slots button:hover {
    box-shadow:
      inset 0 0 0 2px var(--type-fg),
      var(--seam);
  }
  .abilities a:hover {
    text-decoration-thickness: 2px;
  }
}
@container scene (width < 65rem) {
  .guide {
    gap: 2cqw;
    grid-template-columns: minmax(0, 4fr) minmax(0, 6fr);
  }
  .breeding {
    flex-wrap: wrap;
    justify-content: start;
  }
  .ratio {
    flex: 1 0 9rem;
  }
  .slots button {
    font-size: 1rem;
  }
  .dimensions small {
    display: block;
  }
}
@container lcd (height < 45rem) {
  .biology {
    gap: 12px;
  }
  .silhouettes {
    height: min(48cqh, 100cqh - 19rem);
  }
  .dimensions dl,
  .breeding {
    padding: 8px 12px;
  }
  .instruments {
    padding: 10px 14px;
    gap: 8px 18px;
  }
  .slots {
    margin-block: 6px;
  }
}
@container scene (width < 47rem) {
  .guide {
    grid-template-columns: minmax(0, 1fr);
    gap: 7px;
    align-content: center;
  }
  .dimensions {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 3px 8px;
  }
  .caption {
    grid-column: 1/-1;
  }
  .silhouettes {
    height: clamp(72px, 100cqh - 34rem, min(15cqh, 13rem));
    margin-block: 4px;
  }
  .dimensions dl {
    flex-direction: column;
    align-items: end;
    gap: 4px;
    padding: 5px 8px;
    text-align: end;
  }
  .dimensions dd {
    font-size: 1rem;
    line-height: 1.1;
  }
  .dimensions dd small {
    display: block;
  }
  .trainer {
    left: 36%;
  }
  .tick {
    font-size: 0.625rem;
  }
  .dimensions dt {
    font-size: 0.75rem;
  }
  .abilities h2 {
    position: absolute;
    clip-path: inset(50%);
    height: 1px;
    overflow: hidden;
  }
  .slots button span {
    font-size: 0.625rem;
  }
  .dimensions small {
    display: inline;
  }
  .biology {
    gap: 7px;
  }
  .abilities p {
    font-size: 0.875rem;
    min-height: 0;
  }
  .abilities a {
    display: inline-flex;
    align-items: center;
    min-height: var(--hit);
    vertical-align: middle;
  }
  .slots {
    margin-block: 0 4px;
    gap: 4px;
  }
  .slots button {
    font-size: 0.9375rem;
    padding: 6px;
    min-height: 48px;
  }
  .instruments {
    padding: 9px;
    gap: 5px 8px;
    border-radius: 12px;
  }
  .instruments dd {
    font-size: 0.875rem;
  }
  .capture small {
    margin-bottom: 0;
  }
  .capture b {
    font-size: 0.875rem;
  }
  .gauge {
    width: 64px;
  }
  .breeding strong {
    font-size: 1rem;
  }
  .breeding small {
    font-size: 0.75rem;
  }
  .breeding {
    gap: 4px 10px;
  }
  .breeding svg {
    width: min(11%, 46px);
  }
  .ratio {
    flex-wrap: nowrap;
    gap: 6px;
    flex-basis: 7rem;
    font-size: 0.75rem;
  }
  .gender {
    order: -1;
    height: 8px;
  }
  .gauge svg {
    width: 64px;
    height: auto;
  }
  .gauge strong {
    font-size: 0.8125rem;
  }
  .capture small,
  .dimensions small {
    font-size: 0.75rem;
  }
  .breeding {
    padding: 8px;
  }
}
@container scene (width < 22rem) {
  .slots button {
    font-size: 0.8125rem;
    padding-inline: 4px;
  }
  .abilities p {
    font-size: 0.8125rem;
    line-height: 1.45;
  }
  .instruments dt {
    font-size: 0.75rem;
  }
  .instruments dd {
    font-size: 0.8125rem;
  }
  .capture small {
    font-size: 0.6875rem;
  }
}
@container lcd (height < 42rem) {
  @container scene (width < 47rem) {
    .dimensions dd small {
      display: inline;
    }
    .dimensions dd {
      font-size: 1rem;
    }
    .dimensions dl {
      align-items: start;
    }
    .breeding,
    .instruments {
      padding-block: 5px;
    }
    .capture {
      gap: 2px;
    }
  }
}
@media (width <= 48rem) and (31.25rem <= height < 49rem) {
  .guide {
    padding-inline: 2cqw;
  }
  .dimensions dl {
    align-items: stretch;
    padding-block: 2px;
  }
  .dimensions dl > div {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 4px;
  }
  .silhouettes {
    height: clamp(54px, 100cqh - 32rem, 72px);
    margin-block: 0;
  }
  .biology {
    gap: 4px;
  }
  .slots button {
    min-height: 44px;
    padding-block: 3px;
  }
  .abilities p {
    line-height: 1.35;
  }
  .instruments {
    gap: 2px 6px;
  }
  .breeding {
    display: grid;
    grid-template-columns: auto 1fr auto;
    gap: 5px;
  }
  .breeding svg {
    width: 26px;
  }
  .ratio {
    flex-direction: column;
    gap: 3px;
    align-items: start;
  }
}
</style>

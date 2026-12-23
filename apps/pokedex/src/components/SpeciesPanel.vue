<fragment lang="graphql">
fragment SpeciesOverview on Species {
  id
  pokedexNumber
  name
  height
  weight
  generation
  base_stats
  baseStatTotal
  statRank
  ...SpeciesName @as(name: "displayName")
  ...SpeciesName(format: Slug) @as(name: "slug")
  ...LatestEntry
  ...SpecimenMedia
  classification {
    genus
    japaneseName
    habitat
  }
  typeDefenses {
    type
    multiplier
  }
  media {
    cryLatest
    cryLegacy
  }
}
</fragment>

<script setup vapor lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { generationLabel, generationRegion, habitatName } from '../../shared/dex-search.js';
import { formatHeight, formatWeight, formatMultiplier } from '../../shared/type-chart.js';
import { FAVORITE_POP_CLASS } from '../favorite-feedback.js';
import { useFragment } from '@flamme-graphql/vue';
import TeamToggle from './TeamToggle.vue';
import { useFlammeTelemetry } from '../telemetry.js';
import Icon from './Icon.vue';
import HabitatLandscape from './HabitatLandscape.vue';
import InstrumentIcon from './InstrumentIcon.vue';
import EntryReader from './EntryReader.vue';
import AmbientTypeCanvas from './AmbientTypeCanvas.vue';
import { prefersReducedMotion } from '../view-transition.js';
import Shimmer from './Shimmer.vue';
import SpeciesName from './SpeciesName/SpeciesName.vue';
import SpeciesPreviewNumber from './SpeciesPreviewNumber.vue';
import SpeciesNavigation from './SpeciesNavigation.vue';
import SpecimenStage from './SpecimenStage.vue';
import StatRadar from './StatRadar.vue';
import CryOscilloscope from './CryOscilloscope.vue';

const props = defineProps<{
  readonly species: SpeciesOverview$key | null;
  readonly id?: number;
  readonly loading: boolean;
  readonly favorite: boolean;
  readonly favoriteBusy: boolean;
  readonly favoriteFailed?: boolean;
  readonly starPopping?: boolean;
  readonly speciesGeneration?: number | null;
}>();
const emit = defineEmits<{ toggle: []; remove: []; retry: []; entries: [smooth: boolean] }>();
const { data: species } = useFragment(() => props.species, SpeciesOverview);
const id = computed(() => props.id ?? species.value?.id ?? 1);
const { activeType, activeSecondaryType } = useFlammeTelemetry();
const overloaded = ref(false);
const hero = shallowRef<HTMLElement | null>(null);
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
  if (hero.value && typeof IntersectionObserver === 'function') {
    observer = new IntersectionObserver((entries) => {
      visible.value = !!entries.at(-1)?.isIntersecting;
    });
    observer.observe(hero.value);
  }
});
onBeforeUnmount(() => {
  motion?.removeEventListener('change', syncEffects);
  document.removeEventListener('visibilitychange', visibility);
  effects.disconnect();
  observer?.disconnect();
});
const cry = shallowRef<{ play: () => void; stop: () => void } | null>(null);
const cryOpen = ref(false);
const habitat = computed(() => species.value?.classification.habitat ?? null);
const weakness = computed(
  () => species.value?.typeDefenses.toSorted((a, b) => b.multiplier - a.multiplier)[0],
);
watch(active, (shown) => {
  if (!shown) {
    cry.value?.stop();
    cryOpen.value = false;
  }
});
watch(id, () => {
  cryOpen.value = false;
});
function onContextMenu(event: MouseEvent) {
  if (!props.favorite) return;
  event.preventDefault();
  emit('remove');
}
function toggleCry() {
  cryOpen.value = !cryOpen.value;
  if (cryOpen.value) cry.value?.play();
  else cry.value?.stop();
}
</script>

<template>
  <div
    ref="hero"
    id="species-panel"
    class="hero"
    :data-type="activeType"
    :data-secondary-type="activeSecondaryType"
  >
    <AmbientTypeCanvas
      :id="id"
      :primary="activeType"
      :secondary="activeSecondaryType"
      :habitat="habitat"
      :active="active"
      :reduced="reduced || overloaded"
    />
    <div class="identity">
      <div class="name-block">
        <div class="serial">
          <span class="number" :class="{ pending: !species }"
            >#<span aria-hidden="true">{{ '0'.repeat(Math.max(0, 4 - String(id).length)) }}</span
            ><SpeciesPreviewNumber :value="species?.pokedexNumber ?? '-'"
          /></span>
          <span v-if="species">
            Gen {{ generationLabel(species.generation)
            }}<template v-if="habitat"> · {{ generationRegion(species.generation) }}</template>
          </span>
        </div>
        <div
          class="nameplate"
          role="heading"
          aria-level="1"
          :class="{ long: (species?.name.length ?? 0) > 9 }"
        >
          <Shimmer v-if="loading || !species" width="70%" height="1.5rem" />
          <SpeciesName v-else :name="species.displayName" :slug="species.slug" />
        </div>
        <div class="taxonomy">
          <span lang="ja">{{ species?.classification.japaneseName }}</span>
          <b>{{ species?.classification.genus }}</b>
        </div>
        <slot name="types" />
      </div>
      <EntryReader :species="species" @entries="emit('entries', $event)" />
      <div class="terrain-label" :class="{ pending: !species }">
        <HabitatLandscape v-if="species" :habitat="habitat" />
        <InstrumentIcon name="reticle" :size="24" />
        <div v-if="species">
          <small>{{ habitat ? 'Habitat' : 'Region' }}</small>
          <strong>{{
            habitat ? habitatName(habitat) : generationRegion(species.generation)
          }}</strong>
        </div>
      </div>
      <div class="actions">
        <div class="favorites-action">
          <button
            id="favorite"
            type="button"
            class="favorite-button key"
            :class="{ [FAVORITE_POP_CLASS]: starPopping }"
            data-testid="favorite"
            :data-favorite="String(favorite)"
            :aria-pressed="favorite"
            :aria-label="favorite ? 'Remove favorite' : 'Add favorite'"
            :data-state="favoriteFailed ? 'failed' : favoriteBusy ? 'writing' : 'synced'"
            :disabled="favoriteBusy || !species"
            @click="emit('toggle')"
            @contextmenu="onContextMenu"
          >
            <Icon name="star" :filled="favorite" />
          </button>
          <button
            type="button"
            class="favorite-retry key"
            v-if="favoriteFailed"
            data-testid="favorite-retry"
            @click="emit('retry')"
          >
            Retry
          </button>
        </div>
        <button
          type="button"
          class="key mobile-cry"
          :aria-expanded="cryOpen"
          :disabled="!species?.media.cryLatest"
          @click="toggleCry"
        >
          <InstrumentIcon name="audio" :size="18" />Cry
        </button>
        <TeamToggle :id="id" :disabled="!species" />
      </div>
    </div>
    <SpecimenStage
      :species="species"
      :id="id"
      :active="active"
      :reduced="reduced"
      @slow="overloaded = $event"
    />
    <SpeciesNavigation class="paddles" :id="id" :generation="speciesGeneration ?? null" />
    <div class="brief">
      <div class="total">
        <span
          ><span class="eyebrow">Base total</span><b>{{ species?.baseStatTotal ?? '—' }}</b></span
        >
        <span class="rank"
          >National rank <strong v-if="species">#{{ species.statRank }}</strong
          ><strong v-else>—</strong></span
        >
      </div>
      <StatRadar v-if="species" :stats="species.base_stats" />
      <div v-else class="chart-slot"></div>
      <div class="dimensions digits" :class="{ pending: !species }">
        <span><small>Height</small>{{ species ? formatHeight(species.height).metric : '—' }}</span>
        <span><small>Weight</small>{{ species ? formatWeight(species.weight).metric : '—' }}</span>
      </div>
      <div class="danger">
        <template v-if="weakness && weakness.multiplier > 1">
          <small>Weakness</small>
          <strong :data-type="weakness.type.toLowerCase()"
            >{{ weakness.type }} {{ formatMultiplier(weakness.multiplier) }}</strong
          >
        </template>
        <span v-else>No weakness</span>
      </div>
      <div class="audio" :class="{ open: cryOpen, pending: !species }">
        <CryOscilloscope
          ref="cry"
          :latest="species?.media.cryLatest ?? ''"
          :legacy="species?.media.cryLegacy ?? null"
        />
        <button class="icon-key close" type="button" aria-label="Close cry" @click="toggleCry">
          <InstrumentIcon name="close" />
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.hero {
  position: relative;
  isolation: isolate;
  display: grid;
  grid-template-columns: var(--identity-width) minmax(0, 1fr) var(--brief-width);
  grid-template-rows: auto;
  align-items: center;
  min-width: 0;
  border-radius: 20px;
  background: var(--scene-paper);
  box-shadow: var(--lift);
  padding: var(--scene-pad);
  column-gap: var(--scene-gap);
}
.identity,
.brief {
  min-width: 0;
  align-self: stretch;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
}
.serial,
.actions,
.total,
.dimensions,
.danger,
.taxonomy {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.serial {
  min-height: 26px;
  font: 600 0.75rem/1.3 var(--digits);
  text-transform: uppercase;
  letter-spacing: 0.045em;
  color: var(--muted);
}
.pending {
  visibility: hidden;
}
.number {
  display: flex;
  align-items: center;
  font: 600 1.25rem/1.2 var(--digits);
  color: var(--accent-ink);
  letter-spacing: -0.035em;
}
.number :deep(.dex-number) {
  font: inherit;
}
.nameplate {
  --name-size: clamp(2.625rem, 4.15vw, 3.75rem);
  display: flex;
  align-items: center;
  min-height: 66px;
}
.nameplate :deep(.display) {
  font: 700 var(--name-size)/1.1 var(--display);
  letter-spacing: -0.052em;
  overflow-wrap: anywhere;
  text-transform: none;
}
.nameplate.long :deep(.display) {
  font-size: clamp(1.9375rem, 2.75vw, 2.5rem);
}
.taxonomy {
  justify-content: start;
  min-height: 26px;
  gap: 10px;
  margin-block-end: 10px;
}
.taxonomy span {
  font: 600 1rem/1.4 var(--jp);
  letter-spacing: 0.03em;
  white-space: nowrap;
}
.taxonomy b {
  font: 400 0.875rem/1.35 var(--body);
  color: var(--muted);
}
.name-block :deep(.type-badge) {
  padding-inline: 12px;
  gap: 5px;
  border-radius: 18px;
  border-color: color-mix(in srgb, var(--type-deep) 40%, transparent);
  box-shadow:
    inset 0 1px #ffffff8c,
    0 2px 2px #0001;
}
.terrain-label {
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--accent-ink);
  min-height: 42px;
}
.terrain-label::after {
  content: '';
  flex: auto;
  height: 1px;
  background: linear-gradient(90deg, currentColor, transparent);
  opacity: 0.5;
}
.terrain-label small {
  display: block;
  text-transform: uppercase;
  font: 600 0.6875rem/1.25 var(--digits);
  letter-spacing: 0.07em;
  color: var(--ink);
}
.terrain-label strong {
  display: block;
  font: 700 1rem/1.25 var(--display);
  color: var(--ink);
  text-transform: capitalize;
}
.terrain-label .landscape {
  display: none;
}
@media (min-width: 70rem) and (min-height: 50rem), (max-width: 48rem) {
  .terrain-label {
    position: relative;
    isolation: isolate;
    overflow: hidden;
    min-height: 76px;
    margin-block-end: 10px;
    padding-inline: 14px;
    border-radius: 14px;
    color: var(--type-color);
    background: linear-gradient(140deg, var(--type-color) 33%, var(--secondary));
    box-shadow: inset 0 0 0 1px var(--divider);
  }
  .terrain-label .landscape {
    display: block;
    position: absolute;
    inset: 0;
    z-index: -2;
  }
  .terrain-label::after {
    position: absolute;
    inset: 0;
    z-index: -1;
    height: auto;
    opacity: 1;
    background: linear-gradient(
      90deg,
      var(--rail),
      color-mix(in srgb, var(--rail) 88%, transparent) 34%,
      transparent 74%
    );
  }
  .terrain-label small {
    color: var(--rail-muted);
  }
  .terrain-label strong {
    font-size: 1.25rem;
    color: var(--on-rail);
  }
}
.actions {
  min-height: 52px;
}
.actions :deep(.key) {
  flex: auto;
  min-height: 46px;
  padding-inline: 6px;
  border-radius: 14px;
}
.actions .favorite-button {
  width: 48px;
  color: var(--ink);
}
.actions .favorite-button[aria-pressed='true'] {
  color: var(--chip-ink);
  background: var(--queued);
  border-color: var(--chip-ink);
}
.actions .favorite-button:active:not(:disabled) {
  transform: scale(0.97);
  box-shadow: inset 0 3px 5px #0004;
}
.actions .favorite-button[aria-pressed='true'] :deep(.icon) {
  fill: currentColor;
  stroke: currentColor;
}
.favorites-action {
  position: relative;
}
.favorite-retry {
  position: absolute;
  bottom: 100%;
  left: 0;
  z-index: 4;
}
.mobile-cry,
.close {
  display: none;
}
.paddles {
  position: absolute;
  inset-inline: calc(var(--scene-pad) + var(--identity-width))
    calc(var(--scene-pad) + var(--brief-width));
  pointer-events: none;
  z-index: 3;
}
.paddles :deep(.nav-link) {
  color: var(--on-rail);
  background: color-mix(in srgb, var(--rail) 84%, transparent);
  box-shadow:
    var(--seam),
    0 3px 10px #0002;
  border: 1px solid #ffffff4d;
  border-radius: 50%;
  pointer-events: auto;
  width: 46px;
  height: 46px;
}
@media (hover: hover) and (pointer: fine) {
  .actions .favorite-button:hover:not(:disabled) {
    border-color: var(--key);
    box-shadow:
      var(--seam),
      0 0 0 2px var(--key);
  }
  .paddles :deep(.nav-link:hover) {
    background: var(--rail);
    color: var(--contact);
    box-shadow:
      0 0 0 2px var(--signal),
      0 3px 14px var(--glow);
  }
}
.paddles :deep(.nav-link span) {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
.total {
  align-items: start;
}
.total > span,
.dimensions span {
  display: grid;
  gap: 3px;
}
.total .eyebrow {
  color: var(--accent-ink);
}
.total b {
  font: 700 2.5rem/1 var(--display);
  letter-spacing: -0.04em;
}
.rank {
  color: var(--muted);
  font-size: 0.8125rem;
  text-align: end;
}
.rank strong {
  font: 600 1.25rem/1.25 var(--digits);
  color: var(--ink);
}
.brief :deep(.stat-radar),
.chart-slot {
  width: min(100%, max(200px, var(--well-height) - 148px));
  aspect-ratio: 1;
  margin: 0 auto;
}
.brief :deep(.stat-radar .grid) {
  stroke: var(--muted);
}
.brief :deep(.stat-radar text) {
  font-size: 13px;
  fill: var(--ink);
}
.brief :deep(.stat-radar tspan) {
  font-size: 16px;
}
.dimensions,
.danger {
  border-top: 1px solid color-mix(in srgb, var(--ink) 20%, transparent);
  min-height: 46px;
}
.dimensions {
  font-size: 1rem;
  min-height: 60px;
}
.dimensions span:last-child {
  text-align: end;
}
.danger strong {
  background: var(--type-color);
  color: var(--chip-ink);
  font: 600 0.8125rem/1.3 var(--body);
  padding: 4px 10px;
  border-radius: 18px;
  text-transform: capitalize;
}
.audio {
  min-width: 0;
}
.audio :deep(.cry) {
  border-radius: 14px;
  box-shadow: var(--seam), var(--lift);
  padding-inline: 10px;
}
@media (max-width: 61.99rem) {
  .hero {
    grid-template-columns: var(--identity-width) minmax(0, 1fr);
  }
  .paddles {
    top: calc(var(--scene-pad) + var(--well-height) / 2 + var(--stage-rail) - 23px);
    inset-inline-end: var(--scene-pad);
  }
  .brief {
    grid-column: 1/-1;
    display: grid;
    grid-template-columns: 1fr clamp(160px, 100cqh - 38rem, 188px) minmax(260px, 1.5fr);
    gap: 8px 16px;
    align-items: center;
    padding-top: 8px;
  }
  .brief :deep(.stat-radar),
  .chart-slot {
    grid-column: 2;
    grid-row: 1/4;
    width: 100%;
  }
  .total {
    grid-row: 1/3;
    flex-direction: column;
    gap: 12px;
  }
  .rank {
    text-align: start;
  }
  .dimensions,
  .danger,
  .audio {
    grid-column: 3;
  }
  .dimensions {
    border-top: none;
  }
}
@media (48rem < width < 62rem) and (max-height: 52rem) {
  .hero {
    padding-block: 6px;
  }
  .hero .identity {
    display: grid;
    grid-template-columns: 1fr 1.15fr;
    grid-template-rows: auto 1fr auto;
  }
  .name-block,
  .identity :deep(.entry) {
    grid-column: 1/-1;
  }
  .hero .nameplate {
    min-height: 44px;
  }
  .nameplate:not(.long) :deep(.display) {
    font-size: 2.25rem;
  }
  .brief {
    grid-template-columns: 1fr clamp(144px, 100cqh - 34rem, 164px) minmax(210px, 1.2fr);
    padding-top: 4px;
    gap: 4px 14px;
  }
  .brief :deep(.stat-radar),
  .chart-slot {
    grid-row: 1/3;
  }
  .total {
    grid-row: 1;
    flex-direction: row;
  }
  .dimensions {
    grid-column: 1;
    grid-row: 2;
  }
  .danger {
    border: 0;
  }
}
@media (min-width: 48.01rem) and (max-height: 52rem), (48rem < width < 62rem) {
  .nameplate {
    min-height: max(50px, var(--name-size) * 1.1);
  }
  .taxonomy {
    margin-block-end: 4px;
  }
}
@media (max-width: 48rem) {
  .hero {
    --name-height: 132px;
    grid-template-columns: minmax(0, 1fr);
    padding: 0;
    border-radius: 16px;
  }
  .identity {
    display: contents;
  }
  .name-block {
    min-height: var(--name-height);
    padding: 12px 62px 6px 16px;
  }
  .serial {
    min-height: 20px;
    justify-content: flex-start;
    gap: 12px;
    font-size: 0.6875rem;
  }
  .number {
    font-size: 1rem;
  }
  .nameplate {
    min-height: 42px;
  }
  .nameplate :deep(.display) {
    font-size: clamp(1.75rem, 8.7vw, 2.125rem);
  }
  .nameplate.long :deep(.display) {
    font-size: clamp(1.375rem, 6.5vw, 1.875rem);
  }
  .taxonomy {
    min-height: 21px;
    margin-bottom: 6px;
    margin-inline-end: -44px;
  }
  .taxonomy span {
    font-size: 0.875rem;
  }
  .taxonomy b {
    font-size: 0.8125rem;
  }
  .name-block :deep(.species-types) {
    margin: 0;
  }
  .terrain-label {
    order: 3;
    margin-inline: 16px;
    padding-block-end: 8px;
  }
  .actions {
    order: 2;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
    padding: 4px 12px 0;
  }
  .actions :deep(.key) {
    min-height: 44px;
  }
  .mobile-cry {
    display: inline-flex;
  }
  .favorites-action {
    position: absolute;
    right: 12px;
    top: 12px;
  }
  .favorite-retry {
    top: 100%;
    bottom: auto;
  }
  .paddles {
    top: calc(var(--name-height) + var(--well-height) / 2 + var(--stage-rail) - 22px);
    inset-inline: 6px;
  }
  .paddles :deep(.nav-link) {
    height: 44px;
    width: 44px;
  }
  .brief {
    order: 4;
    grid-template-columns: minmax(0, 0.7fr) minmax(0, 1fr);
    gap: 4px 8px;
    padding: 12px 16px;
  }
  .total {
    grid-area: 1/1;
    gap: 6px;
  }
  .total b {
    font-size: 2rem;
  }
  .brief :deep(.stat-radar),
  .chart-slot {
    grid-area: 1/2/3/3;
    align-self: center;
    max-width: 260px;
  }
  .brief :deep(.stat-radar text) {
    font-size: 17px;
  }
  .brief :deep(.stat-radar tspan) {
    font-size: 18px;
  }
  .dimensions {
    grid-column: 1;
    flex-direction: column;
    align-items: start;
    margin-block: 8px;
  }
  .dimensions span:last-child {
    text-align: start;
  }
  .danger {
    grid-column: 1/-1;
  }
  .audio {
    display: none;
  }
  .audio.open {
    display: flex;
    align-items: center;
    position: fixed;
    z-index: 7;
    bottom: calc(var(--dock) + 8rem + env(safe-area-inset-bottom));
    inset-inline: var(--gutter);
    background: var(--rail);
    color: var(--on-rail);
    border-radius: 16px;
    box-shadow: var(--float);
  }
  .audio :deep(.cry) {
    flex: 1;
    padding-inline: 8px;
    box-shadow: none;
  }
  .close {
    display: inline-flex;
  }
}
@media (max-width: 48rem) and (max-height: 40rem) {
  .hero {
    --name-height: 115px;
    --well-height: clamp(164px, 100cqh - 14rem, 244px);
  }
  .name-block {
    padding-block: 6px 4px;
  }
  .nameplate {
    min-height: 31px;
  }
  .taxonomy {
    margin-bottom: 3px;
  }
  .name-block :deep(.type-badge) {
    min-height: 26px;
    font-size: 0.8125rem;
  }
}
@media (max-width: 22.99rem) {
  .brief {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
  }
  .total {
    flex-direction: row;
  }
  .rank {
    text-align: end;
  }
  .dimensions {
    flex-direction: row;
    align-items: center;
    margin: 0;
    min-height: 46px;
  }
  .dimensions span:last-child {
    text-align: end;
  }
  .brief :deep(.stat-radar),
  .chart-slot {
    max-width: clamp(11rem, 100cqh - 14.5rem, 222px);
  }
}
</style>

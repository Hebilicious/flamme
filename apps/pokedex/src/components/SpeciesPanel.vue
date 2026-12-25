<script setup vapor lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import { generationLabel, generationRegion } from '../../shared/dex-search.js';
import { formatHeight, formatWeight, formatMultiplier } from '../../shared/type-chart.js';
import { prefersReducedMotion } from '../view-transition.js';
import { FAVORITE_POP_CLASS } from '../favorite-feedback.js';
import type { InfoSpecies } from '../species-types.js';
import TeamToggle from './TeamToggle.vue';
import { useFlammeTelemetry } from '../telemetry.js';
import Icon from './Icon.vue';
import InstrumentIcon from './InstrumentIcon.vue';
import InstrumentSheet from './InstrumentSheet.vue';
import Shimmer from './Shimmer.vue';
import SpeciesName from './SpeciesName/SpeciesName.vue';
import SpeciesPreviewNumber from './SpeciesPreviewNumber.vue';
import SpeciesNavigation from './SpeciesNavigation.vue';
import SpecimenStage from './SpecimenStage.vue';
import StatRadar from './StatRadar.vue';
import CryOscilloscope from './CryOscilloscope.vue';

const props = defineProps<{
  readonly species: InfoSpecies | null;
  readonly id?: number;
  readonly loading: boolean;
  readonly favorite: boolean;
  readonly favoriteBusy: boolean;
  readonly favoriteFailed?: boolean;
  readonly starPopping?: boolean;
  readonly speciesGeneration?: number | null;
}>();
const emit = defineEmits<{ toggle: []; remove: []; retry: [] }>();
const id = computed(() => props.id ?? props.species?.id ?? 1);
const { activeType } = useFlammeTelemetry();
const version = ref(0);
const viewing = ref(false);
const titles: Readonly<Record<string, string>> = {
  'Legends Za': 'Legends: Z-A',
  'Legends Arceus': 'Legends: Arceus',
  'Lets Go Eevee': 'Let’s Go Eevee',
  'Lets Go Pikachu': 'Let’s Go Pikachu',
  Firered: 'FireRed',
  Leafgreen: 'LeafGreen',
  Heartgold: 'HeartGold',
  Soulsilver: 'SoulSilver',
};
const strip = shallowRef<HTMLElement | null>(null);
const entries = computed(() => {
  const species = props.species;
  if (!species) return [];
  const items = species.flavorEntries.length
    ? species.flavorEntries
    : [{ version: 'Pokédex', text: species.flavor_text }];
  return items.map(({ version: group, text }) => {
    const versions = group
      .replace(/ \+\d+$/, '')
      .split(' / ')
      .map((name) => titles[name] ?? name);
    const extra = Number(group.match(/ \+(\d+)$/)?.[1] ?? 0);
    const others = versions.length - 1 + extra;
    return {
      text,
      title: versions.join(' / ') + (extra ? ' +' + extra : ''),
      label: versions[0] + (others ? ' +' + others : ''),
    };
  });
});
const entry = computed(() => entries.value[version.value]);
function selectEntry(index: number, focus = false) {
  const rail = strip.value;
  const item = rail?.querySelectorAll('button')[index];
  if (!rail || !item) return;
  version.value = index;
  if (focus) item.focus({ preventScroll: true });
  rail.scrollTo?.({
    left: item.offsetLeft - (rail.clientWidth - item.offsetWidth) / 2,
    behavior: prefersReducedMotion() || focus ? 'instant' : 'smooth',
  });
}
const cry = shallowRef<{ play: () => void; stop: () => void } | null>(null);
const cryOpen = ref(false);
const weakness = computed(
  () => props.species?.typeDefenses.toSorted((a, b) => b.multiplier - a.multiplier)[0],
);
watch(id, () => {
  version.value = 0;
  if (strip.value) strip.value.scrollLeft = 0;
  viewing.value = false;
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
  <div id="species-panel" class="hero" :data-type="activeType">
    <div class="identity">
      <div class="name-block">
        <div class="serial">
          <span class="number" :class="{ pending: !species }"
            >#<span aria-hidden="true">{{ '0'.repeat(Math.max(0, 4 - String(id).length)) }}</span
            ><SpeciesPreviewNumber :value="species?.pokedexNumber ?? '-'"
          /></span>
          <span v-if="species"
            >Gen {{ generationLabel(species.generation) }} ·
            {{ generationRegion(species.generation) }}</span
          >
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
        <slot name="types" />
      </div>
      <div class="entry">
        <div class="taxonomy">
          <span lang="ja">{{ species?.classification.japaneseName }}</span>
          <b>{{ species?.classification.genus }}</b>
          <button type="button" :disabled="!species" @click="viewing = true">Read entry ↗</button>
        </div>
        <div class="entry-heading">
          <strong>Pokédex</strong>
          <span class="entry-count" :class="{ pending: !entries.length }"
            >{{ version + 1 }} / {{ entries.length }}</span
          >
          <button
            type="button"
            aria-label="Previous entry"
            :disabled="!version"
            @click="selectEntry(version - 1)"
          >
            <InstrumentIcon name="chevron-left" :size="17" />
          </button>
          <button
            type="button"
            aria-label="Next entry"
            :disabled="version + 1 >= entries.length"
            @click="selectEntry(version + 1)"
          >
            <InstrumentIcon name="chevron-right" :size="17" />
          </button>
        </div>
        <div
          ref="strip"
          class="source"
          role="group"
          aria-label="Pokédex entry version"
          @touchstart.stop
          @touchend.stop
          @keydown.left.stop.prevent="selectEntry(version - 1, true)"
          @keydown.right.stop.prevent="selectEntry(version + 1, true)"
          @keydown.home.stop.prevent="selectEntry(0, true)"
          @keydown.end.stop.prevent="selectEntry(entries.length - 1, true)"
        >
          <button
            v-for="(item, i) in entries"
            :key="item.title"
            type="button"
            :title="item.title"
            :aria-label="item.title"
            :aria-pressed="version === i"
            :tabindex="version === i ? 0 : -1"
            @click="selectEntry(i)"
          >
            {{ item.label }}
          </button>
        </div>
        <div class="entry-copy" aria-live="polite">
          <Shimmer v-if="loading || !species" width="90%" />
          <template v-else>
            <p
              v-for="(item, i) in entries"
              :key="item.title"
              class="flavor-text"
              :aria-hidden="i !== version"
              :inert="i !== version"
              :data-testid="i === version ? 'flavor-text' : undefined"
            >
              {{ item.text }}
            </p>
          </template>
        </div>
        <InstrumentSheet
          v-if="viewing"
          :title="(species?.name ?? '') + ' · ' + (entry?.title ?? 'Pokédex')"
          @close="viewing = false"
          >{{ entry?.text ?? species?.flavor_text }}</InstrumentSheet
        >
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
    <SpecimenStage :species="species" :id="id" />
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
        <span>↕ {{ species ? formatHeight(species.height).metric : '—' }}</span>
        <span>⚖ {{ species ? formatWeight(species.weight).metric : '—' }}</span>
      </div>
      <div class="danger">
        <span v-if="weakness && weakness.multiplier > 1" :data-type="weakness.type.toLowerCase()"
          ><strong>{{ weakness.type }} {{ formatMultiplier(weakness.multiplier) }}</strong>
          weakness</span
        >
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
  display: grid;
  position: relative;
  grid-template-columns: var(--identity-width) minmax(0, 1fr) var(--brief-width);
  grid-template-rows: calc(var(--well-height) + 2 * var(--stage-rail));
  border-radius: 12px;
  box-shadow: var(--lift);
  background: var(--panel);
  min-width: 0;
}
.identity,
.brief {
  min-width: 0;
  padding: 18px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  box-shadow: inset 0 0 0 1px var(--divider);
}
.identity {
  border-radius: 12px 0 0 12px;
}
.brief {
  border-radius: 0 12px 12px 0;
}
.serial,
.actions,
.total,
.dimensions,
.danger {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.serial {
  height: 24px;
  font: 600 0.75rem var(--digits);
  text-transform: uppercase;
  color: var(--muted);
}
.pending {
  visibility: hidden;
}
.number {
  display: flex;
  font: 600 1.125rem var(--digits);
  color: var(--key);
}
.number :deep(.dex-number) {
  font: inherit;
  line-height: inherit;
}
.nameplate {
  display: flex;
  align-items: center;
  min-height: 60px;
}
.nameplate :deep(.display) {
  font: 700 2.5rem/1 var(--display);
  letter-spacing: -0.055em;
  overflow-wrap: anywhere;
  text-transform: none;
}
.nameplate.long :deep(.display) {
  font-size: 2rem;
}
.taxonomy {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-rows: auto auto;
  align-content: center;
  padding-bottom: 6px;
  border-bottom: 1px solid var(--divider);
  margin-bottom: 5px;
  min-height: 52px;
}
.taxonomy span {
  font: 600 1.0625rem/1.4 var(--jp);
  letter-spacing: 0.04em;
}
.taxonomy b {
  grid-column: 1;
  font: 400 0.8125rem/1.35 var(--body);
  color: var(--muted);
}
.taxonomy button {
  grid-column: 2;
  grid-row: 1/3;
  min-height: 44px;
  color: var(--key);
  font: 600 0.8125rem var(--body);
}
.entry {
  min-width: 0;
}
.entry-heading,
.source {
  display: flex;
  align-items: center;
  gap: 6px;
}
.entry-heading {
  height: 36px;
}
.entry-heading strong {
  font: 700 1rem var(--display);
}
.entry-count {
  margin-right: auto;
  width: 7ch;
  font: 600 0.75rem var(--digits);
  color: var(--muted);
}
.entry-heading button,
.source button {
  display: grid;
  place-items: center;
  flex: none;
  height: 32px;
  min-width: 32px;
  border-radius: 16px;
  background: var(--inset);
  font: 600 0.8125rem var(--body);
}
.entry-heading button:disabled {
  color: var(--muted);
}
.source {
  position: relative;
  height: 44px;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
  mask-image: linear-gradient(
    to right,
    transparent,
    #000 10px,
    #000 calc(100% - 18px),
    transparent
  );
  padding-inline: 10px 18px;
  --ring-offset: -3px;
}
.source button {
  padding-inline: 12px;
  white-space: nowrap;
}
.source button[aria-pressed='true'] {
  color: var(--on-key);
  background: var(--key);
  box-shadow: var(--seam);
}
@media (hover: hover) and (pointer: fine) {
  .entry-heading button:enabled:hover,
  .source button:hover {
    box-shadow: inset 0 0 0 1px var(--key);
  }
}
.entry-copy {
  position: relative;
  font: 0.9375rem/1.45 var(--body);
  min-height: 5lh;
  margin: 4px 0 8px;
}
.flavor-text {
  position: absolute;
  inset: 0;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--rule) transparent;
  transition: opacity 150ms var(--snap);
}
.flavor-text[aria-hidden='true'] {
  opacity: 0;
  pointer-events: none;
}
@media (min-width: 85rem) and (min-height: 50rem), (max-width: 48rem) {
  .entry-copy {
    min-height: 6lh;
    font: 1rem/1.5 var(--body);
  }
}
.actions {
  height: 48px;
}
.actions :deep(.key) {
  font-size: 0.8125rem;
  gap: 4px;
  flex: auto;
  padding-inline: 5px;
}
.actions .favorite-button {
  width: 44px;
  background: var(--deck);
  color: var(--ink);
  border-color: var(--rule);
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
  top: calc(50% - 24px);
  left: calc(var(--identity-width) + 10px);
  right: calc(var(--brief-width) + 10px);
  pointer-events: none;
  z-index: 3;
}
.paddles :deep(.nav-link) {
  color: var(--on-rail);
  background: #11212fbf;
  border: 1px solid #ffffff3b;
  pointer-events: auto;
  width: 48px;
  height: 48px;
}
@media (hover: hover) and (pointer: fine) {
  .paddles :deep(.nav-link:hover) {
    background: var(--rail);
    color: var(--contact);
  }
}
.paddles :deep(.nav-link span) {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
.total > span {
  display: grid;
  gap: 2px;
}
.total b {
  font: 700 2.25rem/1 var(--display);
  letter-spacing: -0.04em;
}
.rank {
  color: var(--muted);
  font-size: 0.75rem;
  text-align: right;
}
.rank strong {
  font: 600 1.125rem var(--digits);
  color: var(--ink);
}
.brief :deep(.stat-radar),
.chart-slot {
  width: 200px;
  aspect-ratio: 1;
  margin: 0 auto;
}
.dimensions,
.danger {
  min-height: 44px;
  border-top: 1px solid var(--divider);
  font-size: 0.875rem;
}
.dimensions {
  justify-content: space-evenly;
}
.danger strong {
  color: var(--type-fg);
}
.audio {
  min-width: 0;
}
@media (min-width: 85rem) and (min-height: 50rem) {
  .identity,
  .brief {
    padding: 22px;
  }
  .nameplate :deep(.display) {
    font-size: 2.75rem;
  }
  .nameplate.long :deep(.display) {
    font-size: 2.25rem;
  }
  .brief :deep(.stat-radar),
  .chart-slot {
    width: 224px;
  }
}
@media (max-width: 69.99rem) {
  .hero {
    grid-template-columns: var(--identity-width) minmax(0, 1fr);
    grid-template-rows: calc(var(--well-height) + var(--stage-rail) * 2) auto;
  }
  .identity {
    padding: 14px;
  }
  .paddles {
    top: calc(var(--well-height) / 2 + var(--stage-rail) - 24px);
    right: 10px;
  }
  .brief {
    grid-column: 1/-1;
    display: grid;
    grid-template-columns: 1fr 180px minmax(280px, 1.5fr);
    gap: 8px 16px;
    align-items: center;
    padding: 8px 16px;
  }
  .brief :deep(.stat-radar),
  .chart-slot {
    grid-column: 2;
    grid-row: 1/4;
    width: 164px;
  }
  .total {
    grid-row: 1/3;
    flex-direction: column;
    align-items: flex-start;
    gap: 12px;
  }
  .rank {
    text-align: left;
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
@media (max-width: 48rem) {
  .hero,
  .identity {
    display: contents;
  }
  .name-block {
    position: relative;
    height: 88px;
    padding-right: 50px;
  }
  .serial {
    height: 18px;
    justify-content: flex-start;
    gap: 12px;
    font-size: 0.6875rem;
  }
  .number {
    font-size: 0.9375rem;
  }
  .nameplate {
    min-height: 38px;
    height: 38px;
  }
  .nameplate :deep(.display) {
    font-size: 1.875rem;
  }
  .nameplate.long :deep(.display) {
    font-size: clamp(1.25rem, 6.3vw, 1.75rem);
  }
  .name-block :deep(.species-types) {
    margin: 0;
  }
  .actions {
    order: 2;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 4px;
    padding-inline: 48px;
  }
  .actions :deep(.key) {
    padding: 0 2px;
    gap: 3px;
    font-size: 0.75rem;
  }
  .mobile-cry {
    display: inline-flex;
  }
  .favorites-action {
    position: absolute;
    right: 0;
    top: 12px;
  }
  .favorite-retry {
    top: 100%;
    bottom: auto;
  }
  .paddles {
    position: absolute;
    top: calc(102px + var(--well-height) + 2 * var(--stage-rail));
    right: 0;
    left: 0;
  }
  .paddles :deep(.nav-link) {
    height: 44px;
    width: 44px;
    background: var(--rail);
  }
  .entry,
  .brief {
    order: 4;
    border-radius: 8px;
    background: var(--panel);
    padding: 14px;
    box-shadow: var(--lift);
  }
  .brief {
    order: 5;
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 4px 10px;
    margin-top: var(--section-gap);
  }
  .total {
    grid-row: 1;
    grid-column: 1;
    gap: 4px;
  }
  .brief :deep(.stat-radar),
  .chart-slot {
    grid-row: 1/3;
    grid-column: 2;
    width: 100%;
  }
  .dimensions {
    grid-column: 1;
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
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
    bottom: calc(var(--dock) + 68px);
    left: 10px;
    right: 10px;
    background: var(--rail);
    color: var(--on-rail);
    border-radius: 6px;
    box-shadow: var(--float);
  }
  .audio :deep(.cry) {
    flex: 1;
  }
  .close {
    display: inline-flex;
  }
}
@media (max-width: 26rem) {
  .actions :deep(.instrument) {
    display: none;
  }
}
@media (max-width: 21rem) {
  .actions :deep(.key) {
    font-size: 0.6875rem;
  }
}
@media (hover: hover) and (pointer: fine) {
  .taxonomy button:hover {
    text-decoration: underline;
  }
  .actions .favorite-button:hover:not(:disabled) {
    border-color: var(--key);
    color: var(--key);
  }
}
.actions .favorite-button:active:not(:disabled) {
  transform: scale(0.97);
}
</style>

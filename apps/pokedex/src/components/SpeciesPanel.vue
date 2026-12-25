<script setup vapor lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import { useMutation } from '@flamme-graphql/vue';
import { generationLabel, generationRegion } from '../../shared/dex-search.js';
import { formatHeight, formatWeight, formatMultiplier } from '../../shared/type-chart.js';
import { FAVORITE_POP_CLASS } from '../favorite-feedback.js';
import { statsLocation } from '../species-path.js';
import type { InfoSpecies } from '../species-types.js';
import { usePartyStore } from '../party-store.js';
import SetParty from '../documents/SetParty.gql';
import { useFlammeTelemetry } from '../telemetry.js';
import Icon from './Icon.vue';
import InstrumentIcon from './InstrumentIcon.vue';
import InstrumentSheet from './InstrumentSheet.vue';
import NavLink from './NavLink.vue';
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
const version = ref(-1);
const viewing = ref(false);
const entry = computed(() => props.species?.flavorEntries[version.value]);
const { isFull, partyIds, inParty, toggleMember } = usePartyStore();
const party = useMutation(SetParty);
const membership = computed(() => inParty(id.value));
const cry = shallowRef<{ play: () => void; stop: () => void } | null>(null);
const cryOpen = ref(false);
const weakness = computed(
  () => props.species?.typeDefenses.toSorted((a, b) => b.multiplier - a.multiplier)[0],
);
const address = computed(() => statsLocation(id.value, props.speciesGeneration ?? null));
watch(id, () => {
  version.value = -1;
  viewing.value = false;
  cryOpen.value = false;
});
function onContextMenu(event: MouseEvent) {
  if (!props.favorite) return;
  event.preventDefault();
  emit('remove');
}
async function toggleParty() {
  toggleMember(id.value);
  await party.mutate({ variables: { ids: partyIds.value }, throwOnError: false });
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
          <span class="number"
            >#<span aria-hidden="true">{{
              species ? '0'.repeat(Math.max(0, 4 - String(species.pokedexNumber).length)) : ''
            }}</span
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
          <span lang="ja">{{ species?.classification.japaneseName }}</span
          ><b>{{ species?.classification.genus }}</b>
        </div>
        <div class="source">
          <select v-model.number="version" aria-label="Pokédex entry version" :disabled="!species">
            <option :value="-1">Pokédex</option>
            <option v-for="(item, i) in species?.flavorEntries" :key="item.version" :value="i">
              {{ item.version }}
            </option>
          </select>
          <button type="button" :disabled="!species" @click="viewing = true">Read entry ↗</button>
        </div>
        <p v-if="loading || !species" class="flavor-text is-pending" aria-hidden="true">
          <Shimmer width="90%" />
        </p>
        <p v-else class="flavor-text settles" data-testid="flavor-text">
          {{ entry?.text ?? species.flavor_text }}
        </p>
        <InstrumentSheet
          v-if="viewing"
          :title="(species?.name ?? '') + ' · ' + (entry?.version ?? 'Pokédex')"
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
        <button
          type="button"
          class="key party"
          :aria-pressed="membership"
          :disabled="!species || (!membership && isFull)"
          @click="toggleParty"
        >
          <InstrumentIcon :name="membership ? 'check' : 'party'" :size="18" />{{
            !membership && isFull ? 'Full' : 'Party'
          }}
        </button>
        <NavLink :to="'/compare?ids=' + id" :disabled="!species" class="key compare"
          ><InstrumentIcon name="compare" :size="17" />Compare</NavLink
        >
      </div>
    </div>
    <SpecimenStage :species="species" :id="id" />
    <SpeciesNavigation class="paddles" :id="id" :generation="speciesGeneration ?? null" />
    <div class="brief">
      <div class="total">
        <span
          ><span class="eyebrow">Base total</span><b>{{ species?.baseStatTotal ?? '—' }}</b></span
        >
        <span class="rank">National rank <strong>#{{ species?.statRank ?? '—' }}</strong></span>
      </div>
      <StatRadar v-if="species" :stats="species.base_stats" />
      <div v-else class="chart-slot"></div>
      <div class="dimensions digits">
        <span>↕ {{ species ? formatHeight(species.height).metric : '—' }}</span>
        <span>⚖ {{ species ? formatWeight(species.weight).metric : '—' }}</span>
      </div>
      <div class="danger">
        <span v-if="weakness && weakness.multiplier > 1" :data-type="weakness.type.toLowerCase()"
          ><strong>{{ weakness.type }} {{ formatMultiplier(weakness.multiplier) }}</strong>
          weakness</span
        >
        <span v-else>No weakness</span>
        <NavLink :to="address" :disabled="!species" class="stats-link" data-testid="stats-link"
          >Stats ↗</NavLink
        >
      </div>
      <div class="audio" :class="{ open: cryOpen }">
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
.danger,
.source {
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
  min-height: 74px;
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
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--divider);
  margin-bottom: 6px;
  min-height: 64px;
}
.taxonomy span {
  font: 600 1.125rem var(--jp);
  letter-spacing: 0.07em;
}
.taxonomy b {
  font-weight: 400;
  color: var(--muted);
}
.source {
  height: 48px;
}
.source select {
  width: 52%;
  font: 600 0.8125rem var(--body);
  background: var(--deck);
  padding-inline: 5px;
}
.source button,
.stats-link {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  color: var(--key);
  font: 600 0.8125rem var(--body);
}
.flavor-text {
  height: 5.6em;
  display: -webkit-box;
  -webkit-line-clamp: 4;
  -webkit-box-orient: vertical;
  overflow: hidden;
  font: 0.9375rem/1.4 var(--body);
}
.entry .flavor-text {
  margin-top: 8px;
}
.actions {
  height: 48px;
}
.actions .key {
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
.paddles :deep(.nav-link:hover) {
  background: var(--rail);
  color: var(--contact);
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
    grid-template-rows: 456px auto;
  }
  .identity {
    padding: 14px;
  }
  .paddles {
    top: 204px;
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
    grid-template-columns: 1fr 1fr 1fr;
    gap: 4px;
    padding-inline: 48px;
  }
  .actions .key {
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
    top: 462px;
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
  .entry .taxonomy {
    flex-direction: row;
    justify-content: space-between;
    align-items: center;
    min-height: 34px;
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
  .actions .key {
    font-size: 0.6875rem;
  }
}
.actions .favorite-button:hover:not(:disabled) {
  border-color: var(--key);
  color: var(--key);
}
.actions .favorite-button:active:not(:disabled) {
  transform: translateY(1px);
}
</style>

<script setup vapor lang="ts">
import { computed, watch } from 'vue';
import { isPending, useFragment } from '@flamme-graphql/vue';

import DexRow, { type DexRow$key } from './DexRow.gql';
import { formatDexNumber } from '../../../shared/dex-search.js';
import { statTier, statValue } from '../../dex-index.js';
import { statColumns, type SortKey } from '../../dex-query.js';
import { FAVORITE_POP_CLASS } from '../../favorite-feedback.js';
import { favoriteValue, reconcileFavorite } from '../../favorite-machine.js';
import { canWarmSpecies, useSpeciesWarm } from '../../prefetch.js';
import { speciesLocation } from '../../species-path.js';
import { prepareSpriteMorph } from '../../sprite-slot.js';
import { useTeams } from '../../teams.js';
import InstrumentIcon from '../InstrumentIcon.vue';
import NavLink from '../NavLink.vue';
import Shimmer from '../Shimmer.vue';
import Sprite from '../Sprite/Sprite.vue';
import TypeBadge from '../TypeBadge.vue';
import TypeEmblem from '../TypeEmblem.vue';

const props = defineProps<{
  readonly species: DexRow$key;
  readonly position: number;
  readonly count: number;
  readonly active: boolean;
  readonly grid: boolean;
  readonly sorted?: SortKey | undefined;
  readonly transitionName?: string | undefined;
  readonly favoritePopping?: boolean | undefined;
  readonly speciesGeneration: number | null;
}>();

const emit = defineEmits<{
  readonly toggle: [id: number, favorite: boolean];
  readonly remove: [id: number];
  readonly replace: [id: number];
}>();

const { data, pending } = useFragment(() => props.species, DexRow);
const warm = useSpeciesWarm();
const { inParty, toggleMember, isFull } = useTeams();

const row = computed(() => {
  const value = data.value;
  if (value === null || pending.value) return null;
  const { id, pokedexNumber, name, favorite, types, classification, media, baseStatTotal } = value;
  if (isPending(id) || isPending(pokedexNumber) || isPending(name) || isPending(types)) return null;
  return {
    id,
    pokedexNumber,
    name,
    favorite: !isPending(favorite) && favorite,
    types: types.flatMap((entry) => (isPending(entry) ? [] : [entry])),
    genus: isPending(classification.genus) ? '' : classification.genus,
    has3d: media.has3d === true,
    total: isPending(baseStatTotal) ? '—' : baseStatTotal,
    masked: value,
  };
});

const stats = computed(() =>
  statColumns.map(({ key, label, field }) => {
    const value = statValue(row.value?.masked.base_stats, field);
    return {
      key,
      label,
      value,
      tier: statTier(value ?? 0),
      width: ((value ?? 0) / 255) * 100 + '%',
    };
  }),
);
const favorite = computed(
  () => row.value !== null && favoriteValue(row.value.id, row.value.favorite),
);
const member = computed(() => row.value !== null && inParty(row.value.id));
const primaryType = computed(() => row.value?.types[0]?.toLowerCase());

watch(
  row,
  (value) => {
    if (value) reconcileFavorite(value.id, value.favorite);
  },
  { immediate: true },
);

function prefetchRow(): void {
  if (row.value && canWarmSpecies()) void warm(row.value.id);
}

function prepareRowMorph(): void {
  if (row.value) prepareSpriteMorph(row.value.id);
}

function toggleParty(id: number): void {
  if (!member.value && isFull.value) emit('replace', id);
  else void toggleMember(id);
}

function onContextMenu(event: MouseEvent): void {
  if (row.value && favorite.value) {
    event.preventDefault();
    emit('remove', row.value.id);
  }
}
</script>

<template>
  <tr
    class="dex-row"
    :class="{ 'is-active': active, 'is-grid': grid }"
    :data-type="primaryType"
    :data-id="row?.id"
    :data-active="active ? 'true' : undefined"
    :aria-current="active ? 'true' : undefined"
    :role="grid ? 'listitem' : 'row'"
    :aria-rowindex="grid ? undefined : position + 2"
    :aria-posinset="grid ? position + 1 : undefined"
    :aria-setsize="grid ? count : undefined"
  >
    <td v-if="!row" class="dex-row-loading"><Shimmer width="60%" height="1.5rem" /></td>
    <template v-else>
      <td class="dex-row-number">{{ formatDexNumber(row.pokedexNumber) }}</td>
      <td class="identity">
        <NavLink
          class="dex-row-link"
          :to="speciesLocation(row.id, speciesGeneration)"
          :prefetch="prefetchRow"
          :prepare="prepareRowMorph"
        >
          <span v-if="grid" class="art" aria-hidden="true">
            <i
              v-for="type in row.types"
              :key="type"
              class="aura"
              :data-type="type.toLowerCase()"
            ></i>
            <TypeEmblem v-if="primaryType" class="watermark" :type="primaryType" :size="124" />
            <i class="sight"></i>
          </span>
          <Sprite
            class="dex-row-sprite"
            :species="row.masked"
            :transition-name="transitionName"
            eager
          />
          <span class="names">
            <span class="dex-row-name" :title="row.name">{{ row.name }}</span>
            <span v-if="!grid" class="genus" :title="row.genus"
              >{{ row.genus.replace(/ Pokémon$/, '')
              }}<span v-if="row.genus.endsWith(' Pokémon')"> Pokémon</span></span
            >
          </span>
          <span v-if="row.has3d" class="model" title="3D model available"
            ><InstrumentIcon name="cube3d" :size="16" />3D</span
          >
        </NavLink>
      </td>
      <td class="dex-row-types">
        <TypeBadge v-for="type in row.types" :key="type" :type="type" />
      </td>
      <td class="total" :class="{ highlight: sorted === 'bst' }">
        <span><small v-if="grid">BST</small> {{ row.total }}</span>
      </td>
      <template v-if="!grid">
        <td
          v-for="stat in stats"
          :key="stat.key"
          class="stat"
          :class="{ highlight: stat.key === sorted }"
        >
          <span class="abbreviation">{{ stat.label }}</span>
          <span>{{ stat.value ?? '—' }}</span>
          <span class="track" aria-hidden="true"
            ><i :style="{ width: stat.width, background: `var(--stat-${stat.tier})` }"></i
          ></span>
        </td>
      </template>
      <td class="actions">
        <button
          type="button"
          class="icon-key party-toggle"
          :aria-pressed="member"
          :aria-label="`${member ? 'Remove' : 'Add'} ${row.name} ${member ? 'from' : 'to'} party`"
          :data-tip="member ? 'Remove from party' : 'Add to party'"
          :data-testid="`dex-party-${row.id}`"
          @click="toggleParty(row.id)"
        >
          <InstrumentIcon name="party" :filled="member" :size="20" />
        </button>
        <button
          type="button"
          class="icon-key dex-row-favorite"
          :class="{ 'is-filled': favorite, [FAVORITE_POP_CLASS]: favoritePopping === true }"
          :aria-pressed="favorite"
          :aria-label="`${favorite ? 'Remove' : 'Add'} ${row.name} ${favorite ? 'from' : 'to'} favourites`"
          :data-testid="`dex-favorite-${row.id}`"
          :data-favorite-state="favorite"
          :data-tip="favorite ? 'Remove favorite' : 'Add favorite'"
          @click="emit('toggle', row.id, favorite)"
          @contextmenu="onContextMenu"
        >
          <InstrumentIcon name="star" :filled="favorite" :size="21" />
        </button>
      </td>
    </template>
  </tr>
</template>

<style scoped>
.dex-row {
  position: relative;
  display: grid;
  grid-template-columns: var(--table-columns);
  scroll-margin-top: calc(var(--toolbar-height) + 2.75rem);
  align-items: center;
  min-width: 0;
  --row-tint: color-mix(in srgb, var(--type-color) 8%, var(--panel));
  --row-glow: color-mix(in srgb, var(--type-color) 15%, var(--panel));
  --row-edge: color-mix(in srgb, var(--type-fg) 65%, var(--ink));
  background: linear-gradient(100deg, var(--row-tint), var(--panel) 44%);
  border-bottom: 1px solid var(--divider);
  font: 500 0.875rem/1.25rem var(--digits);
}
.dex-row::before {
  position: absolute;
  content: '';
  inset: 0 auto 0 0;
  width: 4px;
  background: var(--type-color);
}
.dex-row:focus-within,
.dex-row.is-active {
  background: linear-gradient(100deg, var(--row-glow), var(--row-tint) 60%, var(--panel));
  box-shadow: inset 0 0 0 1px var(--row-edge);
}
@media (hover: hover) and (pointer: fine) {
  .dex-row:not(.is-grid):hover {
    background: linear-gradient(100deg, var(--row-glow), var(--row-tint) 70%);
    box-shadow:
      inset 0 0 0 1px var(--row-edge),
      0 0 8px var(--aura);
  }
  .dex-row:hover .dex-row-name {
    color: var(--row-edge);
  }
  .dex-row:hover .dex-row-sprite {
    transform: translateY(-1px);
  }
}
.dex-row .dex-row-link:active {
  transform: none;
}
.dex-row:not(.is-grid):has(.dex-row-link:active) {
  box-shadow:
    inset 0 0 0 2px var(--row-edge),
    inset 0 3px 5px #0002;
}
@media (prefers-reduced-motion: no-preference) {
  .dex-row:has(.dex-row-link:active) .dex-row-sprite,
  .is-grid:has(.dex-row-link:active) {
    transform: scale(0.97);
  }
}
.dex-row.is-active::after {
  content: '';
  position: absolute;
  left: 4px;
  top: calc(50% - 5px);
  border: 5px solid transparent;
  border-left-color: var(--row-edge);
}
td {
  padding: 0;
  min-width: 0;
}
.dex-row-number {
  text-align: center;
  color: var(--muted);
  font-size: 0.8125rem;
}
.dex-row-link {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  min-width: 0;
  min-height: 2.75rem;
  transform: none;
}
.dex-row-link::after {
  position: absolute;
  inset: 0;
  content: '';
  z-index: 1;
}
.is-grid .dex-row-link {
  --ring-offset: -3px;
}
.dex-row .dex-row-sprite {
  transition: transform 120ms var(--snap);
  width: 4.25rem;
  height: 4.25rem;
  border-radius: 50%;
  background: radial-gradient(circle closest-side, var(--aura), transparent 98%);
  min-height: 0;
  flex: none;
}
.names {
  display: grid;
  min-width: 0;
  gap: 2px;
}
.dex-row-name,
.genus {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dex-row-name {
  font: 700 var(--section-size)/1.375rem var(--display);
  letter-spacing: -0.015em;
}
.genus {
  color: var(--muted);
  font: 400 0.8125rem/1.125rem var(--body);
}
.model {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  color: var(--muted);
  font: 600 0.6875rem/1rem var(--digits);
}
.dex-row-types {
  display: flex;
  justify-content: center;
  gap: 0.25rem;
}
.total,
.stat {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 100%;
  gap: 0.25rem;
}
.total {
  font-weight: 600;
  font-size: 1rem;
}
.highlight {
  box-shadow:
    inset 1px 0 var(--divider),
    inset -1px 0 var(--divider);
  color: var(--row-edge);
}
.track {
  display: block;
  width: min(80%, 5rem);
  height: 6px;
  background: var(--chip-ink);
  border-radius: 2px;
  overflow: hidden;
}
.track i {
  display: block;
  height: 100%;
  min-width: 1px;
  box-shadow:
    inset 0 1px #ffffff55,
    inset 0 -1px #0003;
}
.abbreviation {
  display: none;
}
.actions {
  display: flex;
  justify-content: center;
}
.actions button {
  z-index: 2;
  color: var(--muted);
}
.actions button:focus {
  z-index: 3;
}
@media (hover: hover) and (pointer: fine) {
  .actions button:hover {
    z-index: 3;
    color: var(--row-edge);
    background: var(--row-glow);
    box-shadow: inset 0 0 0 1px var(--row-edge);
  }
  .actions .dex-row-favorite:hover {
    background: color-mix(in srgb, var(--queued) 28%, var(--panel));
    color: var(--ink);
  }
}
.actions .dex-row-favorite:active {
  background: var(--queued);
  color: var(--chip-ink);
}
.actions button[aria-pressed='true'] {
  color: var(--row-edge);
}
.actions .is-filled svg {
  stroke: var(--ink);
  fill: var(--queued);
}
@container results (width < 67rem) {
  .dex-row:not(.is-grid) .dex-row-types :deep(.badge-text) {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .genus span {
    display: none;
  }
  .dex-row:not(.is-grid) .model {
    margin-inline-start: auto;
  }
  .dex-row:not(.is-grid) .model svg {
    display: none;
  }
}
@container results (width < 54rem) {
  .dex-row:not(.is-grid) .model {
    display: none;
  }
  .dex-row:not(.is-grid) .dex-row-name {
    font-size: 1rem;
  }
}
@container results (width < 48rem) {
  .dex-row:not(.is-grid) {
    --row-sprite: 4.25rem;
    --name-start: calc(var(--row-sprite) + 0.5rem);
    --identity-mid: 2.25rem;
    font-size: 0.8125rem;
  }
  .dex-row:not(.is-grid) .identity {
    padding-inline-start: 0.25rem;
  }
  .dex-row:not(.is-grid) .dex-row-link {
    gap: 0.25rem;
  }
  .dex-row:not(.is-grid) .dex-row-sprite {
    height: var(--row-sprite);
    width: var(--row-sprite);
  }
  .dex-row:not(.is-grid) .genus {
    display: none;
  }
  .dex-row:not(.is-grid) .names {
    margin-bottom: 1.5rem;
  }
  .dex-row:not(.is-grid) .dex-row-number {
    position: absolute;
    inset-block-start: calc(var(--identity-mid) + 0.25rem);
    inset-inline-start: var(--name-start);
    font: 500 0.75rem/1rem var(--digits);
  }
  .dex-row:not(.is-grid) .dex-row-types {
    position: absolute;
    inset-block-start: calc(var(--identity-mid) + 0.0625rem);
    inset-inline-start: calc(var(--name-start) + 2.75rem);
  }
  .dex-row:not(.is-grid) .dex-row-types :deep(.type-badge) {
    min-height: 1.375rem;
    padding-inline: 0.125rem;
  }
  .dex-row:not(.is-grid) .total {
    font-size: 0.875rem;
  }
}
@container results (width < 34rem) {
  .dex-row:not(.is-grid) {
    --identity-mid: 1.875rem;
    --row-sprite: 3.75rem;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    grid-template-rows: 3.75rem minmax(0, 1fr);
  }
  .dex-row:not(.is-grid) .identity {
    grid-area: 1/1/2/-1;
    padding-inline-end: 8.25rem;
  }
  .dex-row:not(.is-grid) .total {
    position: absolute;
    height: 3.75rem;
    top: 0;
    inset-inline-end: 5.5rem;
    width: 2.75rem;
  }
  .dex-row:not(.is-grid) .actions {
    position: absolute;
    top: 0.5rem;
    inset-inline-end: 0;
  }
  .stat {
    grid-row: 2;
    display: grid;
    grid-template-columns: auto auto;
    align-content: center;
    gap: 2px 4px;
    font: 600 0.8125rem/1rem var(--digits);
    padding-bottom: 0.25rem;
  }
  .abbreviation {
    display: block;
    font: 500 0.6875rem/0.875rem var(--digits);
    color: var(--muted);
  }
  .stat .track {
    grid-column: 1/-1;
    width: 100%;
  }
}
@container results (width < 24rem) {
  .stat {
    display: flex;
    gap: 0;
  }
  .stat .track {
    width: 75%;
    height: 4px;
    margin-top: 2px;
  }
}
@container results (width < 20rem) {
  .dex-row:not(.is-grid) {
    --row-sprite: 3rem;
  }
  .dex-row:not(.is-grid) .dex-row-name {
    font-size: 0.875rem;
  }
}

.is-grid {
  display: block;
  background: transparent;
  border: 0;
  isolation: isolate;
  container-type: inline-size;
  transition: transform 120ms var(--snap);
}
.is-grid::before {
  z-index: -2;
  width: auto;
  inset: 0;
  clip-path: var(--plate);
  background: var(--rule);
}
.is-grid:is(:focus-within, .is-active) {
  background: transparent;
  box-shadow: var(--lift);
}
.is-grid:is(:focus-within, .is-active)::before {
  background: var(--row-edge);
}
@media (hover: hover) and (pointer: fine) {
  .is-grid:hover {
    box-shadow:
      var(--lift),
      0 0 12px var(--aura);
  }
  .is-grid:hover::before {
    background: var(--row-edge);
  }
  .is-grid:hover .watermark {
    opacity: 0.14;
  }
  .is-grid:hover .dex-row-sprite {
    transform: translateY(-2px) scale(1.035);
  }
}
.is-grid.is-active::after {
  display: none;
}
.is-grid .dex-row-link {
  position: absolute;
  inset: 1px;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: var(--art-height) 1fr;
  gap: 0;
  background: transparent;
}
.is-grid .identity::before {
  content: '';
  position: absolute;
  inset: 1px;
  background: linear-gradient(var(--row-tint), var(--panel));
  clip-path: var(--plate);
  z-index: -1;
}
.art {
  position: absolute;
  inset: 0 0 auto;
  height: var(--art-height);
  background: var(--deck);
  clip-path: polygon(
    0 0,
    calc(100% - var(--cut)) 0,
    100% var(--cut),
    100% calc(100% - 8px),
    0 100%
  );
}
.watermark {
  position: absolute;
  color: var(--ink);
  opacity: 0.08;
  transition: opacity 120ms var(--snap);
  left: 12%;
  top: 4%;
  height: 90%;
  width: auto;
}
.is-grid:is(:focus-within, .is-active) .art {
  background: var(--glass), var(--inset);
}
.is-grid:is(:focus-within, .is-active) .sight::before,
.is-grid:is(:focus-within, .is-active) .sight::after {
  content: '';
  position: absolute;
  width: 14px;
  height: 14px;
  border: 2px solid var(--row-edge);
}
.sight::before {
  top: 4px;
  left: 4px;
  border-right: 0 !important;
  border-bottom: 0 !important;
}
.sight::after {
  bottom: 12px;
  right: 4px;
  border-left: 0 !important;
  border-top: 0 !important;
}
.is-grid .dex-row-sprite {
  grid-row: 1;
  place-self: center;
  width: var(--sprite-size);
  height: var(--sprite-size);
  margin-inline-end: clamp(0px, calc(var(--sprite-size) + 4.75rem - 100%), 2rem);
}
.is-grid .names {
  grid-row: 2;
  justify-self: center;
  align-self: start;
  padding: clamp(0.25rem, calc(var(--art-height) - 8.875rem), 0.75rem) 0.25rem 0;
  max-width: 100%;
}
.is-grid .dex-row-name {
  font-size: 1.0625rem;
  line-height: 1.125rem;
  text-align: center;
  white-space: normal;
}
.is-grid .dex-row-number,
.is-grid .model,
.is-grid .total,
.is-grid .dex-row-types {
  position: absolute;
  pointer-events: none;
}
.is-grid .dex-row-number {
  top: 0.625rem;
  left: 0.625rem;
  font-size: 0.75rem;
  background: var(--deck);
  border-radius: 4px;
  padding-inline: 0.25rem;
  z-index: 1;
}
.is-grid .model {
  left: 0.5rem;
  bottom: calc(100% - var(--art-height) + 0.5rem);
  background: var(--deck);
  border-radius: 3px;
}
.is-grid .dex-row-types {
  bottom: 0.4375rem;
  left: 0.125rem;
  right: 0.125rem;
}
.is-grid .total {
  right: 0.4375rem;
  top: calc(var(--art-height) - 2.125rem);
  height: auto;
  font: 600 0.75rem/1.25rem var(--digits);
}
.is-grid .total span {
  background: var(--rail);
  color: var(--on-rail);
  padding: 0 0.375rem;
  border-radius: 0.25rem;
}
.is-grid .total small {
  font-size: 0.625rem;
  color: var(--rail-muted);
}
.is-grid .actions {
  position: absolute;
  top: 1px;
  right: 2px;
  flex-direction: column-reverse;
}
.is-grid .actions button {
  width: var(--hit);
  color: var(--ink);
}
.is-grid .actions button::before {
  content: '';
  position: absolute;
  inset: 6px;
  z-index: -1;
  border-radius: 50%;
  background: var(--panel);
  box-shadow:
    var(--seam),
    0 1px 3px #0003;
}
.is-grid .actions button[aria-pressed='true'] {
  color: var(--row-edge);
}
@container (max-width: 11.75rem) {
  .is-grid .dex-row-types :deep(.type-badge) {
    padding-inline: 0.1875rem;
    gap: 0.125rem;
  }
}
@container (max-width: 10.5rem) {
  .is-grid .dex-row-types :deep(.type-badge:nth-child(2) .badge-text) {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .is-grid .dex-row-name {
    font-size: 0.9375rem;
  }
  .is-grid .model {
    bottom: calc(100% - var(--art-height) + 0.25rem);
  }
  .is-grid .total {
    top: calc(var(--art-height) - 1.875rem);
  }
  .is-grid .total span {
    padding-inline: 0.25rem;
  }
}
</style>

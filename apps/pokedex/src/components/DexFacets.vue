<script setup vapor lang="ts">
import { computed } from 'vue';
import { generationLabel, generationRegion } from '../../shared/dex-search.js';
import { categories, emptyFacets, type Category, type DexView } from '../dex-query.js';
import InstrumentIcon from './InstrumentIcon.vue';
import TypeEmblem from './TypeEmblem.vue';

const props = defineProps<{
  readonly filter: DexView;
  readonly types: readonly string[];
  readonly generations: readonly number[];
  readonly inSheet?: boolean;
}>();
const emit = defineEmits<{ readonly change: [change: Partial<DexView>] }>();
const selected = computed(() =>
  [props.filter.type, props.filter.type2].filter((type) => type !== null),
);

function selectType(type: string): void {
  const { type: first, type2: second } = props.filter;
  if (type === first) emit('change', { type: second, type2: null });
  else if (!first) emit('change', { type });
  else emit('change', { type2: type === second ? null : type });
}

function selectFlag(flag: Category): void {
  const { flags } = props.filter;
  emit('change', {
    flags: flags.includes(flag) ? flags.filter((item) => item !== flag) : [...flags, flag],
  });
}
</script>

<template>
  <div class="facets">
    <div v-if="!inSheet" class="facet-heading">
      <strong><InstrumentIcon name="filter" :size="18" /> Filters</strong>
      <button type="button" class="reset" @click="emit('change', emptyFacets)">Reset</button>
    </div>
    <div class="facet-label">
      <span class="legend">Type</span>
      <span class="chosen">{{ selected.join(' + ') || '2 max' }}</span>
    </div>
    <div role="group" aria-label="Filter by type" class="type-keys">
      <button
        class="dex-chip all"
        type="button"
        :aria-pressed="!filter.type"
        data-testid="dex-type-all"
        @click="emit('change', { type: null, type2: null })"
      >
        <InstrumentIcon name="types" :size="16" />All
      </button>
      <button
        v-for="type in types"
        :key="type"
        class="dex-chip type-key"
        type="button"
        :data-type="type.toLowerCase()"
        :aria-label="type"
        :aria-pressed="selected.includes(type)"
        :data-testid="`dex-type-${type.toLowerCase()}`"
        :data-tip="type"
        @click="selectType(type)"
      >
        <span><TypeEmblem :type="type" :size="20" /></span>
        <span class="type-name">{{ type }}</span>
      </button>
    </div>
    <div class="facet-label gen-label">
      <span class="legend">Generation</span>
      <span v-if="filter.generation">{{ generationRegion(filter.generation) }}</span>
    </div>
    <div role="group" aria-label="Filter by generation" class="generation-keys">
      <button
        type="button"
        class="dex-chip all"
        :aria-pressed="filter.generation === null"
        data-testid="dex-gen-all"
        @click="emit('change', { generation: null })"
      >
        All
      </button>
      <button
        v-for="g in 9"
        :key="g"
        type="button"
        class="dex-chip gen"
        :disabled="!generations.includes(g)"
        :aria-pressed="filter.generation === g"
        :data-testid="`dex-gen-${g}`"
        :title="generationRegion(g)"
        @click="emit('change', { generation: g === filter.generation ? null : g })"
      >
        {{ generationLabel(g) }}
      </button>
    </div>
    <div class="facet-label"><span class="legend">Category</span><span>Any</span></div>
    <div class="category-keys" role="group" aria-label="Category">
      <button
        v-for="flag in categories"
        :key="flag.id"
        class="dex-chip category"
        type="button"
        :data-testid="`dex-flag-${flag.id}`"
        :aria-pressed="filter.flags.includes(flag.id)"
        @click="selectFlag(flag.id)"
      >
        <InstrumentIcon v-if="flag.id === '3d'" name="cube3d" :size="16" />{{ flag.label }}
      </button>
      <div class="membership" role="group" aria-label="My collection">
        <button
          class="dex-chip category"
          type="button"
          data-testid="dex-fav"
          :aria-pressed="filter.fav"
          @click="emit('change', { fav: !filter.fav })"
        >
          <InstrumentIcon name="star" :size="16" />Favorites
        </button>
        <button
          class="dex-chip category"
          type="button"
          data-testid="dex-party"
          :aria-pressed="filter.party"
          @click="emit('change', { party: !filter.party })"
        >
          <InstrumentIcon name="party" :size="16" />Party
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.facets {
  container-type: inline-size;
}
.facet-heading,
.facet-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 2.125rem;
  color: var(--muted);
  font: 500 0.75rem/1.3 var(--digits);
}
.facet-label {
  margin-top: 0.5rem;
  padding-inline: 0.25rem;
}
.facet-heading {
  padding-inline-start: 0.625rem;
  color: var(--on-rail);
  background: linear-gradient(#ffffff0f, transparent), var(--rail);
  box-shadow: var(--seam);
  border-radius: var(--radius);
}
.facet-heading strong {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  font: 600 0.875rem/1.35 var(--body);
}
.facet-heading svg {
  color: var(--signal);
}
.reset {
  --ring-offset: -4px;
  --ring: var(--contact);
  min-height: var(--hit);
  padding-inline: 0.75rem;
  border-radius: var(--radius);
  color: var(--on-rail);
  font: 600 0.8125rem/1.35 var(--body);
}
.type-keys,
.generation-keys,
.category-keys {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
}
.type-keys {
  grid-template-rows: repeat(4, var(--hit));
}
.type-keys .all {
  grid-column: span 2;
}
.category-keys {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}
.membership {
  display: contents;
}
.membership button:first-child svg {
  display: none;
}
.dex-chip {
  position: relative;
  isolation: isolate;
  min-width: 0;
  min-height: var(--hit);
  display: flex;
  gap: 0.25rem;
  justify-content: center;
  align-items: center;
  font: 600 0.8125rem/1.3 var(--body);
  border-radius: 9px;
}
.category {
  font-size: 0.75rem;
}
.dex-chip::before {
  content: '';
  position: absolute;
  inset: 3px 2px;
  border-radius: var(--radius);
  border: 1px solid color-mix(in srgb, var(--rule) 58%, var(--panel));
  background: linear-gradient(#ffffff0e, transparent), var(--panel);
  box-shadow:
    var(--seam),
    0 1px 1px #040d1a20;
  z-index: -1;
}
.dex-chip[aria-pressed='true'] {
  color: var(--on-key);
}
.dex-chip[aria-pressed='true']::before {
  background: var(--key);
  border-color: var(--key);
  box-shadow:
    inset 0 2px 3px #0005,
    0 1px #ffffff60;
}
.dex-chip:disabled {
  opacity: 0.45;
}
.type-key > span:first-child {
  display: grid;
  place-items: center;
  width: 2.125rem;
  height: 2.125rem;
  color: var(--chip-ink);
  background: linear-gradient(#ffffff40, transparent 65%), var(--type-color);
  border: 1px solid color-mix(in srgb, var(--chip-ink) 70%, var(--type-color));
  box-shadow:
    inset 0 1px #fffa,
    inset 0 -2px #0002,
    0 1px 2px #03091833;
  border-radius: var(--radius);
  transition: transform 120ms var(--snap);
}
.type-key::before {
  inset: 1px;
  border-radius: 10px;
  background: transparent;
  border: 0;
  box-shadow: none;
}
.type-key[aria-pressed='true']::before {
  background: var(--ink);
  box-shadow: 0 0 8px var(--aura);
}
.type-key[aria-pressed='true'] > span:first-child {
  box-shadow: inset 0 2px 4px #0005;
}
.type-key:focus-within {
  z-index: 2;
}
.type-key:nth-child(5n)::after,
.type-key:nth-child(5n + 1)::after {
  left: 0;
  right: auto;
}
.type-name {
  display: none;
}
.gen {
  font: 600 0.875rem/1.3 var(--digits);
}
@media (hover: hover) and (pointer: fine) {
  .reset:hover {
    color: var(--signal);
    background: var(--ink-soft);
  }
  .dex-chip:enabled:hover::before {
    border-color: var(--accent-ink);
    box-shadow:
      var(--seam),
      0 2px 5px #040d1a33;
  }
  .type-key:hover {
    z-index: 2;
  }
  .type-key:hover:not(:focus) > span:first-child {
    transform: translateY(-1px);
    box-shadow:
      var(--seam),
      0 0 0 1px var(--type-fg),
      0 2px 8px var(--aura);
  }
}
@container (min-width: 16rem) {
  .type-keys {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    grid-template-rows: repeat(7, auto);
  }
  .type-keys .all {
    grid-column: 1 / -1;
  }
  .type-key {
    flex-direction: column;
    padding: 0.25rem;
  }
  .type-name {
    display: block;
    font-size: 0.75rem;
  }
  .type-key::after {
    display: none;
  }
}
@container (min-width: 20rem) {
  .category {
    font-size: 0.8125rem;
  }
  .membership button:first-child svg {
    display: block;
  }
  .type-key {
    flex-direction: row;
    justify-content: start;
    gap: 0.375rem;
  }
}
@container lcd (height < 42rem) {
  .facet-label {
    margin-block-start: 0;
    min-height: 24px;
  }
}
</style>

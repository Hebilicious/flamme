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
    <div class="facet-heading">
      <strong><InstrumentIcon name="filter" :size="18" /> Filters</strong>
      <button type="button" class="reset" @click="emit('change', emptyFacets)">Reset</button>
    </div>
    <div class="facet-label">
      <span class="legend">Type</span>
      <span class="chosen">{{ selected.join(' + ') || 'Choose up to 2' }}</span>
    </div>
    <div role="group" aria-label="Filter by type" class="type-keys">
      <button
        class="dex-chip all"
        type="button"
        :aria-pressed="!filter.type"
        data-testid="dex-type-all"
        @click="emit('change', { type: null, type2: null })"
      >
        All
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
    <div class="facet-label"><span class="legend">Category</span><span>Match any</span></div>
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
  font: 500 0.75rem/1rem var(--digits);
}
.facet-label {
  margin-top: 0.375rem;
}
.facet-heading {
  border-bottom: 1px solid var(--divider);
}
.facet-heading strong {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  color: var(--ink);
  font: 700 1.125rem/1.375rem var(--display);
}
.reset {
  min-width: var(--hit);
  min-height: var(--hit);
  color: var(--key);
  font: 600 0.8125rem/1rem var(--body);
}
.reset:hover {
  text-decoration: underline;
}
.gen-label {
  min-height: var(--hit);
}
.type-keys,
.generation-keys,
.category-keys {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(44px, 1fr));
}
.generation-keys {
  position: relative;
  grid-template-columns: repeat(3, 1fr);
}
.generation-keys .all {
  position: absolute;
  bottom: 100%;
  right: 0;
  min-width: var(--hit);
}
.generation-keys .all::before {
  inset: 5px 2px;
}
.category-keys {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}
.membership {
  display: contents;
}
.category-keys .category {
  font-size: 0.75rem;
}
.membership button:first-child svg {
  display: none;
}
.dex-chip {
  position: relative;
  min-width: 0;
  min-height: var(--hit);
  display: flex;
  gap: 0.25rem;
  justify-content: center;
  align-items: center;
  font: 600 0.8125rem/1rem var(--body);
  border-radius: var(--radius);
}
.dex-chip::before {
  content: '';
  position: absolute;
  inset: 2px;
  border-radius: var(--radius);
  border: 1px solid var(--divider);
  background: var(--panel);
  z-index: -1;
}
.dex-chip {
  isolation: isolate;
}
.dex-chip:hover::before {
  border-color: var(--rule);
  background: var(--inset);
}
.dex-chip[aria-pressed='true'] {
  color: var(--on-key);
}
.dex-chip[aria-pressed='true']::before {
  background: var(--key);
  border-color: var(--key);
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
  background: var(--type-color);
  border: 1px solid var(--chip-ink);
  border-radius: var(--radius);
}
.type-key::before {
  background: transparent;
  border: 0;
}
.type-key:hover:not([aria-pressed='true'])::before {
  background: var(--rule);
}
.type-key[aria-pressed='true'] > span:first-child {
  outline: 2px solid var(--panel);
}
.type-key:is(:hover, :focus-visible) {
  z-index: 2;
}
.type-key:nth-child(5n + 1)::after,
.type-key:nth-child(5n + 2)::after {
  left: 0;
  right: auto;
}
.type-name {
  display: none;
}
.gen {
  font: 600 0.875rem/1rem var(--digits);
}
@media (min-width: 70rem) and (max-height: 51rem) {
  .facet-label {
    min-height: 1.5rem;
    margin-top: 0;
  }
  .generation-keys {
    grid-template-columns: repeat(5, 1fr);
  }
  .generation-keys .all {
    position: relative;
    bottom: auto;
  }
  .generation-keys .all::before {
    inset: 2px;
  }
}
@container (min-width: 16rem) {
  .category-keys .category {
    font-size: 0.8125rem;
  }
  .membership button:first-child svg {
    display: block;
  }
  .type-keys {
    grid-template-columns: repeat(3, minmax(0, 1fr));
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
@container (max-width: 19.5rem) and (min-width: 16rem) {
  .type-keys {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>

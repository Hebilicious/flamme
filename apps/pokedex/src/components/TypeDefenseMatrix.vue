<script setup vapor lang="ts">
import { computed, ref } from 'vue';
import {
  combinedEffectiveness,
  computeTypeDefenses,
  effectivenessBucket,
  formatMultiplier,
  type PokemonTypeName,
} from '../../shared/type-chart.js';
import type { InfoSpecies } from '../species-types.js';
import TypeEmblem from './TypeEmblem.vue';
import NavLink from './NavLink.vue';

const props = defineProps<{
  readonly types: readonly string[];
  readonly defenses: InfoSpecies['typeDefenses'];
}>();
const selected = ref<PokemonTypeName | null>(null);
const cells = computed(() =>
  computeTypeDefenses(props.types).map(({ type, multiplier }) => {
    const value =
      props.defenses.find((d) => d.type.toLowerCase() === type)?.multiplier ?? multiplier;
    return { type, multiplier: value, bucket: effectivenessBucket(value) };
  }),
);
const current = computed(
  () =>
    cells.value.find((cell) => cell.type === selected.value) ??
    cells.value.reduce((best, cell) => (best.multiplier >= cell.multiplier ? best : cell)),
);
const chart = computed(() => ({
  path: '/types',
  query: { attack: current.value.type, type: props.types[0], type2: props.types[1] },
}));
</script>
<template>
  <section class="chapter">
    <header class="chapter-head">
      <h2>Type defenses</h2>
      <small>Before abilities and items</small>
    </header>
    <div class="matrix">
      <button
        type="button"
        v-for="cell in cells"
        :key="cell.type"
        :data-type="cell.type"
        :data-bucket="cell.bucket"
        :aria-label="
          cell.type + ' against ' + types.join(' / ') + ' ' + formatMultiplier(cell.multiplier)
        "
        :aria-pressed="cell.type === current.type"
        @click="selected = cell.type"
      >
        <TypeEmblem :type="cell.type" :size="20" />{{ cell.type }}
        <b v-if="cell.multiplier !== 1">{{ formatMultiplier(cell.multiplier) }}</b>
      </button>
    </div>
    <footer>
      <p aria-live="polite">
        <strong>{{ current.type }}</strong> against
        <span v-for="type in props.types" :key="type"
          >{{ type }} {{ formatMultiplier(combinedEffectiveness(current.type, [type])) }} · </span
        >Total <b>{{ formatMultiplier(current.multiplier) }}</b>
      </p>
      <NavLink class="key" :to="chart">Open type chart ↗</NavLink>
    </footer>
  </section>
</template>
<style scoped>
.matrix {
  display: grid;
  grid-template-columns: repeat(9, minmax(0, 1fr));
  gap: 6px;
}
button {
  display: grid;
  grid-template-columns: auto auto;
  align-items: center;
  justify-content: center;
  gap: 2px 5px;
  border: 1px solid var(--divider);
  border-radius: var(--radius);
  background-color: var(--inset);
  min-height: 64px;
  padding-block: 5px;
  font: 600 0.8125rem var(--body);
  text-transform: capitalize;
}
button b {
  grid-column: 1/-1;
  font: 600 1rem var(--digits);
}
button[data-bucket='neutral']:not([aria-pressed='true']) {
  color: var(--muted);
  background: var(--panel);
}
button svg {
  color: var(--type-fg);
}
button[data-bucket$='weak'] {
  background-color: color-mix(in srgb, var(--stat-low) 24%, var(--panel));
}
button[data-bucket$='resist'] {
  background-color: color-mix(in srgb, var(--stat-good) 23%, var(--panel));
}
button[data-bucket='immune'] {
  background-color: color-mix(in srgb, var(--stat-elite) 24%, var(--panel));
}
.matrix button:not([data-bucket='neutral']) {
  background-image: linear-gradient(
    145deg,
    color-mix(in srgb, var(--type-color) 26%, transparent),
    transparent 57%
  );
  box-shadow:
    inset 0 3px var(--type-color),
    var(--seam);
}
@media (hover: hover) and (pointer: fine) {
  button:hover {
    border-color: var(--type-fg);
    color: var(--type-fg);
    background-color: var(--panel);
  }
}
button[aria-pressed='true'] {
  outline: 2px solid var(--key);
  outline-offset: -2px;
}
footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 12px;
}
p {
  margin: 0;
  font-size: 0.875rem;
}
p strong,
p span {
  text-transform: capitalize;
  display: inline-block;
}
@media (max-width: 69.99rem) {
  .matrix {
    grid-template-columns: repeat(6, minmax(0, 1fr));
  }
}
@media (max-width: 48rem) {
  .matrix {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  button {
    font-size: 0.75rem;
  }
}
@media (max-width: 21rem) {
  .matrix {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>

<fragment lang="graphql">
fragment DefenseProfile on Species {
  id
  types
  typeDefenses {
    type
    multiplier
  }
}
</fragment>

<script setup vapor lang="ts">
import { computed, ref } from 'vue';
import {
  combinedEffectiveness,
  computeTypeDefenses,
  effectivenessBucket,
  formatMultiplier,
  type PokemonTypeName,
} from '../../shared/type-chart.js';
import { useFragment } from '@flamme-graphql/vue';
import SpecimenDial from './SpecimenDial.vue';
import TypeEmblem from './TypeEmblem.vue';
import NavLink from './NavLink.vue';

const props = defineProps<{
  readonly species: DefenseProfile$key;
}>();
const { data: species } = useFragment(() => props.species, DefenseProfile);
const types = computed(() => species.value?.types.map((type) => type.toLowerCase()) ?? []);
const selected = ref<PokemonTypeName | null>(null);
const cells = computed(() =>
  computeTypeDefenses(types.value).map(({ type, multiplier }, i, all) => {
    const value =
      species.value?.typeDefenses.find((d) => d.type.toLowerCase() === type)?.multiplier ??
      multiplier;
    const angle = (2 * Math.PI * i) / all.length;
    return {
      type,
      multiplier: value,
      bucket: effectivenessBucket(value),
      x: 50 + 43 * Math.sin(angle) + '%',
      y: 50 - 43 * Math.cos(angle) + '%',
    };
  }),
);
const current = computed(
  () =>
    cells.value.find((cell) => cell.type === selected.value) ??
    cells.value.reduce((best, cell) => (best.multiplier >= cell.multiplier ? best : cell)),
);
const chart = computed(() => ({
  path: '/types',
  query: { attack: current.value.type, type: types.value[0], type2: types.value[1] },
}));
function damage(value: number) {
  return value === 1 ? 'Neutral' : formatMultiplier(value);
}
</script>
<template>
  <section v-if="species" class="chapter defense" aria-label="Type defenses">
    <div class="matrix">
      <SpecimenDial :id="species.id" />
      <button
        type="button"
        v-for="cell in cells"
        :key="cell.type"
        :data-type="cell.type"
        :data-bucket="cell.bucket"
        :style="{ '--x': cell.x, '--y': cell.y }"
        :aria-label="cell.type + ' against ' + types.join(' / ') + ' ' + damage(cell.multiplier)"
        :aria-pressed="cell.type === current.type"
        @click="selected = cell.type"
      >
        <TypeEmblem :type="cell.type" :size="26" />
        <span>{{ cell.type }}</span>
        <b v-if="cell.multiplier !== 1">{{ formatMultiplier(cell.multiplier) }}</b>
      </button>
    </div>
    <footer>
      <div class="attack" :data-type="current.type">
        <h2 class="eyebrow">Incoming damage</h2>
        <div class="reading" aria-live="polite">
          <TypeEmblem :type="current.type" :size="54" />
          <strong>{{ current.type }}</strong>
          <b>{{ damage(current.multiplier) }}</b>
        </div>
      </div>
      <div class="formula rail">
        <div v-for="type in types" :key="type" :data-type="type">
          <TypeEmblem :type="type" :size="24" />{{ type }}
          <b>{{ damage(combinedEffectiveness(current.type, [type])) }}</b>
        </div>
      </div>
      <div class="detail">
        <small>Before abilities and items</small>
        <NavLink class="key" :to="chart">Type chart ↗</NavLink>
      </div>
    </footer>
  </section>
</template>
<style scoped>
.defense {
  display: grid;
  grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
  place-items: center;
  gap: 3cqw;
  padding-inline: 4cqw;
}
.matrix {
  position: relative;
  width: min(100%, max(24rem, 100cqh - 12.75rem), 44rem);
  aspect-ratio: 1;
  display: grid;
  place-items: center;
}
.matrix::before {
  position: absolute;
  content: '';
  inset: 7%;
  border: 2px solid var(--accent-ink);
  border-radius: 50%;
  opacity: 0.38;
  background: repeating-conic-gradient(
    from -0.1deg,
    var(--accent-ink) 0 0.2deg,
    transparent 0.2deg 20deg
  );
  mask-image: radial-gradient(circle closest-side, transparent 55%, black 65%);
}
.specimen-dial {
  width: 56%;
}
.matrix button {
  position: absolute;
  left: var(--x);
  top: var(--y);
  translate: -50% -50%;
  width: clamp(55px, 12%, 80px);
  aspect-ratio: 1;
  background: radial-gradient(
    circle,
    var(--type-color) 34%,
    color-mix(in srgb, var(--type-color) 66%, var(--panel))
  );
  color: var(--chip-ink);
  box-shadow: var(--lift), var(--seam);
  border: 1px solid color-mix(in srgb, var(--type-deep) 65%, transparent);
  border-radius: 50%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
  font: 600 0.75rem/1.2 var(--body);
  text-transform: capitalize;
}
.matrix button[aria-pressed='true'] {
  box-shadow:
    0 0 0 3px var(--rail),
    0 0 0 5px var(--signal),
    var(--lift);
}
button b {
  position: absolute;
  inset: -5px -4px auto auto;
  background: var(--stat-good);
  border-radius: 12px;
  border: 2px solid var(--rail);
  padding: 1px 4px;
  font: 600 0.8125rem/1.1 var(--digits);
}
[data-bucket$='weak'] b {
  background: var(--stat-low);
}
[data-bucket='immune'] b {
  background: var(--stat-elite);
}
footer {
  width: 100%;
  max-width: 30rem;
  display: grid;
  gap: 20px;
}
.reading,
.formula div,
.detail {
  display: flex;
  gap: 14px;
  align-items: center;
  text-transform: capitalize;
}
.reading {
  font: 700 clamp(1.625rem, 3.4cqw, 3.5rem)/1.1 var(--display);
  margin-top: 14px;
  letter-spacing: -0.04em;
}
.reading svg {
  color: color-mix(in srgb, var(--type-fg) 72%, var(--ink));
}
.reading b {
  margin-inline-start: auto;
  color: var(--accent-ink);
}
.formula {
  box-shadow: var(--lift), var(--seam);
  background: linear-gradient(130deg, var(--ink-soft), transparent 80%), var(--rail);
  padding-inline: 20px;
  border-radius: 16px;
}
.formula div {
  min-height: 66px;
  color: var(--type-color);
  font: 600 1.125rem var(--body);
}
.formula div + div {
  border-top: 1px solid #ffffff30;
}
.formula b {
  margin-inline-start: auto;
  color: var(--on-rail);
  font: 600 1.25rem var(--digits);
}
.detail {
  text-transform: none;
  justify-content: space-between;
}
@media (hover: hover) and (pointer: fine) {
  .matrix button:hover {
    background: var(--type-color);
    outline: 2px solid var(--accent-ink);
    outline-offset: 1px;
    transform: scale(1.04);
  }
  .matrix button:active {
    transform: scale(0.97);
  }
}
@container scene (width < 60rem) {
  .defense {
    gap: 2cqw;
    padding-inline: 2cqw;
  }
  .reading {
    gap: 6px;
    font-size: 1.75rem;
  }
  .reading svg {
    width: 36px;
    height: 36px;
  }
  .matrix button span {
    font-size: 0.6875rem;
  }
}
@container scene (width < 51rem) {
  .defense {
    grid-template-columns: minmax(0, 1fr);
    gap: clamp(8px, 100cqh - 40rem, 16px);
    align-content: center;
    padding: 14px;
  }
  .matrix {
    width: 100%;
    max-width: 32rem;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: 10px 6px;
    aspect-ratio: auto;
  }
  .matrix::before,
  .matrix .specimen-dial {
    display: none;
  }
  .matrix button {
    position: relative;
    inset: auto;
    translate: none;
    width: 100%;
    max-width: 64px;
    min-width: 0;
    min-height: 48px;
    max-height: clamp(48px, (100cqh - 25rem) / 4, 64px);
    border-radius: 12px;
  }
  .matrix button b {
    right: -2px;
    font-size: 0.75rem;
    padding-inline: 3px;
    top: -9px;
  }
  .matrix button svg {
    width: 22px;
    height: 22px;
  }
  footer {
    gap: 10px;
  }
  .reading {
    margin-top: 6px;
  }
  .formula div {
    min-height: 44px;
    font-size: 1rem;
  }
  .detail {
    gap: 4px;
  }
}
@container scene (width < 21rem) {
  .matrix {
    grid-template-columns: repeat(5, minmax(0, 1fr));
  }
  .matrix button:nth-last-child(3) {
    grid-column: 2;
  }
  .detail small {
    max-width: 13ch;
  }
}
@container lcd (height < 41rem) {
  @container scene (width < 51rem) {
    .matrix {
      row-gap: 8px;
    }
    .matrix button {
      min-height: 44px;
      max-height: 48px;
    }
    .formula div {
      min-height: 36px;
    }
    footer {
      gap: 6px;
    }
  }
}
@media (width <= 48rem) and (31.25rem <= height < 49rem) {
  .defense,
  footer {
    gap: 4px;
  }
  .matrix button {
    max-height: 44px;
  }
  .reading {
    margin-block-start: 0;
  }
  .formula div {
    min-height: 32px;
  }
}
</style>

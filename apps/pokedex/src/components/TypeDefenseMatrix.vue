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
  computeTypeDefenses(types.value)
    .map(({ type, multiplier }) => {
      const value =
        species.value?.typeDefenses.find((d) => d.type.toLowerCase() === type)?.multiplier ??
        multiplier;
      return { type, multiplier: value, bucket: effectivenessBucket(value) };
    })
    .toSorted((a, b) => rank(a.multiplier) - rank(b.multiplier))
    .map(({ type, multiplier, bucket }, index, all) => {
      const degrees = (360 * index) / all.length;
      const angle = (degrees * Math.PI) / 180;
      return {
        type,
        multiplier,
        bucket,
        degrees,
        x: 50 + 42.5 * Math.sin(angle) + '%',
        y: 50 - 42.5 * Math.cos(angle) + '%',
      };
    }),
);
function rank(value: number) {
  return value > 1 ? -value : value;
}
const current = computed(
  () => cells.value.find((cell) => cell.type === selected.value) ?? cells.value[0]!,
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
      <svg class="links" aria-hidden="true" viewBox="-50 -50 100 100">
        <circle r="42.5" fill="none" stroke="currentColor" opacity=".24" stroke-width=".3" />
        <g
          v-for="cell in cells"
          :key="cell.type"
          :data-bucket="cell.bucket"
          :transform="'rotate(' + cell.degrees + ')'"
        >
          <path v-if="cell.multiplier > 1" d="M-0.65 -42h1.3v11h1.55L0 -27.5 -2.2 -31h1.55Z" />
          <path
            v-else-if="cell.multiplier === 0"
            d="M-.65 -42h1.3v11h2v1.25h-5.3V-31h2ZM-2.65 -28.75h5.3v1.25h-5.3Z"
          />
          <path v-else-if="cell.multiplier < 1" d="M-.45 -42h.9v12h-.9ZM-2 -29.5h4v1.1h-4Z" />
          <path
            v-else
            d="M0 -42v14"
            stroke="currentColor"
            stroke-dasharray="1 1"
            stroke-width=".3"
            opacity=".55"
          />
        </g>
      </svg>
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
        <span class="power"
          ><TypeEmblem :type="cell.type" :size="26" />
          <b v-if="cell.multiplier !== 1">{{ formatMultiplier(cell.multiplier) }}</b>
        </span>
        <span class="name">{{ cell.type }}</span>
      </button>
    </div>
    <footer>
      <div class="attack" :data-type="current.type" :data-bucket="current.bucket">
        <h2 class="eyebrow">
          {{
            current.multiplier > 1
              ? 'Weak to'
              : current.multiplier === 0
                ? 'Immune to'
                : current.multiplier < 1
                  ? 'Resists'
                  : 'Damage'
          }}
        </h2>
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
[data-bucket$='weak'] {
  --damage: var(--damage-weak);
}
[data-bucket$='resist'] {
  --damage: var(--damage-resist);
}
[data-bucket='immune'] {
  --damage: var(--damage-immune);
}
.links {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  color: var(--accent-ink);
}
.links g {
  fill: var(--damage, currentColor);
}
.specimen-dial {
  width: 54%;
}
.matrix button {
  position: absolute;
  left: var(--x);
  top: var(--y);
  translate: -50% -50%;
  width: 14.25%;
  aspect-ratio: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: 2px;
  font: 600 clamp(0.6875rem, 2.4cqw, 1rem)/1.15 var(--body);
  text-transform: capitalize;
  white-space: nowrap;
  color: var(--ink);
  background: var(--glass-face);
  box-shadow: var(--lift), var(--seam);
  border: 1px solid var(--rule);
  border-radius: 50%;
}
.matrix {
  container: orbit / inline-size;
}
.power {
  display: flex;
  align-items: center;
  gap: 2px;
}
.power svg {
  width: clamp(19px, 4.5cqw, 34px);
  height: auto;
  color: var(--type-fg);
}
.power b {
  font: 700 clamp(1.0625rem, 4cqw, 1.75rem)/1.1 var(--display);
}
.matrix button:not([data-bucket='neutral']) {
  color: var(--damage);
  background: var(--glass), color-mix(in srgb, var(--damage) 9%, var(--panel));
  border: 2px solid currentColor;
}
.matrix button:not([data-bucket='neutral']) svg {
  color: inherit;
  width: clamp(16px, 3.4cqw, 26px);
}
.matrix button[data-bucket$='weak'] {
  color: var(--on-damage);
  background: var(--glass), var(--damage);
  border-color: var(--damage);
}
.matrix button[data-bucket='immune'] {
  border: 4px double currentColor;
}
.matrix button[aria-pressed='true'] {
  box-shadow:
    0 0 0 2px var(--on-rail),
    0 0 0 4px var(--rail),
    var(--lift);
  z-index: 1;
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
  font: 700 clamp(1.625rem, 3.4cqw, 3.5rem)/1.35 var(--display);
  margin-top: 14px;
  letter-spacing: -0.04em;
}
.reading svg {
  color: color-mix(in srgb, var(--type-fg) 72%, var(--ink));
}
.reading b {
  margin-inline-start: auto;
  color: var(--damage, var(--accent-ink));
}
.attack .eyebrow {
  color: var(--damage, var(--accent-ink));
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
  .matrix button:hover:not(:focus-visible) {
    outline: 2px solid var(--ink);
    outline-offset: 1px;
    z-index: 2;
  }
}
@media (prefers-reduced-motion: no-preference) and (hover: hover) and (pointer: fine) {
  .matrix button:hover:not(:active) {
    transform: scale(1.04);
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
}
@container scene (width < 51rem) {
  .defense {
    grid-template-columns: minmax(0, 1fr);
    gap: clamp(12px, 100cqh - 39rem, 32px);
    align-content: center;
    padding: 14px;
  }
  .matrix {
    width: 100%;
    max-width: 40rem;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: 10px 8px;
    aspect-ratio: auto;
  }
  .links,
  .matrix .specimen-dial {
    display: none;
  }
  .matrix button {
    position: relative;
    inset: auto;
    translate: none;
    width: 100%;
    min-height: clamp(56px, (100cqh - 28.75rem) / 3, 90px);
    border-radius: 14px;
    aspect-ratio: auto;
    font-size: clamp(0.75rem, 2.4cqw, 1rem);
  }
  .power {
    gap: 5px;
  }
  .power b {
    font-size: clamp(1.15rem, min(4.5cqw, 100cqh - 34rem), 1.75rem);
  }
  footer {
    max-width: 40rem;
    gap: 12px;
  }
  .reading {
    margin-top: 6px;
    font-size: 2rem;
  }
  .formula div {
    min-height: 50px;
    font-size: 1rem;
  }
  .detail {
    gap: 4px;
  }
}
@container scene (width < 27rem) {
  .defense {
    padding: 10px;
    gap: 12px;
  }
  .matrix {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px;
  }
  .matrix button {
    min-height: clamp(44px, (100cqh - 24.5rem) / 6, 60px);
    font-size: 0.8125rem;
    border-radius: 10px;
    gap: 1px;
  }
  .power svg {
    width: 21px;
  }
  .power b {
    font-size: 1.25rem;
  }
  .power {
    gap: 4px;
  }
  footer {
    gap: 8px;
  }
  .attack {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 2rem;
  }
  .attack .eyebrow {
    flex: none;
    width: 10ch;
    font-size: 0.6875rem;
    line-height: 1.2;
  }
  .attack .eyebrow::before {
    display: none;
  }
  .reading b {
    font-size: 1.25rem;
  }
  .reading {
    flex: 1;
    min-width: 0;
    font-size: clamp(1.125rem, 6.25cqw, 1.5rem);
    gap: 5px;
    margin: 0;
  }
  .reading svg {
    width: 22px;
    height: 22px;
  }
  .formula {
    display: flex;
    gap: 8px;
    padding: 6px 10px;
    border-radius: 12px;
  }
  .formula div {
    flex: 1;
    min-width: 0;
    display: grid;
    grid-template-columns: auto auto;
    justify-content: center;
    gap: 2px 6px;
    min-height: 36px;
    font-size: 0.875rem;
  }
  .formula svg {
    width: 18px;
    height: 18px;
  }
  .formula div + div {
    border-top: 0;
    border-inline-start: 1px solid var(--divider);
  }
  .formula b {
    grid-column: 1/-1;
    margin: auto;
    font-size: 1rem;
  }
  .detail small {
    max-width: 13ch;
  }
}
@container scene (width < 20rem) {
  .reading b {
    font-size: 1rem;
  }
}
@container lcd (height < 41rem) {
  @container scene (width < 51rem) {
    footer {
      gap: 6px;
    }
    .defense {
      gap: 8px;
    }
    .formula div {
      min-height: 38px;
    }
    .matrix {
      gap: 6px;
    }
    .power b {
      font-size: min(4.5cqw, 1.5rem);
    }
  }
  @container scene (width < 27rem) {
    .defense {
      gap: 4px;
      --min-pad: 2px;
    }
    .matrix {
      gap: clamp(2px, 100cqh - 28rem, 4px) 6px;
    }
    .matrix button {
      min-height: var(--hit);
      font-size: 0.75rem;
    }
    .power svg {
      width: 18px;
    }
    .matrix button:not([aria-pressed='true']) {
      box-shadow: var(--lift);
    }
    .power b {
      font-size: 1.125rem;
    }
    .attack {
      min-height: 0;
    }
    .reading {
      line-height: 1.1;
    }
    footer {
      gap: 4px;
    }
    .formula {
      padding-block: 3px;
    }
    .formula div {
      display: flex;
      min-height: 24px;
    }
    .formula b {
      margin: 0;
    }
  }
}
</style>

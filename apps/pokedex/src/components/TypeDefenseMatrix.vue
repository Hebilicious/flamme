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
          <path
            v-if="cell.bucket === 'quad-weak'"
            d="M-1 -42h2v8h1.8L0 -31.2 -2.8 -34H-1Z M-2.8 -32 0 -29.5 2.8 -32v2L0 -27l-2.8 -3Z"
          />
          <path
            v-else-if="cell.bucket === 'weak'"
            d="M-.55 -42h1.1v11h1.65L0 -27.5 -2.2 -31h1.65Z"
          />
          <path
            v-else-if="cell.multiplier === 0"
            d="M-.65 -42h1.3v11h2v1.25h-5.3V-31h2ZM-2.65 -28.75h5.3v1.25h-5.3Z"
          />
          <path
            v-else-if="cell.bucket === 'quad-resist'"
            d="M-.7 -42h1.4v9H-.7Z M-2.6 -31.9 0 -33.4l2.6 1.5v1.8L0 -31.6l-2.6 1.5Z M-2.6 -29.1 0 -30.6l2.6 1.5v1.8L0 -28.8l-2.6 1.5Z"
          />
          <path
            v-else-if="cell.bucket === 'resist'"
            d="M-.4 -42h.8v11.8h-.8ZM-2.25 -29.3 0 -30.9 2.25 -29.3v1.4L0 -29.5l-2.25 1.6Z"
          />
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
        class="damage-key"
        :data-type="cell.type"
        :data-bucket="cell.bucket"
        :style="{ '--x': cell.x, '--y': cell.y }"
        :aria-label="cell.type + ' against ' + types.join(' / ') + ' ' + damage(cell.multiplier)"
        :aria-pressed="cell.type === current.type"
        @click="selected = cell.type"
      >
        <TypeEmblem :type="cell.type" :size="26" />
        <span class="name">{{ cell.type }}</span>
        <b v-if="cell.multiplier !== 1" class="damage-badge">{{
          formatMultiplier(cell.multiplier)
        }}</b>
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
  container: orbit / inline-size;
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
  width: 13.8%;
  aspect-ratio: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: 1px;
  font: 600 clamp(0.6875rem, 2.35cqw, 1rem)/1.1 var(--body);
  text-transform: capitalize;
  white-space: nowrap;
  border-radius: 50%;
}
.matrix .type-emblem {
  width: 3.65cqw;
  height: auto;
}
.matrix :where([data-bucket='neutral']) .type-emblem {
  width: 4.4cqw;
}
.matrix .damage-badge {
  font-size: clamp(0.8125rem, 2.9cqw, 1.25rem);
}
.matrix button[aria-pressed='true']::after {
  content: '';
  position: absolute;
  top: 1%;
  right: 1%;
  width: 24%;
  aspect-ratio: 1;
  border-radius: 50%;
  background: var(--ink);
}
.matrix button[aria-pressed='true']::before {
  content: '';
  position: absolute;
  top: 8%;
  right: 6%;
  width: 13%;
  aspect-ratio: 1.7;
  border: solid var(--panel);
  border-width: 0 0 2px 2px;
  rotate: -45deg;
  z-index: 1;
}
.matrix button:focus-visible {
  z-index: 2;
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
@media (prefers-reduced-motion: no-preference) and (hover: hover) and (pointer: fine) {
  .matrix button:hover:not(:active) {
    z-index: 1;
    transform: scale(1.05);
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
    display: grid;
    grid-template-columns: auto auto;
    grid-template-rows: auto auto;
    align-content: center;
    justify-items: center;
    gap: 2px 4px;
    aspect-ratio: auto;
    font-size: clamp(0.75rem, 2.4cqw, 1rem);
  }
  .matrix .name {
    grid-area: 2 / 1 / 3 / -1;
  }
  .matrix [data-bucket='neutral'] .type-emblem {
    grid-column: 1 / -1;
  }
  .matrix button .type-emblem {
    width: clamp(17px, 4.3cqw, 25px);
  }
  .matrix .damage-badge {
    font-size: clamp(0.875rem, 3cqw, 1.125rem);
  }
  .matrix button[aria-pressed='true']::after {
    width: 13px;
    top: -3px;
    right: 0;
  }
  .matrix button[aria-pressed='true']::before {
    width: 7px;
    top: 1px;
    right: 3px;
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
  .matrix button .type-emblem {
    width: 20px;
  }
  .matrix .damage-badge {
    font-size: 1rem;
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
    .matrix button .type-emblem {
      width: 17px;
    }
    .matrix .damage-badge {
      font-size: 0.9375rem;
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

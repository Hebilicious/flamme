<script setup vapor lang="ts">
import { computed, ref } from 'vue';
import { useQuery } from '@flamme-graphql/vue';
import { TYPE_NAMES } from '../../data/compact.js';
import { normalizeTypeName, type PokemonTypeName } from '../../shared/type-chart.js';
import { loadedSpeciesList } from '../dex-types.js';
import SpeciesList from '../pages/dex/+page.gql';
import InstrumentSheet from './InstrumentSheet.vue';
import InstrumentIcon from './InstrumentIcon.vue';
import SpeciesListPicker from './SpeciesListPicker.vue';
import TypeEmblem from './TypeEmblem.vue';
import NavLink from './NavLink.vue';

const props = defineProps<{
  primary: PokemonTypeName;
  secondary: PokemonTypeName | null;
  add: boolean;
}>();
const emit = defineEmits<{
  pair: [];
  pick: [type: PokemonTypeName];
  select: [primary: PokemonTypeName, secondary: PokemonTypeName | null];
}>();
const { data, partial, errors, refetch } = useQuery(SpeciesList);
const species = computed(() => (partial.value ? null : loadedSpeciesList(data.value)?.speciesList));
const matches = computed(() =>
  species.value?.filter(
    (node) =>
      node.types.some((t) => t.toLowerCase() === props.primary) &&
      (!props.secondary || node.types.some((t) => t.toLowerCase() === props.secondary)),
  ),
);
const chosen = ref<number | null>(null);
const current = computed(() => {
  const exact = matches.value?.filter((node) => node.types.length === (props.secondary ? 2 : 1));
  return exact?.find((node) => node.id === chosen.value) ?? exact?.[0];
});
const missing = ref<number | null>(null);
const lookup = ref(false);

function choose(id: number) {
  const node = species.value?.find((n) => n.id === id);
  if (!node) return;
  const type = normalizeTypeName(node.types[0] ?? '');
  if (!type) return;
  chosen.value = id;
  lookup.value = false;

  emit('select', type, normalizeTypeName(node.types[1] ?? ''));
}
</script>
<template>
  <div class="match">
    <div class="portrait">
      <button
        class="scanner"
        type="button"
        aria-label="Look up Pokémon"
        aria-haspopup="dialog"
        @click="lookup = true"
      >
        <span class="scope">
          <svg viewBox="0 0 240 240" fill="none" stroke="currentColor" aria-hidden="true">
            <circle cx="120" cy="120" r="112" stroke-dasharray="1 4.864" stroke-width="5" />
            <circle
              cx="120"
              cy="120"
              r="103"
              stroke-dasharray="136 25.79"
              transform="rotate(8 120 120)"
              stroke-width="2"
            />
            <circle cx="120" cy="120" r="95" opacity=".35" />
            <path d="M120 3v19m0 196v19M3 120h19m196 0h19" stroke-width="4" />
          </svg>
          <img
            v-if="current && missing !== current.id"
            @error="missing = current.id"
            :src="'/sprites/' + current.id + '.png'"
            :key="current.id"
            width="96"
            height="96"
            alt=""
          />
          <span v-else class="fusion"
            ><TypeEmblem :type="primary" :size="48" /><TypeEmblem
              v-if="secondary"
              :type="secondary"
              :size="48"
          /></span>
        </span>
        <span class="identify"
          ><InstrumentIcon name="search" :size="18" />{{ current?.name ?? 'Look up Pokémon' }}</span
        >
      </button>
      <button
        type="button"
        class="suggest"
        aria-haspopup="dialog"
        aria-label="Compare second types"
        @click="emit('pair')"
      >
        <InstrumentIcon name="evolution" :size="19" />Pairings
      </button>
      <NavLink
        class="find"
        :to="{ path: '/dex', query: { type: primary, type2: secondary || undefined } }"
      >
        <InstrumentIcon name="dex" :size="18" />
        {{ matches ? matches.length + ' in Dex' : 'Dex'
        }}<InstrumentIcon name="chevron-right" :size="15" />
      </NavLink>
    </div>
    <div class="control">
      <div
        class="keypad"
        role="group"
        :aria-label="add && !secondary ? 'Add a second type' : 'Choose first type'"
      >
        <button
          type="button"
          v-for="type in TYPE_NAMES"
          :key="type"
          :data-type="type"
          :aria-label="type"
          :title="type"
          :aria-pressed="primary === type || secondary === type"
          @click="
            chosen = null;
            emit('pick', type);
          "
        >
          <TypeEmblem :type="type" :size="25" /><span>{{ type }}</span>
        </button>
      </div>
    </div>
    <InstrumentSheet v-if="lookup" class="lookup" title="Look up Pokémon" @close="lookup = false">
      <SpeciesListPicker v-if="species" :species="species" :ids="[]" @choose="choose" />
      <div v-else-if="errors?.length" class="tool-empty">
        Roster unavailable.<button type="button" class="key" @click="refetch()">Retry</button>
      </div>
      <p v-else class="tool-empty">Loading species…</p>
    </InstrumentSheet>
  </div>
</template>
<style scoped>
.match {
  display: grid;
  gap: clamp(12px, 2cqh, 25px);
  align-content: center;
  min-width: 0;
}
.portrait {
  display: grid;
  grid-template-columns: 1fr 1fr;
  justify-items: center;
  gap: 8px;
}
.scanner {
  grid-column: 1/-1;
  display: grid;
  place-items: center;
  border-radius: 24px;
  padding: 0 4px 4px;
  min-width: 0;
}
.scope {
  position: relative;
  display: grid;
  place-items: center;
  width: clamp(8rem, min(29cqw, 100cqh - 31rem), 22rem);
  aspect-ratio: 1;
  color: var(--accent-ink);
  border-radius: 50%;
  background:
    radial-gradient(circle at 44% 40%, var(--scene-paper), transparent 61%),
    linear-gradient(119deg, var(--type-color) 48%, var(--secondary-color, var(--type-color)) 52%);
  box-shadow:
    inset 0 0 0 2px var(--ink-soft),
    inset 0 0 0 5px var(--glass-face),
    var(--lift);
}
.scope > svg,
.scope > img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: auto;
}
.scope > img {
  image-rendering: pixelated;
  filter: drop-shadow(0px 5px 2px var(--control-plate));
}
.scope > svg {
  color: var(--chip-ink);
  opacity: 0.68;
}
.fusion,
.identify,
.find,
.suggest,
.keypad button {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 7px;
}
.fusion {
  width: 60%;
  color: var(--chip-ink);
}
.identify {
  position: relative;
  min-height: 44px;
  border-radius: 23px;
  min-width: 11rem;
  padding-inline: 16px;
  margin-top: -18px;
  color: var(--on-rail);
  background: var(--glass), var(--rail);
  box-shadow: var(--lift), var(--seam);
  font: 700 1.25rem/1.15 var(--display);
}
.identify svg {
  color: var(--type-color);
}
.find,
.suggest {
  padding-inline: 8px;
  min-height: 44px;
  width: 100%;
  background: var(--glass-face);
  border: 1px solid var(--rule);
  box-shadow: var(--seam);
  text-decoration: none;
  font: 600 0.875rem var(--body);
  border-radius: 8px;
  transition: transform 120ms var(--snap);
}
.control {
  display: grid;
  gap: 12px;
}
.keypad {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 6px;
}
.keypad button {
  flex-direction: column;
  gap: 3px;
  min-height: clamp(50px, 8cqh, 72px);
  background: linear-gradient(
    132deg,
    color-mix(in srgb, var(--type-color) 40%, var(--panel)),
    var(--panel)
  );
  border: 1px solid color-mix(in srgb, var(--type-color) 52%, var(--ink));
  border-radius: 12px;
  box-shadow: var(--lift), var(--seam);
  text-transform: capitalize;
  font: 600 0.75rem/1.2 var(--body);
}
.keypad button:not([aria-pressed='true']) .type-emblem {
  color: var(--type-fg);
}
.keypad[aria-label='Add a second type'] button[aria-pressed='false'] {
  border-style: dashed;
}
.keypad button[aria-pressed='true'] {
  color: var(--chip-ink);
  background: var(--glass), var(--type-color);
  border-color: var(--chip-ink);
  box-shadow:
    inset 0 0 0 2px var(--chip-ink),
    var(--lift);
}
.match .lookup {
  margin: max(8px, 50dvh - 18.5rem) auto auto;
  border-radius: 14px;
}
.lookup :deep(.sheet-body) {
  max-height: min(37rem, 85dvh);
}
.lookup :deep(.sheet-content) {
  flex: 0 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 0 10px 10px;
}
.lookup :deep(.picker-window) {
  flex: 0 1 auto;
  min-height: 72px;
}
.lookup :deep(.hint) {
  display: none;
}
@media (max-width: 48rem) {
  .match .lookup {
    margin-block-start: min(4rem, 8dvh);
    width: calc(100% - 12px);
  }
}
@media (max-width: 22rem) {
  .lookup :deep(.field) {
    padding-inline: 6px;
  }
  .lookup :deep(.field svg) {
    display: none;
  }
}
@media (hover: hover) and (pointer: fine) {
  .scanner:hover .identify {
    color: var(--contact);
  }
  .match .scanner:hover:not(:focus-visible) {
    outline: none;
    background-image: none;
  }
  .find:hover {
    background: var(--panel);
  }
}
@media (prefers-reduced-motion: no-preference) {
  .find:active {
    transform: scale(0.97);
  }
}
@container scene (width < 66rem) {
  .keypad {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 5px;
  }
  .keypad button {
    flex-direction: row;
    min-height: 44px;
    gap: 4px;
    border-radius: 9px;
  }
  .keypad .type-emblem {
    width: 20px;
    height: 20px;
  }
  .scope {
    width: clamp(6rem, min(25cqw, 100cqh - 34rem), 15rem);
  }
}
@container scene (width < 49rem) {
  .keypad button {
    min-height: 44px;
    font-size: 0.6875rem;
    gap: 2px;
  }
  .keypad .type-emblem {
    width: 17px;
  }
}
@container scene (width < 43rem) {
  .match {
    gap: 6px;
  }
  .portrait {
    display: flex;
    gap: 4px;
    align-items: center;
    justify-content: space-between;
  }
  .scanner {
    display: flex;
    padding: 0;
    gap: 0;
    flex: 1;
    background: var(--rail);
    border-radius: 28px;
    justify-content: start;
    box-shadow: var(--lift), var(--seam);
  }
  .scanner .identify {
    background: none;
    box-shadow: none;
    color: var(--on-rail);
    margin: 0;
    line-height: 1.1;
  }
  .scanner .identify svg {
    position: absolute;
    inset-inline-start: -12px;
    bottom: 0;
    background: var(--rail);
    border-radius: 50%;
    padding: 2px;
  }
  .scope {
    width: 48px;
    flex: none;
  }
  .fusion {
    width: 90%;
    gap: 1px;
  }
  .fusion .type-emblem {
    width: 44%;
    height: auto;
  }
  .find,
  .suggest {
    min-width: 0;
    gap: 2px;
    flex: none;
    width: 21%;
    flex-direction: column;
    font-size: 0.75rem;
    padding: 0;
  }
  .find svg:last-child {
    display: none;
  }
  .identify {
    overflow-wrap: normal;
    font-size: 0.875rem;
    padding-inline: 6px;
    min-width: 0;
  }
  .keypad {
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: 4px;
  }
  .keypad button {
    flex-direction: column;
    min-height: 44px;
    gap: 1px;
    font-size: 0.6875rem;
  }
  .keypad .type-emblem {
    width: 20px;
    height: 20px;
  }
}
@container scene (width < 22rem) {
  .scope {
    width: 44px;
  }
  .identify {
    font-size: 0.75rem;
    padding-inline: 4px;
    overflow-wrap: anywhere;
  }
  .find,
  .suggest {
    font-size: 0.6875rem;
  }
  .keypad {
    gap: 3px;
  }
  .keypad button {
    font-size: 0.625rem;
    letter-spacing: -0.025em;
  }
  .keypad .type-emblem {
    width: 19px;
  }
}
@container lcd (height < 41rem) {
  @container scene (width < 49rem) {
    .match {
      gap: 4px;
    }
    .keypad button {
      min-height: 38px;
    }
    .keypad {
      gap: 3px;
    }
  }
  @container scene (width < 43rem) {
    .scope {
      width: 44px;
    }
  }
}
</style>

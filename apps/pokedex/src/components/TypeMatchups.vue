<script setup vapor lang="ts">
import { computed, shallowRef } from 'vue';
import { TYPE_NAMES } from '../../data/compact.js';
import {
  formatMultiplier,
  typeEffectiveness,
  type PokemonTypeName,
} from '../../shared/type-chart.js';
import TypeEmblem from './TypeEmblem.vue';
import InstrumentIcon from './InstrumentIcon.vue';

const props = defineProps<{
  attack: PokemonTypeName | null;
  primary: PokemonTypeName;
  defending: boolean;
}>();
const emit = defineEmits<{
  pin: [attack: PokemonTypeName | null, defense: PokemonTypeName];
  side: [defending: boolean];
}>();
const move = computed(() => props.attack ?? props.primary);
const selected = computed(() => (props.defending ? props.primary : move.value));
const selector = shallowRef<HTMLElement | null>(null);
const groups = computed(() => {
  const cells = TYPE_NAMES.map((type) => {
    const attack = props.defending ? type : move.value;
    const defense = props.defending ? props.primary : type;
    const multiplier = typeEffectiveness(attack, defense);
    return { type, attack, defense, multiplier };
  });
  return [
    { value: 2, title: props.defending ? 'Weak to' : 'Super effective' },
    { value: 0, title: props.defending ? 'Immune to' : 'No effect' },
    { value: 0.5, title: props.defending ? 'Resists' : 'Not very effective' },
    { value: 1, title: 'Neutral' },
  ]
    .map(({ value, title }) => ({
      value,
      title,
      cells: cells.filter((cell) => cell.multiplier === value),
    }))
    .filter((group) => group.cells.length);
});
function choose(type: PokemonTypeName) {
  if (props.defending) emit('pin', props.attack, type);
  else emit('pin', type, props.primary);
}
function navigate(event: KeyboardEvent, type: PokemonTypeName) {
  const pad = selector.value;
  if (!pad) return;
  const index = TYPE_NAMES.indexOf(type);
  const columns = getComputedStyle(pad).gridTemplateColumns.split(' ').length;
  const positions: Record<string, number> = {
    ArrowRight: index + 1,
    ArrowLeft: index - 1,
    ArrowUp: index - columns,
    ArrowDown: index + columns,
    Home: 0,
    End: TYPE_NAMES.length - 1,
  };
  const next = positions[event.key];
  if (next === undefined) return;
  event.preventDefault();
  pad.querySelectorAll('button')[next]?.focus();
}
</script>
<template>
  <section
    id="chart"
    class="atlas"
    aria-label="Type effectiveness"
    @keydown.esc="emit('pin', null, primary)"
  >
    <div class="controls">
      <div class="direction rail" role="group" aria-label="Choose a side">
        <button type="button" :aria-pressed="!defending" @click="emit('side', false)">
          <InstrumentIcon name="moves" :size="20" />Attacking
        </button>
        <button type="button" :aria-pressed="defending" @click="emit('side', true)">
          <InstrumentIcon name="abilities" :size="20" />Defending
        </button>
      </div>
      <div
        class="selector"
        ref="selector"
        role="group"
        :aria-label="defending ? 'Defending type' : 'Attacking type'"
      >
        <button
          v-for="type in TYPE_NAMES"
          :key="type"
          type="button"
          :data-type="type"
          :aria-label="(defending ? 'Defend with ' : 'Attack with ') + type"
          :aria-pressed="type === selected"
          @keydown="navigate($event, type)"
          @click="choose(type)"
        >
          <TypeEmblem :type="type" :size="26" /><span>{{ type }}</span>
        </button>
      </div>
    </div>
    <div class="answers" aria-live="polite">
      <h2 :data-type="selected">
        <span><TypeEmblem :type="selected" :size="42" /></span>
        {{ selected[0]!.toUpperCase() + selected.slice(1) }} {{ defending ? 'defense' : 'attacks' }}
      </h2>
      <div class="groups" :key="selected + String(defending)">
        <section
          v-for="group in groups"
          :key="group.value"
          class="group"
          :data-damage="group.value"
        >
          <h3>
            <b v-if="group.value !== 1">{{ formatMultiplier(group.value) }}</b>{{ group.title }}
          </h3>
          <div class="targets">
            <button
              v-for="cell in group.cells"
              :key="cell.type"
              class="cell"
              type="button"
              :data-type="cell.type"
              :data-hit="cell.multiplier"
              :aria-label="
                cell.attack +
                ' against ' +
                cell.defense +
                ' ' +
                (cell.multiplier === 1 ? 'Neutral' : formatMultiplier(cell.multiplier))
              "
              :aria-pressed="attack === cell.attack && primary === cell.defense"
              @click="emit('pin', cell.attack, cell.defense)"
            >
              <TypeEmblem :type="cell.type" :size="23" /><span>{{ cell.type }}</span>
            </button>
          </div>
        </section>
      </div>
    </div>
  </section>
</template>
<style scoped>
.atlas {
  display: grid;
  flex: 1;
  grid-template-columns: minmax(0, 37fr) minmax(0, 63fr);
  gap: clamp(22px, 4cqw, 72px);
  align-items: center;
  padding: clamp(12px, 3cqh, 34px) clamp(14px, 3cqw, 52px);
}
.controls {
  display: grid;
  gap: clamp(12px, 2.4cqh, 24px);
}
.direction {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 3px;
  padding: 5px;
  background: var(--glass), var(--rail);
  box-shadow: var(--lift), var(--seam);
  border-radius: 16px;
}
.direction button,
.selector button,
.cell,
.answers h2,
.answers h2 span,
.group h3 {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  white-space: nowrap;
}
.direction button {
  min-height: 44px;
  border-radius: 11px;
  font: 700 clamp(0.875rem, 1.3cqw, 1.125rem)/1.2 var(--display);
  color: var(--rail-muted);
}
.direction [aria-pressed='true'] {
  background: var(--glass), var(--type-color);
  color: var(--chip-ink);
  box-shadow: var(--seam);
}
.selector,
.targets {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
.selector button,
.cell {
  border: 1px solid color-mix(in srgb, var(--type-color) 60%, var(--ink));
  text-transform: capitalize;
  color: var(--ink);
  background: linear-gradient(
    142deg,
    color-mix(in srgb, var(--type-color) 36%, var(--panel)),
    var(--panel)
  );
  border-radius: 12px;
  box-shadow: var(--lift), var(--seam);
  font: 700 clamp(0.875rem, 1.3cqw, 1.125rem)/1.2 var(--display);
}
.selector button {
  min-height: clamp(50px, (100cqh - 19rem) / 6, 91px);
  gap: 5px;
}
.selector svg,
[data-damage='1'] .cell svg {
  color: var(--type-fg);
}
.selector [aria-pressed='true'],
.cell[aria-pressed='true'] {
  border-color: var(--chip-ink);
  box-shadow:
    inset 0 0 0 2px var(--chip-ink),
    0 0 0 2px var(--on-rail),
    var(--lift);
  background: var(--glass), var(--type-color);
  color: var(--chip-ink);
}
.selector [aria-pressed='true'] svg,
.cell[aria-pressed='true'] svg {
  color: inherit;
}
.answers {
  display: grid;
  gap: clamp(12px, 2.4cqh, 24px);
  align-self: stretch;
  grid-template-rows: auto 1fr;
}
.answers h2 {
  justify-content: start;
  gap: 14px;
  font-size: clamp(1.75rem, 3.2cqw, 3rem);
  letter-spacing: -0.04em;
}

.answers h2 span {
  width: clamp(48px, 5.6cqw, 72px);
  aspect-ratio: 1;
  background: var(--glass), var(--type-color);
  color: var(--chip-ink);
  border-radius: 50%;
  box-shadow:
    0 0 0 3px var(--rail),
    var(--seam),
    var(--lift);
}
.answers h2 svg {
  width: 65%;
  height: auto;
}
.groups {
  display: grid;
  align-content: space-evenly;
  gap: clamp(12px, 2.6cqh, 28px);
}
.group h3 {
  justify-content: start;
  margin-bottom: 8px;
  font: 700 clamp(1rem, 1.5cqw, 1.3rem)/1.35 var(--display);
}
.group h3 b {
  background: var(--damage);
  color: var(--on-damage);
  border-radius: 8px;
  padding: 2px 10px;
  font: 600 1.2em/1.32 var(--digits);
}
[data-damage='2'] {
  --damage: var(--damage-weak);
}
[data-damage='0'] {
  --damage: var(--damage-immune);
}
[data-damage='0.5'] {
  --damage: var(--damage-resist);
}
.targets {
  grid-template-columns: repeat(5, minmax(0, 1fr));
}
.cell {
  min-height: clamp(44px, 6.7cqh, 62px);
  gap: 5px;
  color: var(--chip-ink);
  background: var(--glass), var(--type-color);
}
[data-damage='1'] .cell:not([aria-pressed='true']) {
  color: var(--ink);
  background: var(--glass-face);
  box-shadow: var(--seam);
  border-color: var(--divider);
}
@container scene (width < 70rem) {
  .selector button,
  .cell {
    font-size: 0.875rem;
    gap: 3px;
  }
  .selector svg,
  .cell svg {
    width: 20px;
    height: 20px;
  }
  .selector,
  .targets {
    gap: 6px;
  }
}
@container scene (width < 58rem) {
  .atlas {
    padding: 16px;
    gap: 22px;
    grid-template-columns: minmax(0, 39fr) minmax(0, 61fr);
  }
  .selector button,
  .cell {
    flex-direction: column;
    gap: 2px;
    font-size: 0.8125rem;
  }
  .selector svg,
  .cell svg {
    width: 22px;
    height: 22px;
  }
  .selector button {
    min-height: clamp(48px, 9cqh, 80px);
  }
  .cell {
    min-height: clamp(46px, 7.6cqh, 62px);
  }
  .direction button {
    gap: 4px;
  }
  .group h3 {
    margin-bottom: 6px;
  }
}
@container scene (width < 42rem) {
  .atlas {
    padding: 9px;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto 1fr;
    gap: 12px;
  }
  .group:not(:has(.cell:nth-child(3))) {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .group:has(.cell:nth-child(2):last-child) .targets {
    grid-template-columns: repeat(2, minmax(3rem, 1fr));
  }
  .group:not(:has(.cell:nth-child(3))) h3 {
    margin: 0;
  }
  .group:has(.cell:only-child) .targets {
    grid-template-columns: auto;
  }
  .cell:only-child {
    min-width: 5.75rem;
    flex-direction: row;
    gap: 4px;
  }
  .atlas:has(.group:nth-child(4)) .groups {
    gap: 6px;
  }
  .controls,
  .answers {
    gap: 10px;
  }
  .selector,
  .targets {
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: 4px;
  }
  .selector button,
  .cell {
    min-height: 44px;
    font: 600 0.75rem/1.2 var(--body);
    border-radius: 8px;
    gap: 1px;
  }
  .direction {
    padding: 3px;
    border-radius: 13px;
  }
  .direction button {
    min-height: 40px;
  }
  .answers h2 {
    font-size: 1.375rem;
    gap: 9px;
  }
  .answers h2 span {
    width: 34px;
    box-shadow:
      0 0 0 2px var(--rail),
      var(--seam);
  }
  .groups {
    gap: 9px;
  }
  .group h3 {
    margin-bottom: 4px;
    font-size: 0.9375rem;
  }
  .group h3 b {
    font-size: 1rem;
    padding: 1px 6px;
    border-radius: 6px;
  }
}
@container scene (width < 25rem) {
  .selector button,
  .cell {
    font-size: 0.6875rem;
  }
  .selector svg,
  .cell svg {
    width: 19px;
    height: 19px;
  }
}
@container scene (width < 22rem) {
  .selector button,
  .cell {
    font-size: 0.625rem;
    letter-spacing: -0.025em;
  }
  .selector,
  .targets {
    gap: 3px;
  }
  .atlas {
    padding-inline: 6px;
  }
}
@container lcd (height < 49rem) {
  .atlas {
    padding-block: clamp(6px, 100cqh - 42rem, 14px);
  }
  .answers h2 span {
    max-width: clamp(44px, 100cqh - 36rem, 72px);
  }
  .group h3 {
    margin-bottom: 3px;
  }
  .group h3 b {
    padding-block: 1px;
  }
  .groups,
  .answers,
  .controls {
    gap: 8px;
  }
}
@container lcd (height < 42rem) {
  .cell {
    min-height: 44px;
  }
  @container scene (width < 42rem) {
    .atlas {
      gap: 6px;
    }
    .selector button,
    .cell {
      min-height: 37px;
      border-radius: 7px;
    }
    .selector button:not([aria-pressed='true']),
    .group .cell:not([aria-pressed='true']) {
      box-shadow: var(--lift);
    }
    .selector svg,
    .cell svg {
      width: 17px;
      height: 17px;
    }
    .groups,
    .answers,
    .controls,
    .atlas:has(.group:nth-child(4)) .groups {
      gap: 4px;
    }
    .group h3 {
      margin-bottom: 2px;
      font-size: 0.875rem;
    }
    .group h3 b {
      font-size: 0.9375rem;
    }
    .answers h2 span {
      width: 24px;
    }
    .answers h2 {
      font-size: 1.125rem;
    }
    .direction button {
      min-height: 36px;
    }
    .atlas {
      padding-block: 5px;
    }
    .group:has(.cell:nth-child(2):last-child) .cell {
      min-width: 3rem;
    }
  }
}
</style>

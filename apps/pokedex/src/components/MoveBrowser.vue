<script setup vapor lang="ts">
import { computed } from 'vue';

import type { MoveEntry } from '../species-types.js';
import DownButton from './DownButton.vue';
import GenerationChips from './GenerationChips.vue';
import MoveDisplay from './MoveDisplay/MoveDisplay.vue';
import { generationLabel } from '../../shared/dex-search.js';
import SpeciesNavigation from './SpeciesNavigation.vue';
import LearnsetTable from './LearnsetTable.vue';
import UpButton from './UpButton.vue';

const props = withDefaults(
  defineProps<{
    /** The move on display, or `null` while the screen's documents are in flight. */
    readonly move?: MoveEntry | null;
    readonly moves?: readonly MoveEntry[];
    readonly games?: readonly (readonly [string, string])[];
    readonly game?: string;
    readonly types?: readonly string[];
    /** The 1-based position of {@link move} in the species' learnset, for the counter. */
    readonly position?: number;
    /** How many moves the species has, for the counter and for the arrows' ends. */
    readonly total?: number;
    /** `true` while the route's documents are in flight: the readout is a skeleton. */
    readonly loading: boolean;
    readonly id: number;
    /** The generations this species has a learnset in, for the chips. */
    readonly generations?: readonly number[] | undefined;
    /** The generation whose learnset is on screen: the URL's choice, or the species' newest. */
    readonly generation?: number | null | undefined;
    /**
     * The generation the **URL** asks for, before the fallback, which the prev/next links carry on to
     * the species either side: the choice is URL state (`src/species-path.ts`), so a move that dropped
     * it would silently reset the learnset to the next species' newest generation.
     */
    readonly speciesGeneration?: number | null | undefined;
  }>(),
  { move: null, position: 0, total: 0 },
);

const emit = defineEmits<{
  readonly selectGame: [code: string];
  readonly next: [];
  readonly previous: [];
  /** A generation chip was pressed: the page writes it to the URL. */
  readonly selectGeneration: [generation: number];
}>();

const counter = computed(() =>
  props.total === 0 ? '- / -' : `${String(props.position)} / ${String(props.total)}`,
);

const previousDisabled = computed(() => props.loading || props.position <= 1);
const nextDisabled = computed(() => props.loading || props.position >= props.total);
</script>

<template>
  <section class="chapter browser" id="moves">
    <header class="chapter-head">
      <h2>Moves terminal</h2>
      <span class="eyebrow">Learnset</span>
    </header>
    <p
      v-if="
        props.speciesGeneration && props.generation && props.speciesGeneration !== props.generation
      "
    >
      Generation {{ generationLabel(props.speciesGeneration) }} unavailable. Showing
      {{ generationLabel(props.generation) }}.
    </p>

    <GenerationChips
      :generations="props.generations ?? []"
      :active="props.generation ?? null"
      @select="(generation) => emit('selectGeneration', generation)"
    />

    <div v-if="games?.length" class="games segments" role="group" aria-label="Game">
      <button type="button" :aria-pressed="!game" @click="emit('selectGame', '')">All</button>
      <button
        v-for="[code, label] in games"
        :key="code"
        type="button"
        :aria-pressed="game === code"
        @click="emit('selectGame', code)"
      >
        {{ label }}
      </button>
    </div>
    <div v-if="!props.moves" class="move-summary">
      <MoveDisplay :move="props.move" />
      <span id="move-controls" class="move-controls">
        <UpButton :disabled="previousDisabled" @click="emit('previous')" />
        <DownButton :disabled="nextDisabled" @click="emit('next')" />
        <span class="move-counter" data-testid="move-counter">{{ counter }}</span>
      </span>
    </div>

    <LearnsetTable
      v-if="props.moves"
      :moves="props.moves"
      :game="props.game ?? ''"
      @reset="emit('selectGame', '')"
      :types="props.types ?? []"
      :generation="props.generation ?? null"
      :id="props.id"
    />
    <SpeciesNavigation :id="props.id" :generation="props.speciesGeneration ?? null" />
  </section>
</template>

<style scoped>
.games.segments {
  margin: 0 0 12px;
  background: transparent;
  gap: 6px;
  padding: 0;
}
.games.segments button {
  border-radius: var(--radius);
  border: 1px solid var(--rule);
  background: var(--panel);
  flex: 0 1 auto;
  padding-inline: 14px;
}
.games.segments button[aria-pressed='true'] {
  border-color: transparent;
}
@media (max-width: 48rem) {
  .games.segments button {
    flex: 1 1 auto;
    padding-inline: 8px;
    white-space: normal;
    font-size: 0.75rem;
  }
}
.move-summary {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  background:
    linear-gradient(
      105deg,
      color-mix(in srgb, var(--type-color) 20%, transparent),
      transparent 60%
    ),
    var(--inset);
  box-shadow: inset 3px 0 var(--type-fg);
  border-radius: var(--radius);
  padding: 8px 12px;
  margin-bottom: 16px;
}
.move-controls {
  display: flex;
  flex-direction: column;
  gap: 6px;
  align-items: center;
  justify-content: center;
}
.move-controls :deep(.page-button) {
  border: 1px solid var(--rule);
  background: var(--panel);
  border-radius: var(--radius);
  font-size: 1.25rem;
}
.move-counter {
  min-width: 10ch;
  text-align: center;
  font: 500 0.8125rem var(--digits);
  white-space: nowrap;
}
.browser :deep(.species-nav) {
  margin-top: 12px;
  border-top: 1px solid var(--divider);
}
@media (max-width: 22rem) {
  .move-summary {
    padding-inline: 8px;
    gap: 6px;
  }
  .move-counter {
    font-size: 0.75rem;
  }
}
@media (hover: hover) and (pointer: fine) {
  .games.segments button:hover:not(:disabled) {
    border-color: var(--key);
  }
  .browser :deep(.species-nav a:hover) {
    color: var(--key);
  }
}
</style>

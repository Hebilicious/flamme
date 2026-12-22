<script setup vapor lang="ts">
import { computed } from 'vue';

import type { MoveEntry } from '../species-types.js';
import DownButton from './DownButton.vue';
import GameMark from './GameMark.vue';
import { gameNames } from '../game-marks.js';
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
    <div class="cartridge">
      <h2 class="eyebrow">Generation</h2>
      <p
        class="fallback"
        v-if="
          props.speciesGeneration &&
          props.generation &&
          props.speciesGeneration !== props.generation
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
          :title="gameNames(label).join(' / ')"
          :aria-label="gameNames(label).join(' / ')"
          @click="emit('selectGame', code)"
        >
          <span class="icons"
            ><GameMark v-for="name in gameNames(label)" :key="name" :name="name" :size="20"
          /></span>
          <span class="title">{{ label }}</span>
        </button>
      </div>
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
    <SpeciesNavigation
      v-if="!props.moves"
      :id="props.id"
      :generation="props.speciesGeneration ?? null"
    />
  </section>
</template>

<style scoped>
.chapter.browser {
  flex: 1 0 30rem;
}
.browser {
  display: grid;
  min-width: 0;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: auto minmax(0, 1fr);
  gap: 8px;
  min-height: 30rem;
}
.cartridge {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.cartridge h2 {
  display: none;
}
.cartridge :deep(.move-generations) {
  flex: 1;
}
.games.segments {
  flex-wrap: nowrap;
  gap: 4px;
  background: var(--glass-face);
  box-shadow: var(--seam);
}
.games.segments button {
  min-width: 0;
  border-radius: 6px;
  font-size: 0.8125rem;
}
.icons {
  display: flex;
  gap: 2px;
}
.fallback {
  font: 500 0.8125rem/1.25 var(--body);
}
@container scene (width >= 73rem) {
  .browser {
    grid-template-columns: clamp(14rem, 20cqw, 19rem) minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr);
    gap: 12px 20px;
  }
  .cartridge {
    flex-direction: column;
    align-items: stretch;
  }
  .cartridge h2 {
    display: inline-flex;
  }
  .games.segments {
    display: grid;
    gap: 5px;
    background: transparent;
    box-shadow: none;
    padding: 0;
  }
  .games.segments button {
    background: var(--glass-face);
    box-shadow: inset 0 0 0 1px var(--divider);
    justify-content: start;
    padding-inline: 14px;
    gap: 10px;
  }
  .games.segments button:first-child {
    justify-content: center;
  }
  .icons {
    min-width: 42px;
    justify-content: center;
  }
}
@container scene (width < 73rem) {
  .games .title {
    display: none;
  }
  .cartridge {
    flex-wrap: wrap;
    gap: 6px;
  }
  .fallback {
    width: 100%;
  }
}
@container scene (width < 50rem) {
  .browser {
    gap: 6px;
  }
  .cartridge :deep(.move-generations) {
    flex-basis: 100%;
  }
  .games.segments {
    width: 100%;
  }
  .games.segments button {
    padding-inline: 4px;
  }
  .icons {
    gap: 4px;
  }
}
@container scene (width < 44rem) {
  .browser:has(:deep(.catalog-panels.opened)) {
    grid-template-rows: minmax(0, 1fr);
  }
  .browser:has(:deep(.catalog-panels.opened)) .cartridge {
    display: none;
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

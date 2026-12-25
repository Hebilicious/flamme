<script setup vapor lang="ts">
import { computed, ref } from 'vue';
import { generationLabel, generationRegion } from '../../shared/dex-search.js';
import { gameNames } from '../game-marks.js';
import InstrumentIcon from './InstrumentIcon.vue';
import InstrumentSheet from './InstrumentSheet.vue';
import GameMark from './GameMark.vue';

const props = defineProps<{
  readonly generations: readonly number[];
  readonly active: number | null;
  readonly requested: number | null;
  readonly games: readonly (readonly [string, string])[];
  readonly game: string;
}>();
const emit = defineEmits<{ select: [generation: number]; game: [code: string] }>();
const open = ref(false);
const title = computed(() => props.games.find(([code]) => code === props.game)?.[1]);
const unavailable = computed(() =>
  props.requested && props.requested !== props.active ? generationLabel(props.requested) : '',
);
</script>

<template>
  <button
    type="button"
    class="key cartridge"
    aria-haspopup="dialog"
    data-testid="species-generations"
    :disabled="!active"
    :title="title"
    :aria-label="
      active
        ? 'Gen ' +
          generationLabel(active) +
          ', ' +
          (title ?? 'All games') +
          (unavailable ? ', Gen ' + unavailable + ' unavailable' : '')
        : 'Loading generations'
    "
    @click="open = true"
  >
    <span class="edition">
      <span class="gen">Gen {{ active ? generationLabel(active) : '—' }}</span>
      <span class="game">{{ title ?? 'All games' }}</span>
      <span class="short-game">{{
        title && title.length > 12 ? game : (title ?? 'All games')
      }}</span>
      <span v-if="unavailable" class="fallback">No Gen {{ unavailable }}</span>
    </span>
    <InstrumentIcon name="chevron-down" :size="17" />
  </button>
  <InstrumentSheet v-if="open" title="Generation & game" @close="open = false">
    <div class="move-generations segments" role="group" aria-label="Learnset generation">
      <button
        v-for="generation in 9"
        :key="generation"
        type="button"
        :disabled="!generations.includes(generation)"
        :title="
          generationRegion(generation) +
          (generations.includes(generation) ? ' learnset' : ' unavailable')
        "
        :aria-pressed="generation === active"
        :data-testid="'species-gen-' + generation"
        @click="
          open = false;
          emit('select', generation);
        "
      >
        <strong>Gen {{ generationLabel(generation) }}</strong>
        {{ generationRegion(generation) }}
      </button>
    </div>
    <div class="games segments" role="group" aria-label="Game">
      <button
        type="button"
        :aria-pressed="!game"
        @click="
          open = false;
          emit('game', '');
        "
      >
        All games
      </button>
      <button
        v-for="[code, label] in games"
        :key="code"
        type="button"
        :aria-pressed="game === code"
        :aria-label="gameNames(label).join(' / ')"
        @click="
          open = false;
          emit('game', code);
        "
      >
        <span class="icons">
          <GameMark v-for="name in gameNames(label)" :key="name" :name="name" :size="20" />
        </span>
        {{ label }}
      </button>
    </div>
  </InstrumentSheet>
</template>

<style scoped>
.cartridge {
  justify-content: space-between;
  padding-inline: 10px;
  gap: 6px;
  min-height: 54px;
  padding-block: 2px;
}
.cartridge svg {
  flex: none;
}
.edition {
  display: grid;
  flex: 1;
  grid-template-columns: 4.5rem minmax(0, 1fr);
  text-align: start;
  align-items: center;
  line-height: 1.15;
  gap: 2px 8px;
}
.gen {
  font: 600 0.875rem/1.2 var(--digits);
  color: var(--accent-ink);
  white-space: nowrap;
}
.short-game {
  display: none;
}
.game {
  border-inline-start: 1px solid var(--divider);
  padding-inline-start: 10px;
  text-wrap: balance;
}
.fallback {
  grid-column: 1/-1;
  color: var(--muted);
  font-size: 0.75rem;
}
.move-generations.segments,
.games.segments {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
  padding: 4px;
}
.move-generations.segments button {
  flex-direction: column;
  gap: 2px;
  padding: 6px 0;
  min-height: 56px;
}
.move-generations strong {
  font: 600 0.9375rem var(--digits);
}
.move-generations button:disabled {
  text-decoration: line-through;
}
.games.segments {
  margin-block-start: 14px;
  grid-template-columns: minmax(0, 1fr);
}
.icons {
  display: flex;
  gap: 4px;
}
@container scene (width < 40rem) {
  .edition {
    grid-template-columns: minmax(0, 1fr);
    gap: 0;
  }
  .game {
    display: none;
  }
  .short-game {
    display: block;
    font-size: 0.75rem;
  }
  .cartridge {
    padding-inline: 6px;
    gap: 2px;
  }
}
</style>

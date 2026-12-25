<script setup vapor lang="ts">
import { shallowRef } from 'vue';
import { generationLabel } from '../../shared/dex-search.js';
import type { AbilitiesIndex$result } from '../documents/AbilitiesIndex.gql';
import type { MovesIndex$result } from '../documents/MovesIndex.gql';
import { useFittedContent } from '../fitted-content.js';
import AbilityHolders from './AbilityHolders.vue';
import InstrumentIcon from './InstrumentIcon.vue';
import MoveLearners from './MoveLearners.vue';
import MoveSummary from './MoveSummary.vue';

const props = defineProps<{
  readonly record: MovesIndex$result['moves'][number] | AbilitiesIndex$result['abilities'][number];
  readonly selected: boolean;
}>();
const panel = shallowRef<HTMLElement | null>(null);
const holders = shallowRef<{ readonly ready: boolean } | null>(null);
useFittedContent(panel, () => [props.selected, holders.value?.ready]);
</script>

<template>
  <div class="details" ref="panel">
    <MoveSummary v-if="'damageClass' in record" :move="record" />
    <header v-else class="ability">
      <InstrumentIcon class="emblem" name="abilities" :size="100" />
      <div>
        <span class="legend">Gen {{ generationLabel(record.generation) }}</span>
        <h2>{{ record.name }}</h2>
      </div>
      <p>{{ record.shortEffect || 'Effect unknown' }}</p>
    </header>
    <MoveLearners v-if="'damageClass' in record" :slug="record.slug" :count="record.learnerCount" />
    <AbilityHolders v-else ref="holders" :slug="record.slug" :count="record.speciesCount" />
  </div>
</template>

<style scoped>
.details {
  display: grid;
  gap: clamp(14px, 3.5cqw, 26px);
  grid-template-columns: minmax(0, 1fr);
  font-size: 0.9375rem;
}
.ability {
  display: grid;
  grid-template-columns: 19% minmax(0, 1fr);
  gap: 10px 3cqw;
  align-items: center;
  padding: clamp(12px, 3cqw, 24px);
  background:
    radial-gradient(ellipse at 0 0, var(--type-deep), transparent 70%),
    linear-gradient(130deg, var(--ink-soft), var(--rail));
  color: var(--on-rail);
  border-radius: 22px;
  border-block-end: 4px solid var(--type-color);
  box-shadow: var(--seam), var(--lift);
}
.emblem {
  grid-row: span 2;
  justify-self: center;
  width: 100%;
  height: auto;
  color: var(--type-color);
}
.ability .legend {
  color: var(--signal);
}
.ability h2 {
  font: 700 clamp(1.375rem, 5.75cqw, 2.75rem)/1.1 var(--display);
  letter-spacing: -0.03em;
}
.ability p {
  font-size: clamp(0.9375rem, 2.5cqw, 1.125rem);
  line-height: 1.45;
  min-height: 4lh;
  text-wrap: pretty;
}
@container detail (width < 36rem) {
  .ability {
    grid-template-columns: min(14cqw, 4rem) minmax(0, 1fr);
  }
  .emblem {
    grid-row: auto;
  }
  .ability p {
    grid-column: 1 / -1;
    font-size: 0.875rem;
  }
}
@container detail (width < 24rem) {
  .ability p {
    min-height: 5lh;
  }
}
@container detail (width < 19rem) {
  .ability h2 {
    font-size: clamp(1.125rem, 7cqw, 1.375rem);
  }
  .ability p {
    min-height: 6lh;
  }
}
@container detail (width < 17rem) {
  .ability p {
    min-height: 7lh;
  }
}
[data-compact].details:not(:has(.ability)),
[data-compact] :deep(.groups) {
  gap: 8px;
}
[data-compact] :deep(.holders) {
  gap: 4px;
}
[data-compact] :deep(.tile:not(.alone)),
[data-compact] :deep(.holders:not(.single) .place) {
  min-height: 54px;
  contain-intrinsic-block-size: auto 52px;
}
[data-compact] :deep(.tile img) {
  max-width: 48px;
  max-height: 48px;
}
</style>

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
useFittedContent(panel, () => props.selected);
</script>

<template>
  <div class="details" ref="panel">
    <MoveSummary v-if="'damageClass' in record" :move="record" />
    <header v-else class="ability">
      <div class="emblem">
        <InstrumentIcon name="abilities" :size="100" />
        <span class="legend">Gen {{ generationLabel(record.generation) }}</span>
      </div>
      <div>
        <h2>{{ record.name }}</h2>
        <p>{{ record.shortEffect || 'Effect unknown' }}</p>
      </div>
    </header>
    <MoveLearners v-if="'damageClass' in record" :slug="record.slug" :count="record.learnerCount" />
    <AbilityHolders v-else :slug="record.slug" :count="record.speciesCount" />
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
  grid-template-columns: minmax(80px, 23%) minmax(0, 1fr);
  gap: 4cqw;
  align-items: center;
  padding: clamp(12px, 3.5cqw, 32px);
  background:
    radial-gradient(ellipse at 0 0, var(--type-deep), transparent 70%),
    linear-gradient(130deg, var(--ink-soft), var(--rail));
  color: var(--on-rail);
  border-radius: 22px;
  border-block-end: 4px solid var(--type-color);
  box-shadow: var(--seam), var(--lift);
}
.ability h2 {
  font: 700 clamp(1.5rem, 6.5cqw, 3.25rem)/1.1 var(--display);
  letter-spacing: -0.03em;
}
.ability p {
  font-size: clamp(0.9375rem, 3cqw, 1.1875rem);
  line-height: 1.5;
  margin-block-start: 10px;
  text-wrap: pretty;
}
.emblem {
  display: grid;
  place-items: center;
  gap: 8px;
  color: var(--type-color);
}
.emblem svg {
  width: 90%;
  height: auto;
}
@container detail (width < 27rem) {
  .ability {
    grid-template-columns: 60px minmax(0, 1fr);
  }
  .ability p {
    font-size: 0.875rem;
  }
}
@container detail (width < 19rem) {
  .ability {
    grid-template-columns: minmax(0, 1fr);
  }
  .emblem {
    display: flex;
  }
  .emblem svg {
    width: 28px;
  }
}
[data-compact].details,
[data-compact] :deep(.groups) {
  gap: 8px;
}
[data-compact] .ability {
  padding-block: 12px;
}
[data-compact] .emblem svg {
  max-width: 82px;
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

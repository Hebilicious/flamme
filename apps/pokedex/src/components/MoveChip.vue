<fragment lang="graphql">
fragment MoveTag on Move {
  name
  type
  damageClass
}
</fragment>

<script setup vapor lang="ts">
import { useFragment } from '@flamme-graphql/vue';
import { damageIcons } from '../move-options.js';
import InstrumentIcon from './InstrumentIcon.vue';

const props = defineProps<{
  readonly move?: MoveTag$key | undefined;
  readonly slug?: string | undefined;
}>();
const { data: move } = useFragment(() => props.move, MoveTag);
</script>

<template>
  <span class="move-chip" :data-type="move?.type?.toLowerCase()" :title="move?.name">
    <template v-if="move">
      <InstrumentIcon :name="damageIcons[move.damageClass]" :size="16" />
      <span class="visually-hidden">{{ move.type }} {{ move.damageClass }}</span>
      <span>{{ move.name }}</span>
    </template>
    <template v-else-if="slug">
      <InstrumentIcon name="moves" :size="16" />
      <span>{{ slug.replaceAll('-', ' ') }}</span>
    </template>
    <template v-else><InstrumentIcon name="plus" :size="14" />Move</template>
  </span>
</template>

<style scoped>
.move-chip {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  padding-inline: 8px 6px;
  min-height: 1.75rem;
  border-radius: 5px;
  background: var(--inset);
  box-shadow: inset 0 0 0 1px var(--divider);
  color: var(--muted);
  font: 600 0.8125rem/1.125rem var(--body);
  text-transform: capitalize;
}
.move-chip[data-type] {
  box-shadow:
    inset 4px 0 var(--type-color),
    inset 0 0 0 1px var(--divider);
  background: color-mix(in srgb, var(--type-color) 12%, var(--panel));
  color: var(--ink);
}
.move-chip svg {
  flex: none;
}
.move-chip[data-type] svg {
  color: var(--type-fg);
}
.move-chip > span:last-child {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>

<script setup vapor lang="ts">
import TypeEmblem from './TypeEmblem.vue';
const props = defineProps<{ readonly type: string; readonly size?: 'sm' | 'md' }>();
</script>

<template>
  <span
    class="type-badge"
    :data-type="props.type.toLowerCase()"
    :data-size="props.size ?? 'sm'"
    :title="props.type"
  >
    <TypeEmblem :type="props.type" :size="props.size === 'md' ? 20 : 16" />
    <span class="badge-text">{{ props.type }}</span>
  </span>
</template>

<style scoped>
.type-badge {
  display: inline-flex;
  gap: 0.2rem;
  align-items: center;
  justify-content: center;
  min-height: 1.5rem;
  padding-inline: 0.32rem;
  border-radius: 4px;
  font: 600 0.75rem/1rem var(--body);
  text-transform: capitalize;
  white-space: nowrap;
}
.type-badge[data-size='md'] {
  font-size: 0.875rem;
  min-height: 1.875rem;
  padding-inline: 0.5rem;
}
</style>

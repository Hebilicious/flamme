<script setup vapor lang="ts">
import InstrumentIcon, { type InstrumentIconName } from './InstrumentIcon.vue';
import RouteIndicator from './RouteIndicator.vue';

defineProps<{
  readonly keys: readonly {
    readonly id: string;
    readonly label: string;
    readonly icon: InstrumentIconName;
  }[];
  readonly selected: string;
  readonly label: string;
}>();
const emit = defineEmits<{ select: [id: string, keyboard: boolean] }>();
</script>

<template>
  <nav class="screen-keys rail" :aria-label="label">
    <RouteIndicator :section="selected" />
    <button
      v-for="item in keys"
      :key="item.id"
      type="button"
      :class="{ 'is-on': item.id === selected }"
      :aria-current="item.id === selected ? 'location' : undefined"
      :aria-controls="item.id"
      :aria-label="item.label"
      :title="item.label"
      @click="emit('select', item.id, $event.detail === 0)"
    >
      <InstrumentIcon :name="item.icon" :size="20" /><span>{{ item.label }}</span>
    </button>
  </nav>
</template>

<style scoped>
.screen-keys {
  display: grid;
  position: relative;
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
  container: keys / inline-size;
  padding: 4px;
  border-radius: 15px;
  background: linear-gradient(#ffffff16, transparent 48%), var(--rail);
  box-shadow:
    var(--lift),
    var(--seam),
    0 0 0 1px var(--shell-deep);
  --ring-offset: -3px;
}
button {
  position: relative;
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 7px;
  min-height: var(--hit);
  font: 600 0.875rem var(--body);
  color: var(--rail-muted);
  border-radius: 11px;
}
.is-on {
  color: var(--signal);
}
.screen-keys :deep(.route-indicator) {
  border-radius: 11px;
}
@media (hover: hover) and (pointer: fine) {
  button:hover {
    color: var(--contact);
    background: #ffffff10;
  }
}
@container keys (width < 48rem) {
  button {
    flex-direction: column;
    gap: 2px;
    font-size: 0.75rem;
  }
}
@container keys (width < 31rem) {
  button span {
    display: none;
  }
  button svg {
    width: 22px;
    height: 22px;
  }
}
</style>

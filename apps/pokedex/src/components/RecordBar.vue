<script setup vapor lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import InstrumentIcon from './InstrumentIcon.vue';

defineProps<{ readonly back?: string }>();
const emit = defineEmits<{ close: [] }>();
const bar = shallowRef<HTMLElement | null>(null);
const pinned = ref(false);
let observer: IntersectionObserver | undefined;

onMounted(() => {
  const root = bar.value?.parentElement;
  const title = root?.querySelector('h2');
  if (!root || !title || typeof IntersectionObserver === 'undefined') return;
  observer = new IntersectionObserver(
    ([entry]) => {
      pinned.value = !!entry?.rootBounds && entry.boundingClientRect.top < entry.rootBounds.top;
    },
    { root, threshold: 1 },
  );
  observer.observe(title);
});
onBeforeUnmount(() => observer?.disconnect());
</script>

<template>
  <div class="record-bar" ref="bar">
    <div class="strip" :class="{ rail: pinned }">
      <button
        v-if="back"
        type="button"
        class="key dismiss"
        :aria-label="back"
        @click="emit('close')"
      >
        <InstrumentIcon name="chevron-left" :size="18" /><span>Back</span>
      </button>
      <div class="record-name" aria-hidden="true" v-if="pinned"><slot /></div>
    </div>
  </div>
</template>

<style scoped>
.record-bar {
  position: sticky;
  inset-block-start: -4px;
  height: 0;
  flex: none;
  z-index: 2;
}
.strip,
.record-name {
  display: flex;
  align-items: center;
  gap: 8px;
}
.strip {
  border-radius: 12px;
}
.strip.rail {
  min-height: 48px;
  padding-inline: 12px;
  box-shadow: var(--seam), var(--lift);
  border-block-end: 2px solid var(--signal);
}
.record-name {
  --item-size: 34px;
  font: 700 1.125rem/1.15 var(--display);
  overflow-wrap: anywhere;
}
.record-name :deep(svg) {
  flex: none;
  color: var(--type-color);
}
.dismiss {
  display: none;
}
@container scene (width < 44rem) {
  .record-bar:has(.dismiss) {
    height: 54px;
  }
  .dismiss {
    display: inline-flex;
    padding-inline: 8px 12px;
    gap: 3px;
  }
  .strip.rail:has(.dismiss) {
    padding-inline-start: 0;
  }
  .rail .dismiss {
    background: var(--ink-soft);
    color: var(--on-rail);
    border-color: var(--rule);
  }
}
</style>

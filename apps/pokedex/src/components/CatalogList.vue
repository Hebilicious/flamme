<script setup vapor lang="ts">
import { computed, nextTick, shallowRef, watch } from 'vue';
import AbilityRow from './AbilityRow.vue';
import ItemRow from './ItemRow.vue';
import MoveRow, { type Learned } from './MoveRow.vue';
import { useVirtualWindow } from '../use-virtual-window.js';

export interface CatalogRow {
  readonly key: string;
  readonly slug?: string;
  readonly type?: string | null;
  readonly move?: InstanceType<typeof MoveRow>['$props']['move'];
  readonly ability?: InstanceType<typeof AbilityRow>['$props']['ability'];
  readonly item?: InstanceType<typeof ItemRow>['$props']['item'];
  readonly learned?: Learned;
}
const props = defineProps<{
  readonly rows: readonly CatalogRow[];
  readonly label: string;
  readonly selected: string;
}>();
const emit = defineEmits<{
  select: [key: string];
  preview: [key: string];
  /** The rows now on screen, by index. */
  visible: [start: number, end: number];
}>();
const container = shallowRef<HTMLElement | null>(null);
const rowHeight = 68;
const virtual = useVirtualWindow({
  container,
  count: computed(() => props.rows.length),
  rowHeight,
});
const shown = computed(() => props.rows.slice(virtual.start.value, virtual.end.value));
watch(
  [() => props.rows, virtual.start, virtual.end],
  ([, start, end]) => emit('visible', start, end),
  { immediate: true, flush: 'post' },
);
const selectedIndex = computed(() => props.rows.findIndex((row) => row.key === props.selected));
const tabStop = computed(() =>
  selectedIndex.value >= virtual.start.value && selectedIndex.value < virtual.end.value
    ? selectedIndex.value
    : virtual.firstVisible.value,
);
async function focus(index: number) {
  if (!props.rows[index]) return;
  virtual.scrollToIndex(index);
  await nextTick();
  container.value
    ?.querySelector<HTMLElement>('[data-index="' + index + '"]')
    ?.focus({ preventScroll: true });
}
function navigate(event: KeyboardEvent, index: number) {
  const page = Math.max(1, Math.floor((container.value?.clientHeight ?? 0) / rowHeight));
  const steps: Record<string, number> = {
    ArrowDown: index + 1,
    ArrowUp: index - 1,
    Home: 0,
    End: props.rows.length - 1,
    PageDown: index + page,
    PageUp: index - page,
  };
  const next = steps[event.key];
  if (next === undefined || event.altKey || event.ctrlKey || event.metaKey) return;
  event.preventDefault();
  void focus(Math.max(0, Math.min(props.rows.length - 1, next)));
}
watch(
  [() => props.rows, container],
  ([rows, panel], [previous, oldPanel]) => {
    if (
      panel === oldPanel &&
      previous.length === rows.length &&
      rows.every((row, i) => row.key === previous[i]?.key)
    )
      return;
    if (container.value) container.value.scrollTop = 0;
    const below = Math.floor((container.value?.clientHeight ?? 0) / rowHeight / 2);
    virtual.scrollToIndex(Math.min(rows.length - 1, Math.max(0, selectedIndex.value) + below));
    virtual.scrollToIndex(Math.max(0, selectedIndex.value));
  },
  { flush: 'post' },
);
watch(
  selectedIndex,
  (at) => {
    if (at >= 0) virtual.scrollToIndex(at);
  },
  { flush: 'post' },
);
watch(
  container,
  (element, _, onCleanup) => {
    if (!element || typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(() => {
      virtual.update();
      if (selectedIndex.value >= 0) virtual.scrollToIndex(selectedIndex.value);
    });
    observer.observe(element);
    onCleanup(() => observer.disconnect());
  },
  { flush: 'post' },
);
defineExpose({ focus });
</script>

<template>
  <div
    class="records"
    :class="{ 'more-below': virtual.lastVisible.value < rows.length }"
    ref="container"
    :aria-label="label"
    role="group"
  >
    <slot v-if="!rows.length" />
    <div
      v-else
      :style="{
        height: virtual.totalHeight.value + 'px',
        paddingTop: virtual.start.value * rowHeight + 'px',
      }"
    >
      <button
        v-for="(row, i) in shown"
        :key="row.key + '/' + (virtual.start.value + i)"
        type="button"
        class="item result"
        :style="{ height: rowHeight + 'px' }"
        :data-type="row.type?.toLowerCase()"
        :data-index="virtual.start.value + i"
        :data-slug="row.slug ?? row.key"
        :aria-pressed="selected === row.key"
        :tabindex="virtual.start.value + i === tabStop ? 0 : -1"
        @click="emit('select', row.key)"
        @focus="emit('preview', row.key)"
        @keydown="navigate($event, virtual.start.value + i)"
        @keydown.enter.prevent="emit('select', row.key)"
      >
        <MoveRow v-if="row.move" :move="row.move" :learned="row.learned" />
        <AbilityRow v-else-if="row.ability" :ability="row.ability" />
        <ItemRow v-else-if="row.item" :item="row.item" />
      </button>
    </div>
  </div>
</template>
<style src="../catalog.css"></style>

<style scoped>
.records {
  position: relative;
  height: 100%;
  overflow-y: auto;
  overflow-anchor: none;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-gutter: stable;
  min-width: 0;
  min-height: 0;
  container: records / inline-size;
  border-radius: 14px;
  --ring-offset: -3px;
}
.records.more-below:not(:focus-within) {
  mask-image: linear-gradient(black calc(100% - 24px), transparent);
}
.item {
  position: relative;
  display: block;
  width: 100%;
  padding: 3px;
  text-align: start;
  border-radius: 14px;
}
.face {
  display: flex;
  align-items: center;
  height: 100%;
  gap: 12px;
  padding-inline: 12px 16px;
  border: 1px solid var(--divider);
  border-radius: 12px;
  background: linear-gradient(110deg, var(--aura), transparent 64%), var(--glass-face);
  box-shadow:
    var(--seam),
    0 2px 0 #121d2917;
}
.item[aria-pressed='true'] .face {
  background: linear-gradient(
    115deg,
    color-mix(in srgb, var(--type-deep) 72%, var(--rail)),
    var(--rail) 78%
  );
  color: var(--on-rail);
  box-shadow: var(--seam);
  border-color: var(--rail);
}
.item[aria-pressed='true'] :deep(:is(.line, .power small, .seal, .count, .legal)) {
  color: color-mix(in srgb, var(--type-color) 72%, white);
}
@media (hover: hover) and (pointer: fine) {
  .item:hover .face {
    border-color: var(--type-fg);
    box-shadow: var(--lift);
  }
}
@container records (width < 22rem) {
  .face {
    gap: 7px;
    padding-inline: 8px;
  }
}
</style>

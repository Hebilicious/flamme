<script setup vapor lang="ts">
import { computed, nextTick, shallowRef, watch } from 'vue';
import { generationLabel } from '../../shared/dex-search.js';
import { gameNames } from '../game-marks.js';
import { damageIcons } from '../move-options.js';
import { useVirtualWindow } from '../use-virtual-window.js';
import type { MoveEntry } from '../species-types.js';
import type { AbilitiesIndex$result } from '../documents/AbilitiesIndex.gql';
import type { ItemsIndex$result } from '../documents/ItemsIndex.gql';
import GameMark from './GameMark.vue';
import InstrumentIcon from './InstrumentIcon.vue';
import ItemIcon from './ItemIcon.vue';
import TypeEmblem from './TypeEmblem.vue';

export interface CatalogRow {
  readonly key: string;
  readonly move?: MoveEntry['move'];
  readonly ability?: AbilitiesIndex$result['abilities'][number];
  readonly item?: ItemsIndex$result['items'][number];
  readonly learned?: {
    readonly level: string;
    readonly stab: boolean;
    readonly codes: readonly string[];
    readonly games: readonly string[];
  };
}
const props = defineProps<{
  readonly rows: readonly CatalogRow[];
  readonly label: string;
  readonly selected: string;
}>();
const emit = defineEmits<{ select: [key: string]; preview: [key: string] }>();
const container = shallowRef<HTMLElement | null>(null);
const rowHeight = 68;
const virtual = useVirtualWindow({
  container,
  count: computed(() => props.rows.length),
  rowHeight,
});
const shown = computed(() => props.rows.slice(virtual.start.value, virtual.end.value));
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
  <div class="records" ref="container" :aria-label="label" role="group">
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
        :data-type="row.move?.type?.toLowerCase()"
        :data-index="virtual.start.value + i"
        :data-slug="row.move?.slug ?? row.key"
        :aria-pressed="selected === row.key"
        :tabindex="virtual.start.value + i === tabStop ? 0 : -1"
        @click="emit('select', row.key)"
        @focus="emit('preview', row.key)"
        @keydown="navigate($event, virtual.start.value + i)"
        @keydown.enter.prevent="emit('select', row.key)"
      >
        <span v-if="row.move" class="face">
          <span class="disc" :title="row.move.type ?? 'Unknown type'">
            <TypeEmblem v-if="row.move.type" :type="row.move.type" :size="24" />
            <span v-else>?</span>
          </span>
          <span class="summary">
            <strong>{{ row.move.name }}</strong>
            <span class="line">
              <span class="class-icon" :title="row.move.damageClass">
                <InstrumentIcon :name="damageIcons[row.move.damageClass]" :size="16" />
                <span class="visually-hidden">{{ row.move.damageClass }}</span>
              </span>
              <span v-if="row.learned">{{ row.learned.level }}</span>
              <span v-else>{{ row.move.type ?? '—' }}</span>
              <b v-if="row.learned?.stab" class="stab" title="Same-type attack bonus">STAB</b>
              <span class="codes" v-if="row.learned">
                <span
                  v-for="(code, j) in row.learned.codes"
                  :key="code"
                  :title="row.learned.games[j]"
                >
                  <GameMark
                    v-for="name in gameNames(row.learned.games[j] ?? code)"
                    :key="name"
                    :name="name"
                    :size="16"
                  />
                  <span class="visually-hidden">{{ code }}</span>
                </span>
              </span>
            </span>
          </span>
          <span class="power"><small>Pow</small>{{ row.move.power ?? '—' }}</span>
        </span>
        <span v-else-if="row.ability" class="face">
          <span class="seal"><InstrumentIcon name="abilities" :size="25" /></span>
          <span class="summary">
            <strong>{{ row.ability.name }}</strong>
            <span class="line">Gen {{ generationLabel(row.ability.generation) }}</span>
          </span>
          <span class="count"
            ><InstrumentIcon name="species" :size="16" />{{ row.ability.speciesCount }}</span
          >
        </span>
        <span v-else-if="row.item" class="face">
          <ItemIcon :icon="row.item.icon" />
          <span class="summary"><strong>{{ row.item.name }}</strong></span>
          <InstrumentIcon v-if="row.item.inChampions" class="legal" name="abilities" :size="19" />
        </span>
      </button>
    </div>
  </div>
</template>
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
  box-shadow:
    inset 4px 0 var(--type-color),
    var(--seam);
  border-color: var(--rail);
}
.item[aria-pressed='true'] :is(.line, .power small, .seal, .count, .legal) {
  color: color-mix(in srgb, var(--type-color) 72%, white);
}
.disc,
.seal {
  width: 42px;
  height: 42px;
  display: grid;
  place-items: center;
  flex: none;
  border-radius: 50%;
  background: linear-gradient(#fff3, transparent), var(--type-color);
  color: var(--chip-ink);
  box-shadow:
    var(--seam),
    inset 0 0 0 1px var(--type-deep);
}
.seal {
  background: var(--control-plate);
  color: var(--accent-ink);
  box-shadow: none;
}
.summary {
  min-width: 0;
  flex: 1;
}
.summary strong {
  display: block;
  font: 700 1.0625rem/1.12 var(--display);
}
.line,
.codes,
.codes > span,
.count {
  display: flex;
  align-items: center;
  gap: 6px;
}
.line {
  color: var(--muted);
  font: 600 0.75rem/1.3 var(--body);
  margin-block-start: 4px;
  text-transform: capitalize;
}
.codes,
.codes > span {
  gap: 1px;
}
.codes {
  margin-inline-start: auto;
}
.power,
.count {
  font: 600 1rem/1.2 var(--digits);
  text-align: end;
  min-width: 3ch;
}
.power small {
  display: block;
  text-transform: uppercase;
  color: var(--muted);
  font: 500 0.6875rem/1.2 var(--digits);
}
.stab {
  color: var(--chip-ink);
  background: var(--type-color);
  border-radius: 4px;
  padding: 1px 4px;
  font: 600 0.6875rem var(--digits);
}
@media (hover: hover) and (pointer: fine) {
  .item:hover .face {
    border-color: var(--type-fg);
    box-shadow:
      inset 3px 0 var(--type-fg),
      var(--lift);
  }
}
@container records (width < 22rem) {
  .face {
    gap: 7px;
    padding-inline: 8px;
  }
  .disc,
  .seal {
    width: 34px;
    height: 34px;
  }
  .summary strong {
    font-size: 0.9375rem;
  }
  .line {
    gap: 4px;
  }
  .codes :deep(.game-mark) {
    width: 13px;
    height: 13px;
  }
}
</style>

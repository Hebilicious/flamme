<script setup vapor lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router';
import { TYPE_NAMES } from '../../data/compact.js';
import { generationLabel, normalizeSearchText } from '../../shared/dex-search.js';
import { generationFromQuery } from '../generation-filter.js';
import { queryValue, withoutQueryKeys } from '../query-value.js';
import { typeFromQuery } from '../dex-query.js';
import { recordLocalRead, setActiveSpecimenTypes } from '../telemetry.js';
import { useVirtualWindow } from '../use-virtual-window.js';
import type { AbilitiesIndex$result } from '../documents/AbilitiesIndex.gql';
import type { MovesIndex$result } from '../documents/MovesIndex.gql';
import CompendiumDetail from './CompendiumDetail.vue';
import { damageIcons, moveTypes } from '../move-options.js';
import DexSelect from './DexSelect.vue';
import InstrumentIcon from './InstrumentIcon.vue';
import InstrumentSheet from './InstrumentSheet.vue';
import TypeBadge from './TypeBadge.vue';

type Entry = MovesIndex$result['moves'][number] | AbilitiesIndex$result['abilities'][number];
const props = defineProps<{
  readonly kind: 'move' | 'ability';
  readonly records: readonly Entry[] | null;
  readonly failed: boolean;
}>();
const emit = defineEmits<{ retry: [] }>();
const route = useRoute();
const router = useRouter();
const moves = props.kind === 'move';
const title = moves ? 'Moves' : 'Abilities';
const classes = [
  { value: '', label: 'All classes' },
  ...Object.entries(damageIcons).map(([label, icon]) => ({ label, value: label, icon })),
];
const generations = [
  { value: '', label: 'All generations' },
  ...Array.from({ length: 9 }, (_, i) => ({
    value: i + 1,
    label: 'Gen ' + generationLabel(i + 1),
  })),
];
const moveColumns = [
  ['name', 'Move'],
  ['type', 'Type'],
  ['damageClass', 'Class'],
  ['power', 'Power'],
  ['accuracy', 'Acc.'],
  ['pp', 'PP'],
  ['priority', 'Priority'],
] as const;
const abilityColumns = [
  ['name', 'Ability'],
  ['generation', 'Gen'],
  ['speciesCount', 'Species'],
] as const;
const columns = moves ? moveColumns : abilityColumns;
const sorts = columns.map(([value, label]) => ({ value, label }));
type Column = (typeof columns)[number][0];
const keys = moves
  ? ['q', 'type', 'class', 'min', 'max', 'priority', 'sort']
  : ['q', 'gen', 'sort'];
const read = (key: string) => queryValue(route.query[key]) ?? '';
function numeric(key: string) {
  const value = read(key);
  return value && Number.isInteger(Number(value)) ? Number(value) : null;
}
const filters = computed(() => ({
  q: read('q'),
  type: typeFromQuery(route.query['type'], TYPE_NAMES) ?? '',
  damage: typeFromQuery(route.query['class'], Object.keys(damageIcons)) ?? '',
  min: numeric('min'),
  max: numeric('max'),
  priority: numeric('priority'),
  gen: generationFromQuery(route.query['gen']),
}));
const priorities = computed(() => [
  { value: '', label: 'Any priority' },
  ...[
    ...new Set(
      (props.records ?? []).flatMap((item) => ('priority' in item ? [item.priority] : [])),
    ),
  ]
    .toSorted((a, b) => b - a)
    .map((value) => ({ value, label: (value > 0 ? '+' : '') + value })),
]);
const sort = computed(
  () => columns.find(([key]) => key === read('sort').replace(/^-/, ''))?.[0] ?? 'name',
);
const reverse = computed(() => read('sort').startsWith('-'));
const selected = computed(() => read(props.kind).toLowerCase());
const searchIndex = computed(
  () =>
    props.records?.map((record) => ({
      record,
      search: normalizeSearchText([record.name, record.slug, record.shortEffect].join(' ')),
    })) ?? [],
);
function sortValue(entry: Entry, key: Column) {
  if (key === 'name') return entry.name;
  if (key === 'generation' || key === 'speciesCount')
    return 'generation' in entry ? entry[key] : null;
  return 'damageClass' in entry ? entry[key] : null;
}
const results = computed(() => {
  const f = filters.value;
  const words = normalizeSearchText(f.q).split(' ');
  const direction = reverse.value ? -1 : 1;
  const key = sort.value;
  return searchIndex.value
    .filter(({ record, search }) => {
      if (!words.every((word) => search.includes(word))) return false;
      if ('generation' in record) return f.gen === null || record.generation === f.gen;
      return (
        (!f.type || record.type?.toLowerCase() === f.type) &&
        (!f.damage || record.damageClass === f.damage) &&
        (f.min === null || (record.power !== null && record.power >= f.min)) &&
        (f.max === null || (record.power !== null && record.power <= f.max)) &&
        (f.priority === null || record.priority === f.priority)
      );
    })
    .map(({ record }) => record)
    .toSorted((a, b) => {
      const left = sortValue(a, key);
      const right = sortValue(b, key);
      if (left === right) return a.name.localeCompare(b.name);
      if (left === null) return 1;
      if (right === null) return -1;
      if (typeof left === 'string' && typeof right === 'string')
        return direction * left.localeCompare(right);
      return direction * (left < right ? -1 : 1);
    });
});
const container = shallowRef<HTMLElement | null>(null);
const rowHeight = moves ? 56 : 72;
const virtual = useVirtualWindow({
  container,
  count: computed(() => results.value.length),
  rowHeight,
});
const visible = computed(() => results.value.slice(virtual.start.value, virtual.end.value));
const expanded = ref(false);
const activeFilters = computed(
  () => ['type', 'class', 'min', 'max', 'priority'].filter((key) => read(key)).length,
);
watch(expanded, virtual.update, { flush: 'post' });
const preview = ref('');
const current = computed(() =>
  props.records?.find((record) => record.slug === (preview.value || selected.value)),
);
const accent = computed(() =>
  current.value && 'type' in current.value ? current.value.type?.toLowerCase() : filters.value.type,
);
watch(accent, (value) => setActiveSpecimenTypes(value || null), { immediate: true });
const small = window.matchMedia?.('(max-width: 55.99rem)');
const phone = ref(small?.matches ?? window.innerWidth < 896);
function resize() {
  phone.value = small?.matches ?? window.innerWidth < 896;
}
small?.addEventListener('change', resize);
onBeforeUnmount(() => small?.removeEventListener('change', resize));
function filter(query: LocationQueryRaw) {
  void router.replace({ query }).then((failure) => {
    if (!failure && props.records) recordLocalRead();
    return failure;
  });
}
function change(key: string, value: string | number) {
  filter({ ...route.query, [key]: value === '' ? undefined : String(value) });
}
function input(key: string, event: Event) {
  if (event.target instanceof HTMLInputElement) change(key, event.target.value);
}
function order(key: Column) {
  filter({ ...route.query, sort: sort.value === key && !reverse.value ? '-' + key : key });
}
function open(slug: string) {
  preview.value = '';
  void router.push({ query: { ...route.query, [props.kind]: slug } });
}
async function focus(index: number) {
  if (index < 0 || index >= results.value.length) return;
  virtual.scrollToIndex(index);
  await nextTick();
  container.value?.querySelector<HTMLElement>('[data-index="' + index + '"]')?.focus();
}
async function close() {
  const position = results.value.findIndex((record) => record.slug === selected.value);
  preview.value = '';
  await router.replace({ query: withoutQueryKeys(route.query, [props.kind]) });
  await focus(position);
  preview.value = '';
}
function navigate(event: KeyboardEvent, index: number) {
  const steps: Record<string, number> = {
    ArrowDown: index + 1,
    ArrowUp: index - 1,
    Home: 0,
    End: results.value.length - 1,
  };
  const next = steps[event.key];
  if (next === undefined) return;
  event.preventDefault();
  void focus(next);
}
watch(
  () => keys.map(read).join('\u0000'),
  () => {
    preview.value = '';
    if (container.value) container.value.scrollTop = 0;
    virtual.update();
  },
);
watch(
  [selected, () => props.records],
  async () => {
    preview.value = '';
    const index = results.value.findIndex((item) => item.slug === selected.value);
    await nextTick();
    if (index >= 0) virtual.scrollToIndex(index);
  },
  { immediate: true, flush: 'post' },
);
</script>
<template>
  <section class="power-tool compendium" :class="{ moves }" @keydown.esc="selected && close()">
    <header class="tool-head">
      <div class="tool-heading">
        <InstrumentIcon :name="moves ? 'moves' : 'abilities'" :size="28" />
        <h1>{{ title }}</h1>
      </div>
      <span class="tool-meta tally" role="status">
        <template v-if="props.records"
          >{{ results.length }} of {{ props.records.length }} {{ title.toLowerCase() }}</template
        >
      </span>
    </header>
    <div class="filters" :class="{ expanded }">
      <label class="field"
        ><InstrumentIcon name="search" :size="18" /><input
          type="search"
          :aria-label="'Search ' + title.toLowerCase()"
          :placeholder="phone ? 'Search' : 'Name or effect'"
          :value="filters.q"
          @input="input('q', $event)"
      /></label>
      <template v-if="moves">
        <button
          type="button"
          class="key filter-toggle"
          :aria-expanded="expanded"
          @click="expanded = !expanded"
        >
          Filters{{ activeFilters ? ' · ' + activeFilters : '' }} {{ expanded ? '−' : '+' }}
        </button>
        <DexSelect
          aria-label="Move type"
          :model-value="filters.type"
          :options="moveTypes"
          searchable
          @update:model-value="change('type', $event)"
        />
        <DexSelect
          aria-label="Damage class"
          :model-value="filters.damage"
          :options="classes"
          @update:model-value="change('class', $event)"
        />
        <div class="range">
          <input
            type="number"
            min="0"
            aria-label="Minimum power"
            placeholder="Min"
            :value="filters.min ?? ''"
            @input="input('min', $event)"
          />
          <span>Power</span>
          <input
            type="number"
            min="0"
            aria-label="Maximum power"
            placeholder="Max"
            :value="filters.max ?? ''"
            @input="input('max', $event)"
          />
        </div>
        <DexSelect
          aria-label="Move priority"
          :model-value="filters.priority ?? ''"
          :options="priorities"
          @update:model-value="change('priority', $event)"
        />
      </template>
      <DexSelect
        v-else
        aria-label="Generation"
        :model-value="filters.gen ?? ''"
        :options="generations"
        @update:model-value="change('gen', $event)"
      />
      <button class="key" type="button" @click="filter(withoutQueryKeys(route.query, keys))">
        Reset
      </button>
    </div>
    <div class="content">
      <div class="tool-paper index">
        <div class="column-head record">
          <button
            v-for="[key, label] in columns"
            :key="key"
            type="button"
            :aria-label="'Sort by ' + label"
            @click="order(key)"
          >
            {{ label
            }}<span class="sort-arrow" aria-hidden="true">{{
              sort === key ? (reverse ? '↓' : '↑') : ''
            }}</span>
          </button>
        </div>
        <div class="mobile-sort">
          <DexSelect
            aria-label="Sort by"
            :model-value="sort"
            :options="sorts"
            @update:model-value="change('sort', $event)"
          />
          <button class="key" type="button" @click="order(sort)">
            {{ reverse ? 'Descending ↓' : 'Ascending ↑' }}
          </button>
        </div>
        <div ref="container" class="window" :aria-label="title + ' index'">
          <div v-if="!props.records && props.failed" class="tool-empty">
            {{ title }} unavailable.<button type="button" class="key" @click="emit('retry')">
              Retry
            </button>
          </div>
          <div v-else-if="!props.records" class="tool-empty">
            Loading {{ title.toLowerCase() }}…
          </div>
          <div v-else-if="!results.length" class="tool-empty">
            No matching {{ title.toLowerCase() }}
          </div>
          <div
            class="spacer"
            :style="{
              height: virtual.totalHeight.value + 'px',
              paddingTop: virtual.start.value * rowHeight + 'px',
            }"
          >
            <button
              v-for="(entry, i) in visible"
              :key="entry.slug"
              type="button"
              class="record item"
              :data-index="virtual.start.value + i"
              :data-slug="entry.slug"
              :aria-pressed="entry.slug === selected"
              :style="{ height: rowHeight + 'px' }"
              :data-type="'type' in entry ? entry.type?.toLowerCase() : undefined"
              @focus="preview = entry.slug"
              @pointerenter="!selected && $event.pointerType === 'mouse' && (preview = entry.slug)"
              @click="open(entry.slug)"
              @keydown="navigate($event, virtual.start.value + i)"
              @keydown.enter.prevent="open(entry.slug)"
            >
              <template v-if="'damageClass' in entry">
                <strong>{{ entry.name }}</strong>
                <span
                  ><TypeBadge v-if="entry.type" :type="entry.type" /><template v-else
                    >—</template
                  ></span
                >
                <span class="class-icon"
                  ><InstrumentIcon :name="damageIcons[entry.damageClass]" :size="19" /><span>{{
                    entry.damageClass
                  }}</span></span
                >
                <span><small>Pow </small>{{ entry.power ?? '—' }}</span>
                <span><small>Acc </small>{{ entry.accuracy ?? '—' }}</span>
                <span><small>PP </small>{{ entry.pp }}</span>
                <span><small>Pri </small>{{ entry.priority }}</span>
              </template>
              <template v-else>
                <span class="summary"
                  ><strong>{{ entry.name }}</strong><span>{{ entry.shortEffect }}</span></span
                >
                <span>{{ generationLabel(entry.generation) }}</span>
                <span>{{ entry.speciesCount }}</span>
              </template>
            </button>
          </div>
        </div>
      </div>
      <aside v-if="!phone" class="tool-paper inspector" :data-type="accent || undefined">
        <header class="tool-row">
          <h2>{{ current?.name ?? (moves ? 'Move details' : 'Ability details') }}</h2>
          <button
            v-if="selected || preview"
            type="button"
            class="icon-key"
            aria-label="Close details"
            @click="close"
          >
            <InstrumentIcon name="close" :size="18" />
          </button>
        </header>
        <CompendiumDetail
          v-if="current"
          :key="current.slug"
          :record="current"
          :preview="selected !== current.slug"
        />
        <p class="tool-note" v-else-if="selected && props.records">No matching entry.</p>
        <div v-else class="standby tool-note">
          <InstrumentIcon :name="moves ? 'moves' : 'abilities'" :size="44" />
          {{ moves ? 'Select a move' : 'Select an ability' }}
        </div>
      </aside>
      <InstrumentSheet
        v-else-if="selected && props.records"
        class="mobile-details"
        :data-type="accent || undefined"
        :title="current?.name ?? title"
        @close="close"
      >
        <CompendiumDetail v-if="current" :key="current.slug" :record="current" :preview="false" />
        <p v-else>No matching entry.</p>
      </InstrumentSheet>
    </div>
  </section>
</template>
<style src="../tools.css"></style>
<style scoped>
.compendium {
  display: flex;
  flex-direction: column;
  min-height: 0;
  height: 100cqh;
  padding-bottom: 12px;
}
.filters {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 14px;
  align-items: center;
}
.filters .field {
  flex: 1 1 220px;
}
.tally {
  width: 21ch;
  min-height: 1.4em;
}
.filters .dex-select {
  flex: 0 0 10rem;
}
.moves .filters .dex-select {
  flex-basis: 9rem;
}
.filters :deep(.trigger) {
  gap: 5px;
}
.sort-arrow {
  display: inline-block;
  width: 1em;
}
.standby {
  min-height: 14rem;
  display: grid;
  justify-items: center;
  align-content: center;
  gap: 12px;
}
.range {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 0.8125rem;
}
.range input {
  width: 78px;
}
.content {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 360px;
  gap: 16px;
  flex: 1;
  min-height: 200px;
}
.index {
  display: flex;
  flex-direction: column;
  min-height: 0;
  container: results / inline-size;
}
.window,
.inspector {
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
  scrollbar-color: var(--rule) var(--panel);
}
.window {
  flex: auto;
}
.record {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 64px 82px;
  align-items: center;
  gap: 6px;
  padding: 0 12px;
  text-align: center;
}
.moves .record {
  grid-template-columns: minmax(0, 1fr) 92px 95px 64px 56px 44px 68px;
}
.record > :first-child {
  text-align: left;
}
.column-head {
  min-height: 46px;
  background: var(--inset);
  padding-right: 22px;
}
.column-head button {
  min-height: 44px;
  font: 600 0.8125rem var(--body);
}
.item {
  width: 100%;
  border-top: 1px solid var(--divider);
  font: 500 0.875rem var(--digits);
}
.item[aria-pressed='true'] {
  box-shadow: inset 4px 0 var(--type-fg);
  background: color-mix(in srgb, var(--type-color) 18%, var(--panel));
}
.item strong {
  font: 650 0.9375rem/1.2 var(--body);
}
.class-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  font: 500 0.8125rem var(--body);
}
.summary {
  display: grid;
  gap: 4px;
  min-width: 0;
}
.summary > span {
  display: block;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  color: var(--muted);
  font: 400 0.8125rem/1.45 var(--body);
}
.compendium .inspector[data-type],
.mobile-details[data-type] {
  background:
    radial-gradient(ellipse 105% 27rem at 88% 0, var(--aura), transparent 92%), var(--panel);
}
.inspector {
  padding-inline: 16px;
  padding-bottom: 16px;
  scroll-padding-top: 68px;
}
.inspector header {
  min-height: 72px;
  padding-block: 6px;
  margin-bottom: 12px;
  border-bottom: 1px solid var(--divider);
  position: sticky;
  top: 0;
  background: var(--panel);
  z-index: 1;
}
.inspector[data-type] header {
  background: color-mix(in srgb, var(--type-color) 23%, var(--panel));
  box-shadow:
    16px 0 color-mix(in srgb, var(--type-color) 23%, var(--panel)),
    -16px 0 color-mix(in srgb, var(--type-color) 23%, var(--panel));
}
.inspector h2 {
  flex: 1;
}
.filter-toggle,
.mobile-sort,
.item small {
  display: none;
}
@media (max-width: 55.99rem) {
  .content {
    grid-template-columns: minmax(0, 1fr);
  }
  .mobile-details {
    width: 100%;
    margin: auto 0 0;
  }
  .mobile-details :deep(.sheet-body) {
    height: 100dvh;
    max-height: 100dvh;
  }
}
@media (max-width: 40rem) {
  .filters {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px;
    margin-bottom: 8px;
  }
  .field,
  .range {
    grid-column: 1/-1;
  }
  .range input {
    flex: 1;
  }
  .filters :deep(.trigger) {
    padding-inline: 6px;
    font-size: 0.8125rem;
  }
}
@media (max-width: 40rem), (max-height: 31.24rem) {
  .moves .filter-toggle {
    display: inline-flex;
  }
  .moves .filters:not(.expanded) {
    display: flex;
    flex-wrap: nowrap;
  }
  .moves .filters:not(.expanded) > :not(.field, .filter-toggle) {
    display: none;
  }
  .moves .filters .field {
    grid-column: 1;
    min-width: 0;
  }
  .filter-toggle {
    white-space: nowrap;
  }
}
@media (max-width: 40rem) {
  .moves .filters {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .moves .filter-toggle {
    flex: none;
    width: 7.25rem;
  }
}
@media (max-width: 23rem) {
  .compendium .tool-head {
    gap: 4px;
  }
  .tally {
    width: 100%;
  }
}
@media (max-height: 31.24rem) {
  .compendium {
    padding-block: 6px;
  }
  .compendium .tool-head {
    min-height: 36px;
    margin-bottom: 6px;
  }
  .filters {
    margin-bottom: 6px;
  }
  .content {
    min-height: 148px;
  }
}
@container results (max-width: 660px) {
  .moves .column-head {
    display: none;
  }
  .moves .mobile-sort {
    display: flex;
    gap: 6px;
    padding: 6px;
    background: var(--inset);
  }
  .mobile-sort .dex-select {
    flex: 1;
  }
  .mobile-sort > button {
    width: 8.25rem;
    padding-inline: 4px;
  }
  .moves .item {
    grid-template-columns: minmax(0, 1fr) repeat(4, auto);
    grid-template-rows: 1fr 1fr;
    gap: 0 9px;
    padding: 2px 8px;
    font-size: 0.75rem;
  }
  .moves .item strong {
    grid-column: 1/4;
    grid-row: 1;
    font-size: 0.8125rem;
    white-space: nowrap;
    text-overflow: ellipsis;
    overflow: hidden;
  }
  .moves .item > span:nth-child(2) {
    grid-column: 4/-1;
    grid-row: 1;
    justify-self: end;
  }
  .moves .item > span:nth-child(3) {
    grid-column: 1;
    grid-row: 2;
    justify-content: flex-start;
  }
  .moves .item small {
    display: inline;
    font: 500 0.6875rem var(--body);
    color: var(--muted);
  }
}
@container results (max-width: 358px) {
  .moves .item {
    gap: 0 5px;
  }
  .class-icon {
    font-size: 0.6875rem;
  }
  .class-icon svg {
    width: 15px;
  }
  .record {
    padding-inline: 6px;
    grid-template-columns: minmax(0, 1fr) 48px 70px;
  }
}
</style>

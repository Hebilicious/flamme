<script setup vapor lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue';
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router';
import { TYPE_NAMES } from '../../data/compact.js';
import { generationLabel, normalizeSearchText } from '../../shared/dex-search.js';
import { generationFromQuery } from '../generation-filter.js';
import { queryValue, withoutQueryKeys } from '../query-value.js';
import { typeFromQuery } from '../dex-query.js';
import { recordLocalRead, setActiveSpecimenTypes } from '../telemetry.js';
import type { ItemsIndex$result } from '../documents/ItemsIndex.gql';
import CatalogList, { type CatalogRow } from './CatalogList.vue';
import BagDetail from './BagDetail.vue';
import ItemIcon from './ItemIcon.vue';
import ScreenScene from './ScreenScene.vue';
import type { AbilitiesIndex$result } from '../documents/AbilitiesIndex.gql';
import type { MovesIndex$result } from '../documents/MovesIndex.gql';
import CompendiumDetail from './CompendiumDetail.vue';
import { damageIcons } from '../move-options.js';
import TypeEmblem from './TypeEmblem.vue';
import InstrumentIcon from './InstrumentIcon.vue';
import InstrumentSheet from './InstrumentSheet.vue';

type Item = ItemsIndex$result['items'][number];
const pockets = {
  Held: ['Held', 'leftovers', 'water'],
  MegaStones: ['Mega Stones', 'charizardite-x', 'dragon'],
  Berries: ['Berries', 'oran-berry', 'grass'],
  Evolution: ['Evolution', 'fire-stone', 'fire'],
  Medicine: ['Medicine', 'potion', 'fairy'],
  PokeBalls: ['Poké Balls', 'poke-ball', 'fighting'],
  Battle: ['Battle', 'x-attack', 'electric'],
  Treasures: ['Treasures', 'nugget', 'ground'],
  KeyItems: ['Key items', 'bicycle', 'steel'],
} as const;
type Entry = Item | MovesIndex$result['moves'][number] | AbilitiesIndex$result['abilities'][number];
const props = defineProps<{
  readonly kind: 'move' | 'ability' | 'item';
  readonly records: readonly Entry[] | null;
  readonly failed: boolean;
}>();
const emit = defineEmits<{ retry: [] }>();
const route = useRoute();
const router = useRouter();
const moves = props.kind === 'move';
const bag = props.kind === 'item';
const title = moves ? 'Moves' : bag ? 'Items' : 'Abilities';
const shortNames: Record<string, string> = {
  Evolution: 'Evolve',
  Medicine: 'Meds',
  Treasures: 'Loot',
  MegaStones: 'Mega',
  PokeBalls: 'Balls',
  KeyItems: 'Key',
};
const pocketKeys = computed(() =>
  Object.entries(pockets).map(([id, [label, slug]]) => {
    const records = props.records?.filter(
      (item): item is Item => 'group' in item && item.group === id,
    );
    return {
      id,
      label,
      short: shortNames[id] ?? label,
      icon: (records?.find((item) => item.slug === slug) ?? records?.[0])?.icon,
      legal: records?.some((item) => item.inChampions),
    };
  }),
);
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
type Column = (typeof columns)[number][0];
const keys = moves
  ? ['q', 'type', 'class', 'min', 'max', 'priority', 'sort']
  : bag
    ? ['q', 'group', 'champions']
    : ['q', 'gen', 'sort'];
const read = (key: string) => queryValue(route.query[key]) ?? '';
function numeric(key: string) {
  const value = read(key);
  return value && Number.isInteger(Number(value)) ? Number(value) : null;
}
const filters = computed(() => ({
  q: read('q'),
  group: typeFromQuery(route.query['group'], Object.keys(pockets)),
  champions: read('champions') === '1',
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
      search: normalizeSearchText(
        [
          record.name,
          record.slug,
          'effect' in record ? record.effect + ' ' + record.description : record.shortEffect,
        ].join(' '),
      ),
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
      if ('group' in record)
        return (!f.group || record.group === f.group) && (!f.champions || record.inChampions);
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
const rows = computed(() =>
  results.value.map((record): CatalogRow => {
    if ('group' in record) return { key: record.slug, item: record };
    if ('generation' in record) return { key: record.slug, ability: record };
    return { key: record.slug, type: record.type, move: record };
  }),
);
const list = shallowRef<{ focus: (index: number) => Promise<void> } | null>(null);
const detail = shallowRef<HTMLElement | null>(null);
const expanded = ref(false);
const activeFilters = computed(() => keys.filter((key) => key !== 'q' && read(key)).length);
const preview = ref('');
/** True until the reader opens, closes or filters: the first record then shows whole. */
const arriving = ref(!selected.value && !keys.some((key) => read(key)));
const detailed = computed(() => !preview.value && (arriving.value || !!selected.value));

const current = computed(() => {
  const key = preview.value || selected.value;
  return key ? props.records?.find((record) => record.slug === key) : results.value[0];
});
const accent = computed(() => {
  const item = current.value;
  if (item && 'type' in item) return item.type?.toLowerCase();
  if (item && 'group' in item) return pockets[item.group][2];
  return moves ? filters.value.type : 'psychic';
});
watch(accent, (value) => setActiveSpecimenTypes(value || 'water'), { immediate: true });
watch(current, () => {
  if (detail.value) detail.value.scrollTop = 0;
});
watch(selected, () => {
  preview.value = '';
});
function filter(query: LocationQueryRaw) {
  arriving.value = false;
  preview.value = '';
  void router.replace({ query: { ...query, [props.kind]: undefined } }).then((failure) => {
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
async function open(slug: string) {
  if (selected.value === slug) preview.value = '';
  arriving.value = false;
  await router.push({ query: { ...route.query, [props.kind]: slug } });
  await nextTick();
  if (!listVisible()) detail.value?.focus();
}
function listVisible() {
  return detail.value?.closest('.compendium')?.querySelector<HTMLElement>('.index')?.offsetWidth;
}
async function close() {
  arriving.value = false;
  const position = results.value.findIndex((record) => record.slug === selected.value);
  await router.replace({ query: withoutQueryKeys(route.query, [props.kind]) });
  await nextTick();
  await list.value?.focus(Math.max(0, position));
}
function reset() {
  filter(withoutQueryKeys(route.query, keys));
}
function highlight(slug: string) {
  preview.value = slug === selected.value ? '' : slug;
}
</script>
<template>
  <section
    class="power-tool compendium"
    :class="{ bag, chosen: !!selected }"
    @keydown.esc="selected && close()"
  >
    <header class="tool-head">
      <div class="tool-heading">
        <InstrumentIcon :name="moves ? 'moves' : bag ? 'items' : 'abilities'" :size="28" />
        <h1>{{ bag ? 'Bag' : title }}</h1>
      </div>
      <div class="total">
        <span class="tool-meta tally" role="status">
          <template v-if="records"
            >{{ results.length
            }}<template v-if="results.length !== records.length">
              of {{ records.length }}</template
            ></template
          >
        </span>
        <button
          v-if="bag"
          type="button"
          class="key champions"
          aria-label="Champions only"
          :aria-pressed="filters.champions"
          @click="
            filter({
              ...route.query,
              champions: filters.champions ? undefined : '1',
              group: undefined,
            })
          "
        >
          <InstrumentIcon name="abilities" :size="18" />Champions
        </button>
        <button
          v-if="selected"
          type="button"
          class="key close"
          aria-label="Close details"
          @click="close"
        >
          <InstrumentIcon name="chevron-left" :size="18" /><span>Back</span>
        </button>
      </div>
    </header>
    <ScreenScene>
      <div v-if="bag" class="pockets rail" role="group" aria-label="Bag pockets">
        <button type="button" :aria-pressed="!filters.group" @click="change('group', '')">
          <InstrumentIcon name="items" :size="26" />All
        </button>
        <button
          v-for="pocket in pocketKeys"
          :key="pocket.id"
          type="button"
          :aria-label="pocket.label"
          :title="pocket.label"
          :aria-pressed="filters.group === pocket.id"
          :disabled="filters.champions && !pocket.legal"
          @click="change('group', pocket.id)"
        >
          <ItemIcon v-if="pocket.icon !== undefined" :icon="pocket.icon" />
          <span v-else></span><span class="pocket-name">{{ pocket.label }}</span
          ><span class="compact-name">{{ pocket.short }}</span>
        </button>
      </div>
      <div class="console">
        <div class="index">
          <div class="controls">
            <label class="field">
              <InstrumentIcon name="search" :size="18" />
              <input
                type="search"
                :aria-label="'Search ' + title.toLowerCase()"
                placeholder="Name or effect"
                :value="filters.q"
                @input="input('q', $event)"
                @keydown.down.prevent="list?.focus(0)"
              />
            </label>
            <button
              v-if="!bag"
              type="button"
              class="key filter-toggle"
              aria-label="Filters"
              aria-haspopup="dialog"
              :aria-pressed="activeFilters > 0"
              @click="expanded = true"
            >
              <InstrumentIcon name="filter" :size="18" />Filters{{
                activeFilters ? ' · ' + activeFilters : ''
              }}
            </button>
          </div>
          <CatalogList
            ref="list"
            :label="title + ' index'"
            :rows="rows"
            :selected="current?.slug ?? ''"
            @preview="highlight"
            @select="open"
          >
            <div v-if="!records && failed" class="tool-empty">
              {{ title }} unavailable.<button type="button" class="key" @click="emit('retry')">
                Retry
              </button>
            </div>
            <div v-else-if="!records" class="tool-empty">Loading {{ title.toLowerCase() }}…</div>
            <div v-else class="tool-empty">
              No matching {{ title.toLowerCase()
              }}<button type="button" class="key" @click="reset">Reset</button>
            </div>
          </CatalogList>
        </div>
        <aside ref="detail" tabindex="-1" class="inspector">
          <template v-if="current">
            <BagDetail
              v-if="'group' in current"
              :key="current.icon"
              :item="current"
              :pocket="pockets[current.group][0]"
            />
            <CompendiumDetail
              v-else
              :key="current.slug"
              :record="current"
              :preview="!detailed"
              @open="open(current.slug)"
            />
          </template>
          <p v-else-if="selected && records">No matching entry.</p>
          <InstrumentIcon
            v-else
            class="standby"
            :name="bag ? 'items' : moves ? 'moves' : 'abilities'"
            :size="120"
          />
        </aside>
      </div>
    </ScreenScene>
    <InstrumentSheet v-if="expanded" title="Filters" class="filters" @close="expanded = false">
      <template v-if="moves">
        <h3>Type</h3>
        <div class="types" role="group" aria-label="Move type">
          <button
            v-for="type in TYPE_NAMES"
            :key="type"
            :data-type="type"
            type="button"
            :aria-pressed="filters.type === type"
            @click="change('type', filters.type === type ? '' : type)"
          >
            <TypeEmblem :type="type" :size="20" />{{ type }}
          </button>
        </div>
        <h3>Class</h3>
        <div class="tool-switch" role="group" aria-label="Damage class">
          <button
            type="button"
            v-for="option in classes"
            :key="option.value"
            :aria-pressed="filters.damage === option.value"
            @click="change('class', option.value)"
          >
            {{ option.label }}
          </button>
        </div>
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
        <h3>Priority</h3>
        <div class="tool-switch" role="group" aria-label="Move priority">
          <button
            v-for="option in priorities"
            :key="option.value"
            type="button"
            :aria-pressed="(filters.priority ?? '') === option.value"
            @click="change('priority', option.value)"
          >
            {{ option.label }}
          </button>
        </div>
      </template>
      <template v-else>
        <h3>Generation</h3>
        <div class="tool-switch" role="group" aria-label="Generation">
          <button
            type="button"
            v-for="option in generations"
            :key="option.value"
            :aria-pressed="(filters.gen ?? '') === option.value"
            @click="change('gen', option.value)"
          >
            {{ option.label }}
          </button>
        </div>
      </template>
      <h3>Sort by</h3>
      <div class="tool-switch">
        <button
          v-for="[key, label] in columns"
          :key="key"
          type="button"
          :aria-label="'Sort by ' + label"
          :aria-pressed="sort === key"
          @click="order(key)"
        >
          {{ label }}<span v-if="sort === key">{{ reverse ? ' ↓' : ' ↑' }}</span>
        </button>
      </div>
      <template #actions>
        <button class="key" type="button" @click="reset">Reset</button>
        <button class="key primary" type="button" @click="expanded = false">
          Show {{ results.length }} {{ title.toLowerCase() }}
        </button>
      </template>
    </InstrumentSheet>
  </section>
</template>
<style src="../tools.css"></style>
<style scoped>
.compendium {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  padding-block: 10px 12px;
  height: 100cqh;
}
.compendium .tool-head {
  flex-wrap: nowrap;
  justify-content: start;
  min-height: 44px;
  margin-bottom: 8px;
}
.total {
  display: flex;
  gap: 8px;
  align-items: center;
  flex: 1;
  justify-content: flex-end;
  min-height: 44px;
}
.tally {
  text-align: end;
  min-width: 12ch;
}
.console {
  display: grid;
  flex: 1;
  min-height: 0;
  grid-template-columns: minmax(19rem, 36%) minmax(0, 1fr);
  gap: 3cqw;
  padding: clamp(12px, 2cqw, 30px);
}
.index,
.inspector {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.index {
  gap: 8px;
}
.controls {
  display: flex;
  gap: 6px;
  padding: 3px;
}
.controls .field {
  flex: 1;
}
.controls button {
  white-space: nowrap;
}
.filter-toggle {
  min-width: 7rem;
}
.controls .field input {
  width: 100%;
}
@media (max-width: 24rem) {
  .filter-toggle {
    min-width: 5.5rem;
  }
  .controls .field {
    padding-inline: 6px;
    gap: 4px;
  }
}
.inspector {
  container: detail / inline-size;
  overflow-y: auto;
  overflow-anchor: none;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-gutter: stable;
  padding: 4px 1cqw 12px 4px;
  position: relative;
  border-radius: 14px;
}
.standby {
  margin: auto;
  color: var(--accent-ink);
}
.close {
  order: 2;
  padding: 0;
}
.close span {
  display: none;
}
@container lcd (width >= 44rem) {
  .compendium .close {
    display: none;
  }
}
.pockets {
  display: grid;
  grid-template-columns: repeat(10, minmax(0, 1fr));
  gap: 2px;
  margin: 12px 12px 0;
  padding: 5px;
  border-radius: 14px;
  box-shadow: var(--seam), var(--lift);
}
.pockets button {
  display: grid;
  justify-items: center;
  align-content: start;
  align-items: center;
  grid-template-rows: 44px auto;
  padding: 4px;
  border-radius: 10px;
  min-height: 78px;
  color: var(--rail-muted);
  font: 600 0.8125rem/1.2 var(--body);
}
.pockets button[aria-pressed='true'] {
  color: var(--chip-ink);
  background: linear-gradient(135deg, #fff4, transparent), var(--type-color);
  box-shadow: var(--seam);
}
.filters :deep(.sheet-body) {
  max-height: 90dvh;
}
.filters h3 {
  margin-block: 16px 8px;
}
.filters h3:first-child {
  margin-block-start: 0;
}
.filters .tool-switch button {
  min-width: 44px;
}
.range {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  gap: 12px;
  margin-top: 16px;
}
.types {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 5px;
}
.types button {
  display: flex;
  gap: 6px;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  box-shadow: inset 3px 0 var(--type-color);
  background: var(--inset);
  border-radius: 8px;
  font-weight: 600;
  text-transform: capitalize;
}
.types button[aria-pressed='true'] {
  background: var(--type-color);
  color: var(--chip-ink);
  outline: 2px solid var(--ink);
}
@container scene (width < 50rem) {
  .console {
    gap: 10px;
    padding: 10px;
    grid-template-columns: minmax(17rem, 40%) minmax(0, 1fr);
  }
  .pockets {
    margin: 8px 8px 0;
  }
  .pockets button {
    font-size: 0.75rem;
  }
}
@container lcd (width < 44rem) {
  .compendium.chosen .tally,
  .compendium.chosen .champions {
    display: none;
  }
  .console {
    display: contents;
  }
  .index,
  .inspector {
    margin: 10px;
    flex: 1;
  }

  .compendium:not(.chosen) .inspector,
  .chosen .index,
  .chosen .pockets {
    display: none;
  }
  .close {
    flex: none;
    gap: 6px;
    padding-inline: 12px;
  }
  .close span {
    display: inline;
  }
  .pockets {
    grid-template-columns: repeat(5, minmax(0, 1fr));
  }
  .pockets button {
    --item-size: 38px;
    grid-template-rows: 34px auto;
    min-height: 66px;
    padding: 2px;
    font-size: 0.75rem;
  }
  .inspector {
    padding: 4px;
  }
}
@media (max-width: 28rem) {
  .compendium .tool-head {
    gap: 6px;
  }
  .compendium .champions {
    font-size: 0.8125rem;
    padding-inline: 6px;
    gap: 3px;
  }
  .compendium .tally {
    font-size: 0.75rem;
  }
  .compendium .total {
    gap: 4px;
  }
  .compendium .tally {
    min-width: 0;
    white-space: nowrap;
  }
  .compendium {
    padding-block: 6px;
  }
  .compendium .tool-heading {
    gap: 4px;
  }
  .types button {
    flex-direction: column;
    gap: 2px;
    font-size: 0.8125rem;
  }
  .filter-toggle {
    font-size: 0.8125rem;
    padding-inline: 6px;
    gap: 3px;
  }
}
.compact-name {
  display: none;
}
@container scene (width < 48rem) {
  .pocket-name {
    display: none;
  }
  .compact-name {
    display: inline;
  }
}
@container scene (width < 22rem) {
  .pockets button {
    font-size: 0.6875rem;
    padding-inline: 0;
    min-height: 60px;
  }
  .pockets {
    margin-inline: 4px;
  }
  .compendium .champions {
    min-width: 44px;
  }
}
</style>
